import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import * as esbuild from 'esbuild'
import { DEFAULT_APPEARANCE, createSettingsController } from './appearance.ts'
import {
  DEFAULT_HOTKEY_ACCELERATOR,
  HOTKEY_SHOW_EVENT,
  bindHotkeyShowListener,
  captureHotkeyFromEvent,
  describeHotkeyStatus,
  handleHotkeyShowDetail,
  isValidAccelerator,
  normalizeAccelerator,
  resolveEscapeAction,
} from './hotkey.ts'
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

const { getHotkeySettings, hideToTray, setHotkeySettings } = await loadTsModule(
  'native/commands.ts',
)
const {
  assertValidHotkeySettingsPayload,
  validateHideToTrayResult,
  validateHotkeySettingsState,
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

test('hotkey normalization & recorder capture: enforces >=1 modifier + valid main key, rejects single keys, cancels on Esc', () => {
  // Canonical string normalization & modifier ordering (Ctrl + Alt + Shift + Win + Key)
  const n1 = normalizeAccelerator('alt + space')
  assert.equal(n1.ok, true)
  assert.equal(n1.accelerator, 'Alt+Space')

  const n2 = normalizeAccelerator('shift+ctrl+u')
  assert.equal(n2.ok, true)
  assert.equal(n2.accelerator, 'Ctrl+Shift+U')

  const n3 = normalizeAccelerator('meta + alt + f12')
  assert.equal(n3.ok, true)
  assert.equal(n3.accelerator, 'Alt+Win+F12')

  const n4 = normalizeAccelerator('control+arrowup')
  assert.equal(n4.ok, true)
  assert.equal(n4.accelerator, 'Ctrl+Up')

  assert.equal(isValidAccelerator('Alt+Space'), true)
  assert.equal(isValidAccelerator('Ctrl+Shift+K'), true)
  assert.equal(isValidAccelerator('Win+0'), true)
  assert.equal(isValidAccelerator('Alt+`'), true)
  assert.equal(isValidAccelerator('Ctrl+/'), true)

  // Reject single keys, empty, modifier-only, multiple main keys, unsupported keys
  for (const bad of ['', '   ', 'Space', 'A', 'F1', 'Enter']) {
    const res = normalizeAccelerator(bad)
    assert.equal(res.ok, false, `expected rejection for "${bad}"`)
    assert.ok(res.message.length > 0)
  }
  assert.equal(normalizeAccelerator('Space').code, 'MISSING_MODIFIER')
  assert.equal(normalizeAccelerator('Ctrl+Alt').code, 'MISSING_KEY')
  assert.equal(normalizeAccelerator('Ctrl+A+B').code, 'MULTIPLE_KEYS')
  assert.equal(normalizeAccelerator('Ctrl+Escape').code, 'UNSUPPORTED_KEY')
  assert.equal(normalizeAccelerator('Alt+CapsLock').code, 'UNSUPPORTED_KEY')

  // Event capture: bare Esc cancels recording cleanly
  assert.deepEqual(
    captureHotkeyFromEvent({ key: 'Escape', code: 'Escape', ctrlKey: false, altKey: false }),
    { kind: 'cancel' },
  )

  // Event capture: modifier-only press waits in pending state
  assert.deepEqual(
    captureHotkeyFromEvent({ key: 'Control', code: 'ControlLeft', ctrlKey: true }),
    { kind: 'pending', modifiers: ['Ctrl'] },
  )
  assert.deepEqual(
    captureHotkeyFromEvent({ key: 'Shift', code: 'ShiftLeft', ctrlKey: true, shiftKey: true }),
    { kind: 'pending', modifiers: ['Ctrl', 'Shift'] },
  )

  // Event capture: valid combos including Alt+Space, Ctrl+Shift+K, and shifted digits via code
  assert.deepEqual(
    captureHotkeyFromEvent({ key: ' ', code: 'Space', altKey: true }),
    { kind: 'captured', accelerator: 'Alt+Space' },
  )
  assert.deepEqual(
    captureHotkeyFromEvent({ key: 'K', code: 'KeyK', ctrlKey: true, shiftKey: true }),
    { kind: 'captured', accelerator: 'Ctrl+Shift+K' },
  )
  assert.deepEqual(
    captureHotkeyFromEvent({ key: '!', code: 'Digit1', ctrlKey: true, shiftKey: true }),
    { kind: 'captured', accelerator: 'Ctrl+Shift+1' },
  )
  assert.deepEqual(
    captureHotkeyFromEvent({ key: 'F5', code: 'F5', metaKey: true }),
    { kind: 'captured', accelerator: 'Win+F5' },
  )

  // Event capture: pure single key rejected with light Chinese hint
  const singleKey = captureHotkeyFromEvent({ key: 'k', code: 'KeyK' })
  assert.equal(singleKey.kind, 'rejected')
  assert.equal(singleKey.code, 'MISSING_MODIFIER')
  assert.match(singleKey.message, /修饰键/)

  // Event capture: unsupported key & Esc with modifier rejected; repeat ignored
  const caps = captureHotkeyFromEvent({ key: 'CapsLock', code: 'CapsLock', altKey: true })
  assert.equal(caps.kind, 'rejected')
  assert.equal(caps.code, 'UNSUPPORTED_KEY')

  const modEsc = captureHotkeyFromEvent({ key: 'Escape', code: 'Escape', ctrlKey: true })
  assert.equal(modEsc.kind, 'rejected')
  assert.equal(modEsc.code, 'UNSUPPORTED_KEY')

  assert.deepEqual(
    captureHotkeyFromEvent({ key: 'k', code: 'KeyK', ctrlKey: true, repeat: true }),
    { kind: 'ignore' },
  )
})

test('hotkey native contract: unwraps unified envelopes and distinguishes ok:false errors from data.status conflict/error', async () => {
  // Validators
  const validPayload = assertValidHotkeySettingsPayload(
    { enabled: true, accelerator: ' Alt+Space ', focus_search: true },
    'set_hotkey_settings',
  )
  assert.deepEqual(validPayload, {
    enabled: true,
    accelerator: 'Alt+Space',
    focus_search: true,
  })

  for (const bad of [
    null,
    { enabled: 'yes', accelerator: 'Alt+Space', focus_search: true },
    { enabled: true, accelerator: '', focus_search: true },
    { enabled: true, accelerator: 'Alt+Space', focus_search: 1 },
    { enabled: true, accelerator: 'Alt+Space', focus_search: true, extra: 1 },
  ]) {
    assert.throws(
      () => assertValidHotkeySettingsPayload(bad, 'set_hotkey_settings'),
      err => err.code === 'INVALID_ARGUMENT',
    )
  }

  const validState = validateHotkeySettingsState(
    {
      enabled: true,
      accelerator: 'Alt+Space',
      focus_search: true,
      registered: true,
      status: 'active',
      error: null,
      default_accelerator: 'Alt+Space',
    },
    'get_hotkey_settings',
  )
  assert.equal(validState.status, 'active')
  assert.deepEqual(validateHideToTrayResult({ ok: true }, 'hide_to_tray'), { ok: true })
  assert.deepEqual(validateHideToTrayResult(null, 'hide_to_tray'), { ok: true })

  // Native command round-trip against exact backend envelope contract
  const calls = []
  await withMockPyWebview(
    {
      get_hotkey_settings() {
        calls.push(['get_hotkey_settings'])
        return {
          ok: true,
          data: {
            enabled: true,
            accelerator: 'Alt+Space',
            focus_search: true,
            registered: true,
            status: 'active',
            error: null,
            default_accelerator: 'Alt+Space',
          },
        }
      },
      set_hotkey_settings(payload) {
        calls.push(['set_hotkey_settings', payload])
        if (payload.accelerator === 'BadKey') {
          return {
            ok: false,
            error: { code: 'INVALID_ARGUMENT', message: '不支持的快捷键组合' },
          }
        }
        if (payload.accelerator === 'Ctrl+Shift+U') {
          return {
            ok: true,
            data: {
              enabled: true,
              accelerator: 'Alt+Space',
              focus_search: payload.focus_search,
              registered: true,
              status: 'conflict',
              error: 'Ctrl+Shift+U 已被其他软件占用，已保留原热键 Alt+Space',
              default_accelerator: 'Alt+Space',
            },
          }
        }
        return {
          ok: true,
          data: {
            enabled: payload.enabled,
            accelerator: payload.accelerator,
            focus_search: payload.focus_search,
            registered: payload.enabled,
            status: payload.enabled ? 'active' : 'disabled',
            error: null,
            default_accelerator: 'Alt+Space',
          },
        }
      },
      hide_to_tray() {
        calls.push(['hide_to_tray'])
        return { ok: true, data: { ok: true } }
      },
    },
    async () => {
      const initial = await getHotkeySettings()
      assert.equal(initial.accelerator, 'Alt+Space')
      assert.equal(initial.status, 'active')

      // ok: false INVALID_ARGUMENT rejects with backend Chinese message
      await assert.rejects(
        () => setHotkeySettings({ enabled: true, accelerator: 'BadKey', focus_search: true }),
        err => err.code === 'INVALID_ARGUMENT' && err.message.includes('不支持的快捷键组合'),
      )

      // ok: true with data.status === 'conflict' resolves so controller can display backend reason + rollback
      const conflictRes = await setHotkeySettings({
        enabled: true,
        accelerator: 'Ctrl+Shift+U',
        focus_search: true,
      })
      assert.equal(conflictRes.status, 'conflict')
      assert.equal(conflictRes.accelerator, 'Alt+Space')
      assert.match(conflictRes.error ?? '', /已被其他软件占用/)

      // hide_to_tray returns { ok: true, data: { ok: true } }
      const hidden = await hideToTray()
      assert.deepEqual(hidden, { ok: true })
    },
  )

  assert.deepEqual(
    calls.map(c => c[0]),
    ['get_hotkey_settings', 'set_hotkey_settings', 'set_hotkey_settings', 'hide_to_tray'],
  )
})

test('hotkey status display: formats active, conflict, disabled, error, and no-bridge states clearly', () => {
  const active = describeHotkeyStatus(
    {
      enabled: true,
      accelerator: 'Alt+Space',
      focus_search: true,
      registered: true,
      status: 'active',
      error: null,
      default_accelerator: 'Alt+Space',
    },
    true,
  )
  assert.equal(active.chipLabel, '已生效')
  assert.equal(active.chipTone, 'on')
  assert.equal(active.alertMessage, null)

  const conflict = describeHotkeyStatus(
    {
      enabled: true,
      accelerator: 'Alt+Space',
      focus_search: true,
      registered: false,
      status: 'conflict',
      error: '热键被系统占用',
      default_accelerator: 'Alt+Space',
    },
    true,
  )
  assert.equal(conflict.chipLabel, '与系统/其他软件冲突')
  assert.equal(conflict.chipTone, 'warn')
  assert.equal(conflict.alertTone, 'warn')
  assert.equal(conflict.alertMessage, '热键被系统占用')

  const disabled = describeHotkeyStatus(
    {
      enabled: false,
      accelerator: 'Alt+Space',
      focus_search: true,
      registered: false,
      status: 'disabled',
      error: null,
      default_accelerator: 'Alt+Space',
    },
    true,
  )
  assert.equal(disabled.chipLabel, '已关闭')
  assert.equal(disabled.chipTone, 'neutral')

  const errorState = describeHotkeyStatus(
    {
      enabled: true,
      accelerator: 'Alt+Space',
      focus_search: true,
      registered: false,
      status: 'error',
      error: 'RegisterHotKey 返回错误码 1409',
      default_accelerator: 'Alt+Space',
    },
    true,
  )
  assert.equal(errorState.chipLabel, '注册异常')
  assert.equal(errorState.chipTone, 'error')
  assert.equal(errorState.alertTone, 'error')
  assert.match(errorState.alertMessage ?? '', /1409/)

  const unsupported = describeHotkeyStatus(
    {
      enabled: false,
      accelerator: 'Alt+Space',
      focus_search: true,
      registered: false,
      status: 'disabled',
      error: null,
      default_accelerator: 'Alt+Space',
    },
    false,
  )
  assert.equal(unsupported.chipLabel, '未连接')
  assert.equal(unsupported.alertMessage, null)
})

test('settings controller hotkey flow: dirty tracking, cancel revert, save success, conflict rollback keeps panel open, ok:false error preserves Chinese message, and no-bridge degrades gracefully', async () => {
  let persistedAppearance = { ...DEFAULT_APPEARANCE }
  let persistedAutostart = { enabled: false, supported: true, conflict: false, error: null }
  let persistedHotkey = {
    enabled: true,
    accelerator: 'Alt+Space',
    focus_search: true,
    registered: true,
    status: 'active',
    error: null,
    default_accelerator: 'Alt+Space',
  }
  const counts = { getHotkey: 0, setHotkey: 0, saveAppearance: 0 }
  let nextHotkeyBehavior = 'ok'

  const api = {
    async getSettings() {
      return {
        appearance: { ...persistedAppearance },
        autostart: { ...persistedAutostart },
      }
    },
    async saveAppearance(appearance) {
      counts.saveAppearance++
      persistedAppearance = { ...appearance }
      return {
        appearance: { ...persistedAppearance },
        autostart: { ...persistedAutostart },
      }
    },
    async resetAppearance() {
      persistedAppearance = { ...DEFAULT_APPEARANCE }
      return {
        appearance: { ...persistedAppearance },
        autostart: { ...persistedAutostart },
      }
    },
    async getHotkeySettings() {
      counts.getHotkey++
      return { ...persistedHotkey }
    },
    async setHotkeySettings(payload) {
      counts.setHotkey++
      if (nextHotkeyBehavior === 'conflict') {
        nextHotkeyBehavior = 'ok'
        // Backend rolls back to original working hotkey and reports status: 'conflict'
        return {
          ...persistedHotkey,
          status: 'conflict',
          error: `快捷键 ${payload.accelerator} 与其他软件冲突，已保留 ${persistedHotkey.accelerator}`,
        }
      }
      if (nextHotkeyBehavior === 'error') {
        nextHotkeyBehavior = 'ok'
        return {
          ...persistedHotkey,
          registered: false,
          status: 'error',
          error: '系统注册热键失败',
        }
      }
      if (nextHotkeyBehavior === 'invalid_arg') {
        nextHotkeyBehavior = 'ok'
        const err = new Error('后端校验拒绝：组合键不被系统允许')
        err.code = 'INVALID_ARGUMENT'
        throw err
      }
      persistedHotkey = {
        enabled: payload.enabled,
        accelerator: payload.accelerator,
        focus_search: payload.focus_search,
        registered: payload.enabled,
        status: payload.enabled ? 'active' : 'disabled',
        error: null,
        default_accelerator: 'Alt+Space',
      }
      return { ...persistedHotkey }
    },
  }

  const ctrl = createSettingsController(api)
  await ctrl.load()
  assert.equal(ctrl.getState().hotkeySupported, true)
  assert.equal(ctrl.getState().savedHotkey.accelerator, 'Alt+Space')
  assert.equal(ctrl.isHotkeyDirty(), false)

  // 1. Draft changes mark dirty; cancel reverts without calling setHotkeySettings
  ctrl.open('general')
  ctrl.updateHotkeyDraft({ accelerator: 'Ctrl+Shift+K', focus_search: false })
  assert.equal(ctrl.isHotkeyDirty(), true)
  assert.equal(ctrl.isDirty(), true)
  assert.equal(counts.setHotkey, 0)

  ctrl.cancel()
  assert.equal(ctrl.getState().open, false)
  assert.equal(ctrl.getState().draftHotkey.accelerator, 'Alt+Space')
  assert.equal(ctrl.getState().draftHotkey.focus_search, true)
  assert.equal(counts.setHotkey, 0)

  // 2. Save succeeds -> persists & closes panel
  ctrl.open('general')
  ctrl.updateHotkeyDraft({ accelerator: 'Ctrl+Shift+U', focus_search: false })
  const okSave = await ctrl.saveAll()
  assert.equal(okSave.ok, true)
  assert.equal(okSave.savedHotkey, true)
  assert.equal(ctrl.getState().open, false)
  assert.equal(ctrl.getState().savedHotkey.accelerator, 'Ctrl+Shift+U')
  assert.equal(ctrl.getState().savedHotkey.focus_search, false)
  assert.equal(ctrl.isHotkeyDirty(), false)

  // 3. Reset default button updates draft to Alt+Space (still unsaved until save)
  ctrl.open('general')
  ctrl.resetHotkeyDraftToDefault()
  assert.equal(ctrl.getState().draftHotkey.accelerator, DEFAULT_HOTKEY_ACCELERATOR)
  assert.equal(ctrl.isHotkeyDirty(), true)
  await ctrl.saveAll()
  assert.equal(ctrl.getState().savedHotkey.accelerator, 'Alt+Space')

  // 4. Conflict (ok:true, data.status === 'conflict') keeps panel OPEN, preserves rollback & conflict msg, does NOT re-read over it
  ctrl.open('general')
  ctrl.updateHotkeyDraft({ accelerator: 'Ctrl+Alt+K' })
  const getBeforeConflict = counts.getHotkey
  nextHotkeyBehavior = 'conflict'
  const conflictRes = await ctrl.saveAll()
  assert.equal(conflictRes.ok, false)
  assert.equal(conflictRes.status, 'conflict')
  assert.equal(ctrl.getState().open, true, 'panel must stay open on hotkey conflict')
  assert.equal(ctrl.getState().savedHotkey.status, 'conflict')
  assert.equal(ctrl.getState().savedHotkey.accelerator, 'Alt+Space')
  assert.match(ctrl.getState().hotkeyError ?? '', /与其他软件冲突/)
  assert.equal(
    counts.getHotkey,
    getBeforeConflict,
    'conflict returned in data must NOT be overwritten by an immediate getHotkeySettings re-read',
  )

  // 5. Registration error (ok:true, data.status === 'error') keeps panel OPEN with error text
  nextHotkeyBehavior = 'error'
  const errRes = await ctrl.saveAll()
  assert.equal(errRes.ok, false)
  assert.equal(errRes.status, 'error')
  assert.equal(ctrl.getState().open, true)
  assert.equal(ctrl.getState().savedHotkey.status, 'error')
  assert.match(ctrl.getState().hotkeyError ?? '', /系统注册热键失败/)

  // 6. Backend ok:false INVALID_ARGUMENT preserves backend Chinese message, keeps panel OPEN, re-reads actual state
  const getBeforeInvalid = counts.getHotkey
  nextHotkeyBehavior = 'invalid_arg'
  const invRes = await ctrl.saveAll()
  assert.equal(invRes.ok, false)
  assert.equal(ctrl.getState().open, true)
  assert.match(ctrl.getState().hotkeyError ?? '', /组合键不被系统允许/)
  assert.equal(counts.getHotkey, getBeforeInvalid + 1)

  // 7. Combined appearance + hotkey save: appearance saves, hotkey conflict switches to general tab and keeps panel open
  ctrl.open('general')
  ctrl.updateHotkeyDraft({ accelerator: 'Ctrl+Shift+M' })
  ctrl.setTab('appearance')
  ctrl.updateDraft({ theme: 'aurora' })
  nextHotkeyBehavior = 'conflict'
  const mixedRes = await ctrl.saveAll()
  assert.equal(mixedRes.ok, false)
  assert.equal(mixedRes.savedAppearance, true)
  assert.equal(mixedRes.savedHotkey, false)
  assert.equal(ctrl.getState().open, true)
  assert.equal(ctrl.getState().activeTab, 'general')
  assert.equal(ctrl.getState().savedAppearance.theme, 'aurora')

  // 8. resetAppearance does NOT modify hotkey settings
  await ctrl.resetAppearance()
  assert.equal(ctrl.getState().savedAppearance.theme, 'deep_space')
  assert.equal(persistedHotkey.accelerator, 'Alt+Space')

  // 9. Graceful no-bridge degradation: (a) no hotkey methods on adapter
  const noBridgeCtrl = createSettingsController({})
  assert.equal(noBridgeCtrl.getState().hotkeySupported, false)
  assert.equal(await noBridgeCtrl.load(), false)
  assert.equal(noBridgeCtrl.getState().hotkeyError, null)

  // (b) older pywebview host throwing BRIDGE_ERROR on get_hotkey_settings
  const legacyHostCtrl = createSettingsController({
    async getSettings() {
      return { appearance: { ...DEFAULT_APPEARANCE }, autostart: { ...persistedAutostart } }
    },
    async getHotkeySettings() {
      const err = new Error('window.pywebview.api.get_hotkey_settings is not available')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
    async setHotkeySettings() {
      const err = new Error('window.pywebview.api.set_hotkey_settings is not available')
      err.code = 'BRIDGE_ERROR'
      throw err
    },
  })
  assert.equal(await legacyHostCtrl.load(true), true)
  assert.equal(legacyHostCtrl.getState().loaded, true)
  assert.equal(legacyHostCtrl.getState().hotkeySupported, false)
  assert.equal(legacyHostCtrl.getState().hotkeyError, null)
})

test('ub:hotkey-show event: focuses empty search, focuses+selects non-empty search, and respects open modals without errors', () => {
  const createInputMock = initialValue => {
    const mockInput = {
      value: initialValue,
      focusCount: 0,
      selectCount: 0,
      focus() {
        this.focusCount++
      },
      select() {
        this.selectCount++
      },
    }
    return mockInput
  }

  // Empty search -> focus only, no select
  const emptyInput = createInputMock('')
  const outEmpty = handleHotkeyShowDetail(
    { focusSearch: true },
    { settingsOpen: false, modalOpen: false, input: emptyInput },
  )
  assert.deepEqual(outEmpty, { focused: true, selected: false })
  assert.equal(emptyInput.focusCount, 1)
  assert.equal(emptyInput.selectCount, 0)

  // Non-empty search -> focus + select all for fast replacement
  const filledInput = createInputMock('weixin')
  const outFilled = handleHotkeyShowDetail(
    { focusSearch: true },
    { settingsOpen: false, modalOpen: false, input: filledInput },
  )
  assert.deepEqual(outFilled, { focused: true, selected: true })
  assert.equal(filledInput.focusCount, 1)
  assert.equal(filledInput.selectCount, 1)

  // focusSearch: false or missing detail -> no-op
  const ignoredInput = createInputMock('abc')
  assert.equal(
    handleHotkeyShowDetail(
      { focusSearch: false },
      { settingsOpen: false, modalOpen: false, input: ignoredInput },
    ).focused,
    false,
  )
  assert.equal(
    handleHotkeyShowDetail(null, { settingsOpen: false, modalOpen: false, input: ignoredInput })
      .focused,
    false,
  )
  assert.equal(ignoredInput.focusCount, 0)

  // Settings open or modal open -> does NOT steal focus, zero errors
  const blockedInput = createInputMock('abc')
  assert.deepEqual(
    handleHotkeyShowDetail(
      { focusSearch: true },
      { settingsOpen: true, modalOpen: false, input: blockedInput },
    ),
    { focused: false, selected: false, reason: 'modal-open' },
  )
  assert.deepEqual(
    handleHotkeyShowDetail(
      { focusSearch: true },
      { settingsOpen: false, modalOpen: true, input: blockedInput },
    ),
    { focused: false, selected: false, reason: 'modal-open' },
  )
  assert.equal(blockedInput.focusCount, 0)

  // Missing input ref -> safe no-op
  assert.deepEqual(
    handleHotkeyShowDetail({ focusSearch: true }, { settingsOpen: false, modalOpen: false, input: null }),
    { focused: false, selected: false, reason: 'no-input' },
  )

  // Window EventTarget listener integration & clean unsubscribe
  const win = new EventTarget()
  const liveInput = createInputMock('pinyin')
  let settingsOpen = false
  const dispose = bindHotkeyShowListener(win, () => ({
    settingsOpen,
    modalOpen: false,
    input: liveInput,
  }))

  win.dispatchEvent(new CustomEvent(HOTKEY_SHOW_EVENT, { detail: { focusSearch: true } }))
  assert.equal(liveInput.focusCount, 1)
  assert.equal(liveInput.selectCount, 1)

  settingsOpen = true
  win.dispatchEvent(new CustomEvent(HOTKEY_SHOW_EVENT, { detail: { focusSearch: true } }))
  assert.equal(liveInput.focusCount, 1, 'must not steal focus while settings panel is open')

  dispose()
  settingsOpen = false
  win.dispatchEvent(new CustomEvent(HOTKEY_SHOW_EVENT, { detail: { focusSearch: true } }))
  assert.equal(liveInput.focusCount, 1, 'disposed listener must not fire')
})

test('Esc 4-level priority: (1) cancel recording > (2) close modal/settings/drawer > (3) clear search > (4) hide to tray', () => {
  // Active drag still cancels drag safely first
  assert.equal(
    resolveEscapeAction({
      isDragging: true,
      isRecordingHotkey: true,
      settingsOpen: true,
      modalOpen: true,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'cancel-drag',
  )

  // Priority 1: Recording hotkey -> ONLY cancel recording (does NOT close settings or hide)
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: true,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: 'abc',
    }),
    'cancel-hotkey-recording',
  )

  // Priority 2: Settings / modal / auto-rules modal / config import preview / drawer open -> ONLY close overlay (does NOT clear search or hide)
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      autoRulesModalOpen: true,
      configImportConfirmOpen: true,
      settingsOpen: true,
      modalOpen: true,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'close-auto-rules-modal',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      configImportConfirmOpen: true,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: 'abc',
    }),
    'cancel-config-import-preview',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      settingsOpen: true,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: 'abc',
    }),
    'close-settings',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      settingsOpen: false,
      modalOpen: true,
      drawerOpen: false,
      searchQuery: 'abc',
    }),
    'close-modal',
  )
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: true,
      searchQuery: 'abc',
    }),
    'close-drawer',
  )

  // Priority 3: No overlay + non-empty search query -> first Esc clears search
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: 'wx',
    }),
    'clear-search',
  )

  // Priority 4: No overlay + empty search query -> Esc calls hideToTray
  assert.equal(
    resolveEscapeAction({
      isDragging: false,
      isRecordingHotkey: false,
      settingsOpen: false,
      modalOpen: false,
      drawerOpen: false,
      searchQuery: '',
    }),
    'hide-to-tray',
  )
})

