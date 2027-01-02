import type {
  HotkeySettingsPayload,
  HotkeySettingsState,
  HotkeyStatus,
} from './native/types'

export const DEFAULT_HOTKEY_ACCELERATOR = 'Alt+Space'
export const HOTKEY_SHOW_EVENT = 'ub:hotkey-show'

export type HotkeyModifier = 'Ctrl' | 'Alt' | 'Shift' | 'Win'

const MODIFIER_ORDER: readonly HotkeyModifier[] = ['Ctrl', 'Alt', 'Shift', 'Win']

const MODIFIER_ALIASES: Readonly<Record<string, HotkeyModifier>> = {
  ctrl: 'Ctrl',
  control: 'Ctrl',
  alt: 'Alt',
  option: 'Alt',
  shift: 'Shift',
  win: 'Win',
  windows: 'Win',
  meta: 'Win',
  super: 'Win',
  cmd: 'Win',
  command: 'Win',
}

const PURE_MODIFIER_KEYS = new Set([
  'Control',
  'Alt',
  'Shift',
  'Meta',
  'OS',
  'AltGraph',
])

const PURE_MODIFIER_CODES = new Set([
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'ShiftLeft',
  'ShiftRight',
  'MetaLeft',
  'MetaRight',
  'OSLeft',
  'OSRight',
])

const COMMON_KEY_ALIASES: Readonly<Record<string, string>> = {
  space: 'Space',
  spacebar: 'Space',
  ' ': 'Space',
  tab: 'Tab',
  enter: 'Enter',
  return: 'Enter',
  backspace: 'Backspace',
  insert: 'Insert',
  ins: 'Insert',
  delete: 'Delete',
  del: 'Delete',
  home: 'Home',
  end: 'End',
  pageup: 'PageUp',
  pgup: 'PageUp',
  pagedown: 'PageDown',
  pgdn: 'PageDown',
  up: 'Up',
  arrowup: 'Up',
  down: 'Down',
  arrowdown: 'Down',
  left: 'Left',
  arrowleft: 'Left',
  right: 'Right',
  arrowright: 'Right',
  backquote: '`',
  tilde: '`',
  '`': '`',
  minus: '-',
  '-': '-',
  equal: '=',
  '=': '=',
  bracketleft: '[',
  '[': '[',
  bracketright: ']',
  ']': ']',
  backslash: '\\',
  '\\': '\\',
  semicolon: ';',
  ';': ';',
  quote: "'",
  "'": "'",
  comma: ',',
  ',': ',',
  period: '.',
  '.': '.',
  slash: '/',
  '/': '/',
}

const CODE_TO_MAIN_KEY: Readonly<Record<string, string>> = {
  Space: 'Space',
  Tab: 'Tab',
  Enter: 'Enter',
  NumpadEnter: 'Enter',
  Backspace: 'Backspace',
  Insert: 'Insert',
  Delete: 'Delete',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Backquote: '`',
  Minus: '-',
  Equal: '=',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
  Semicolon: ';',
  Quote: "'",
  Comma: ',',
  Period: '.',
  Slash: '/',
}

export const DEFAULT_HOTKEY_SETTINGS: Readonly<HotkeySettingsState> = Object.freeze({
  enabled: false,
  accelerator: DEFAULT_HOTKEY_ACCELERATOR,
  focus_search: true,
  registered: false,
  status: 'disabled',
  error: null,
  default_accelerator: DEFAULT_HOTKEY_ACCELERATOR,
})

export type HotkeyValidationResult =
  | { ok: true; accelerator: string; modifiers: HotkeyModifier[]; key: string }
  | {
      ok: false
      code: 'EMPTY' | 'MISSING_MODIFIER' | 'MISSING_KEY' | 'MULTIPLE_KEYS' | 'UNSUPPORTED_KEY'
      message: string
    }

