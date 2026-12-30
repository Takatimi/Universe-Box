import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { resolveEscapeAction } from './hotkey.ts'
import { createItemMetaController } from './itemMeta.ts'
import { createLaunchProfilesController } from './launchProfiles.ts'
import * as mock from './mock.ts'
import { buildQuickUsageSearchHits, searchWorkspace } from './pinyinSearch.ts'
import {
  countTrackedUsageItems,
  createUsageStatsController,
  formatRelativeTimeHint,
  formatUsageCountBadge,
  formatUsageTooltipSummary,
  hasAnyUsageStats,
  resolveEmptySearchUsageMode,
  sortItemsByUsage,
} from './usageStats.ts'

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

const { clearUsageStats, getUsageStats, setSortMode } = await loadTsModule('native/commands.ts')
const {
  assertValidClearUsageStatsPayload,
  assertValidSetSortModePayload,
  validateUsageStatsState,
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
    targetId: 'work',
    ...extra,
  }
}

test('sortItemsByUsage: default, most_used, and recent enforce exact tie-breaking and stable unopened ordering', () => {
  const baseItems = [
    makeItem('a', 'Alpha.txt'),
    makeItem('b', 'Beta.txt'),
    makeItem('c', 'Gamma.txt'),
    makeItem('d', 'Delta.txt'),
    makeItem('e', 'Epsilon.txt'),
  ]
  const stats = {
    // Same count (3) as d, older timestamp
    b: { launch_count: 3, last_opened_at: 1700000100000 },
    // Highest count (5), oldest timestamp among opened
    c: { launch_count: 5, last_opened_at: 1700000050000 },
    // Same count (3) as b, newer timestamp -> must beat b in most_used and beat everyone in recent
    d: { launch_count: 3, last_opened_at: 1700000500000 },
    // a and e are unopened -> must remain after opened items in original order [a, e]
  }

  // 1. default: strictly preserves original order
  assert.deepEqual(
    sortItemsByUsage(baseItems, 'default', stats).map(i => i.id),
    ['a', 'b', 'c', 'd', 'e'],
  )

  // 2. most_used: launch_count desc -> last_opened_at desc -> unopened preserve original order
  assert.deepEqual(
    sortItemsByUsage(baseItems, 'most_used', stats).map(i => i.id),
    ['c', 'd', 'b', 'a', 'e'],
  )

  // 3. recent: last_opened_at desc -> unopened preserve original order
  assert.deepEqual(
    sortItemsByUsage(baseItems, 'recent', stats).map(i => i.id),
    ['d', 'b', 'c', 'a', 'e'],
  )

  // 4. Tie with identical launch_count & last_opened_at preserves original order stably
  const tiedStats = {
    a: { launch_count: 2, last_opened_at: 1700000200000 },
    b: { launch_count: 2, last_opened_at: 1700000200000 },
  }
  assert.deepEqual(
    sortItemsByUsage(baseItems, 'most_used', tiedStats).map(i => i.id),
    ['a', 'b', 'c', 'd', 'e'],
  )
  assert.deepEqual(
    sortItemsByUsage(baseItems, 'recent', tiedStats).map(i => i.id),
    ['a', 'b', 'c', 'd', 'e'],
  )
})

