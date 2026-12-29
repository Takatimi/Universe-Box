import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { handleHotkeyShowDetail, resolveEscapeAction } from './hotkey.ts'
import {
  DEFAULT_LAUNCH_DELAY_MS,
  EMPTY_LAUNCH_PROFILES,
  LAUNCH_CONFIRM_THRESHOLD,
  LAUNCH_DELAY_OPTIONS,
  buildLaunchConfigDraft,
  createLaunchProfilesController,
  extractLaunchProfileItemIds,
  formatLaunchGroupSummary,
  moveLaunchDraftItem,
  resolveTargetLaunchPlan,
  shouldConfirmGroupLaunch,
  toggleLaunchDraftItem,
} from './launchProfiles.ts'
import * as mock from './mock.ts'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const rootDir = path.resolve(__dirname, '..')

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

const { getLaunchProfiles, setLaunchProfile, launchTargetGroup } = await loadTsModule(
  'native/commands.ts',
)
const {
  assertValidLaunchTargetGroupPayload,
  assertValidSetLaunchProfilePayload,
  validateLaunchGroupResult,
  validateLaunchProfilesState,
  validateSetLaunchProfileResult,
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

function makeItem(id, name, targetId, extra = {}) {
  return {
    id,
    name,
    source: 'user',
    kind: 'file',
    iconUrl: null,
    targetId,
    ...extra,
  }
}

test('default & custom launch plan resolution: filters moved/stale items, tracks missing items, and computes disabled reasons', () => {
  const items = [
    makeItem('a', 'Alpha.lnk', 'work', { pinned: true, pinOrder: 1 }),
    makeItem('b', 'Beta.docx', 'work'),
    makeItem('c', 'Gamma.pdf', 'work', { source: 'external', missing: true }),
    makeItem('d', 'Delta.exe', 'main'),
    makeItem('e', 'MissingOnly.docx', 'media', { source: 'external', missing: true }),
  ]

  // 1. Default plan (no custom profile): includes all items in sort order, excludes missing from launchableCount
  const defaultPlan = resolveTargetLaunchPlan('work', items, EMPTY_LAUNCH_PROFILES)
  assert.equal(defaultPlan.configured, false)
  assert.equal(defaultPlan.delayMs, DEFAULT_LAUNCH_DELAY_MS)
  assert.equal(defaultPlan.totalAssignedCount, 3)
  assert.deepEqual(
    defaultPlan.launchableItems.map(i => i.id),
    ['a', 'b'],
  )
  assert.equal(defaultPlan.launchableCount, 2)
  assert.equal(defaultPlan.missingCount, 1)
  assert.deepEqual(
    defaultPlan.missingSelectedItems.map(i => i.id),
    ['c'],
  )
  assert.deepEqual(defaultPlan.staleItemIds, [])
  assert.equal(defaultPlan.canLaunch, true)
  assert.equal(defaultPlan.disabledReason, null)

  // 2. Main star works identically to satellites
  const mainPlan = resolveTargetLaunchPlan('main', items, EMPTY_LAUNCH_PROFILES)
  assert.equal(mainPlan.launchableCount, 1)
  assert.deepEqual(
    mainPlan.launchableItems.map(i => i.id),
    ['d'],
  )

  // 3. Custom profile: preserves exact custom order, filters moved-out ('d') & deleted ('ghost') IDs
  const customProfiles = {
    version: 1,
    default_delay_ms: 250,
    targets: {
      work: {
        item_ids: ['b', 'd', 'c', 'ghost', 'a'],
        delay_ms: 500,
      },
      emptyConfigured: {
        item_ids: [],
        delay_ms: 0,
      },
    },
  }
  const customPlan = resolveTargetLaunchPlan('work', items, customProfiles)
  assert.equal(customPlan.configured, true)
  assert.equal(customPlan.delayMs, 500)
  assert.deepEqual(
    customPlan.selectedItems.map(i => i.id),
    ['b', 'c', 'a'],
  )
  assert.deepEqual(
    customPlan.launchableItems.map(i => i.id),
    ['b', 'a'],
  )
  assert.equal(customPlan.launchableCount, 2)
  assert.equal(customPlan.missingCount, 1)
  assert.deepEqual(customPlan.staleItemIds, ['d', 'ghost'])

  // 4. Disabled reasons: empty planet, all-missing planet, custom empty selection
  const emptyPlanet = resolveTargetLaunchPlan('tools', items, EMPTY_LAUNCH_PROFILES)
  assert.equal(emptyPlanet.canLaunch, false)
  assert.equal(emptyPlanet.launchableCount, 0)
  assert.match(emptyPlanet.disabledReason ?? '', /暂无已归类条目/)

  const missingOnly = resolveTargetLaunchPlan('media', items, EMPTY_LAUNCH_PROFILES)
  assert.equal(missingOnly.canLaunch, false)
  assert.equal(missingOnly.missingCount, 1)
  assert.match(missingOnly.disabledReason ?? '', /失联/)

  const emptyConfigItems = [makeItem('x', 'App.lnk', 'emptyConfigured')]
  const emptyConfigPlan = resolveTargetLaunchPlan('emptyConfigured', emptyConfigItems, customProfiles)
  assert.equal(emptyConfigPlan.canLaunch, false)
  assert.match(emptyConfigPlan.disabledReason ?? '', /未勾选/)
})

test('launch config draft: toggle, move up/down with boundary clamps, and custom order extraction', () => {
  assert.deepEqual([...LAUNCH_DELAY_OPTIONS], [0, 250, 500, 1000])

  const items = [
    makeItem('i1', 'A.exe', 'work'),
    makeItem('i2', 'B.exe', 'work'),
    makeItem('i3', 'C.exe', 'work'),
    makeItem('i4', 'D-missing.pdf', 'work', { source: 'external', missing: true }),
  ]

  // Default draft enables non-missing items and leaves missing unchecked by default
  const defaultDraft = buildLaunchConfigDraft('work', items, EMPTY_LAUNCH_PROFILES)
  assert.equal(defaultDraft.configured, false)
  assert.equal(defaultDraft.delayMs, 250)
  assert.deepEqual(
    defaultDraft.entries.map(e => [e.item.id, e.enabled]),
    [
      ['i1', true],
      ['i2', true],
      ['i3', true],
      ['i4', false],
    ],
  )

  // Move up at index 0 is a safe no-op; move down swaps with neighbor
  let entries = moveLaunchDraftItem(defaultDraft.entries, 'i1', -1)
  assert.deepEqual(
    entries.map(e => e.item.id),
    ['i1', 'i2', 'i3', 'i4'],
  )

  entries = moveLaunchDraftItem(entries, 'i3', -1)
  assert.deepEqual(
    entries.map(e => e.item.id),
    ['i1', 'i3', 'i2', 'i4'],
  )

  entries = moveLaunchDraftItem(entries, 'i1', 1)
  assert.deepEqual(
    entries.map(e => e.item.id),
    ['i3', 'i1', 'i2', 'i4'],
  )

  // Move down at last index is a safe no-op
  entries = moveLaunchDraftItem(entries, 'i4', 1)
  assert.deepEqual(
    entries.map(e => e.item.id),
    ['i3', 'i1', 'i2', 'i4'],
  )

  // Toggle off i1 and extract ordered enabled item_ids
  entries = toggleLaunchDraftItem(entries, 'i1')
  assert.deepEqual(extractLaunchProfileItemIds(entries), ['i3', 'i2'])

  // Building draft from a custom profile puts configured items first in saved order and filters stale IDs
  const customDraft = buildLaunchConfigDraft('work', items, {
    version: 1,
    default_delay_ms: 250,
    targets: {
      work: { item_ids: ['i3', 'moved-away', 'i2'], delay_ms: 1000 },
    },
  })
  assert.equal(customDraft.configured, true)
  assert.equal(customDraft.delayMs, 1000)
  assert.deepEqual(customDraft.staleItemIds, ['moved-away'])
  assert.deepEqual(
    customDraft.entries.map(e => [e.item.id, e.enabled]),
    [
      ['i3', true],
      ['i2', true],
      ['i1', false],
      ['i4', false],
    ],
  )
})

test('safety confirmation threshold (> 5 items): <= 5 launches directly, >= 6 requires confirm, missing items do not inflate count', () => {
  assert.equal(LAUNCH_CONFIRM_THRESHOLD, 5)
  assert.equal(shouldConfirmGroupLaunch(0), false)
  assert.equal(shouldConfirmGroupLaunch(5), false)
  assert.equal(shouldConfirmGroupLaunch(6), true)

  const fiveNormalPlusTwoMissing = [
    ...Array.from({ length: 5 }, (_, idx) => makeItem(`n${idx}`, `App${idx}.exe`, 'work')),
    makeItem('m1', 'Missing1.pdf', 'work', { missing: true }),
    makeItem('m2', 'Missing2.pdf', 'work', { missing: true }),
  ]
  const plan5 = resolveTargetLaunchPlan('work', fiveNormalPlusTwoMissing, EMPTY_LAUNCH_PROFILES)
  assert.equal(plan5.launchableCount, 5)
  assert.equal(plan5.missingCount, 2)
  assert.equal(plan5.needsConfirm, false)

  const sixNormal = Array.from({ length: 6 }, (_, idx) => makeItem(`s${idx}`, `App${idx}.exe`, 'work'))
  const plan6 = resolveTargetLaunchPlan('work', sixNormal, EMPTY_LAUNCH_PROFILES)
  assert.equal(plan6.launchableCount, 6)
  assert.equal(plan6.needsConfirm, true)
})

test('result summary formatting: formats full success, skipped missing, failures, empty, and demo suffix clearly', () => {
  const okAll = formatLaunchGroupSummary('工作星', {
    target_id: 'work',
    total: 3,
    launched: 3,
    skipped_missing: 0,
    failed: 0,
    results: [],
  })
  assert.deepEqual(okAll, { text: '「工作星」已启动 3 项', tone: 'info' })

  const mixed = formatLaunchGroupSummary('工作星', {
    target_id: 'work',
    total: 4,
    launched: 2,
    skipped_missing: 1,
    failed: 1,
    results: [],
  })
  assert.deepEqual(mixed, {
    text: '「工作星」已启动 2 项，跳过 1 项失联，失败 1 项',
    tone: 'error',
  })

  const skippedOnly = formatLaunchGroupSummary('文件', {
    target_id: 'files',
    total: 3,
    launched: 2,
    skipped_missing: 1,
    failed: 0,
    results: [],
  })
  assert.deepEqual(skippedOnly, {
    text: '「文件」已启动 2 项，跳过 1 项失联',
    tone: 'info',
  })

  const demoOk = formatLaunchGroupSummary(
    '办公',
    {
      target_id: 'work',
      total: 2,
      launched: 2,
      skipped_missing: 0,
      failed: 0,
      results: [],
    },
    { demo: true },
  )
  assert.equal(demoOk.tone, 'info')
  assert.match(demoOk.text, /「办公」已启动 2 项.*预览模拟/)

  const emptyRes = formatLaunchGroupSummary('办公', {
    target_id: 'work',
    total: 0,
    launched: 0,
    skipped_missing: 0,
    failed: 0,
    results: [],
  })
  assert.equal(emptyRes.tone, 'info')
  assert.match(emptyRes.text, /暂无可启动条目/)
})

test('native contract & validators: unwrap unified envelopes and preserve backend BUSY error without swallowing', async () => {
  // Payload validation
  assert.deepEqual(
    assertValidSetLaunchProfilePayload(
      { target_id: ' work ', item_ids: ['a', 'b'], delay_ms: 250 },
      'set_launch_profile',
    ),
    { target_id: 'work', item_ids: ['a', 'b'], delay_ms: 250 },
  )
  assert.deepEqual(
    assertValidSetLaunchProfilePayload(
      { target_id: 'work', item_ids: null, delay_ms: 250 },
      'set_launch_profile',
    ),
    { target_id: 'work', item_ids: null, delay_ms: 250 },
  )
  assert.deepEqual(
    assertValidLaunchTargetGroupPayload({ target_id: 'work' }, 'launch_target_group'),
    { target_id: 'work' },
  )

  for (const bad of [
    null,
    { target_id: '', item_ids: null },
    { target_id: 'work', item_ids: ['a', 'a'] },
    { target_id: 'work', item_ids: null, delay_ms: -1 },
    { target_id: 'work', item_ids: null, unknown: true },
  ]) {
    assert.throws(
      () => assertValidSetLaunchProfilePayload(bad, 'set_launch_profile'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  // Response validators
  const validState = validateLaunchProfilesState(
    { version: 1, default_delay_ms: 250, targets: { work: { item_ids: ['a'], delay_ms: 500 } } },
    'get_launch_profiles',
  )
  assert.equal(validState.targets.work.delay_ms, 500)

  const validSetRes = validateSetLaunchProfileResult(
    {
      target_id: 'work',
      configured: true,
      item_ids: ['a'],
      delay_ms: 500,
      profiles: validState,
    },
    'set_launch_profile',
  )
  assert.equal(validSetRes.configured, true)

  const validLaunchRes = validateLaunchGroupResult(
    {
      target_id: 'work',
      total: 2,
      launched: 1,
      skipped_missing: 1,
      failed: 0,
      results: [
        { id: 'a', name: 'A', status: 'launched', error: null },
        { id: 'b', name: 'B', status: 'skipped_missing', error: '失联' },
      ],
    },
    'launch_target_group',
  )
  assert.equal(validLaunchRes.launched, 1)

  // Bridge round-trip including BUSY envelope error
  let busyMode = false
  await withMockPyWebview(
    {
      get_launch_profiles() {
        return {
          ok: true,
          data: { version: 1, default_delay_ms: 250, targets: {} },
        }
      },
      set_launch_profile(payload) {
        return {
          ok: true,
          data: {
            target_id: payload.target_id,
            configured: payload.item_ids !== null,
            item_ids: payload.item_ids,
            delay_ms: payload.delay_ms ?? 250,
            profiles: {
              version: 1,
              default_delay_ms: 250,
              targets:
                payload.item_ids !== null
                  ? {
                      [payload.target_id]: {
                        item_ids: payload.item_ids,
                        delay_ms: payload.delay_ms ?? 250,
                      },
                    }
                  : {},
            },
          },
        }
      },
      launch_target_group(payload) {
        if (busyMode) {
          return {
            ok: false,
            error: { code: 'BUSY', message: '后台正在执行场景启动，请勿重复触发' },
          }
        }
        return {
          ok: true,
          data: {
            target_id: payload.target_id,
            total: 2,
            launched: 2,
            skipped_missing: 0,
            failed: 0,
            results: [
              { id: 'a', name: 'A', status: 'launched', error: null },
              { id: 'b', name: 'B', status: 'launched', error: null },
            ],
          },
        }
      },
    },
    async () => {
      const profiles = await getLaunchProfiles()
      assert.equal(profiles.default_delay_ms, 250)

      const saved = await setLaunchProfile({
        target_id: 'work',
        item_ids: ['a', 'b'],
        delay_ms: 500,
      })
      assert.equal(saved.configured, true)
      assert.deepEqual(saved.profiles.targets.work.item_ids, ['a', 'b'])

      const reset = await setLaunchProfile({
        target_id: 'work',
        item_ids: null,
        delay_ms: 250,
      })
      assert.equal(reset.configured, false)
      assert.equal(reset.item_ids, null)

      const launched = await launchTargetGroup({ target_id: 'work' })
      assert.equal(launched.launched, 2)

      busyMode = true
      await assert.rejects(
        () => launchTargetGroup({ target_id: 'work' }),
        err => err.code === 'BUSY' && err.message.includes('后台正在执行场景启动'),
      )
    },
  )
})

test('launch controller: client-side busy re-entrancy guard, backend BUSY surfacing, save/reset, and graceful no-bridge degradation', async () => {
  let resolveLaunch
  let launchCalls = 0
  let profilesStore = { version: 1, default_delay_ms: 250, targets: {} }
  let rejectNextLaunchWithBusy = false

  const api = {
    async getLaunchProfiles() {
      return structuredClone(profilesStore)
    },
    async setLaunchProfile(payload) {
      if (payload.item_ids === null) {
        delete profilesStore.targets[payload.target_id]
        return {
          target_id: payload.target_id,
          configured: false,
          item_ids: null,
          delay_ms: profilesStore.default_delay_ms,
          profiles: structuredClone(profilesStore),
        }
      }
      profilesStore.targets[payload.target_id] = {
        item_ids: [...payload.item_ids],
        delay_ms: payload.delay_ms ?? 250,
      }
      return {
        target_id: payload.target_id,
        configured: true,
        item_ids: [...payload.item_ids],
        delay_ms: payload.delay_ms ?? 250,
        profiles: structuredClone(profilesStore),
      }
    },
    launchTargetGroup(payload) {
      launchCalls++
      if (rejectNextLaunchWithBusy) {
        rejectNextLaunchWithBusy = false
        const err = new Error('已有星球启动进行中')
        err.code = 'BUSY'
        return Promise.reject(err)
      }
      return new Promise(resolve => {
        resolveLaunch = () =>
          resolve({
            target_id: payload.target_id,
            total: 1,
            launched: 1,
            skipped_missing: 0,
            failed: 0,
            results: [{ id: 'a', name: 'A', status: 'launched', error: null }],
          })
      })
    },
  }

  const ctrl = createLaunchProfilesController(api)
  assert.equal(await ctrl.load(), true)
  assert.equal(ctrl.getState().supported, true)

  // Save & reset
  const saveRes = await ctrl.saveProfile({
    target_id: 'work',
    item_ids: ['a', 'b'],
    delay_ms: 500,
  })
  assert.equal(saveRes.ok, true)
  assert.deepEqual(ctrl.getState().profiles.targets.work.item_ids, ['a', 'b'])

  const resetRes = await ctrl.resetProfile('work')
  assert.equal(resetRes.ok, true)
  assert.equal(ctrl.getState().profiles.targets.work, undefined)

  // Client-side busy guard: concurrent second launchTarget is rejected immediately without calling API twice
  const firstPromise = ctrl.launchTarget('work')
  assert.equal(ctrl.getState().busyTargetId, 'work')
  const concurrentRes = await ctrl.launchTarget('work')
  assert.equal(concurrentRes.ok, false)
  assert.equal(concurrentRes.code, 'BUSY')
  assert.equal(launchCalls, 1, 'busy guard must prevent concurrent second API invocation')

  resolveLaunch()
  const firstRes = await firstPromise
  assert.equal(firstRes.ok, true)
  assert.equal(ctrl.getState().busyTargetId, null)

  // Backend BUSY error is surfaced, never swallowed, and clears busyTargetId
  rejectNextLaunchWithBusy = true
  const backendBusyRes = await ctrl.launchTarget('work')
  assert.equal(backendBusyRes.ok, false)
  assert.equal(backendBusyRes.code, 'BUSY')
  assert.match(backendBusyRes.message, /已有星球启动进行中/)
  assert.equal(ctrl.getState().busyTargetId, null)

  // Graceful no-bridge degradation (1) missing methods
  const noBridgeCtrl = createLaunchProfilesController({})
  assert.equal(noBridgeCtrl.getState().supported, false)
  assert.equal(await noBridgeCtrl.load(), false)
  const noBridgeLaunch = await noBridgeCtrl.launchTarget('work')
  assert.equal(noBridgeLaunch.ok, false)
  assert.equal(noBridgeLaunch.code, 'UNSUPPORTED')

  // Graceful no-bridge degradation (2) BRIDGE_ERROR / PYWEBVIEW_UNAVAILABLE from legacy host
  const legacyCtrl = createLaunchProfilesController({
    async getLaunchProfiles() {
      const err = new Error('window.pywebview.api.get_launch_profiles is not available')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
    async setLaunchProfile() {
      const err = new Error('not available')
      err.code = 'PYWEBVIEW_UNAVAILABLE'
      throw err
    },
    async launchTargetGroup() {
      const err = new Error('not available')
      err.code = 'PYWEBVIEW_UNAVAILABLE'
      throw err
    },
  })
  assert.equal(await legacyCtrl.load(true), false)
  assert.equal(legacyCtrl.getState().supported, false)
  assert.equal(legacyCtrl.getState().error, null)
})

test('Esc close priority integrates launch confirm & launch config modals without breaking feature 1 hierarchy', () => {
  // Drag cancel still highest priority
  assert.equal(
    resolveEscapeAction({
      isDragging: true,
      isRecordingHotkey: true,
      launchConfirmOpen: true,
      launchConfigOpen: true,
      settingsOpen: true,
      modalOpen: true,
      drawerOpen: true,
      searchQuery: 'q',
    }),
    'cancel-drag',
  )

  // Priority 1: cancel hotkey recording > launch modals
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: true,
      launchConfirmOpen: true,
      launchConfigOpen: true,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'q',
    }),
    'cancel-hotkey-recording',
  )

  // Priority 2a: launch confirm modal closes before drawer / search / tray
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      launchConfirmOpen: true,
      launchConfigOpen: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'q',
    }),
    'close-launch-confirm',
  )

  // Priority 2b: launch config modal closes before drawer / search / tray
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      launchConfirmOpen: false,
      launchConfigOpen: true,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'q',
    }),
    'close-launch-config',
  )

  // After modals close -> drawer -> clear search -> hide to tray
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      launchConfirmOpen: false,
      launchConfigOpen: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'q',
    }),
    'close-drawer',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      launchConfirmOpen: false,
      launchConfigOpen: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: 'q',
    }),
    'clear-search',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      launchConfirmOpen: false,
      launchConfigOpen: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: '',
    }),
    'hide-to-tray',
  )

  // Hotkey show event respects open modal flag (does not steal focus when launch modals open)
  let focused = 0
  const out = handleHotkeyShowDetail(
    { focusSearch: true },
    {
      settingsOpen: false,
      modalOpen: true,
      input: {
        value: '',
        focus() {
          focused++
        },
        select() {},
      },
    },
  )
  assert.equal(out.focused, false)
  assert.equal(focused, 0)
})

