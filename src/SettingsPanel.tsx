import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  AlertTriangle,
  Archive,
  Check,
  CheckCircle2,
  Download,
  FileJson,
  Keyboard,
  Loader2,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Sliders,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import {
  ACCENT_SWATCHES,
  APPEARANCE_THEMES,
  HEX_ACCENT_REGEX,
  getThemePreset,
  resolveAppearance,
  type SettingsControllerState,
  type SettingsTab,
} from './appearance'
import { resolveNextFocusTrapIndex } from './autoRules'
import {
  CONFIG_BACKUP_SAFE_NOTICE,
  CONFIG_BACKUP_SECTION_META,
  formatBackupByteSize,
  formatBackupTimestamp,
  formatSectionCountDetail,
  formatSectionLabelList,
  formatSummaryCompact,
  type ConfigBackupControllerState,
} from './configBackup'
import {
  DEFAULT_HOTKEY_ACCELERATOR,
  captureHotkeyFromEvent,
  describeHotkeyStatus,
  formatHeldModifiers,
  type HotkeyModifier,
} from './hotkey'
import type {
  AppearanceSettings,
  ConfigBackupSection,
  HotkeySettingsPayload,
} from './native/types'

const SETTINGS_TAB_ORDER: readonly SettingsTab[] = ['general', 'appearance', 'backup']

const FOCUSABLE_SELECTOR = [
  'button:not([disabled])',
  '[href]',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ')

function getVisibleFocusables(container: HTMLElement): HTMLElement[] {
  const candidates = Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR))
  return candidates.filter(el => {
    if (el.getAttribute('aria-hidden') === 'true') return false
    const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null
    if (style && (style.display === 'none' || style.visibility === 'hidden')) return false
    return true
  })
}

type Props = {
  state: SettingsControllerState
  backup: ConfigBackupControllerState
  isAppearanceDirty: boolean
  isHotkeyDirty: boolean
  isRecordingHotkey: boolean
  demo: boolean
  onSetTab: (tab: SettingsTab) => void
  onUpdateDraft: (patch: Partial<AppearanceSettings>) => void
  onUpdateHotkeyDraft: (patch: Partial<HotkeySettingsPayload>) => void
  onResetHotkeyDefault: () => void
  onRecordingHotkeyChange: (recording: boolean) => void
  onToggleAutostart: (nextEnabled: boolean) => void
  onRefreshSettings: () => void
  onSaveSettings: () => void
  onResetAppearance: () => void
  onSetIncludeUsageStats: (include: boolean) => void
  onExportConfig: () => void
  onPickImportConfig: () => void
  onToggleImportSection: (section: ConfigBackupSection) => void
  onSelectAllImportSections: () => void
  onCancelImportPreview: () => void
  onConfirmImportConfig: () => void
  onCancel: () => void
}