test('usage display formatting: compact ×N badge, relative time for both seconds & milliseconds, and tooltip summary', () => {
  const nowMs = Date.UTC(2026, 11, 30, 12, 0, 0)

  assert.equal(formatUsageCountBadge(null), null)
  assert.equal(formatUsageCountBadge({ launch_count: 0, last_opened_at: 0 }), null)
  assert.equal(formatUsageCountBadge({ launch_count: 5, last_opened_at: nowMs }), '×5')

  // Works identically for millisecond timestamps and Python Unix-second timestamps
  assert.equal(formatRelativeTimeHint(nowMs - 20_000, nowMs), '刚刚')
  assert.equal(formatRelativeTimeHint(Math.floor((nowMs - 20_000) / 1000), nowMs), '刚刚')
  assert.equal(formatRelativeTimeHint(nowMs - 5 * 60_000, nowMs), '5分钟前')
  assert.equal(formatRelativeTimeHint(Math.floor((nowMs - 5 * 60_000) / 1000), nowMs), '5分钟前')
  assert.equal(formatRelativeTimeHint(nowMs - 3 * 3600_000, nowMs), '3小时前')
  assert.equal(formatRelativeTimeHint(nowMs - 4 * 86400_000, nowMs), '4天前')
  assert.equal(formatRelativeTimeHint(0, nowMs), null)

  const tip = formatUsageTooltipSummary({ launch_count: 5, last_opened_at: nowMs - 120_000 }, nowMs)
  assert.equal(tip, '已打开 5 次 · 最近：2分钟前')
})

