import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import {
  canBatchUnassign,
  clearBatchSelection,
  decodeBatchDragPayload,
  EMPTY_BATCH_SELECTION,
  encodeBatchDragPayload,
  executeBatchAssign,
  formatBatchAssignToast,
  getScopedSelectedIds,
  handleItemSelectionClick,
  reconcileSelection,
  reconcileSelectionAgainstWorkspace,
  resolveDragItemIds,
  selectAllInScope,
  selectRangeToItem,
  simulateLocalBatchAssign,
  toggleItemSelection,
} from './batchSelection.ts'
import { filterStagingItems, startDragItem } from './dragClassify.ts'
import { resolveEscapeAction } from './hotkey.ts'
import * as mock from './mock.ts'
import { sortItemsByUsage } from './usageStats.ts'
import { computeVirtualWindow } from './virtualList.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))

async function loadTsModule(relPath) {
  const result = await esbuild.build({
    entryPoints: [path.join(__dirname, relPath)],
    bundle: true,
    write: false,
    format: 'esm',
    platform: 'neutral',
  })
  const code = result.outputFiles[0].text
  const encoded = Buffer.from(code, 'utf8').toString('base64')
  return import(`data:text/javascript;base64,${encoded}`)
}

const { assignItemsBatch } = await loadTsModule('native/commands.ts')
const {
  assertValidAssignItemsBatchPayload,
  validateAssignItemsBatchResult,
} = await loadTsModule('native/validators.ts')

function withMockPyWebview(api, fn) {
  const prevWindow = globalThis.window
  const listeners = new Map()
  globalThis.window = {
    pywebview: { api },
    addEventListener(type, cb) {
      listeners.set(type, cb)
    },
    removeEventListener(type) {
      listeners.delete(type)
    },
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      if (prevWindow === undefined) {
        delete globalThis.window
      } else {
        globalThis.window = prevWindow
      }
    })
}

function makeItem(id, name, extra = {}) {
  return {
    id,
    name,
    source: 'user',
    kind: 'file',
    iconUrl: null,
    targetId: null,
    category: 'file',
    targetExt: '.txt',
    ...extra,
  }
}

function makeWorkspace(items) {
  return {
    schemaVersion: 2,
    targets: [
      { id: 'main', name: '主星球', role: 'main', parentId: null, order: 0 },
      { id: 'work', name: '办公', role: 'satellite', parentId: 'main', order: 0 },
      { id: 'tools', name: '工具', role: 'satellite', parentId: 'main', order: 1 },
    ],
    items,
  }
}

test('Ctrl/Meta/checkbox toggle selection & normal click non-interference', () => {
  const visible = ['i1', 'i2', 'i3', 'i4']

  // Plain click without modifiers must not hijack normal click / double-click / context menu
  const plain = handleItemSelectionClick(EMPTY_BATCH_SELECTION, 'staging', 'i2', visible, {})
  assert.equal(plain.handled, false)
  assert.deepEqual(plain.nextState.selectedIds, [])

  // Ctrl+Click toggles individual items on/off and tracks anchor
  let sel = handleItemSelectionClick(EMPTY_BATCH_SELECTION, 'staging', 'i2', visible, {
    ctrlKey: true,
  }).nextState
  assert.equal(sel.scope, 'staging')
  assert.deepEqual(sel.selectedIds, ['i2'])
  assert.equal(sel.anchorId, 'i2')

  sel = handleItemSelectionClick(sel, 'staging', 'i4', visible, { metaKey: true }).nextState
  assert.deepEqual(sel.selectedIds, ['i2', 'i4'])
  assert.equal(sel.anchorId, 'i4')

  // Checkbox / multi-select toggleMode works identically
  sel = handleItemSelectionClick(sel, 'staging', 'i1', visible, { toggleMode: true }).nextState
  assert.deepEqual(sel.selectedIds, ['i1', 'i2', 'i4'])
  assert.equal(sel.anchorId, 'i1')

  // Toggling an already selected item removes it
  sel = toggleItemSelection(sel, 'staging', 'i2', visible)
  assert.deepEqual(sel.selectedIds, ['i1', 'i4'])

  // Deselecting remaining items returns clean empty state
  sel = toggleItemSelection(sel, 'staging', 'i1', visible)
  sel = toggleItemSelection(sel, 'staging', 'i4', visible)
  assert.equal(sel.scope, null)
  assert.deepEqual(sel.selectedIds, [])
  assert.equal(sel.anchorId, null)

  // Selecting in drawer cleanly replaces staging scope (no dual-scope ambiguity)
  const stagingSel = toggleItemSelection(EMPTY_BATCH_SELECTION, 'staging', 'i1', visible)
  const drawerSel = toggleItemSelection(stagingSel, 'drawer', 'd1', ['d1', 'd2'])
  assert.equal(drawerSel.scope, 'drawer')
  assert.deepEqual(getScopedSelectedIds(drawerSel, 'staging'), [])
  assert.deepEqual(getScopedSelectedIds(drawerSel, 'drawer'), ['d1'])
})

