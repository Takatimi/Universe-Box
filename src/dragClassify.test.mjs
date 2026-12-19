import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import {
  BRIDGE_ORBIT_TRACKS,
  decodeSatelliteTheme,
  encodeSatelliteTheme,
  getPlanetVisualType,
  PLANET_VISUAL_TYPES,
  SAT_EMBLEM_TYPES,
  SAT_PALETTE,
} from './bridgeTheme.ts'
import {
  ALL_FILE_EXTENSIONS,
  cancelOrEndDrag,
  collectFileExtensionOptions,
  COMMON_FILE_EXTENSIONS,
  createExternalDropNonce,
  enterDragTarget,
  executeDropClassify,
  executeExternalDrop,
  filterStagingItems,
  INITIAL_DRAG_STATE,
  INTERNAL_DRAG_MIME,
  isExternalFileTransfer,
  isInternalItemTransfer,
  isOrbitMotionActive,
  leaveDragTarget,
  matchesFileExtension,
  planAutoOrganize,
  popRollbackBatch,
  pushRollbackBatch,
  resolveCompatibleDropEffect,
  resolveItemCategory,
  resolveItemExtension,
  startDragItem,
  startExternalDrag,
  WEBVIEW2_FILES_DROPPED_MESSAGE,
} from './dragClassify.ts'
import * as mock from './mock.ts'
import { createSession } from './session.ts'

test('drag-and-drop: drop onto main planet classifies item and persists across workspace re-read', async () => {
  mock.resetMockWorkspace()
  const snapshots = []
  const errors = []
  const session = createSession(
    mock,
    mock.getWorkspace,
    ws => snapshots.push(ws),
    () => {},
    err => errors.push(err),
  )

  await session.start()
  const before = snapshots.at(-1)
  assert.ok(before)
  const stagingItem = before.items.find(i => i.targetId === null)
  assert.ok(stagingItem)

  let drag = startDragItem(stagingItem.id)
  assert.equal(drag.draggingItemId, stagingItem.id)
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    false,
    'satellite motion must freeze immediately while dragging',
  )

  drag = enterDragTarget(drag, 'main', 'main')
  assert.equal(drag.dragOverTargetId, 'main')
  assert.equal(drag.dragOverKind, 'main')

  await session.update(async () => {
    const outcome = await executeDropClassify({
      itemId: drag.draggingItemId,
      targetId: 'main',
      assignItem: mock.assignItem,
    })
    assert.equal(outcome.status, 'assigned')
    return outcome.workspace
  })

  drag = cancelOrEndDrag()
  assert.deepEqual(drag, INITIAL_DRAG_STATE)
  assert.equal(errors.length, 0)

  // Verify persisted state via fresh getWorkspace() re-read
  const persisted = await mock.getWorkspace()
  assert.equal(persisted.items.find(i => i.id === stagingItem.id)?.targetId, 'main')
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    true,
    'motion resumes after drop completes when user had motion enabled',
  )

  session.stop()
  mock.resetMockWorkspace()
})

test('drag-and-drop: drop onto satellite classifies item (including cross-planet & missing external) and persists', async () => {
  mock.resetMockWorkspace()
  // Create a second main planet + satellite to verify cross-planet persistence
  const afterStar = await mock.createTarget('研发星系', 'main')
  const secondMain = afterStar.targets.find(t => t.name === '研发星系')
  assert.ok(secondMain)
  const afterSat = await mock.createTarget('脚本舱', 'satellite', secondMain.id)
  const secondSat = afterSat.targets.find(t => t.name === '脚本舱')
  assert.ok(secondSat)

  const initial = await mock.getWorkspace()
  const stagingItem = initial.items.find(i => i.targetId === null)
  const missingExternal = initial.items.find(i => i.missing === true)
  assert.ok(stagingItem)
  assert.ok(missingExternal)

  let drag = startDragItem(stagingItem.id)
  drag = enterDragTarget(drag, 'work', 'satellite')
  assert.equal(drag.dragOverTargetId, 'work')
  assert.equal(drag.dragOverKind, 'satellite')

  const res1 = await executeDropClassify({
    itemId: drag.draggingItemId,
    targetId: 'work',
    assignItem: mock.assignItem,
  })
  assert.equal(res1.status, 'assigned')
  assert.equal(res1.workspace.items.find(i => i.id === stagingItem.id)?.targetId, 'work')

  // Cross-planet drop onto satellite under second main star
  const res2 = await executeDropClassify({
    itemId: stagingItem.id,
    targetId: secondSat.id,
    assignItem: mock.assignItem,
  })
  assert.equal(res2.status, 'assigned')

  // Missing external item is also allowed to be classified & persisted per contract
  const res3 = await executeDropClassify({
    itemId: missingExternal.id,
    targetId: 'tools',
    assignItem: mock.assignItem,
  })
  assert.equal(res3.status, 'assigned')

  const reread = await mock.getWorkspace()
  assert.equal(reread.items.find(i => i.id === stagingItem.id)?.targetId, secondSat.id)
  assert.equal(reread.items.find(i => i.id === missingExternal.id)?.targetId, 'tools')

  mock.resetMockWorkspace()
})