test('mock offline preview hotkey simulation & static UI/preview sync contracts', async () => {
  mock.resetMockSettings()

  const init = await mock.getHotkeySettings()
  assert.equal(init.enabled, true)
  assert.equal(init.accelerator, 'Alt+Space')
  assert.equal(init.status, 'active')
  assert.deepEqual(await mock.hideToTray(), { ok: true })

  // Invalid single key rejected with INVALID_ARGUMENT
  await assert.rejects(
    () => mock.setHotkeySettings({ enabled: true, accelerator: 'Space', focus_search: true }),
    err => err.code === 'INVALID_ARGUMENT',
  )

  // Conflict simulation rolls back & preserves previous accelerator
  mock.configureMockHotkeyForTest({}, ['Ctrl+Shift+U'])
  const conflict = await mock.setHotkeySettings({
    enabled: true,
    accelerator: 'Ctrl+Shift+U',
    focus_search: true,
  })
  assert.equal(conflict.status, 'conflict')
  assert.equal(conflict.accelerator, 'Alt+Space')
  assert.match(conflict.error ?? '', /占用/)

  // Disable hotkey
  const disabled = await mock.setHotkeySettings({
    enabled: false,
    accelerator: 'Alt+Space',
    focus_search: false,
  })
  assert.equal(disabled.status, 'disabled')
  assert.equal(disabled.registered, false)

  mock.resetMockSettings()

  // Static contract checks across source and synced preview
  const settingsPanelSrc = readFileSync(path.join(rootDir, 'src', 'SettingsPanel.tsx'), 'utf8')
  const mainSrc = readFileSync(path.join(rootDir, 'src', 'main.tsx'), 'utf8')
  const previewHtml = readFileSync(path.join(rootDir, 'preview', 'preview.html'), 'utf8')

  assert.ok(settingsPanelSrc.includes('id="hotkeySettingsCard"'))
  assert.ok(settingsPanelSrc.includes('id="hotkeyEnabledSwitch"'))
  assert.ok(settingsPanelSrc.includes('id="hotkeyRecorderBtn"'))
  assert.ok(settingsPanelSrc.includes('id="btnResetDefaultHotkey"'))
  assert.ok(settingsPanelSrc.includes('id="hotkeyFocusSearchSwitch"'))
  assert.ok(settingsPanelSrc.includes('id="hotkeyStatusTag"'))
  assert.ok(mainSrc.includes('bindHotkeyShowListener'))
  assert.ok(mainSrc.includes('resolveEscapeAction'))
  assert.ok(mainSrc.includes('hideToTray'))
  assert.ok(previewHtml.includes('hotkeyRecorderBtn'))
  assert.ok(previewHtml.includes('ub:hotkey-show'))
})