export type HotkeyCaptureResult =
  | { kind: 'cancel' }
  | { kind: 'ignore' }
  | { kind: 'pending'; modifiers: HotkeyModifier[] }
  | { kind: 'captured'; accelerator: string }
  | { kind: 'rejected'; code: 'MISSING_MODIFIER' | 'UNSUPPORTED_KEY'; message: string }

export type HotkeyKeyEventLike = {
  key: string
  code?: string
  ctrlKey?: boolean
  altKey?: boolean
  shiftKey?: boolean
  metaKey?: boolean
  repeat?: boolean
}

export function normalizeMainKeyToken(raw: string): string | null {
  const token = raw.trim()
  if (!token) return null
  if (/^[a-zA-Z]$/.test(token)) {
    return token.toUpperCase()
  }
  if (/^[0-9]$/.test(token)) {
    return token
  }
  const fnMatch = token.match(/^f([1-9]|1[0-2])$/i)
  if (fnMatch) {
    return `F${fnMatch[1]}`
  }
  const lower = token.toLowerCase()
  if (lower in COMMON_KEY_ALIASES) {
    return COMMON_KEY_ALIASES[lower]
  }
  return null
}

function resolveMainKeyFromEvent(event: HotkeyKeyEventLike): string | null {
  const code = event.code ?? ''
  if (/^Key[A-Z]$/.test(code)) {
    return code.slice(3)
  }
  if (/^Digit[0-9]$/.test(code)) {
    return code.slice(5)
  }
  if (/^Numpad[0-9]$/.test(code)) {
    return code.slice(6)
  }
  const fnCodeMatch = code.match(/^F([1-9]|1[0-2])$/)
  if (fnCodeMatch) {
    return `F${fnCodeMatch[1]}`
  }
  if (code in CODE_TO_MAIN_KEY) {
    return CODE_TO_MAIN_KEY[code]
  }
  if (event.key === ' ') {
    return 'Space'
  }
  return normalizeMainKeyToken(event.key ?? '')
}

export function formatHeldModifiers(event: HotkeyKeyEventLike): HotkeyModifier[] {
  const mods: HotkeyModifier[] = []
  if (event.ctrlKey) mods.push('Ctrl')
  if (event.altKey) mods.push('Alt')
  if (event.shiftKey) mods.push('Shift')
  if (event.metaKey) mods.push('Win')

  // In some synthetic/OS events, key itself is the modifier before flag flips
  if (event.key === 'Control' && !mods.includes('Ctrl')) mods.push('Ctrl')
  if (event.key === 'Alt' && !mods.includes('Alt')) mods.push('Alt')
  if (event.key === 'Shift' && !mods.includes('Shift')) mods.push('Shift')
  if ((event.key === 'Meta' || event.key === 'OS') && !mods.includes('Win')) mods.push('Win')

  return MODIFIER_ORDER.filter(m => mods.includes(m))
}

export function normalizeAccelerator(raw: string): HotkeyValidationResult {
  if (typeof raw !== 'string' || raw.trim().length === 0) {
    return {
      ok: false,
      code: 'EMPTY',
      message: '请录制有效的组合快捷键（如 Alt+Space）',
    }
  }

  const parts = raw
    .split('+')
    .map(part => part.trim())
    .filter(part => part.length > 0)

  if (parts.length === 0) {
    return {
      ok: false,
      code: 'EMPTY',
      message: '请录制有效的组合快捷键（如 Alt+Space）',
    }
  }

  const modSet = new Set<HotkeyModifier>()
  let mainKey: string | null = null

  for (const part of parts) {
    const lower = part.toLowerCase()
    const mod = MODIFIER_ALIASES[lower]
    if (mod) {
      modSet.add(mod)
      continue
    }
    const normalizedKey = normalizeMainKeyToken(part)
    if (!normalizedKey) {
      return {
        ok: false,
        code: 'UNSUPPORTED_KEY',
        message: '该按键暂不支持作为快捷键主键，请改用字母、数字、F1-F12、Space 或常用键',
      }
    }
    if (mainKey !== null && mainKey !== normalizedKey) {
      return {
        ok: false,
        code: 'MULTIPLE_KEYS',
        message: '快捷键仅支持 1 个主键搭配修饰键',
      }
    }
    mainKey = normalizedKey
  }

  if (modSet.size === 0) {
    return {
      ok: false,
      code: 'MISSING_MODIFIER',
      message: '请至少搭配一个修饰键（Ctrl / Alt / Shift / Win），不支持纯单键',
    }
  }

  if (mainKey === null) {
    return {
      ok: false,
      code: 'MISSING_KEY',
      message: '请继续按下主键（如 A-Z、0-9、F1-F12、Space）',
    }
  }

  const modifiers = MODIFIER_ORDER.filter(m => modSet.has(m))
  return {
    ok: true,
    accelerator: [...modifiers, mainKey].join('+'),
    modifiers,
    key: mainKey,
  }
}