test('drag-and-drop: target freezes during drag, highlights on enter, clears on leave, and restores prior user pause state', () => {
  // Case A: User had motion enabled -> pauses during drag -> resumes after drag
  let drag = startDragItem('demo-0')
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    false,
  )

  drag = enterDragTarget(drag, 'tools', 'satellite')
  assert.equal(drag.dragOverTargetId, 'tools')

  // Leaving a different target ID does not accidentally clear current target highlight
  drag = leaveDragTarget(drag, 'work')
  assert.equal(drag.dragOverTargetId, 'tools')

  // Leaving current target clears highlight cleanly while drag remains active
  drag = leaveDragTarget(drag, 'tools')
  assert.equal(drag.dragOverTargetId, null)
  assert.equal(drag.dragOverKind, null)
  assert.equal(drag.draggingItemId, 'demo-0')

  // Enter main planet then end drag
  drag = enterDragTarget(drag, 'main', 'main')
  assert.equal(drag.dragOverTargetId, 'main')
  drag = cancelOrEndDrag()
  assert.deepEqual(drag, INITIAL_DRAG_STATE)
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    true,
  )

  // Case B: User had manually paused motion BEFORE drag -> MUST stay paused after drag ends
  drag = startDragItem('demo-1')
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: false,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    false,
  )
  drag = cancelOrEndDrag()
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: false,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    false,
    'must preserve user manual power-saving pause state after drag ends',
  )
})

test('drag-and-drop: blank-area drop, dragend, and Escape cancel NEVER call assignItem(itemId, null) and preserve existing assignment', async () => {
  mock.resetMockWorkspace()
  const assignCalls = []
  const spyAssignItem = async (itemId, targetId) => {
    assignCalls.push({ itemId, targetId })
    return mock.assignItem(itemId, targetId)
  }

  // Pre-assign demo-0 to 'work' so we prove cancel preserves non-null assignment too
  await mock.assignItem('demo-0', 'work')
  const before = await mock.getWorkspace()
  assert.equal(before.items.find(i => i.id === 'demo-0')?.targetId, 'work')
  assert.equal(before.items.find(i => i.id === 'demo-1')?.targetId, null)

  // 1. Blank-area drop (targetId is null or empty) -> ignored, ZERO assignItem calls
  let drag = startDragItem('demo-0')
  drag = enterDragTarget(drag, 'tools', 'satellite')
  const blankOutcome = await executeDropClassify({
    itemId: drag.draggingItemId,
    targetId: null,
    assignItem: spyAssignItem,
  })
  assert.equal(blankOutcome.status, 'ignored')
  drag = cancelOrEndDrag()
  assert.deepEqual(drag, INITIAL_DRAG_STATE)

  // 2. Escape cancel / dragend -> only clears drag state, ZERO assignItem calls
  let dragEsc = startDragItem('demo-1')
  dragEsc = enterDragTarget(dragEsc, 'main', 'main')
  dragEsc = cancelOrEndDrag()
  assert.deepEqual(dragEsc, INITIAL_DRAG_STATE)

  assert.equal(
    assignCalls.length,
    0,
    'cancelling drag (blank drop / dragend / Esc) must NEVER invoke assignItem or assignItem(id, null)',
  )

  const after = await mock.getWorkspace()
  assert.equal(after.items.find(i => i.id === 'demo-0')?.targetId, 'work')
  assert.equal(after.items.find(i => i.id === 'demo-1')?.targetId, null)

  mock.resetMockWorkspace()
})

test('drag-and-drop: persistence failure keeps original state intact without corruption and surfaces error', async () => {
  mock.resetMockWorkspace()
  const snapshots = []
  const errors = []

  const failingAdapter = {
    ...mock,
    async assignItem() {
      const err = new Error('桌面或归类数据读写失败')
      err.code = 'IO_ERROR'
      throw err
    },
  }

  const session = createSession(
    failingAdapter,
    failingAdapter.getWorkspace,
    ws => snapshots.push(ws),
    () => {},
    err => errors.push(err),
  )

  await session.start()
  const before = snapshots.at(-1)
  assert.ok(before)
  const item = before.items.find(i => i.targetId === null)
  assert.ok(item)

  let drag = startDragItem(item.id)
  drag = enterDragTarget(drag, 'main', 'main')

  // Simulate drop handler clearing highlight/drag immediately, then persisting through session queue
  const draggedId = drag.draggingItemId
  drag = cancelOrEndDrag()
  assert.deepEqual(drag, INITIAL_DRAG_STATE)

  await session.update(async () => {
    const outcome = await executeDropClassify({
      itemId: draggedId,
      targetId: 'main',
      assignItem: failingAdapter.assignItem,
    })
    assert.equal(outcome.status, 'failed')
    throw outcome.error
  })

  // Error surfaced, snapshot count unchanged, item still remains in staging bay (targetId === null)
  assert.equal(errors.length, 1)
  assert.equal(errors[0].code, 'IO_ERROR')
  assert.equal(snapshots.length, 1)
  assert.equal(snapshots.at(-1).items.find(i => i.id === item.id)?.targetId, null)

  // Motion resumes cleanly (no stuck pause state)
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
    }),
    true,
  )

  session.stop()
  mock.resetMockWorkspace()
})