test('Shift+Click range selection follows actual rendered order across filters and default/most_used/recent sorts', () => {
  const items = [
    makeItem('a', 'Alpha.pdf', { targetExt: '.pdf' }),
    makeItem('b', 'Beta.txt', { targetExt: '.txt' }),
    makeItem('c', 'Gamma.pdf', { targetExt: '.pdf' }),
    makeItem('d', 'Delta.pdf', { targetExt: '.pdf' }),
    makeItem('e', 'App.exe', { kind: 'shortcut', category: 'app', targetExt: '.exe' }),
  ]
  const stats = {
    // most_used order among PDFs: d (8), a (4), c (1)
    // recent order among PDFs: c (3000), d (2000), a (1000)
    a: { launch_count: 4, last_opened_at: 1000 },
    c: { launch_count: 1, last_opened_at: 3000 },
    d: { launch_count: 8, last_opened_at: 2000 },
  }

  // 1. Filtered to .pdf + default order: [a, c, d]
  const pdfDefaultIds = sortItemsByUsage(
    filterStagingItems(items, 'file', '.pdf', { exactExtension: true }),
    'default',
    stats,
  ).map(i => i.id)
  assert.deepEqual(pdfDefaultIds, ['a', 'c', 'd'])

  let sel = toggleItemSelection(EMPTY_BATCH_SELECTION, 'staging', 'a', pdfDefaultIds)
  sel = selectRangeToItem(sel, 'staging', 'd', pdfDefaultIds)
  assert.deepEqual(sel.selectedIds, ['a', 'c', 'd'])

  // 2. Same .pdf filter + most_used sort order: [d, a, c]
  const pdfMostUsedIds = sortItemsByUsage(
    filterStagingItems(items, 'file', '.pdf', { exactExtension: true }),
    'most_used',
    stats,
  ).map(i => i.id)
  assert.deepEqual(pdfMostUsedIds, ['d', 'a', 'c'])

  // Anchor at 'd', Shift+Click 'a' selects [d, a] (NOT 'c', because rendered order is [d, a, c]!)
  sel = toggleItemSelection(EMPTY_BATCH_SELECTION, 'staging', 'd', pdfMostUsedIds)
  sel = handleItemSelectionClick(sel, 'staging', 'a', pdfMostUsedIds, { shiftKey: true }).nextState
  assert.deepEqual(sel.selectedIds, ['d', 'a'])
  assert.equal(sel.anchorId, 'd')

  // 3. Same .pdf filter + recent sort order: [c, d, a]
  const pdfRecentIds = sortItemsByUsage(
    filterStagingItems(items, 'file', '.pdf', { exactExtension: true }),
    'recent',
    stats,
  ).map(i => i.id)
  assert.deepEqual(pdfRecentIds, ['c', 'd', 'a'])

  // Anchor at 'a' (index 2), backward Shift+Click to 'c' (index 0) selects [c, d, a]
  sel = toggleItemSelection(EMPTY_BATCH_SELECTION, 'staging', 'a', pdfRecentIds)
  sel = selectRangeToItem(sel, 'staging', 'c', pdfRecentIds)
  assert.deepEqual(sel.selectedIds, ['c', 'd', 'a'])
  // Subsequent Shift+Click to 'd' narrows range around fixed anchor 'a' -> [d, a]
  sel = selectRangeToItem(sel, 'staging', 'd', pdfRecentIds)
  assert.deepEqual(sel.selectedIds, ['d', 'a'])

  // 4. Ctrl+Shift+Click performs additive range union
  const allOrder = ['a', 'b', 'c', 'd', 'e']
  sel = toggleItemSelection(EMPTY_BATCH_SELECTION, 'staging', 'a', allOrder)
  sel = toggleItemSelection(sel, 'staging', 'd', allOrder)
  sel = handleItemSelectionClick(sel, 'staging', 'e', allOrder, {
    ctrlKey: true,
    shiftKey: true,
  }).nextState
  assert.deepEqual(sel.selectedIds, ['a', 'd', 'e'])
})