export function isValidAccelerator(raw: string): boolean {
  return normalizeAccelerator(raw).ok
}

export function captureHotkeyFromEvent(event: HotkeyKeyEventLike): HotkeyCaptureResult {
  if (event.repeat) {
    return { kind: 'ignore' }
  }

  const modifiers = formatHeldModifiers(event)
  const key = event.key ?? ''
  const code = event.code ?? ''

  // Bare Escape always cancels recording without changing the current binding
  if ((key === 'Escape' || code === 'Escape') && modifiers.length === 0) {
    return { kind: 'cancel' }
  }

  // Pressing only modifier keys waits for the main key
  if (PURE_MODIFIER_KEYS.has(key) || PURE_MODIFIER_CODES.has(code)) {
    return { kind: 'pending', modifiers }
  }

  if (key === 'Escape' || code === 'Escape') {
    return {
      kind: 'rejected',
      code: 'UNSUPPORTED_KEY',
      message: 'Esc 用于退出录制与收起窗口，请改用其他主键',
    }
  }

  const mainKey = resolveMainKeyFromEvent(event)
  if (modifiers.length === 0) {
    return {
      kind: 'rejected',
      code: 'MISSING_MODIFIER',
      message: '请至少搭配一个修饰键（Ctrl / Alt / Shift / Win），不支持纯单键',
    }
  }

  if (!mainKey) {
    return {
      kind: 'rejected',
      code: 'UNSUPPORTED_KEY',
      message: '该按键暂不支持作为快捷键主键，请改用字母、数字、F1-F12、Space 或常用键',
    }
  }

  return {
    kind: 'captured',
    accelerator: [...modifiers, mainKey].join('+'),
  }
}

const VALID_HOTKEY_STATUSES = new Set<HotkeyStatus>(['active', 'disabled', 'conflict', 'error'])

export function normalizeHotkeySettingsState(
  value?: Partial<HotkeySettingsState> | null,
): HotkeySettingsState {
  const defaultAcceleratorRaw =
    typeof value?.default_accelerator === 'string' && value.default_accelerator.trim().length > 0
      ? value.default_accelerator.trim()
      : DEFAULT_HOTKEY_ACCELERATOR
  const defaultNorm = normalizeAccelerator(defaultAcceleratorRaw)
  const default_accelerator = defaultNorm.ok ? defaultNorm.accelerator : DEFAULT_HOTKEY_ACCELERATOR

  const accelRaw =
    typeof value?.accelerator === 'string' && value.accelerator.trim().length > 0
      ? value.accelerator.trim()
      : default_accelerator
  const accelNorm = normalizeAccelerator(accelRaw)
  const accelerator = accelNorm.ok ? accelNorm.accelerator : accelRaw

  const enabled = typeof value?.enabled === 'boolean' ? value.enabled : DEFAULT_HOTKEY_SETTINGS.enabled
  const focus_search =
    typeof value?.focus_search === 'boolean'
      ? value.focus_search
      : DEFAULT_HOTKEY_SETTINGS.focus_search
  const registered =
    typeof value?.registered === 'boolean' ? value.registered : DEFAULT_HOTKEY_SETTINGS.registered
  const status: HotkeyStatus =
    value?.status && VALID_HOTKEY_STATUSES.has(value.status)
      ? value.status
      : enabled && registered
        ? 'active'
        : 'disabled'
  const error = typeof value?.error === 'string' && value.error.trim().length > 0 ? value.error.trim() : null

  return {
    enabled,
    accelerator,
    focus_search,
    registered,
    status,
    error,
    default_accelerator,
  }
}