test('staging bay four-category filter, auto-organize planning, rollback stack, and theme codec satisfy M2 contract', async () => {
  mock.resetMockWorkspace()
  const ws = await mock.getWorkspace()

  const all = filterStagingItems(ws.items, 'all')
  const apps = filterStagingItems(ws.items, 'app')
  const files = filterStagingItems(ws.items, 'file')
  const folders = filterStagingItems(ws.items, 'folder')
  const others = all.filter(item => resolveItemCategory(item) === 'other')
  assert.equal(apps.length + files.length + folders.length + others.length, all.length)
  assert.ok(apps.length > 0 && files.length > 0 && folders.length > 0 && others.length > 0)

  const main = ws.targets.find(t => t.id === 'main')
  const sats = ws.targets.filter(t => t.role === 'satellite')
  const plan = planAutoOrganize(ws.items, main, sats)
  assert.equal(plan.length, all.length)

  // Rollback stack caps at 3 batches and pops LIFO
  let stack = []
  for (let i = 1; i <= 4; i++) {
    stack = pushRollbackBatch(stack, [{ itemId: `demo-${i}`, prevTargetId: null }])
  }
  assert.equal(stack.length, 3)
  const popped = popRollbackBatch(stack)
  assert.deepEqual(popped.batch, [{ itemId: 'demo-4', prevTargetId: null }])
  assert.equal(popped.rest.length, 2)

  // All 7 planet types and 5x5 satellite theme encodings strictly match backend THEME_RE ^[a-zA-Z0-9_-]{1,32}$
  const themeRegex = /^[a-zA-Z0-9_-]{1,32}$/
  assert.equal(PLANET_VISUAL_TYPES.length, 7)
  assert.equal(SAT_EMBLEM_TYPES.length, 5)
  assert.equal(SAT_PALETTE.length, 5)
  assert.equal(BRIDGE_ORBIT_TRACKS.length, 5)

  for (const pt of PLANET_VISUAL_TYPES) {
    assert.match(pt.id, themeRegex)
    assert.equal(getPlanetVisualType(pt.id).id, pt.id)
  }
  for (const st of SAT_EMBLEM_TYPES) {
    for (const col of SAT_PALETTE) {
      const encoded = encodeSatelliteTheme(st.id, col.id)
      assert.match(encoded, themeRegex)
      assert.deepEqual(decodeSatelliteTheme(encoded), { satType: st.id, color: col.id })
    }
  }

  mock.resetMockWorkspace()
})