test('selectAllInScope and dirty/stale ID cleanup on filter change, item move, or drawer close', () => {
  const initialIds = ['i1', 'i2', 'i3', 'i4']
  const allSel = selectAllInScope('staging', initialIds)
  assert.equal(allSel.scope, 'staging')
  assert.deepEqual(allSel.selectedIds, ['i1', 'i2', 'i3', 'i4'])

  // Unchanged visible list keeps exact same reference (prevents spurious React re-renders)
  assert.strictEqual(reconcileSelection(allSel, 'staging', initialIds), allSel)

  // Filter shrinks visible items to ['i2', 'i4'] -> stale i1/i3 pruned automatically
  const filteredSel = reconcileSelection(allSel, 'staging', ['i2', 'i4'])
  assert.deepEqual(filteredSel.selectedIds, ['i2', 'i4'])
  assert.equal(filteredSel.anchorId, 'i4')

  // All selected items moved away -> cleanly resets to empty
  const emptyAfterMove = reconcileSelection(filteredSel, 'staging', ['i5'])
  assert.equal(emptyAfterMove.scope, null)
  assert.deepEqual(emptyAfterMove.selectedIds, [])

  // Workspace reconciliation prunes moved items and clears drawer selection on drawer close
  const wsItems = [
    makeItem('i1', 'One.txt', { targetId: null }),
    makeItem('i2', 'Two.txt', { targetId: 'work' }),
    makeItem('i3', 'Three.txt', { targetId: 'work' }),
  ]
  const stagedDirty = { scope: 'staging', selectedIds: ['i1', 'i2'], anchorId: 'i2' }
  const stagedClean = reconcileSelectionAgainstWorkspace(stagedDirty, wsItems, 'work')
  assert.deepEqual(stagedClean.selectedIds, ['i1'])
  assert.equal(stagedClean.anchorId, 'i1')

  const drawerSel = { scope: 'drawer', selectedIds: ['i2', 'i3'], anchorId: 'i3' }
  const drawerStillOpen = reconcileSelectionAgainstWorkspace(drawerSel, wsItems, 'work')
  assert.strictEqual(drawerStillOpen, drawerSel)
  const drawerClosed = reconcileSelectionAgainstWorkspace(drawerSel, wsItems, null)
  assert.deepEqual(drawerClosed, clearBatchSelection())
})

test('batch drag set resolution preserves single-item drag compatibility and batch payload codec', () => {
  const multiSel = { scope: 'staging', selectedIds: ['i1', 'i2', 'i3'], anchorId: 'i3' }

  // Dragging a selected item when >1 selected -> moves the entire selected batch
  assert.deepEqual(resolveDragItemIds('i2', multiSel, 'staging'), ['i1', 'i2', 'i3'])

  // Dragging an UNSELECTED item when >1 selected -> single-item drag only!
  assert.deepEqual(resolveDragItemIds('i9', multiSel, 'staging'), ['i9'])

  // Dragging when only 1 item is selected -> single-item drag only!
  const singleSel = { scope: 'staging', selectedIds: ['i1'], anchorId: 'i1' }
  assert.deepEqual(resolveDragItemIds('i1', singleSel, 'staging'), ['i1'])

  // Dragging in a different scope -> single-item drag only!
  assert.deepEqual(resolveDragItemIds('i2', multiSel, 'drawer'), ['i2'])

  // startDragItem populates draggingItemIds while keeping draggingItemId backward-compatible
  const dragBatch = startDragItem('i2', ['i1', 'i2', 'i3'])
  assert.equal(dragBatch.draggingItemId, 'i2')
  assert.deepEqual(dragBatch.draggingItemIds, ['i1', 'i2', 'i3'])

  const dragSingle = startDragItem('i9')
  assert.equal(dragSingle.draggingItemId, 'i9')
  assert.deepEqual(dragSingle.draggingItemIds, ['i9'])

  // Codec round-trip & malformed input safety
  const encoded = encodeBatchDragPayload(['i1', ' i2 ', 'i1', ''])
  assert.deepEqual(decodeBatchDragPayload(encoded), ['i1', 'i2'])
  assert.deepEqual(decodeBatchDragPayload('not-json'), [])
  assert.deepEqual(decodeBatchDragPayload(null), [])
})