export function extractHotkeyDraft(
  source: Pick<HotkeySettingsState, 'enabled' | 'accelerator' | 'focus_search'>,
): HotkeySettingsPayload {
  const norm = normalizeAccelerator(source.accelerator)
  return {
    enabled: Boolean(source.enabled),
    accelerator: norm.ok ? norm.accelerator : source.accelerator.trim() || DEFAULT_HOTKEY_ACCELERATOR,
    focus_search: Boolean(source.focus_search),
  }
}

export function isSameHotkeyDraft(
  a: HotkeySettingsPayload,
  b: Pick<HotkeySettingsPayload, 'enabled' | 'accelerator' | 'focus_search'>,
): boolean {
  return (
    a.enabled === b.enabled &&
    a.accelerator === b.accelerator &&
    a.focus_search === b.focus_search
  )
}

export type HotkeyStatusDisplay = {
  chipLabel: string
  chipTone: 'on' | 'warn' | 'error' | 'neutral'
  alertTone: 'warn' | 'error' | null
  alertMessage: string | null
}

export function describeHotkeyStatus(
  state: HotkeySettingsState,
  supported: boolean,
  overrideError?: string | null,
): HotkeyStatusDisplay {
  if (!supported) {
    return {
      chipLabel: '未连接',
      chipTone: 'neutral',
      alertTone: null,
      alertMessage: null,
    }
  }

  const trimmedOverride =
    typeof overrideError === 'string' && overrideError.trim().length > 0
      ? overrideError.trim()
      : null

  if (state.status === 'conflict') {
    return {
      chipLabel: '与系统/其他软件冲突',
      chipTone: 'warn',
      alertTone: 'warn',
      alertMessage:
        trimmedOverride ??
        state.error ??
        `快捷键 ${state.accelerator} 已被系统或其他软件占用，请录制新的组合键。`,
    }
  }

  if (state.status === 'error') {
    return {
      chipLabel: '注册异常',
      chipTone: 'error',
      alertTone: 'error',
      alertMessage:
        trimmedOverride ?? state.error ?? '全局快捷键注册失败，请重试或更换组合键。',
    }
  }

  if (state.status === 'active') {
    return {
      chipLabel: '已生效',
      chipTone: 'on',
      alertTone: trimmedOverride ? 'error' : null,
      alertMessage: trimmedOverride,
    }
  }

  return {
    chipLabel: '已关闭',
    chipTone: 'neutral',
    alertTone: trimmedOverride ? 'error' : null,
    alertMessage: trimmedOverride,
  }
}

export type EscapePriorityContext = {
  isDragging: boolean
  isRecordingHotkey: boolean
  contextMenuOpen?: boolean
  itemMetaModalOpen?: boolean
  missingCleanupOpen?: boolean
  usageClearConfirmOpen?: boolean
  launchConfirmOpen?: boolean
  launchConfigOpen?: boolean
  autoRulesModalOpen?: boolean
  configImportConfirmOpen?: boolean
  settingsOpen: boolean
  modalOpen: boolean
  hasSelection?: boolean
  drawerOpen: boolean
  searchQuery: string
}

export type EscapePriorityAction =
  | 'cancel-drag'
  | 'cancel-hotkey-recording'
  | 'close-context-menu'
  | 'close-item-meta-modal'
  | 'close-missing-cleanup'
  | 'close-usage-clear-confirm'
  | 'close-launch-confirm'
  | 'close-launch-config'
  | 'close-auto-rules-modal'
  | 'cancel-config-import-preview'
  | 'close-settings'
  | 'close-modal'
  | 'clear-selection'
  | 'close-drawer'
  | 'clear-search'
  | 'hide-to-tray'