test('mock offline preview launch profiles simulation & UI entrypoints contract', async () => {
  mock.resetMockWorkspace()

  // Initial files satellite has 1 valid external + 1 missing external
  const initProfiles = await mock.getLaunchProfiles()
  assert.equal(initProfiles.default_delay_ms, 250)
  assert.deepEqual(initProfiles.targets, {})

  const defaultLaunch = await mock.launchTargetGroup({ target_id: 'files' })
  assert.equal(defaultLaunch.total, 2)
  assert.equal(defaultLaunch.launched, 1)
  assert.equal(defaultLaunch.skipped_missing, 1)
  assert.equal(defaultLaunch.failed, 0)

  // Custom order + delay save
  await mock.assignItem('demo-0', 'files')
  const saved = await mock.setLaunchProfile({
    target_id: 'files',
    item_ids: ['demo-0', 'demo-ext-0'],
    delay_ms: 500,
  })
  assert.equal(saved.configured, true)
  assert.equal(saved.delay_ms, 500)
  assert.deepEqual(saved.profiles.targets.files.item_ids, ['demo-0', 'demo-ext-0'])

  // Simulate partial failure + BUSY
  mock.configureMockLaunchForTest({ failItemIds: ['demo-ext-0'] })
  const partialRes = await mock.launchTargetGroup({ target_id: 'files' })
  assert.equal(partialRes.launched, 1)
  assert.equal(partialRes.failed, 1)
  assert.equal(partialRes.results[0].id, 'demo-0')
  assert.equal(partialRes.results[1].status, 'failed')

  mock.configureMockLaunchForTest({ busy: true })
  await assert.rejects(
    () => mock.launchTargetGroup({ target_id: 'files' }),
    err => err.code === 'BUSY',
  )

  // Reset to default via item_ids: null
  mock.configureMockLaunchForTest({ busy: false, failItemIds: [] })
  const reset = await mock.setLaunchProfile({
    target_id: 'files',
    item_ids: null,
    delay_ms: 250,
  })
  assert.equal(reset.configured, false)
  assert.equal(reset.item_ids, null)
  assert.equal(reset.profiles.targets.files, undefined)

  mock.resetMockWorkspace()

  // Static UI integration checks: drawer header + left rail entrypoints + modals wired to Esc
  const drawerSrc = readFileSync(path.join(rootDir, 'src', 'OrbitDrawer.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(rootDir, 'src', 'main.tsx'), 'utf8')
  const modalsSrc = readFileSync(path.join(rootDir, 'src', 'LaunchModals.tsx'), 'utf8')

  assert.match(drawerSrc, /id="btnDrawerLaunchGroup"/)
  assert.match(drawerSrc, /id="btnDrawerConfigLaunch"/)
  assert.match(mainSrc, /id="btnRailLaunchActive"/)
  assert.match(mainSrc, /close-launch-confirm/)
  assert.match(mainSrc, /close-launch-config/)
  assert.match(modalsSrc, /id="launchConfigOverlay"/)
  assert.match(modalsSrc, /id="launchConfirmOverlay"/)
  assert.match(modalsSrc, /id="btnResetLaunchProfile"/)
})