test('four-category resolution: .exe/.lnk->.exe -> app, UWP(other) -> all only, extensionless regular files -> file .*, folders -> folder', () => {
  const sampleItems = [
    // Backend-resolved actual targets
    { id: '1', name: 'VSCode.lnk', source: 'user', kind: 'shortcut', iconUrl: null, targetId: null, category: 'app', targetExt: '.exe' },
    { id: '2', name: 'StoreApp.lnk', source: 'user', kind: 'shortcut', iconUrl: null, targetId: null, category: 'other', targetExt: null },
    { id: '2b', name: 'LegacyUwp.lnk', source: 'user', kind: 'shortcut', iconUrl: null, targetId: null, category: 'app', targetExt: null },
    { id: '3', name: '项目链接.lnk', source: 'user', kind: 'shortcut', iconUrl: null, targetId: null, category: 'folder', targetExt: null },
    { id: '4', name: '季度报告.lnk', source: 'user', kind: 'shortcut', iconUrl: null, targetId: null, category: 'file', targetExt: '.pdf' },
    // Extensionless regular files (both with and without backend category)
    { id: '4b', name: 'LICENSE', source: 'user', kind: 'file', iconUrl: null, targetId: null, category: 'file', targetExt: null },
    { id: '4c', name: 'README', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    // Fallback without backend category/targetExt
    { id: '5', name: 'Installer.EXE', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '6', name: '素材文件夹', source: 'user', kind: 'folder', iconUrl: null, targetId: null },
    { id: '7', name: '笔记.TXT', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '8', name: '合同.doc', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '9', name: '说明.docs', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '10', name: '方案.docx', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '11', name: '海报.PNG', source: 'user', kind: 'file', iconUrl: null, targetId: null },
    { id: '12', name: '链接指向程序.lnk', source: 'user', kind: 'shortcut', iconUrl: null, targetId: null, targetExt: '.EXE' },
  ]

  assert.equal(resolveItemCategory(sampleItems[0]), 'app')
  assert.equal(resolveItemCategory(sampleItems[1]), 'other')
  assert.equal(resolveItemCategory(sampleItems[2]), 'other', 'category=app without .exe must demote to other')
  assert.equal(resolveItemCategory(sampleItems[3]), 'folder')
  assert.equal(resolveItemCategory(sampleItems[4]), 'file')
  assert.equal(resolveItemCategory(sampleItems[5]), 'file')
  assert.equal(resolveItemCategory(sampleItems[6]), 'file')
  assert.equal(resolveItemCategory(sampleItems[7]), 'app')
  assert.equal(resolveItemCategory(sampleItems[8]), 'folder')
  assert.equal(resolveItemCategory(sampleItems[14]), 'app')

  assert.equal(resolveItemExtension(sampleItems[4]), '.pdf')
  assert.equal(resolveItemExtension(sampleItems[5]), null)
  assert.equal(resolveItemExtension(sampleItems[6]), null)
  assert.equal(resolveItemExtension(sampleItems[9]), '.txt')
  assert.equal(resolveItemExtension(sampleItems[13]), '.png')
  assert.equal(resolveItemExtension(sampleItems[0]), null)
  assert.equal(resolveItemExtension(sampleItems[1]), null)
  assert.equal(resolveItemExtension(sampleItems[3]), null)

  // Four-category filtering
  const all = filterStagingItems(sampleItems, 'all')
  const apps = filterStagingItems(sampleItems, 'app')
  const folders = filterStagingItems(sampleItems, 'folder')
  const filesAll = filterStagingItems(sampleItems, 'file', ALL_FILE_EXTENSIONS)

  assert.equal(all.length, sampleItems.length)
  // Software strictly includes ONLY .exe / .lnk->.exe (NOT UWP 2 or 2b!)
  assert.deepEqual(apps.map(i => i.id), ['1', '5', '12'])
  assert.ok(!apps.some(i => i.id === '2' || i.id === '2b'), 'UWP must NEVER appear in software tab')
  // Folders strictly includes directories and .lnk->folder
  assert.deepEqual(folders.map(i => i.id), ['3', '6'])
  // Files under .* includes regular files AND extensionless regular files (4b, 4c), NEVER UWP (2, 2b) or .exe or folders
  assert.deepEqual(filesAll.map(i => i.id), ['4', '4b', '4c', '7', '8', '9', '10', '11'])
  assert.ok(!filesAll.some(i => i.id === '2' || i.id === '2b'), 'UWP must NEVER appear in file tab')
  assert.ok(filesAll.some(i => i.id === '4b') && filesAll.some(i => i.id === '4c'), 'extensionless regular files must appear under .*')
  // UWP items appear in all ONLY
  assert.ok(all.some(i => i.id === '2') && all.some(i => i.id === '2b'))

  // Dropdown options include .* + common extensions (.txt/.pdf/.doc/.docs/.docx) + dynamic (.png)
  const options = collectFileExtensionOptions(sampleItems)
  assert.equal(options[0].ext, '.*')
  assert.equal(options[0].count, filesAll.length)
  for (const common of COMMON_FILE_EXTENSIONS) {
    assert.ok(options.some(opt => opt.ext === common), `dropdown must contain ${common}`)
  }
  assert.ok(options.some(opt => opt.ext === '.png' && opt.count === 1))

  // Case-insensitive arbitrary search: TXT, doc, .pdf, png, .*
  assert.deepEqual(filterStagingItems(sampleItems, 'file', 'TXT').map(i => i.id), ['7'])
  assert.deepEqual(filterStagingItems(sampleItems, 'file', 'doc').map(i => i.id), ['8', '9', '10'])
  assert.deepEqual(filterStagingItems(sampleItems, 'file', '.pdf').map(i => i.id), ['4'])
  assert.deepEqual(filterStagingItems(sampleItems, 'file', 'png').map(i => i.id), ['11'])
  assert.deepEqual(filterStagingItems(sampleItems, 'file', '.*').map(i => i.id), filesAll.map(i => i.id))
  assert.deepEqual(
    filterStagingItems(sampleItems, 'file', '.doc', { exactExtension: true }).map(i => i.id),
    ['8'],
  )
  assert.equal(matchesFileExtension('.docx', 'DOC'), true)
  assert.equal(matchesFileExtension('.docx', '.doc', { exact: true }), false)
})

test('native external drop enforces arm(nonce,targetId) -> postMessage("FilesDropped",files) -> commit(nonce,targetId), strict abort on errors, and ignores blank/Esc/staging', async () => {
  mock.resetMockWorkspace()

  // Transfer type discrimination: internal MIME vs external Files
  assert.equal(
    isExternalFileTransfer({ types: [INTERNAL_DRAG_MIME, 'text/plain'], files: [] }),
    false,
  )
  assert.equal(
    isInternalItemTransfer({ types: [INTERNAL_DRAG_MIME, 'text/plain'], files: [] }, null),
    true,
  )
  assert.equal(
    isExternalFileTransfer({ types: ['Files'], files: [{ name: 'notes.pdf' }] }),
    true,
  )
  assert.equal(
    isInternalItemTransfer({ types: ['Files'], files: [{ name: 'notes.pdf' }] }, null),
    false,
  )

  // Freeze -> highlight -> leave -> cancel restores prior motion preference
  let drag = startExternalDrag(2)
  assert.equal(drag.externalDragActive, true)
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
      externalDragActive: drag.externalDragActive,
    }),
    false,
    'external OS drag must freeze orbits immediately',
  )

  drag = enterDragTarget(drag, 'work', 'satellite')
  assert.equal(drag.dragOverTargetId, 'work')
  assert.equal(drag.dragOverKind, 'satellite')

  drag = leaveDragTarget(drag, 'work')
  assert.equal(drag.dragOverTargetId, null)

  drag = cancelOrEndDrag()
  assert.deepEqual(drag, INITIAL_DRAG_STATE)
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: true,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
      externalDragActive: drag.externalDragActive,
    }),
    true,
  )
  assert.equal(
    isOrbitMotionActive({
      userMotionEnabled: false,
      windowVisible: true,
      draggingItemId: drag.draggingItemId,
      externalDragActive: drag.externalDragActive,
    }),
    false,
    'cancelling external drag must preserve manual pause state',
  )

  // 1. Blank area, null target, and StagingBay MUST NEVER call arm, postMessage, or commit
  const forbiddenCalls = []
  const spyArm = (n, t) => forbiddenCalls.push(['arm', n, t])
  const spyPost = (m, f) => forbiddenCalls.push(['post', m, f])
  const spyCommit = async (n, t) => {
    forbiddenCalls.push(['commit', n, t])
    return mock.getWorkspace()
  }

  const blankRes = await executeExternalDrop({
    targetId: null,
    targetKind: null,
    files: [{ name: 'report.pdf' }],
    armExternalDrop: spyArm,
    postMessageWithAdditionalObjects: spyPost,
    commitExternalDrop: spyCommit,
  })
  assert.equal(blankRes.status, 'ignored')
  assert.equal(blankRes.reason, 'non-planet-target')

  const stagingRes = await executeExternalDrop({
    targetId: '__staging__',
    targetKind: 'staging',
    files: [{ name: 'report.pdf' }],
    armExternalDrop: spyArm,
    postMessageWithAdditionalObjects: spyPost,
    commitExternalDrop: spyCommit,
  })
  assert.equal(stagingRes.status, 'ignored')
  assert.equal(stagingRes.reason, 'non-planet-target')
  assert.equal(forbiddenCalls.length, 0, 'blank/Esc/staging must invoke ZERO external drop bridge calls')

  // 2. Preview/mock without postMessageWithAdditionalObjects returns preview-unsupported cleanly
  const previewRes = await executeExternalDrop({
    targetId: 'work',
    targetKind: 'satellite',
    files: [{ name: 'report.pdf' }],
    armExternalDrop: spyArm,
    postMessageWithAdditionalObjects: null,
    commitExternalDrop: spyCommit,
  })
  assert.equal(previewRes.status, 'ignored')
  assert.equal(previewRes.reason, 'preview-unsupported')
  assert.equal(forbiddenCalls.length, 0)

  // 3. Valid main/satellite drop executes strictly: arm(nonce, targetId) -> post('FilesDropped', files) -> commit(nonce, targetId)
  const sequence = []
  const dropFiles = [{ name: '外部合同.pdf' }, { name: '外部素材目录' }]
  const wsSnapshot = await mock.getWorkspace()
  const okRes = await executeExternalDrop({
    targetId: 'work',
    targetKind: 'satellite',
    files: dropFiles,
    armExternalDrop: (nonce, tid) => sequence.push({ step: 'arm', nonce, tid }),
    postMessageWithAdditionalObjects: (msg, objs) => sequence.push({ step: 'post', msg, objs }),
    commitExternalDrop: async (nonce, tid) => {
      sequence.push({ step: 'commit', nonce, tid })
      return wsSnapshot
    },
  })
  assert.equal(okRes.status, 'imported')
  assert.equal(sequence.length, 3)
  assert.equal(sequence[0].step, 'arm')
  assert.equal(sequence[1].step, 'post')
  assert.equal(sequence[1].msg, WEBVIEW2_FILES_DROPPED_MESSAGE)
  assert.deepEqual(sequence[1].objs, dropFiles)
  assert.equal(sequence[2].step, 'commit')
  assert.equal(sequence[0].tid, 'work')
  assert.equal(sequence[2].tid, 'work')
  assert.equal(sequence[0].nonce, sequence[2].nonce)
  assert.equal(sequence[0].nonce, okRes.nonce)
  assert.ok(okRes.nonce.length > 0)

  // 4. arm failure MUST abort immediately without calling postMessage or commit
  const armAbortSeq = []
  const armFail = await executeExternalDrop({
    targetId: 'main',
    targetKind: 'main',
    files: dropFiles,
    armExternalDrop: () => {
      armAbortSeq.push('arm')
      const err = new Error('NOT_READY')
      err.code = 'NOT_READY'
      throw err
    },
    postMessageWithAdditionalObjects: () => armAbortSeq.push('post'),
    commitExternalDrop: async () => {
      armAbortSeq.push('commit')
      return wsSnapshot
    },
  })
  assert.equal(armFail.status, 'failed')
  assert.equal(armFail.stage, 'arm')
  assert.deepEqual(armAbortSeq, ['arm'])

  // 5. postMessage failure MUST abort immediately without calling commit
  const postAbortSeq = []
  const postFail = await executeExternalDrop({
    targetId: 'main',
    targetKind: 'main',
    files: dropFiles,
    armExternalDrop: () => postAbortSeq.push('arm'),
    postMessageWithAdditionalObjects: () => {
      postAbortSeq.push('post')
      throw new Error('WebView2 post failed')
    },
    commitExternalDrop: async () => {
      postAbortSeq.push('commit')
      return wsSnapshot
    },
  })
  assert.equal(postFail.status, 'failed')
  assert.equal(postFail.stage, 'post')
  assert.deepEqual(postAbortSeq, ['arm', 'post'])

  // 6. commit failure surfaces backend error code cleanly
  const commitFail = await executeExternalDrop({
    targetId: 'work',
    targetKind: 'satellite',
    files: dropFiles,
    armExternalDrop: () => {},
    postMessageWithAdditionalObjects: () => {},
    commitExternalDrop: async () => {
      const err = new Error('所选项目不受支持')
      err.code = 'UNSUPPORTED_FILE'
      throw err
    },
  })
  assert.equal(commitFail.status, 'failed')
  assert.equal(commitFail.stage, 'commit')
  assert.equal(commitFail.error.code, 'UNSUPPORTED_FILE')

  mock.resetMockWorkspace()
})