/**
 * Strict Escape priority for window-wide quick hide to tray:
 * 0. Active drag -> cancel drag (preserve existing drag-and-drop safety)
 * 1. Recording hotkey -> cancel recording only
 * 2. Context menu / alias-note editor / missing cleanup confirm / usage clear confirm / launch confirm / launch config / auto rules modal / settings / modal open -> close overlay only
 * 3. Active multi-select selection -> clear selection only
 * 4. Planet/satellite drawer open -> close drawer only
 * 5. Search box has query -> first Esc clears search query
 * 6. No overlay and search is empty -> hide window to system tray
 */
export function resolveEscapeAction(ctx: EscapePriorityContext): EscapePriorityAction {
  if (ctx.isDragging) return 'cancel-drag'
  if (ctx.isRecordingHotkey) return 'cancel-hotkey-recording'
  if (ctx.contextMenuOpen) return 'close-context-menu'
  if (ctx.itemMetaModalOpen) return 'close-item-meta-modal'
  if (ctx.missingCleanupOpen) return 'close-missing-cleanup'
  if (ctx.usageClearConfirmOpen) return 'close-usage-clear-confirm'
  if (ctx.launchConfirmOpen) return 'close-launch-confirm'
  if (ctx.launchConfigOpen) return 'close-launch-config'
  if (ctx.autoRulesModalOpen) return 'close-auto-rules-modal'
  if (ctx.configImportConfirmOpen) return 'cancel-config-import-preview'
  if (ctx.settingsOpen) return 'close-settings'
  if (ctx.modalOpen) return 'close-modal'
  if (ctx.hasSelection) return 'clear-selection'
  if (ctx.drawerOpen) return 'close-drawer'
  if (ctx.searchQuery.length > 0) return 'clear-search'
  return 'hide-to-tray'
}

export type SearchInputLike = {
  value: string
  focus(): void
  select(): void
}

export type HotkeyShowContext = {
  settingsOpen: boolean
  modalOpen: boolean
  input: SearchInputLike | null
}

export type HotkeyShowOutcome = {
  focused: boolean
  selected: boolean
  reason?: 'focus-disabled' | 'modal-open' | 'no-input'
}

export function handleHotkeyShowDetail(
  detail: unknown,
  ctx: HotkeyShowContext,
): HotkeyShowOutcome {
  const focusSearch =
    Boolean(detail) &&
    typeof detail === 'object' &&
    !Array.isArray(detail) &&
    (detail as { focusSearch?: unknown }).focusSearch === true

  if (!focusSearch) {
    return { focused: false, selected: false, reason: 'focus-disabled' }
  }
  if (ctx.settingsOpen || ctx.modalOpen) {
    return { focused: false, selected: false, reason: 'modal-open' }
  }
  if (!ctx.input) {
    return { focused: false, selected: false, reason: 'no-input' }
  }

  try {
    ctx.input.focus()
    const shouldSelect = typeof ctx.input.value === 'string' && ctx.input.value.length > 0
    if (shouldSelect) {
      ctx.input.select()
    }
    return { focused: true, selected: shouldSelect }
  } catch {
    return { focused: false, selected: false, reason: 'no-input' }
  }
}

export function bindHotkeyShowListener(
  win: Pick<Window, 'addEventListener' | 'removeEventListener'>,
  getContext: () => HotkeyShowContext,
  onOutcome?: (outcome: HotkeyShowOutcome) => void,
): () => void {
  const listener: EventListener = event => {
    const detail = 'detail' in event ? (event as CustomEvent<unknown>).detail : null
    const outcome = handleHotkeyShowDetail(detail, getContext())
    onOutcome?.(outcome)
  }

  win.addEventListener(HOTKEY_SHOW_EVENT, listener)
  return () => {
    win.removeEventListener(HOTKEY_SHOW_EVENT, listener)
  }
}