export const SettingsPanel = memo(function SettingsPanel({
  state,
  backup,
  isAppearanceDirty,
  isHotkeyDirty,
  isRecordingHotkey,
  demo,
  onSetTab,
  onUpdateDraft,
  onUpdateHotkeyDraft,
  onResetHotkeyDefault,
  onRecordingHotkeyChange,
  onToggleAutostart,
  onRefreshSettings,
  onSaveSettings,
  onResetAppearance,
  onSetIncludeUsageStats,
  onExportConfig,
  onPickImportConfig,
  onToggleImportSection,
  onSelectAllImportSections,
  onCancelImportPreview,
  onConfirmImportConfig,
  onCancel,
}: Props) {
  const {
    supported,
    open,
    activeTab,
    draftAppearance,
    autostart,
    busyAutostart,
    busyAppearance,
    autostartError,
    appearanceError,
    hotkeySupported,
    savedHotkey,
    draftHotkey,
    busyHotkey,
    hotkeyError,
  } = state

  const cardRef = useRef<HTMLDivElement>(null)
  const generalTabRef = useRef<HTMLButtonElement>(null)
  const appearanceTabRef = useRef<HTMLButtonElement>(null)
  const backupTabRef = useRef<HTMLButtonElement>(null)
  const hotkeyRecorderRef = useRef<HTMLButtonElement>(null)
  const [hexInput, setHexInput] = useState<string>(draftAppearance.accent ?? '')
  const [hexInvalid, setHexInvalid] = useState(false)
  const [heldModifiers, setHeldModifiers] = useState<HotkeyModifier[]>([])
  const [recorderHint, setRecorderHint] = useState<string | null>(null)

  const isDirty = isAppearanceDirty || isHotkeyDirty
  const busyBackup = backup.busyExporting || backup.busyPicking || backup.busyImporting
  const busySave = busyAppearance || busyHotkey
  const busyAny = busySave || busyBackup

  useEffect(() => {
    setHexInput(draftAppearance.accent ?? '')
    setHexInvalid(false)
  }, [draftAppearance.accent, open])

  useEffect(() => {
    if (!open || activeTab !== 'general') {
      if (isRecordingHotkey) onRecordingHotkeyChange(false)
      setHeldModifiers([])
      setRecorderHint(null)
    }
  }, [open, activeTab, isRecordingHotkey, onRecordingHotkeyChange])

  useEffect(() => {
    if (!isRecordingHotkey) {
      setHeldModifiers([])
    }
  }, [isRecordingHotkey])

  useEffect(() => {
    if (!open) return
    const targetRef =
      activeTab === 'general'
        ? generalTabRef.current
        : activeTab === 'appearance'
          ? appearanceTabRef.current
          : backupTabRef.current
    targetRef?.focus()
  }, [open])

  if (!open) return null

  const activePreset = getThemePreset(draftAppearance.theme)
  const resolved = resolveAppearance(draftAppearance)
  const accentWasAdjusted =
    draftAppearance.accent !== null &&
    resolved.readableAccent.toLowerCase() !== draftAppearance.accent.toLowerCase()

  const autostartInlineError = autostartError || autostart.error
  const autostartToggleDisabled =
    !supported ||
    busyAutostart ||
    !autostart.supported ||
    (autostart.conflict && !autostart.enabled)

  const defaultAccelerator = savedHotkey.default_accelerator || DEFAULT_HOTKEY_ACCELERATOR
  const hotkeyStatus = describeHotkeyStatus(savedHotkey, hotkeySupported, hotkeyError)
  const hotkeyControlsDisabled = !hotkeySupported || busyHotkey

  const headerBadgeText =
    isAppearanceDirty && isHotkeyDirty
      ? '外观与快捷键未保存'
      : isAppearanceDirty
        ? '实时预览·未保存'
        : '快捷键未保存'

  const canSaveDirty =
    !busySave &&
    (!isAppearanceDirty || (supported && !hexInvalid)) &&
    (!isHotkeyDirty || hotkeySupported)

  const generalSaveLabel = busySave
    ? '保存中…'
    : isHotkeyDirty && !isAppearanceDirty
      ? '保存快捷键'
      : isAppearanceDirty && !isHotkeyDirty
        ? '保存外观'
        : '保存更改'

  function stopRecording(clearHint = true) {
    if (isRecordingHotkey) {
      onRecordingHotkeyChange(false)
    }
    setHeldModifiers([])
    if (clearHint) {
      setRecorderHint(null)
    }
  }

  function handleRecorderKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (!isRecordingHotkey) {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault()
        if (!hotkeyControlsDisabled) {
          setRecorderHint(null)
          onRecordingHotkeyChange(true)
        }
      }
      return
    }

    e.preventDefault()
    e.stopPropagation()
    e.nativeEvent.stopImmediatePropagation()

    const captured = captureHotkeyFromEvent({
      key: e.key,
      code: e.code,
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
      repeat: e.repeat,
    })

    if (captured.kind === 'ignore') return
    if (captured.kind === 'cancel') {
      stopRecording(true)
      return
    }
    if (captured.kind === 'pending') {
      setHeldModifiers(captured.modifiers)
      setRecorderHint(null)
      return
    }
    if (captured.kind === 'rejected') {
      setHeldModifiers([])
      setRecorderHint(captured.message)
      return
    }
    onUpdateHotkeyDraft({ accelerator: captured.accelerator })
    stopRecording(true)
  }

  function handleRecorderKeyUp(e: KeyboardEvent<HTMLButtonElement>) {
    if (!isRecordingHotkey) return
    const nextMods = formatHeldModifiers({
      key: '',
      ctrlKey: e.ctrlKey,
      altKey: e.altKey,
      shiftKey: e.shiftKey,
      metaKey: e.metaKey,
    })
    setHeldModifiers(nextMods)
  }

  function focusTabButton(tab: SettingsTab) {
    const map: Record<SettingsTab, HTMLButtonElement | null> = {
      general: generalTabRef.current,
      appearance: appearanceTabRef.current,
      backup: backupTabRef.current,
    }
    map[tab]?.focus()
  }

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    const idx = SETTINGS_TAB_ORDER.indexOf(activeTab)
    if (e.key === 'ArrowRight') {
      e.preventDefault()
      const next = SETTINGS_TAB_ORDER[(idx + 1) % SETTINGS_TAB_ORDER.length]
      onSetTab(next)
      focusTabButton(next)
    } else if (e.key === 'ArrowLeft') {
      e.preventDefault()
      const next =
        SETTINGS_TAB_ORDER[(idx - 1 + SETTINGS_TAB_ORDER.length) % SETTINGS_TAB_ORDER.length]
      onSetTab(next)
      focusTabButton(next)
    } else if (e.key === 'Home') {
      e.preventDefault()
      onSetTab('general')
      focusTabButton('general')
    } else if (e.key === 'End') {
      e.preventDefault()
      onSetTab('backup')
      focusTabButton('backup')
    }
  }

  function handleOverlayKeyDown(e: KeyboardEvent<HTMLDivElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (e.key === 'Tab' && !isRecordingHotkey && cardRef.current) {
      const focusables = getVisibleFocusables(cardRef.current)
      if (focusables.length === 0) return
      const activeEl = document.activeElement as HTMLElement | null
      const currentIdx = activeEl ? focusables.indexOf(activeEl) : -1
      const nextIdx = resolveNextFocusTrapIndex(currentIdx, focusables.length, e.shiftKey)
      if (nextIdx >= 0) {
        e.preventDefault()
        focusables[nextIdx].focus()
      }
    }
  }

  function handleHexTextChange(raw: string) {
    const trimmed = raw.trim()
    setHexInput(trimmed)
    if (trimmed === '') {
      setHexInvalid(false)
      onUpdateDraft({ accent: null })
      return
    }
    const withHash = trimmed.startsWith('#') ? trimmed : `#${trimmed}`
    if (HEX_ACCENT_REGEX.test(withHash)) {
      setHexInvalid(false)
      onUpdateDraft({ accent: withHash.toLowerCase() })
    } else {
      setHexInvalid(true)
    }
  }

  const autostartStatusLabel = !supported
    ? '宿主未提供'
    : !autostart.supported
      ? '不支持'
      : autostart.conflict
        ? '冲突保护'
        : autostart.enabled
          ? '已开启'
          : '已关闭'

  return (
    <div
      id="settingsOverlay"
      className={`modal-overlay settings-overlay${activeTab === 'appearance' ? ' is-appearance-preview' : ''}`}
      role="dialog"
      aria-modal="true"
      aria-labelledby="settingsTitle"
      onKeyDown={handleOverlayKeyDown}
      onClick={e => {
        if (e.target === e.currentTarget && !busyAny) {
          stopRecording(true)
          onCancel()
        }
      }}
    >
      <div ref={cardRef} className="modal-card settings-card custom-scroll">
        <div className="settings-head">
          <div className="settings-title-group">
            <span className="settings-head-icon" aria-hidden="true">
              <Settings size={15} />
            </span>
            <h4 id="settingsTitle" className="modal-title">
              设置
            </h4>
            {isDirty && (
              <span id="settingsPreviewBadge" className="settings-preview-badge">
                {headerBadgeText}
              </span>
            )}
          </div>
          <button
            id="settingsCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭设置"
            disabled={busyAny}
            onClick={() => {
              stopRecording(true)
              onCancel()
            }}
          >
            <X size={16} />
          </button>
        </div>

        <div className="settings-tabs" role="tablist" aria-label="设置分类">
          <button
            ref={generalTabRef}
            id="settingsTabGeneral"
            type="button"
            role="tab"
            aria-selected={activeTab === 'general'}
            aria-controls="settingsPanelGeneral"
            tabIndex={activeTab === 'general' ? 0 : -1}
            className={`settings-tab-btn${activeTab === 'general' ? ' is-active' : ''}`}
            onClick={e => {
              onSetTab('general')
              e.currentTarget.focus()
            }}
            onKeyDown={handleTabKeyDown}
          >
            <Sliders size={13} className="shrink-0" />
            <span>常规</span>
          </button>
          <button
            ref={appearanceTabRef}
            id="settingsTabAppearance"
            type="button"
            role="tab"
            aria-selected={activeTab === 'appearance'}
            aria-controls="settingsPanelAppearance"
            tabIndex={activeTab === 'appearance' ? 0 : -1}
            className={`settings-tab-btn${activeTab === 'appearance' ? ' is-active' : ''}`}
            onClick={e => {
              onSetTab('appearance')
              e.currentTarget.focus()
            }}
            onKeyDown={handleTabKeyDown}
          >
            <Palette size={13} className="shrink-0" />
            <span>外观</span>
          </button>
          <button
            ref={backupTabRef}
            id="settingsTabBackup"
            type="button"
            role="tab"
            aria-selected={activeTab === 'backup'}
            aria-controls="settingsPanelBackup"
            tabIndex={activeTab === 'backup' ? 0 : -1}
            className={`settings-tab-btn${activeTab === 'backup' ? ' is-active' : ''}`}
            onClick={e => {
              onSetTab('backup')
              e.currentTarget.focus()
            }}
            onKeyDown={handleTabKeyDown}
          >
            <Archive size={13} className="shrink-0" />
            <span>备份与还原</span>
          </button>
        </div>

        {activeTab === 'general' ? (
          <div
            id="settingsPanelGeneral"
            role="tabpanel"
            aria-labelledby="settingsTabGeneral"
            className="settings-section"
          >
            <div className="settings-card-box">
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title-line">
                    <span className="settings-row-title">Windows 登录自启动</span>
                    <span
                      id="autostartStatusTag"
                      className={`settings-status-chip${
                        autostart.conflict
                          ? ' is-warn'
                          : autostart.enabled
                            ? ' is-on'
                            : ''
                      }`}
                    >
                      {autostartStatusLabel}
                    </span>
                  </div>
                  <p className="settings-row-desc">
                    仅针对当前 Windows 用户登录桌面时自动启动 Universe Box；默认关闭，仅在您显式切换时生效，绝不修改系统级启动项、其他用户配置或桌面文件。
                  </p>
                </div>

                <button
                  id="autostartSwitch"
                  type="button"
                  role="switch"
                  aria-checked={autostart.enabled}
                  aria-label="切换 Windows 当前用户登录自启动"
                  disabled={autostartToggleDisabled}
                  className={`settings-switch${autostart.enabled ? ' is-checked' : ''}`}
                  onClick={() => onToggleAutostart(!autostart.enabled)}
                >
                  <span className="settings-switch-thumb" aria-hidden="true" />
                </button>
              </div>

              {demo && (
                <div className="settings-info-note">
                  离线预览模式仅在内存中模拟开关，不触及系统注册表或启动目录。
                </div>
              )}

              {!supported && (
                <div className="settings-alert is-warn" role="status">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>当前宿主版本尚未提供设置接口，自启动与持久化暂不可用。</span>
                </div>
              )}

              {supported && !autostart.supported && (
                <div className="settings-alert is-warn" role="status">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>当前运行环境不支持 Windows 当前用户登录自启动。</span>
                </div>
              )}

              {autostart.conflict && (
                <div id="autostartConflictBanner" className="settings-alert is-warn" role="alert">
                  <ShieldAlert size={14} className="shrink-0" />
                  <div className="settings-alert-body">
                    <span>
                      检测到同名冲突的 Windows 登录启动项，已启用冲突保护拒绝覆盖原项。请先清理冲突项后重新检测。
                    </span>
                    <button
                      type="button"
                      className="settings-inline-btn"
                      disabled={busyAutostart}
                      onClick={onRefreshSettings}
                    >
                      <RefreshCw size={11} />
                      <span>重新检测</span>
                    </button>
                  </div>
                </div>
              )}

              {autostartInlineError && (
                <div id="autostartErrorBanner" className="settings-alert is-error" role="alert">
                  <AlertTriangle size={14} className="shrink-0" />
                  <div className="settings-alert-body">
                    <span>{autostartInlineError}</span>
                    <button
                      type="button"
                      className="settings-inline-btn"
                      disabled={busyAutostart}
                      onClick={onRefreshSettings}
                    >
                      <RefreshCw size={11} />
                      <span>重读实际状态</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div id="hotkeySettingsCard" className="settings-card-box settings-compact-stack">
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title-line">
                    <Keyboard size={13} className="settings-accent-icon" aria-hidden="true" />
                    <span className="settings-row-title">启用全局快捷键呼出 / 收起</span>
                    <span
                      id="hotkeyStatusTag"
                      className={`settings-status-chip${
                        hotkeyStatus.chipTone === 'on'
                          ? ' is-on'
                          : hotkeyStatus.chipTone === 'warn'
                            ? ' is-warn'
                            : hotkeyStatus.chipTone === 'error'
                              ? ' is-error'
                              : ''
                      }`}
                    >
                      {hotkeyStatus.chipLabel}
                    </span>
                  </div>
                  <p className="settings-row-desc">
                    任意界面按下组合键一键呼出或收起 Universe Box；窗口内无弹窗且搜索词为空时按 Esc 可收进系统托盘。
                  </p>
                </div>

                <button
                  id="hotkeyEnabledSwitch"
                  type="button"
                  role="switch"
                  aria-checked={draftHotkey.enabled}
                  aria-label="启用全局快捷键呼出或收起"
                  disabled={hotkeyControlsDisabled}
                  className={`settings-switch${draftHotkey.enabled ? ' is-checked' : ''}`}
                  onClick={() => onUpdateHotkeyDraft({ enabled: !draftHotkey.enabled })}
                >
                  <span className="settings-switch-thumb" aria-hidden="true" />
                </button>
              </div>

              <div className="settings-divider" aria-hidden="true" />

              <div className="hotkey-recorder-block">
                <div className="settings-field-head">
                  <span className="modal-label m-0">呼出快捷键</span>
                  <span className="settings-field-hint">
                    {isRecordingHotkey
                      ? '请按下修饰键 + 主键，Esc 取消'
                      : '至少含 1 个修饰键（Ctrl/Alt/Shift/Win）'}
                  </span>
                </div>

                <div className="hotkey-recorder-row">
                  <button
                    ref={hotkeyRecorderRef}
                    id="hotkeyRecorderBtn"
                    type="button"
                    aria-pressed={isRecordingHotkey}
                    aria-label="录制全局快捷键"
                    disabled={hotkeyControlsDisabled}
                    className={`hotkey-recorder-btn${isRecordingHotkey ? ' is-recording' : ''}${
                      !draftHotkey.enabled ? ' is-dimmed' : ''
                    }`}
                    onClick={() => {
                      if (hotkeyControlsDisabled) return
                      if (isRecordingHotkey) {
                        stopRecording(true)
                      } else {
                        setRecorderHint(null)
                        onRecordingHotkeyChange(true)
                        hotkeyRecorderRef.current?.focus()
                      }
                    }}
                    onKeyDown={handleRecorderKeyDown}
                    onKeyUp={handleRecorderKeyUp}
                    onBlur={() => {
                      if (isRecordingHotkey) {
                        stopRecording(false)
                      }
                    }}
                  >
                    {isRecordingHotkey ? (
                      <span className="hotkey-recording-text">
                        {heldModifiers.length > 0
                          ? `${heldModifiers.join(' + ')} + …`
                          : '按下新的组合键…'}
                      </span>
                    ) : (
                      <>
                        <kbd id="hotkeyValueKbd" className="hotkey-kbd">
                          {draftHotkey.accelerator}
                        </kbd>
                        <span className="hotkey-record-cue">点击录制</span>
                      </>
                    )}
                  </button>

                  <button
                    id="btnResetDefaultHotkey"
                    type="button"
                    className="settings-reset-btn hotkey-default-btn"
                    title={`恢复默认快捷键 ${defaultAccelerator}`}
                    disabled={
                      hotkeyControlsDisabled || draftHotkey.accelerator === defaultAccelerator
                    }
                    onClick={() => {
                      stopRecording(true)
                      onResetHotkeyDefault()
                    }}
                  >
                    <RotateCcw size={11} />
                    <span>恢复默认 {defaultAccelerator}</span>
                  </button>
                </div>

                {recorderHint ? (
                  <div
                    id="hotkeyRecorderHint"
                    className="settings-inline-warn"
                    role="status"
                    aria-live="polite"
                  >
                    {recorderHint}
                  </div>
                ) : isRecordingHotkey ? (
                  <div
                    id="hotkeyRecorderHint"
                    className="settings-inline-info"
                    role="status"
                    aria-live="polite"
                  >
                    正在录制，按 Esc 退出录制态且不改动当前键位。
                  </div>
                ) : null}
              </div>

              <div className="settings-divider" aria-hidden="true" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title-line">
                    <span className="settings-row-title">呼出时自动聚焦搜索框</span>
                  </div>
                  <p className="settings-row-desc">
                    通过全局快捷键唤起主窗口时自动聚焦顶部搜索框；若已有搜索词将自动全选，便于直接输入新拼音。
                  </p>
                </div>

                <button
                  id="hotkeyFocusSearchSwitch"
                  type="button"
                  role="switch"
                  aria-checked={draftHotkey.focus_search}
                  aria-label="切换呼出时自动聚焦搜索框"
                  disabled={hotkeyControlsDisabled}
                  className={`settings-switch${draftHotkey.focus_search ? ' is-checked' : ''}`}
                  onClick={() => onUpdateHotkeyDraft({ focus_search: !draftHotkey.focus_search })}
                >
                  <span className="settings-switch-thumb" aria-hidden="true" />
                </button>
              </div>

              {demo && hotkeySupported && (
                <div className="settings-info-note">
                  离线预览模式仅在内存中模拟全局快捷键配置，不会注册系统级热键；托盘收起需在桌面客户端中体验。
                </div>
              )}

              {!hotkeySupported && (
                <div
                  id="hotkeyUnsupportedBanner"
                  className="settings-alert is-warn"
                  role="status"
                >
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>当前运行环境未接入桌面快捷键桥接（纯浏览器或旧版宿主），全局快捷键与托盘收起暂不可用。</span>
                </div>
              )}

              {hotkeySupported && hotkeyStatus.alertMessage && (
                <div
                  id="hotkeyStatusBanner"
                  className={`settings-alert ${hotkeyStatus.alertTone === 'warn' ? 'is-warn' : 'is-error'}`}
                  role="alert"
                >
                  <AlertTriangle size={14} className="shrink-0" />
                  <div className="settings-alert-body">
                    <span>{hotkeyStatus.alertMessage}</span>
                    <button
                      type="button"
                      className="settings-inline-btn"
                      disabled={busyHotkey}
                      onClick={onRefreshSettings}
                    >
                      <RefreshCw size={11} />
                      <span>重读实际状态</span>
                    </button>
                  </div>
                </div>
              )}
            </div>

            <div className="settings-footer">
              <span className="settings-footer-note">
                {isRecordingHotkey
                  ? '正在录制快捷键，按 Esc 仅退出录制'
                  : isAppearanceDirty && isHotkeyDirty
                    ? '快捷键与外观有未保存更改'
                    : isHotkeyDirty
                      ? '全局快捷键有未保存更改'
                      : isAppearanceDirty
                        ? '外观有未保存的实时预览'
                        : '按 Esc 可快速关闭面板'}
              </span>
              <div className="settings-footer-actions">
                {isDirty ? (
                  <>
                    <button
                      id="btnCancelGeneralSettings"
                      type="button"
                      className="modal-cancel-btn"
                      disabled={busySave}
                      onClick={() => {
                        stopRecording(true)
                        onCancel()
                      }}
                    >
                      {isAppearanceDirty && !isHotkeyDirty ? '取消预览' : '取消'}
                    </button>
                    <button
                      id="btnSaveGeneralSettings"
                      type="button"
                      className="modal-submit-btn settings-save-btn"
                      disabled={!canSaveDirty}
                      onClick={() => {
                        stopRecording(true)
                        onSaveSettings()
                      }}
                    >
                      {generalSaveLabel}
                    </button>
                  </>
                ) : (
                  <button
                    type="button"
                    className="modal-cancel-btn"
                    onClick={() => {
                      stopRecording(true)
                      onCancel()
                    }}
                  >
                    关闭
                  </button>
                )}
              </div>
            </div>
          </div>
        ) : activeTab === 'appearance' ? (
          <div
            id="settingsPanelAppearance"
            role="tabpanel"
            aria-labelledby="settingsTabAppearance"
            className="settings-section"
          >
            <div>
              <div className="settings-field-head">
                <span className="modal-label m-0">主题预设</span>
                <span className="settings-field-hint">切换立即实时预览，保存后生效</span>
              </div>
              <div id="appearanceThemeGrid" className="theme-preset-grid" role="group" aria-label="主题预设">
                {APPEARANCE_THEMES.map(preset => {
                  const selected = draftAppearance.theme === preset.id
                  return (
                    <button
                      key={preset.id}
                      id={`themePreset-${preset.id}`}
                      type="button"
                      aria-pressed={selected}
                      className={`theme-preset-card${selected ? ' is-active' : ''}`}
                      onClick={() => onUpdateDraft({ theme: preset.id })}
                    >
                      <span
                        className="theme-swatch"
                        style={{ background: preset.swatchBg }}
                        aria-hidden="true"
                      >
                        <span
                          className="theme-swatch-ring"
                          style={{ borderColor: preset.swatchRing }}
                        />
                        <span
                          className="theme-swatch-orb"
                          style={{ background: preset.swatchOrb }}
                        />
                      </span>
                      <span className="theme-preset-meta">
                        <span className="theme-preset-name">{preset.name}</span>
                        <span className="theme-preset-sub">{preset.subtitle}</span>
                      </span>
                      {selected && (
                        <span className="theme-preset-check" aria-hidden="true">
                          <Check size={12} />
                        </span>
                      )}
                    </button>
                  )
                })}
              </div>
            </div>

            <div className="settings-card-box">
              <div className="settings-field-head">
                <span className="modal-label m-0">强调色</span>
                <span className="settings-field-hint">
                  {draftAppearance.accent
                    ? `自定义 ${draftAppearance.accent}`
                    : `跟随预设 (${activePreset.defaultAccent})`}
                </span>
              </div>
              <div className="accent-control-row">
                <button
                  id="btnAccentFollowPreset"
                  type="button"
                  aria-pressed={draftAppearance.accent === null}
                  className={`accent-follow-btn${draftAppearance.accent === null ? ' is-active' : ''}`}
                  onClick={() => onUpdateDraft({ accent: null })}
                >
                  跟随预设
                </button>
                <div className="accent-swatches" role="group" aria-label="快捷强调色">
                  {ACCENT_SWATCHES.map(sw => {
                    const active = draftAppearance.accent === sw.hex
                    return (
                      <button
                        key={sw.hex}
                        type="button"
                        aria-label={`强调色 ${sw.label} ${sw.hex}`}
                        aria-pressed={active}
                        title={`${sw.label} (${sw.hex})`}
                        className={`color-swatch-btn settings-accent-dot${active ? ' is-active' : ''}`}
                        style={{ backgroundColor: sw.hex }}
                        onClick={() => onUpdateDraft({ accent: sw.hex })}
                      />
                    )
                  })}
                </div>
                <div className="accent-custom-inputs">
                  <input
                    id="accentColorPicker"
                    type="color"
                    aria-label="自定义强调色取色器"
                    className="accent-color-picker"
                    value={draftAppearance.accent ?? activePreset.defaultAccent}
                    onChange={e => onUpdateDraft({ accent: e.target.value.toLowerCase() })}
                  />
                  <input
                    id="accentHexInput"
                    type="text"
                    aria-label="强调色十六进制值"
                    aria-invalid={hexInvalid}
                    className={`accent-hex-input${hexInvalid ? ' is-invalid' : ''}`}
                    placeholder={activePreset.defaultAccent}
                    maxLength={7}
                    value={hexInput}
                    onChange={e => handleHexTextChange(e.target.value)}
                  />
                </div>
              </div>
              {hexInvalid && (
                <div className="settings-inline-warn">
                  请输入 6 位十六进制色值（如 #38bdf8），或清空恢复跟随预设。
                </div>
              )}
              {accentWasAdjusted && !hexInvalid && (
                <div id="accentAdjustedNotice" className="settings-inline-info">
                  已自动调亮文字以保证当前界面可读性，所选颜色不变。
                </div>
              )}
            </div>

            <div className="settings-card-box settings-compact-stack">
              <div className="settings-slider-group">
                <div className="settings-field-head">
                  <label htmlFor="stardustDensitySlider" className="modal-label m-0">
                    星尘密度
                  </label>
                  <span id="stardustDensityValue" className="settings-mono-val">
                    {draftAppearance.stardust_density}
                  </span>
                </div>
                <input
                  id="stardustDensitySlider"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={draftAppearance.stardust_density}
                  className="settings-range"
                  onChange={e =>
                    onUpdateDraft({ stardust_density: Number.parseInt(e.target.value, 10) })
                  }
                />
                <div className="settings-range-ticks" aria-hidden="true">
                  <span>0 极简</span>
                  <span>50 默认</span>
                  <span>100 璀璨</span>
                </div>
              </div>

              <div className="settings-divider" aria-hidden="true" />

              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title-line">
                    <Sparkles size={13} className="settings-accent-icon" />
                    <span className="settings-row-title">柔和动效</span>
                  </div>
                  <p className="settings-row-desc">
                    平滑界面过渡、微光脉冲与主星微倾斜反馈；关闭后更克制静态，不影响星系暂停开关与星球主题。
                  </p>
                </div>
                <button
                  id="softMotionSwitch"
                  type="button"
                  role="switch"
                  aria-checked={draftAppearance.soft_motion}
                  aria-label="切换柔和动效"
                  className={`settings-switch${draftAppearance.soft_motion ? ' is-checked' : ''}`}
                  onClick={() => onUpdateDraft({ soft_motion: !draftAppearance.soft_motion })}
                >
                  <span className="settings-switch-thumb" aria-hidden="true" />
                </button>
              </div>
            </div>

            {appearanceError && (
              <div id="appearanceErrorBanner" className="settings-alert is-error" role="alert">
                <AlertTriangle size={14} className="shrink-0" />
                <div className="settings-alert-body">
                  <span>{appearanceError}</span>
                  <button
                    type="button"
                    className="settings-inline-btn"
                    disabled={busyAppearance}
                    onClick={onRefreshSettings}
                  >
                    <RefreshCw size={11} />
                    <span>重读实际状态</span>
                  </button>
                </div>
              </div>
            )}

            <div className="settings-footer">
              <button
                id="btnResetAppearance"
                type="button"
                className="settings-reset-btn"
                title="仅重置外观为深空默认，不影响开机自启或桌面归类"
                disabled={busyAppearance || !supported}
                onClick={onResetAppearance}
              >
                <RotateCcw size={12} />
                <span>重置外观</span>
              </button>

              <div className="settings-footer-actions">
                <button
                  id="btnCancelSettings"
                  type="button"
                  className="modal-cancel-btn"
                  disabled={busySave}
                  onClick={() => {
                    stopRecording(true)
                    onCancel()
                  }}
                >
                  取消
                </button>
                <button
                  id="btnSaveAppearance"
                  type="button"
                  className="modal-submit-btn settings-save-btn"
                  disabled={busySave || !supported || hexInvalid}
                  onClick={() => {
                    stopRecording(true)
                    onSaveSettings()
                  }}
                >
                  {busySave ? '保存中…' : '保存'}
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            id="settingsPanelBackup"
            role="tabpanel"
            aria-labelledby="settingsTabBackup"
            className="settings-section"
          >
            <div id="configExportCard" className="settings-card-box settings-compact-stack">
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title-line">
                    <FileJson size={13} className="settings-accent-icon" aria-hidden="true" />
                    <span className="settings-row-title">导出本地配置</span>
                    <span className="settings-status-chip">纯本地 JSON</span>
                  </div>
                  <p className="settings-row-desc">
                    备份星系结构、桌面归类、置顶、外观主题、全局快捷键、启动方案、别名备注与自动归类规则到本地 JSON 文件。
                  </p>
                </div>
              </div>

              <label className="backup-checkbox-row" htmlFor="backupIncludeUsageCheckbox">
                <input
                  id="backupIncludeUsageCheckbox"
                  type="checkbox"
                  checked={backup.includeUsageStats}
                  disabled={!backup.supported || busyBackup}
                  onChange={e => onSetIncludeUsageStats(e.target.checked)}
                />
                <span>包含使用频次与最近打开统计</span>
              </label>

              <div className="backup-actions-row">
                <button
                  id="btnExportConfig"
                  type="button"
                  className="modal-submit-btn settings-save-btn backup-primary-btn"
                  disabled={!backup.supported || busyBackup}
                  aria-busy={backup.busyExporting}
                  onClick={onExportConfig}
                >
                  {backup.busyExporting ? (
                    <Loader2 size={13} className="launch-spin-icon" />
                  ) : (
                    <Download size={13} />
                  )}
                  <span>{backup.busyExporting ? '正在导出…' : '导出配置为 JSON'}</span>
                </button>
              </div>

              {backup.exportError && (
                <div id="configExportError" className="settings-alert is-error" role="alert">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{backup.exportError}</span>
                </div>
              )}

              {backup.lastExport && (
                <div id="configExportResult" className="backup-result-box" role="status">
                  <div className="backup-result-head">
                    <CheckCircle2 size={13} className="backup-ok-icon shrink-0" />
                    <span>已导出本地备份（{formatBackupByteSize(backup.lastExport.byteSize)}）</span>
                  </div>
                  <div className="backup-path-code" title={backup.lastExport.path}>
                    {backup.lastExport.path}
                  </div>
                  <div className="backup-result-meta">
                    <span>摘要：{formatSummaryCompact(backup.lastExport.summary)}</span>
                    <span>
                      分区（{backup.lastExport.sectionsIncluded.length}）：
                      {formatSectionLabelList(backup.lastExport.sectionsIncluded)}
                    </span>
                  </div>
                </div>
              )}
            </div>

            <div id="configImportCard" className="settings-card-box settings-compact-stack">
              <div className="settings-row">
                <div className="settings-row-info">
                  <div className="settings-row-title-line">
                    <Upload size={13} className="settings-accent-icon" aria-hidden="true" />
                    <span className="settings-row-title">从本地备份还原</span>
                    {backup.pendingImport && (
                      <span className="settings-status-chip is-warn">待确认</span>
                    )}
                  </div>
                  <p className="settings-row-desc">
                    先解析并核对备份摘要与分区，确认后再执行还原；损坏或无效文件会被直接拦截，不改动现网配置。
                  </p>
                </div>
              </div>

              <div className="backup-actions-row">
                <button
                  id="btnPickImportConfig"
                  type="button"
                  className="modal-secondary-btn backup-secondary-btn"
                  disabled={!backup.supported || busyBackup}
                  aria-busy={backup.busyPicking}
                  onClick={onPickImportConfig}
                >
                  {backup.busyPicking ? (
                    <Loader2 size={13} className="launch-spin-icon" />
                  ) : (
                    <Upload size={13} />
                  )}
                  <span>
                    {backup.busyPicking
                      ? '正在读取备份…'
                      : backup.pendingImport
                        ? '重新选择备份文件'
                        : '选择备份文件导入'}
                  </span>
                </button>
              </div>

              {backup.importError && (
                <div id="configImportError" className="settings-alert is-error" role="alert">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{backup.importError}</span>
                </div>
              )}

              {backup.pendingImport && (
                <div
                  id="configImportPreview"
                  className="backup-preview-box"
                  role="region"
                  aria-label="导入前预览确认"
                >
                  <div className="backup-preview-head">
                    <span className="backup-preview-title">导入前预览确认</span>
                    <button
                      id="btnCancelImportPreview"
                      type="button"
                      className="settings-inline-btn"
                      disabled={backup.busyImporting}
                      onClick={onCancelImportPreview}
                    >
                      取消预览
                    </button>
                  </div>

                  <div className="backup-meta-grid">
                    <div className="backup-meta-item">
                      <span className="backup-meta-label">文件</span>
                      <span className="backup-path-code" title={backup.pendingImport.path}>
                        {backup.pendingImport.path}
                      </span>
                    </div>
                    <div className="backup-meta-row">
                      <span>
                        备份时间：{formatBackupTimestamp(backup.pendingImport.exportedAt)}
                      </span>
                      <span>
                        版本：v{String(backup.pendingImport.backupVersion)}
                        {backup.pendingImport.appVersion
                          ? ` · App ${backup.pendingImport.appVersion}`
                          : ''}
                      </span>
                    </div>
                  </div>

                  <div id="configImportSummaryChips" className="backup-summary-chips">
                    <span className="backup-summary-chip">
                      星球 {backup.pendingImport.summary.targetCount}
                    </span>
                    <span className="backup-summary-chip">
                      归类 {backup.pendingImport.summary.assignmentCount}
                    </span>
                    <span className="backup-summary-chip">
                      置顶 {backup.pendingImport.summary.pinnedCount}
                    </span>
                    <span className="backup-summary-chip">
                      规则 {backup.pendingImport.summary.ruleCount}
                    </span>
                    {backup.pendingImport.summary.externalCount > 0 && (
                      <span className="backup-summary-chip">
                        外部 {backup.pendingImport.summary.externalCount}
                      </span>
                    )}
                    {backup.pendingImport.summary.launchProfileCount > 0 && (
                      <span className="backup-summary-chip">
                        启动方案 {backup.pendingImport.summary.launchProfileCount}
                      </span>
                    )}
                    {backup.pendingImport.summary.itemMetaCount > 0 && (
                      <span className="backup-summary-chip">
                        别名备注 {backup.pendingImport.summary.itemMetaCount}
                      </span>
                    )}
                    {backup.pendingImport.summary.usageStatsCount > 0 && (
                      <span className="backup-summary-chip">
                        使用统计 {backup.pendingImport.summary.usageStatsCount}
                      </span>
                    )}
                  </div>

                  <div className="backup-sections-block">
                    <div className="backup-sections-head">
                      <span>
                        勾选要还原的分区（{backup.selectedImportSections.length}/
                        {backup.pendingImport.availableSections.length}）
                      </span>
                      {backup.selectedImportSections.length <
                        backup.pendingImport.availableSections.length && (
                        <button
                          id="btnSelectAllImportSections"
                          type="button"
                          className="settings-inline-btn"
                          disabled={backup.busyImporting}
                          onClick={onSelectAllImportSections}
                        >
                          全选
                        </button>
                      )}
                    </div>
                    <div id="configImportSectionsList" className="backup-section-list">
                      {backup.pendingImport.availableSections.map(sec => {
                        const checked = backup.selectedImportSections.includes(sec)
                        const meta = CONFIG_BACKUP_SECTION_META[sec]
                        const detail = formatSectionCountDetail(sec, backup.pendingImport!.summary)
                        return (
                          <label
                            key={sec}
                            htmlFor={`importSection-${sec}`}
                            className={`backup-section-item${checked ? ' is-checked' : ''}`}
                          >
                            <input
                              id={`importSection-${sec}`}
                              type="checkbox"
                              checked={checked}
                              disabled={backup.busyImporting}
                              onChange={() => onToggleImportSection(sec)}
                            />
                            <span className="backup-section-text">
                              <span className="backup-section-name">{meta.label}</span>
                              <span className="backup-section-detail">{detail}</span>
                            </span>
                          </label>
                        )
                      })}
                    </div>
                  </div>

                  {backup.pendingImport.warnings.length > 0 && (
                    <div id="configImportPreviewWarnings" className="settings-alert is-warn" role="status">
                      <AlertTriangle size={14} className="shrink-0" />
                      <div className="settings-alert-body">
                        {backup.pendingImport.warnings.map((w, idx) => (
                          <span key={idx}>{w}</span>
                        ))}
                      </div>
                    </div>
                  )}

                  <div id="configImportSafetyNotice" className="backup-safety-note">
                    <ShieldCheck size={14} className="shrink-0 settings-accent-icon" />
                    <span>{CONFIG_BACKUP_SAFE_NOTICE}。</span>
                  </div>

                  <div className="backup-confirm-actions">
                    <button
                      id="btnDismissImportPreview"
                      type="button"
                      className="modal-cancel-btn"
                      disabled={backup.busyImporting}
                      onClick={onCancelImportPreview}
                    >
                      退出预览
                    </button>
                    <button
                      id="btnConfirmImportConfig"
                      type="button"
                      className="modal-submit-btn settings-save-btn"
                      disabled={
                        backup.busyImporting || backup.selectedImportSections.length === 0
                      }
                      aria-busy={backup.busyImporting}
                      onClick={onConfirmImportConfig}
                    >
                      {backup.busyImporting ? (
                        <Loader2 size={13} className="launch-spin-icon" />
                      ) : (
                        <Check size={13} />
                      )}
                      <span>{backup.busyImporting ? '正在还原…' : '确认还原配置'}</span>
                    </button>
                  </div>
                </div>
              )}

              {backup.lastImport && !backup.pendingImport && (
                <div id="configImportResult" className="backup-result-box" role="status">
                  <div className="backup-result-head">
                    <CheckCircle2 size={13} className="backup-ok-icon shrink-0" />
                    <span>
                      已完成配置还原（已同步 {backup.lastImport.importedSections.length} 个分区）
                    </span>
                  </div>
                  <div className="backup-result-meta">
                    <span>
                      已还原：{formatSectionLabelList(backup.lastImport.importedSections)}
                    </span>
                    {backup.lastImport.skippedSections.length > 0 && (
                      <span>
                        已跳过：{formatSectionLabelList(backup.lastImport.skippedSections)}
                      </span>
                    )}
                    {backup.lastImport.backupPath && (
                      <span>
                        还原前自动恢复备份：
                        <span
                          className="backup-path-inline"
                          title={backup.lastImport.backupPath}
                        >
                          {backup.lastImport.backupPath}
                        </span>
                      </span>
                    )}
                  </div>
                  {backup.lastImport.warnings.length > 0 && (
                    <div id="configImportResultWarnings" className="settings-alert is-warn">
                      <AlertTriangle size={14} className="shrink-0" />
                      <div className="settings-alert-body">
                        {backup.lastImport.warnings.map((w, idx) => (
                          <span key={idx}>{w}</span>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {demo && backup.supported && (
              <div className="settings-info-note">
                离线预览模式使用内存虚拟备份文件模拟导出、预览与选择性还原，不读写本地磁盘。
              </div>
            )}

            {!backup.supported && (
              <div id="configBackupUnsupportedBanner" className="settings-alert is-warn" role="status">
                <AlertTriangle size={14} className="shrink-0" />
                <span>当前运行环境未接入配置备份桥接（纯浏览器或旧版宿主），暂不可导入或导出本地配置。</span>
              </div>
            )}

            <div className="settings-footer">
              <span className="settings-footer-note">
                {backup.pendingImport
                  ? '按 Esc 优先退出导入预览，再按关闭设置'
                  : '纯本地 JSON 备份，不上传数据，不修改开机自启'}
              </span>
              <div className="settings-footer-actions">
                <button
                  id="btnCloseBackupSettings"
                  type="button"
                  className="modal-cancel-btn"
                  disabled={busyAny}
                  onClick={() => {
                    stopRecording(true)
                    onCancel()
                  }}
                >
                  关闭
                </button>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  )
})