test('UI simplification, B2/B3/B4 direct drag, missing .lnk branching, and frozen bridge whitelist contracts', () => {
  const mainSrc = readFileSync(new URL('./main.tsx', import.meta.url), 'utf8')
  const stagingSrc = readFileSync(new URL('./StagingBay.tsx', import.meta.url), 'utf8')
  const drawerSrc = readFileSync(new URL('./OrbitDrawer.tsx', import.meta.url), 'utf8')
  const cssSrc = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
  const commandsSrc = readFileSync(new URL('./native/commands.ts', import.meta.url), 'utf8')
  const typesSrc = readFileSync(new URL('./native/types.ts', import.meta.url), 'utf8')

  // UI simplification: no top-left purple planet brand header, no StagingBay bottom external button
  assert.doesNotMatch(mainSrc, /rail-brand-header/)
  assert.match(mainSrc, /id="btnNewPlanet"/)
  assert.match(mainSrc, /id="btnAddExternalRail"/)
  assert.doesNotMatch(stagingSrc, /btnAddExternalFooter/)
  assert.doesNotMatch(stagingSrc, /拖入非桌面文件/)

  // B2 CSS: draggable element & icon pointer-events none
  assert.match(cssSrc, /\[draggable="true"\]\s*\{[^}]*-webkit-user-drag:\s*element/)
  assert.match(cssSrc, /\.staging-item-icon,\s*\n\s*\.staging-item-icon \*,\s*\n\s*\.drawer-item-icon,\s*\n\s*\.drawer-item-icon \*\s*\{[^}]*pointer-events:\s*none/)
  assert.match(cssSrc, /\.orbit-drawer\.is-drag-passthrough\s*\*/)

  // B3 Components: OrbitDrawer draggable + passthrough + click guard; StagingBay internal unbind drop; left rail drop
  assert.match(stagingSrc, /draggable=\{true\}/)
  assert.match(stagingSrc, /data-drop-target="staging"/)
  assert.match(drawerSrc, /draggable=\{true\}/)
  assert.match(drawerSrc, /is-drag-passthrough/)
  assert.match(drawerSrc, /suppressClickUntilRef/)
  assert.match(mainSrc, /data-drop-target="main-rail"/)

  // B4 Timing: ref records draggingItemId synchronously, defers React state update to requestAnimationFrame
  assert.match(mainSrc, /let draggingItemIdRef: string \| null = null/)
  assert.match(mainSrc, /dragStartRafId = requestAnimationFrame/)

  // Missing .lnk branching (external vs desktop shortcut)
  assert.match(stagingSrc, /外部引用失联/)
  assert.match(stagingSrc, /快捷方式目标已失联/)
  assert.match(drawerSrc, /外部引用失联/)
  assert.match(drawerSrc, /快捷方式目标已失联/)

  // Frozen 2-arg bridge contract (zero leftover single-arg commit_external_drop or external-drop-result)
  assert.match(typesSrc, /arm_external_drop:\s*\(nonce:\s*string,\s*targetId:\s*string\)/)
  assert.match(typesSrc, /commit_external_drop:\s*\(nonce:\s*string,\s*targetId:\s*string\)/)
  assert.match(commandsSrc, /export function armExternalDrop\(nonce: string, targetId: string\)/)
  assert.match(commandsSrc, /export async function commitExternalDrop\(nonce: string, targetId: string\)/)
  assert.doesNotMatch(typesSrc, /external-drop-result/)
  assert.doesNotMatch(mainSrc, /external-drop-result/)
})

