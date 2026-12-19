import assert from 'node:assert/strict'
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
  cancelOrEndDrag,
  enterDragTarget,
  executeDropClassify,
  filterStagingItems,
  INITIAL_DRAG_STATE,
  isOrbitMotionActive,
  leaveDragTarget,
  planAutoOrganize,
  popRollbackBatch,
  pushRollbackBatch,
  startDragItem,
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

test('staging bay filter, auto-organize planning, rollback stack, and theme codec satisfy M2 contract', async () => {
  mock.resetMockWorkspace()
  const ws = await mock.getWorkspace()

  const all = filterStagingItems(ws.items, 'all')
  const apps = filterStagingItems(ws.items, 'app')
  const files = filterStagingItems(ws.items, 'file')
  assert.equal(apps.length + files.length, all.length)
  assert.ok(apps.length > 0 && files.length > 0)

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