test('native contract & validators unwrap assign_items_batch envelopes with single bridge call', async () => {
  assert.deepEqual(
    assertValidAssignItemsBatchPayload({ item_ids: [' a ', 'b'], target_id: ' work ' }, 'assign_items_batch'),
    { item_ids: ['a', 'b'], target_id: 'work' },
  )
  assert.deepEqual(
    assertValidAssignItemsBatchPayload({ item_ids: ['a'], target_id: null }, 'assign_items_batch'),
    { item_ids: ['a'], target_id: null },
  )

  for (const bad of [
    null,
    {},
    { item_ids: [], target_id: 'work' },
    { item_ids: ['a', 'a'], target_id: 'work' },
    { item_ids: ['a'] },
    { item_ids: ['a'], target_id: '' },
    { item_ids: ['a'], target_id: 'work', extra: 1 },
  ]) {
    assert.throws(
      () => assertValidAssignItemsBatchPayload(bad, 'assign_items_batch'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  const sampleWs = makeWorkspace([
    makeItem('a', 'Alpha.txt', { targetId: 'work' }),
    makeItem('b', 'Beta.txt', { targetId: 'work' }),
  ])
  const validated = validateAssignItemsBatchResult(
    {
      target_id: 'work',
      updated_ids: ['a', 'b'],
      updated_count: 2,
      skipped_ids: [],
      snapshot: sampleWs,
    },
    'assign_items_batch',
  )
  assert.equal(validated.updated_count, 2)
  assert.equal(validated.snapshot.items.length, 2)

  // End-to-end envelope unwrapping via window.pywebview.api.assign_items_batch
  const calls = []
  await withMockPyWebview(
    {
      assign_items_batch: async payload => {
        calls.push(payload)
        if (payload.target_id === 'missing-target') {
          return {
            ok: false,
            error: { code: 'TARGET_NOT_FOUND', message: '目标星球不存在' },
          }
        }
        return {
          ok: true,
          data: {
            target_id: payload.target_id,
            updated_ids: payload.item_ids,
            updated_count: payload.item_ids.length,
            skipped_ids: [],
            snapshot: sampleWs,
          },
        }
      },
    },
    async () => {
      const okRes = await assignItemsBatch({ item_ids: ['a', 'b'], target_id: 'work' })
      assert.equal(okRes.updated_count, 2)
      assert.equal(okRes.target_id, 'work')

      await assert.rejects(
        () => assignItemsBatch({ item_ids: ['a'], target_id: 'missing-target' }),
        err => err.code === 'TARGET_NOT_FOUND',
      )
    },
  )
  assert.equal(calls.length, 2)
})

test('executeBatchAssign: single-call assign/unassign, failure preserves state, toast formatting, and no-bridge fallback', async () => {
  const initialWs = makeWorkspace([
    makeItem('i1', 'One.txt', { targetId: null }),
    makeItem('i2', 'Two.txt', { targetId: null }),
    makeItem('i3', 'Three.txt', { targetId: null }),
    makeItem('i4', 'Four.txt', { targetId: null }),
    makeItem('d1', 'Doc1.pdf', { targetId: 'work' }),
    makeItem('d2', 'Doc2.pdf', { targetId: 'work' }),
  ])

  // canBatchUnassign eligibility
  assert.equal(canBatchUnassign(['i1', 'i2'], initialWs.items, 'staging'), false)
  assert.equal(canBatchUnassign(['d1', 'd2'], initialWs.items, 'drawer'), true)
  assert.equal(canBatchUnassign(['i1', 'd1'], initialWs.items, 'staging'), true)

  // 1. Single bridge call assigns 4 items to 'work'
  let bridgeCalls = 0
  const assignOutcome = await executeBatchAssign({
    itemIds: ['i1', 'i2', 'i3', 'i4'],
    targetId: 'work',
    workspace: initialWs,
    assignItemsBatch: async payload => {
      bridgeCalls++
      return simulateLocalBatchAssign(initialWs, payload)
    },
  })
  assert.equal(bridgeCalls, 1, 'batch assign must invoke bridge exactly once')
  assert.equal(assignOutcome.ok, true)
  assert.equal(assignOutcome.simulated, false)
  assert.equal(assignOutcome.result.updated_count, 4)
  assert.equal(
    formatBatchAssignToast(assignOutcome.result, '办公').text,
    '已将 4 项归类至「办公」',
  )

  // 2. Single bridge call unassigns 2 items from drawer back to StagingBay (target_id: null)
  let unassignCalls = 0
  const unassignOutcome = await executeBatchAssign({
    itemIds: ['d1', 'd2'],
    targetId: null,
    workspace: initialWs,
    assignItemsBatch: async payload => {
      unassignCalls++
      assert.equal(payload.target_id, null)
      return simulateLocalBatchAssign(initialWs, payload)
    },
  })
  assert.equal(unassignCalls, 1)
  assert.equal(unassignOutcome.ok, true)
  assert.equal(unassignOutcome.result.updated_count, 2)
  assert.equal(
    formatBatchAssignToast(unassignOutcome.result, null).text,
    '已将 2 项移回桌面待整理区',
  )

  // 3. Backend persistence failure returns ok:false and keeps original workspace untouched
  const failedOutcome = await executeBatchAssign({
    itemIds: ['i1', 'i2'],
    targetId: 'work',
    workspace: initialWs,
    assignItemsBatch: async () => {
      const err = new Error('磁盘写入失败')
      err.code = 'IO_ERROR'
      throw err
    },
  })
  assert.equal(failedOutcome.ok, false)
  assert.equal(failedOutcome.code, 'IO_ERROR')
  assert.equal(failedOutcome.message, '磁盘写入失败')
  assert.equal(initialWs.items.find(i => i.id === 'i1')?.targetId, null)

  // 4. Pure browser / no-bridge graceful local simulation (no error, immutable input)
  const noBridgeOutcome = await executeBatchAssign({
    itemIds: ['i1', 'i2'],
    targetId: 'tools',
    workspace: initialWs,
  })
  assert.equal(noBridgeOutcome.ok, true)
  assert.equal(noBridgeOutcome.simulated, true)
  assert.equal(noBridgeOutcome.result.updated_count, 2)
  assert.equal(noBridgeOutcome.result.snapshot.items.find(i => i.id === 'i1')?.targetId, 'tools')
  assert.equal(initialWs.items.find(i => i.id === 'i1')?.targetId, null)

  // 5. Legacy bridge throwing BRIDGE_ERROR gracefully falls back to local simulation
  const legacyOutcome = await executeBatchAssign({
    itemIds: ['d1', 'd2'],
    targetId: null,
    workspace: initialWs,
    assignItemsBatch: async () => {
      const err = new Error('assign_items_batch unavailable')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
  })
  assert.equal(legacyOutcome.ok, true)
  assert.equal(legacyOutcome.simulated, true)
  assert.equal(legacyOutcome.result.snapshot.items.find(i => i.id === 'd1')?.targetId, null)

  // 6. Mock adapter offline preview simulation
  mock.resetMockWorkspace()
  const mockAssign = await mock.assignItemsBatch({
    item_ids: ['demo-0', 'demo-1', 'demo-2'],
    target_id: 'work',
  })
  assert.equal(mockAssign.updated_count, 3)
  assert.equal(mockAssign.snapshot.items.filter(i => i.targetId === 'work').length, 3)
  const mockUnassign = await mock.assignItemsBatch({
    item_ids: ['demo-0', 'demo-1'],
    target_id: null,
  })
  assert.equal(mockUnassign.updated_count, 2)
  assert.equal(mockUnassign.snapshot.items.filter(i => i.targetId === 'work').length, 1)
  mock.resetMockWorkspace()
})

test('Esc priority chain clears multi-select selection strictly after modals/settings and before closing drawer', () => {
  const base = {
    isDragging: false,
    isRecordingHotkey: false,
    contextMenuOpen: false,
    itemMetaModalOpen: false,
    missingCleanupOpen: false,
    usageClearConfirmOpen: false,
    launchConfirmOpen: false,
    launchConfigOpen: false,
    settingsOpen: false,
    modalOpen: false,
    hasSelection: false,
    drawerOpen: false,
    searchQuery: '',
  }

  // Every higher-priority overlay beats clear-selection
  assert.equal(resolveEscapeAction({ ...base, isDragging: true, hasSelection: true }), 'cancel-drag')
  assert.equal(
    resolveEscapeAction({ ...base, isRecordingHotkey: true, hasSelection: true }),
    'cancel-hotkey-recording',
  )
  assert.equal(
    resolveEscapeAction({ ...base, contextMenuOpen: true, hasSelection: true }),
    'close-context-menu',
  )
  assert.equal(
    resolveEscapeAction({ ...base, itemMetaModalOpen: true, hasSelection: true }),
    'close-item-meta-modal',
  )
  assert.equal(
    resolveEscapeAction({ ...base, missingCleanupOpen: true, hasSelection: true }),
    'close-missing-cleanup',
  )
  assert.equal(
    resolveEscapeAction({ ...base, usageClearConfirmOpen: true, hasSelection: true }),
    'close-usage-clear-confirm',
  )
  assert.equal(
    resolveEscapeAction({ ...base, launchConfirmOpen: true, hasSelection: true }),
    'close-launch-confirm',
  )
  assert.equal(
    resolveEscapeAction({ ...base, launchConfigOpen: true, hasSelection: true }),
    'close-launch-config',
  )
  assert.equal(
    resolveEscapeAction({ ...base, settingsOpen: true, hasSelection: true }),
    'close-settings',
  )
  assert.equal(
    resolveEscapeAction({ ...base, modalOpen: true, hasSelection: true }),
    'close-modal',
  )

  // clear-selection beats close-drawer, clear-search, and hide-to-tray
  assert.equal(
    resolveEscapeAction({
      ...base,
      hasSelection: true,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'clear-selection',
  )

  // After selection is cleared -> close-drawer -> clear-search -> hide-to-tray
  assert.equal(
    resolveEscapeAction({ ...base, drawerOpen: true, searchQuery: 'abc' }),
    'close-drawer',
  )
  assert.equal(resolveEscapeAction({ ...base, searchQuery: 'abc' }), 'clear-search')
  assert.equal(resolveEscapeAction(base), 'hide-to-tray')
})

test('static UI contracts: Feature 5 multi-select/batch drag, OrbitDrawer two-row fix & no 「自定义星球」 button, and 0px virtual scroll drift', () => {
  const stagingSrc = readFileSync(path.join(__dirname, 'StagingBay.tsx'), 'utf8')
  const drawerSrc = readFileSync(path.join(__dirname, 'OrbitDrawer.tsx'), 'utf8')
  const stageSrc = readFileSync(path.join(__dirname, 'OrbitStage.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(__dirname, 'main.tsx'), 'utf8')
  const cssSrc = readFileSync(path.join(__dirname, 'style.css'), 'utf8')

  // Feature 5 batch action bars (rendered only when selectedIds.length > 0)
  assert.ok(stagingSrc.includes('selectedIds.length > 0'))
  assert.ok(stagingSrc.includes('id="stagingBatchBar"'))
  assert.ok(stagingSrc.includes('全选当前列表'))
  assert.ok(stagingSrc.includes('归类到星球'))
  assert.ok(stagingSrc.includes('批量取消归类'))
  assert.ok(stagingSrc.includes('取消选择'))

  assert.ok(drawerSrc.includes('selectedIds.length > 0'))
  assert.ok(drawerSrc.includes('id="drawerBatchBar"'))
  assert.ok(drawerSrc.includes('全选当前列表'))
  assert.ok(drawerSrc.includes('归类到星球'))
  assert.ok(drawerSrc.includes('批量取消归类'))
  assert.ok(drawerSrc.includes('取消选择'))

  // Batch drag ghost / visual badges ("移动 N 项") & left rail main + satellite drop targets
  assert.ok(stagingSrc.includes('移动 ${count} 项'))
  assert.ok(drawerSrc.includes('移动 ${count} 项'))
  assert.ok(stageSrc.includes('移动 ${draggingBatchCount} 项'))
  assert.ok(mainSrc.includes('id="batchDragIndicator"'))
  assert.ok(mainSrc.includes('data-drop-target="main-rail"'))
  assert.ok(mainSrc.includes('data-drop-target="satellite-rail"'))
  assert.ok(mainSrc.includes("action === 'clear-selection'"))

  // Addendum UI fix 1: OrbitDrawer removes 「自定义星球」 button while keeping planet management intact elsewhere
  assert.ok(!drawerSrc.includes('自定义星球'), 'OrbitDrawer must not render 「自定义星球」 button')
  assert.ok(mainSrc.includes("type: 'edit-planet'"), 'Planet customization must remain intact outside OrbitDrawer')

  // Addendum UI fix 2 & 3: Close × pinned in title row + two balanced action rows with overflow protection
  assert.ok(drawerSrc.includes('className="drawer-title-row"'))
  assert.ok(drawerSrc.includes('data-drawer-action-row="1"'))
  assert.ok(drawerSrc.includes('data-drawer-action-row="2"'))
  const titleRowIdx = drawerSrc.indexOf('className="drawer-title-row"')
  const closeBtnIdx = drawerSrc.indexOf('id="btnCloseDrawer"')
  const actionsIdx = drawerSrc.indexOf('className="drawer-header-actions"')
  assert.ok(
    titleRowIdx !== -1 && closeBtnIdx > titleRowIdx && closeBtnIdx < actionsIdx,
    'Close button × must live inside drawer-title-row before drawer-header-actions',
  )
  assert.match(
    cssSrc,
    /\.drawer-action-row\s*\{[^}]*flex-wrap:\s*wrap;[^}]*min-width:\s*0;[^}]*max-width:\s*100%;[^}]*box-sizing:\s*border-box;/,
  )

  // Virtual list 0px row-height drift invariant (16px fixed checkbox + border-color-only selected state + 81/240 runway)
  assert.match(
    cssSrc,
    /\.item-select-checkbox\s*\{[^}]*width:\s*16px;[^}]*height:\s*16px;[^}]*box-sizing:\s*border-box;/,
  )
  assert.doesNotMatch(
    cssSrc,
    /\.staging-item-row\.is-selected\s*\{[^}]*(?:padding|border-width|height):/,
  )
  assert.doesNotMatch(
    cssSrc,
    /\.drawer-item-card\.is-selected\s*\{[^}]*(?:padding|border-width|height):/,
  )

  // Verify 81 and 240 item virtual window exact 0px scrollHeight invariance
  for (const [count, cols, vp] of [
    [81, 1, 520],
    [240, 1, 520],
    [81, 3, 204],
    [240, 3, 204],
  ]) {
    const rowH = 56
    const gap = 8
    const stride = rowH + gap
    const totalRows = Math.ceil(count / cols)
    const expectedTotal = totalRows * rowH + (totalRows - 1) * gap
    for (const ratio of [0, 0.5, 1]) {
      const win = computeVirtualWindow({
        totalCount: count,
        scrollTop: Math.max(0, expectedTotal - vp) * ratio,
        viewportHeight: vp,
        rowHeight: stride,
        rowGap: gap,
        columns: cols,
        overscanRows: 4,
        threshold: 80,
      })
      assert.equal(win.totalHeightPx, expectedTotal)
    }
  }
})