test('native contract & validators unwrap envelopes for get_usage_stats, set_sort_mode, and clear_usage_stats', async () => {
  assert.deepEqual(
    assertValidSetSortModePayload({ sort_mode: 'most_used' }, 'set_sort_mode'),
    { sort_mode: 'most_used' },
  )
  for (const bad of [null, {}, { sort_mode: 'invalid' }, { sort_mode: 'recent', extra: 1 }]) {
    assert.throws(
      () => assertValidSetSortModePayload(bad, 'set_sort_mode'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  assert.deepEqual(assertValidClearUsageStatsPayload(undefined, 'clear_usage_stats'), {})
  assert.deepEqual(assertValidClearUsageStatsPayload({}, 'clear_usage_stats'), {})
  assert.deepEqual(
    assertValidClearUsageStatsPayload({ item_id: ' demo-1 ' }, 'clear_usage_stats'),
    { item_id: 'demo-1' },
  )
  assert.throws(
    () => assertValidClearUsageStatsPayload({ item_id: '   ' }, 'clear_usage_stats'),
    err => err.code === 'INVALID_ARGUMENT',
  )

  const validState = validateUsageStatsState(
    {
      version: 1,
      sort_mode: 'recent',
      items: { 'demo-1': { launch_count: 4, last_opened_at: 1767058000 } },
    },
    'get_usage_stats',
  )
  assert.equal(validState.sort_mode, 'recent')
  assert.equal(validState.items['demo-1'].launch_count, 4)

  const calls = []
  let persisted = {
    version: 1,
    sort_mode: 'default',
    items: {
      'demo-1': { launch_count: 2, last_opened_at: 1767058000000 },
      'demo-2': { launch_count: 5, last_opened_at: 1767059000000 },
    },
  }

  await withMockPyWebview(
    {
      get_usage_stats: async () => {
        calls.push(['get_usage_stats'])
        return { ok: true, data: persisted }
      },
      set_sort_mode: async payload => {
        calls.push(['set_sort_mode', payload])
        persisted = { ...persisted, sort_mode: payload.sort_mode }
        return { ok: true, data: persisted }
      },
      clear_usage_stats: async payload => {
        calls.push(['clear_usage_stats', payload])
        if (payload?.item_id) {
          const nextItems = { ...persisted.items }
          delete nextItems[payload.item_id]
          persisted = { ...persisted, items: nextItems }
        } else {
          persisted = { ...persisted, items: {} }
        }
        return { ok: true, data: persisted }
      },
    },
    async () => {
      const s0 = await getUsageStats()
      assert.equal(s0.sort_mode, 'default')
      assert.equal(s0.items['demo-2'].launch_count, 5)

      const s1 = await setSortMode({ sort_mode: 'most_used' })
      assert.equal(s1.sort_mode, 'most_used')

      const s2 = await clearUsageStats({ item_id: 'demo-1' })
      assert.equal(s2.items['demo-1'], undefined)
      assert.equal(s2.items['demo-2'].launch_count, 5)

      const s3 = await clearUsageStats()
      assert.deepEqual(s3.items, {})
      assert.equal(s3.sort_mode, 'most_used')
    },
  )

  assert.equal(calls.length, 4)
})

test('launch triggers & persistence: normal open, admin success vs UAC cancel, scene batch launch (launched only), restart sort persistence, and clear stats', async () => {
  mock.resetMockWorkspace()
  mock.resetMockUsageStats()

  const usageCtrl = createUsageStatsController(mock)
  const itemMetaCtrl = createItemMetaController(mock, () => {})
  const launchCtrl = createLaunchProfilesController(mock)

  assert.equal(await usageCtrl.load(true), true)
  assert.equal(hasAnyUsageStats(usageCtrl.getState().items), false)

  // 1. Switch sort mode and verify persistence across simulated app restart (new controller instance)
  const sortRes = await usageCtrl.setSortMode('most_used')
  assert.equal(sortRes.ok, true)
  assert.equal(sortRes.persisted, true)

  const restartedCtrl = createUsageStatsController(mock)
  assert.equal(await restartedCtrl.load(true), true)
  assert.equal(restartedCtrl.getState().sortMode, 'most_used')

  // 2. Normal launch increments usage immediately and syncs with backend
  const ws0 = await mock.getWorkspace()
  const browser = ws0.items.find(i => i.name === '浏览器.lnk')
  assert.ok(browser)
  await mock.launchItem(browser.id)
  await usageCtrl.recordLaunch(browser.id)
  assert.equal(usageCtrl.getState().items[browser.id]?.launch_count, 1)

  // 3. Run as admin: UAC cancelled MUST NOT increment usage; success MUST increment usage
  mock.configureMockContextActionsForTest({ adminCancelled: true })
  const adminCancel = await itemMetaCtrl.openAsAdmin(browser, { demo: true })
  assert.equal(adminCancel.ok, true)
  assert.equal(adminCancel.cancelled, true)
  // App logic only records when outcome.ok && !outcome.cancelled
  if (adminCancel.ok && !adminCancel.cancelled) {
    await usageCtrl.recordLaunch(browser.id)
  }
  assert.equal(usageCtrl.getState().items[browser.id]?.launch_count, 1)
  assert.equal((await mock.getUsageStats()).items[browser.id]?.launch_count, 1)

  mock.configureMockContextActionsForTest({ adminCancelled: false })
  const adminOk = await itemMetaCtrl.openAsAdmin(browser, { demo: true })
  assert.equal(adminOk.ok, true)
  assert.equal(adminOk.cancelled, false)
  if (adminOk.ok && !adminOk.cancelled) {
    await usageCtrl.recordLaunch(browser.id)
  }
  assert.equal(usageCtrl.getState().items[browser.id]?.launch_count, 2)
  assert.equal((await mock.getUsageStats()).items[browser.id]?.launch_count, 2)

  // 4. Planet scene batch launch: only status === 'launched' items get counted; skipped_missing & failed do NOT!
  await mock.assignItem('demo-0', 'files')
  await mock.assignItem('demo-1', 'files')
  mock.configureMockLaunchForTest({ failItemIds: ['demo-1'] })
  // 'files' now has: demo-ext-0 (healthy), demo-ext-missing (missing), demo-0 (healthy), demo-1 (configured to fail)
  const groupOut = await launchCtrl.launchTarget('files')
  assert.equal(groupOut.ok, true)
  const launchedIds = groupOut.result.results
    .filter(r => r.status === 'launched')
    .map(r => r.id)
  assert.ok(launchedIds.includes('demo-ext-0'))
  assert.ok(launchedIds.includes('demo-0'))
  assert.ok(!launchedIds.includes('demo-ext-missing'))
  assert.ok(!launchedIds.includes('demo-1'))

  await usageCtrl.recordLaunches(launchedIds)
  const afterGroup = usageCtrl.getState().items
  assert.equal(afterGroup['demo-ext-0']?.launch_count, 1)
  assert.equal(afterGroup['demo-0']?.launch_count, 1)
  assert.equal(afterGroup['demo-ext-missing'], undefined)
  assert.equal(afterGroup['demo-1'], undefined)
  assert.equal(countTrackedUsageItems(afterGroup), 3)

  // 5. Clear usage stats empties items while preserving sort_mode
  const clearOut = await usageCtrl.clearStats()
  assert.equal(clearOut.ok, true)
  assert.equal(clearOut.clearedCount, 3)
  assert.equal(hasAnyUsageStats(usageCtrl.getState().items), false)
  assert.equal(usageCtrl.getState().sortMode, 'most_used')
  assert.deepEqual((await mock.getUsageStats()).items, {})

  mock.resetMockWorkspace()
})

test('offline search linkage: relevance tie-boost, most_used/recent hit sorting, and empty-query quick access list', () => {
  const workspace = {
    targets: [
      { id: 'main', name: '主星球', role: 'main', parentId: null, pinned: true },
      { id: 'work', name: '办公', role: 'satellite', parentId: 'main' },
    ],
    items: [
      // Exact same prefix match score for "xm" (both start with 项目)
      makeItem('i-low', '项目A说明.docx', { targetId: 'work' }),
      makeItem('i-high', '项目B排期.docx', { targetId: 'work' }),
      // Higher direct name match for "项目A说明" (exact = 100) vs prefix (92)
      makeItem('i-recent', '项目C周报.docx', { targetId: 'main' }),
      makeItem('i-unused', '设计草稿.png', { targetId: null }),
    ],
  }

  const usageMap = {
    'i-low': { launch_count: 1, last_opened_at: 1700000100000 },
    'i-high': { launch_count: 9, last_opened_at: 1700000200000 },
    'i-recent': { launch_count: 2, last_opened_at: 1700000900000 },
  }

  // 1. Relevance mode: equal relevance score promotes higher-frequency item (i-high > i-recent > i-low)
  const relHits = searchWorkspace(workspace, '项目', 24, undefined, {
    usageStatsMap: usageMap,
    sortMode: 'relevance',
  })
  assert.deepEqual(
    relHits.map(h => h.item.id),
    ['i-high', 'i-recent', 'i-low'],
  )

  // Relevance mode still prioritizes strict relevance score above frequency
  const exactHits = searchWorkspace(workspace, '项目A说明.docx', 24, undefined, {
    usageStatsMap: usageMap,
    sortMode: 'relevance',
  })
  assert.equal(exactHits[0]?.item.id, 'i-low')

  // 2. Search sorted by most_used
  const freqHits = searchWorkspace(workspace, '项目', 24, undefined, {
    usageStatsMap: usageMap,
    sortMode: 'most_used',
  })
  assert.deepEqual(
    freqHits.map(h => h.item.id),
    ['i-high', 'i-recent', 'i-low'],
  )

  // 3. Search sorted by recent
  const recentHits = searchWorkspace(workspace, '项目', 24, undefined, {
    usageStatsMap: usageMap,
    sortMode: 'recent',
  })
  assert.deepEqual(
    recentHits.map(h => h.item.id),
    ['i-recent', 'i-high', 'i-low'],
  )

  // 4. Empty query quick list follows current preference (most_used vs recent) and excludes unused items
  assert.equal(resolveEmptySearchUsageMode('relevance', 'default'), 'most_used')
  assert.equal(resolveEmptySearchUsageMode('relevance', 'most_used'), 'most_used')
  assert.equal(resolveEmptySearchUsageMode('relevance', 'recent'), 'recent')
  assert.equal(resolveEmptySearchUsageMode('recent', 'most_used'), 'recent')
  assert.equal(resolveEmptySearchUsageMode('most_used', 'recent'), 'most_used')

  const quickMostUsed = buildQuickUsageSearchHits(workspace, usageMap, 'most_used', 12)
  assert.deepEqual(
    quickMostUsed.map(h => h.item.id),
    ['i-high', 'i-recent', 'i-low'],
  )

  const quickRecent = buildQuickUsageSearchHits(workspace, usageMap, 'recent', 12)
  assert.deepEqual(
    quickRecent.map(h => h.item.id),
    ['i-recent', 'i-high', 'i-low'],
  )

  // Empty stats -> empty quick list
  assert.deepEqual(buildQuickUsageSearchHits(workspace, {}, 'most_used', 12), [])
})

test('no-bridge / offline preview graceful degradation: sort, recordLaunch, and clear work locally in memory without errors', async () => {
  let clock = 1767058000000
  const noBridgeCtrl = createUsageStatsController({}, undefined, { now: () => (clock += 1000) })

  assert.equal(noBridgeCtrl.getState().supported, false)
  assert.equal(noBridgeCtrl.getState().loaded, true)
  assert.equal(await noBridgeCtrl.load(true), false)

  // Local sort switching succeeds without error
  const s1 = await noBridgeCtrl.setSortMode('recent')
  assert.equal(s1.ok, true)
  assert.equal(s1.persisted, false)
  assert.equal(noBridgeCtrl.getState().sortMode, 'recent')
  assert.equal(noBridgeCtrl.getState().error, null)

  // Local launch recording updates memory cleanly
  await noBridgeCtrl.recordLaunch('local-a')
  await noBridgeCtrl.recordLaunches(['local-b', 'local-a'])
  assert.equal(noBridgeCtrl.getState().items['local-a']?.launch_count, 2)
  assert.equal(noBridgeCtrl.getState().items['local-b']?.launch_count, 1)

  // Local clear succeeds without error
  const cleared = await noBridgeCtrl.clearStats()
  assert.equal(cleared.ok, true)
  assert.equal(cleared.persisted, false)
  assert.equal(cleared.clearedCount, 2)
  assert.deepEqual(noBridgeCtrl.getState().items, {})

  // Legacy bridge throwing BRIDGE_ERROR degrades smoothly without surfacing an error
  const legacyCtrl = createUsageStatsController({
    async getUsageStats() {
      const err = new Error('missing')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
    async setSortMode() {
      const err = new Error('missing')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
    async clearUsageStats() {
      const err = new Error('missing')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
  })
  assert.equal(await legacyCtrl.load(true), false)
  assert.equal(legacyCtrl.getState().supported, false)
  assert.equal(legacyCtrl.getState().error, null)
  const legacySort = await legacyCtrl.setSortMode('most_used')
  assert.equal(legacySort.ok, true)
  assert.equal(legacyCtrl.getState().sortMode, 'most_used')
})

test('Esc close chain integrates usageClearConfirmOpen without breaking any Feature 1–3 priority level', () => {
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
    drawerOpen: false,
    searchQuery: '',
  }

  // Higher-priority overlays still beat usageClearConfirmOpen
  assert.equal(
    resolveEscapeAction({ ...base, isDragging: true, usageClearConfirmOpen: true }),
    'cancel-drag',
  )
  assert.equal(
    resolveEscapeAction({ ...base, isRecordingHotkey: true, usageClearConfirmOpen: true }),
    'cancel-hotkey-recording',
  )
  assert.equal(
    resolveEscapeAction({ ...base, contextMenuOpen: true, usageClearConfirmOpen: true }),
    'close-context-menu',
  )
  assert.equal(
    resolveEscapeAction({ ...base, itemMetaModalOpen: true, usageClearConfirmOpen: true }),
    'close-item-meta-modal',
  )
  assert.equal(
    resolveEscapeAction({ ...base, missingCleanupOpen: true, usageClearConfirmOpen: true }),
    'close-missing-cleanup',
  )

  // usageClearConfirmOpen closes before drawer / search / tray / settings / bridge modal
  assert.equal(
    resolveEscapeAction({
      ...base,
      usageClearConfirmOpen: true,
      settingsOpen: true,
      modalOpen: true,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'close-usage-clear-confirm',
  )

  // When usageClearConfirmOpen is false, Feature 1–3 chain is completely unchanged
  assert.equal(resolveEscapeAction({ ...base, launchConfirmOpen: true, drawerOpen: true }), 'close-launch-confirm')
  assert.equal(resolveEscapeAction({ ...base, launchConfigOpen: true, drawerOpen: true }), 'close-launch-config')
  assert.equal(resolveEscapeAction({ ...base, settingsOpen: true, drawerOpen: true }), 'close-settings')
  assert.equal(resolveEscapeAction({ ...base, modalOpen: true, drawerOpen: true }), 'close-modal')
  assert.equal(resolveEscapeAction({ ...base, drawerOpen: true, searchQuery: 'abc' }), 'close-drawer')
  assert.equal(resolveEscapeAction({ ...base, searchQuery: 'abc' }), 'clear-search')
  assert.equal(resolveEscapeAction(base), 'hide-to-tray')
})

test('static UI contracts: StagingBay, OrbitDrawer, SearchPalette/TelemetrySearchBar, UsageClearModal, and 0px virtual row height guard', () => {
  const stagingSrc = readFileSync(path.join(__dirname, 'StagingBay.tsx'), 'utf8')
  const drawerSrc = readFileSync(path.join(__dirname, 'OrbitDrawer.tsx'), 'utf8')
  const telemetrySrc = readFileSync(path.join(__dirname, 'TelemetrySearchBar.tsx'), 'utf8')
  const paletteSrc = readFileSync(path.join(__dirname, 'SearchPalette.tsx'), 'utf8')
  const modalSrc = readFileSync(path.join(__dirname, 'UsageClearModal.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(__dirname, 'main.tsx'), 'utf8')
  const cssSrc = readFileSync(path.join(__dirname, 'style.css'), 'utf8')

  // Sort switchers & clear triggers in StagingBay and OrbitDrawer
  assert.ok(stagingSrc.includes('id="stagingSortControl"'))
  assert.ok(stagingSrc.includes('id="btnClearUsageStatsStaging"'))
  assert.ok(drawerSrc.includes('id="drawerSortControl"'))
  assert.ok(drawerSrc.includes('id="btnClearUsageStatsDrawer"'))

  // Search sort switchers & empty-query quick list in both TelemetrySearchBar and SearchPalette
  assert.ok(telemetrySrc.includes('id="searchSortControl"'))
  assert.ok(telemetrySrc.includes('buildQuickUsageSearchHits'))
  assert.ok(paletteSrc.includes('SEARCH_SORT_MODE_OPTIONS'))
  assert.ok(paletteSrc.includes('buildQuickUsageSearchHits'))

  // Secondary confirmation modal copy & Esc wiring in main.tsx
  assert.ok(modalSrc.includes('id="usageClearOverlay"'))
  assert.ok(modalSrc.includes('不会删除任何桌面文件'))
  assert.ok(mainSrc.includes('close-usage-clear-confirm'))
  assert.ok(mainSrc.includes('<UsageClearModal'))

  // 0px virtual list row height invariant: single-line truncate rows + fixed 18px badge (< 32px icon)
  assert.ok(stagingSrc.includes('className="staging-item-name truncate"'))
  assert.ok(stagingSrc.includes('className="staging-item-sub truncate"'))
  assert.ok(drawerSrc.includes('className="drawer-item-name truncate"'))
  assert.ok(drawerSrc.includes('className={`drawer-item-meta truncate'))
  assert.match(cssSrc, /\.usage-count-badge\s*\{[^}]*height:\s*18px;[^}]*line-height:\s*18px;/)
})