test('native bridge validator & mock contracts accept category=other/targetExt and enforce 2-arg (nonce, targetId) drop API', async () => {
  const validatorsSrc = readFileSync(new URL('./native/validators.ts', import.meta.url), 'utf8')
  const commandsSrc = readFileSync(new URL('./native/commands.ts', import.meta.url), 'utf8')
  const typesSrc = readFileSync(new URL('./native/types.ts', import.meta.url), 'utf8')
  const indexSrc = readFileSync(new URL('./native/index.ts', import.meta.url), 'utf8')

  // Validator supports category ('app' | 'file' | 'folder' | 'other') and targetExt (string | null)
  assert.match(validatorsSrc, /'other'/)
  assert.match(validatorsSrc, /value\.category !== undefined/)
  assert.match(validatorsSrc, /value\.targetExt !== undefined/)

  // Bridge exports both armExternalDrop and commitExternalDrop with zero legacy single-arg leftovers
  assert.match(indexSrc, /armExternalDrop/)
  assert.match(indexSrc, /commitExternalDrop/)
  assert.match(typesSrc, /ARM_EXTERNAL_DROP:\s*'arm_external_drop'/)
  assert.match(typesSrc, /COMMIT_EXTERNAL_DROP:\s*'commit_external_drop'/)
  assert.match(commandsSrc, /arm_external_drop/)
  assert.match(commandsSrc, /invokePyWebviewMethod\(command,\s*nonce,\s*targetId\)/)

  // Mock provides safe no-op armExternalDrop and non-mutating preview error for commitExternalDrop
  mock.resetMockWorkspace()
  const before = await mock.getWorkspace()
  assert.doesNotThrow(() => mock.armExternalDrop('nonce-1', 'work'))
  await assert.rejects(
    () => mock.commitExternalDrop('nonce-1', 'work'),
    err => err && err.code === 'UNSUPPORTED_FILE',
  )
  const after = await mock.getWorkspace()
  assert.equal(after.items.length, before.items.length)
})

test('QA c40aaa8 regression: resolveCompatibleDropEffect ensures main & satellite parity across copy/link/copyLink/all/uninitialized/none', async () => {
  // Exact WebView2 DragOperationsMask compatibility matrix
  assert.equal(resolveCompatibleDropEffect('copy', 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect('link', 'external'), 'link')
  assert.equal(resolveCompatibleDropEffect('copyLink', 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect('copyMove', 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect('linkMove', 'external'), 'link')
  assert.equal(resolveCompatibleDropEffect('move', 'external'), 'move')
  assert.equal(resolveCompatibleDropEffect('all', 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect('uninitialized', 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect('', 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect(undefined, 'external'), 'copy')
  assert.equal(resolveCompatibleDropEffect('none', 'external'), 'none')

  assert.equal(resolveCompatibleDropEffect('move', 'internal'), 'move')
  assert.equal(resolveCompatibleDropEffect('copy', 'internal'), 'copy')
  assert.equal(resolveCompatibleDropEffect('link', 'internal'), 'link')
  assert.equal(resolveCompatibleDropEffect('copyLink', 'internal'), 'copy')
  assert.equal(resolveCompatibleDropEffect('all', 'internal'), 'move')
  assert.equal(resolveCompatibleDropEffect('uninitialized', 'internal'), 'move')
  assert.equal(resolveCompatibleDropEffect('none', 'internal'), 'none')

  // Verify OrbitStage.tsx never hardcodes incompatible dropEffect='link' on satellites
  // and style.css routes icon/label hit-tests cleanly to drop-target root
  const orbitStageSrc = readFileSync(new URL('./OrbitStage.tsx', import.meta.url), 'utf8')
  const cssSrc = readFileSync(new URL('./style.css', import.meta.url), 'utf8')
  assert.doesNotMatch(orbitStageSrc, /dropEffect\s*=\s*mode\s*===\s*'external'\s*\?\s*'link'/)
  assert.equal(
    (orbitStageSrc.match(/resolveCompatibleDropEffect\(/g) ?? []).length,
    4,
    'OrbitStage must use resolveCompatibleDropEffect for both dragEnter and dragOver on main & satellite',
  )
  assert.match(cssSrc, /\.singularity-stage \*,\s*\n\s*\.satellite-orb \*,\s*\n\s*\.rail-item \*\s*\{[^}]*pointer-events:\s*none/)

  // Same 6-batch QA sample matrix (ext & user: single, multi, folder) on BOTH main and satellite
  // under copy-only (mask=1), link-only, copyLink, all (mask=7), uninitialized, and none
  const sixBatches = [
    [{ name: 'ext-sample.txt' }],
    [{ name: 'ext-sample.txt' }, { name: 'ext-extra.pdf' }],
    [{ name: 'ext-folder' }],
    [{ name: 'user-sample.txt' }],
    [{ name: 'user-sample.txt' }, { name: 'user-a.PDF' }],
    [{ name: 'user-folder' }],
  ]
  const wsSnapshot = await mock.getWorkspace()

  for (const [targetId, targetKind] of [
    ['main', 'main'],
    ['work', 'satellite'],
  ]) {
    for (const effectAllowed of ['copy', 'link', 'copyLink', 'all', 'uninitialized']) {
      let accepted = 0
      for (const batch of sixBatches) {
        const dropEffect = resolveCompatibleDropEffect(effectAllowed, 'external')
        assert.notEqual(dropEffect, 'none')
        // Verify WebView2 compatibility: requested dropEffect must be allowed by effectAllowed
        const allowedLower = effectAllowed.toLowerCase()
        if (allowedLower !== 'all' && allowedLower !== 'uninitialized') {
          assert.ok(
            allowedLower.includes(dropEffect),
            `dropEffect=${dropEffect} must be allowed by effectAllowed=${effectAllowed} on ${targetKind}`,
          )
        }
        const res = await executeExternalDrop({
          targetId,
          targetKind,
          files: batch,
          armExternalDrop: () => {},
          postMessageWithAdditionalObjects: () => {},
          commitExternalDrop: async () => wsSnapshot,
        })
        assert.equal(res.status, 'imported')
        accepted++
      }
      assert.equal(accepted, 6, `${targetKind} must pass 6/6 under effectAllowed=${effectAllowed}`)
    }
    assert.equal(resolveCompatibleDropEffect('none', 'external'), 'none')
  }
})

test('QA c40aaa8 regression: every drop generates a unique nonce, never reuses succeeded/failed nonces, and recovers cleanly for drop C after failed B', async () => {
  const nonceRe = /^[A-Za-z0-9_-]{8,128}$/
  const issued = new Set()
  for (let i = 0; i < 200; i++) {
    const n = createExternalDropNonce()
    assert.match(n, nonceRe, `nonce ${n} must match backend NONCE_RE`)
    assert.ok(!issued.has(n), `nonce ${n} must never repeat`)
    issued.add(n)
  }

  mock.resetMockWorkspace()
  const wsA = await mock.getWorkspace()
  const wsC = await mock.getWorkspace()
  const seenNonces = []
  let commitAttempt = 0

  // Drop A: succeeds on main
  const resA = await executeExternalDrop({
    targetId: 'main',
    targetKind: 'main',
    files: [{ name: 'a.txt' }],
    armExternalDrop: n => seenNonces.push(['armA', n]),
    postMessageWithAdditionalObjects: () => {},
    commitExternalDrop: async n => {
      seenNonces.push(['commitA', n])
      commitAttempt++
      return wsA
    },
  })
  assert.equal(resA.status, 'imported')

  // Drop B: fails on work (simulating backend 3s isolation / UNSUPPORTED_FILE error)
  const resB = await executeExternalDrop({
    targetId: 'work',
    targetKind: 'satellite',
    files: [{ name: 'b-bad.lnk' }],
    armExternalDrop: n => seenNonces.push(['armB', n]),
    postMessageWithAdditionalObjects: () => {},
    commitExternalDrop: async n => {
      seenNonces.push(['commitB', n])
      commitAttempt++
      const err = new Error('所选项目不受支持')
      err.code = 'UNSUPPORTED_FILE'
      throw err
    },
  })
  assert.equal(resB.status, 'failed')
  assert.equal(resB.stage, 'commit')
  assert.notEqual(resB.nonce, resA.nonce, 'failed drop B must use a fresh nonce distinct from A')

  // Drop C: subsequent normal drop on work succeeds with a brand-new nonce (not A, not B)
  const resC = await executeExternalDrop({
    targetId: 'work',
    targetKind: 'satellite',
    files: [{ name: 'c-good.pdf' }],
    armExternalDrop: n => seenNonces.push(['armC', n]),
    postMessageWithAdditionalObjects: () => {},
    commitExternalDrop: async n => {
      seenNonces.push(['commitC', n])
      commitAttempt++
      return wsC
    },
  })
  assert.equal(resC.status, 'imported')
  assert.notEqual(resC.nonce, resA.nonce, 'drop C must not reuse succeeded nonce A')
  assert.notEqual(resC.nonce, resB.nonce, 'drop C must not reuse failed nonce B')
  assert.equal(commitAttempt, 3)
  assert.equal(seenNonces[0][1], seenNonces[1][1])
  assert.equal(seenNonces[2][1], seenNonces[3][1])
  assert.equal(seenNonces[4][1], seenNonces[5][1])
})
