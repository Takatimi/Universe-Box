import { memo, useEffect, useRef, useState, type KeyboardEvent } from 'react'
import {
  AlertTriangle,
  Check,
  Keyboard,
  Palette,
  RefreshCw,
  RotateCcw,
  Settings,
  ShieldAlert,
  Sliders,
  Sparkles,
  X,
} from 'lucide-react'
import {
  ACCENT_SWATCHES,
  APPEARANCE_THEMES,
  HEX_ACCENT_REGEX,
  getThemePreset,
  resolveAppearance,
  type SettingsControllerState,
} from './appearance'
import {
  DEFAULT_HOTKEY_ACCELERATOR,
  captureHotkeyFromEvent,
  describeHotkeyStatus,
  formatHeldModifiers,
  type HotkeyModifier,
} from './hotkey'
import type { AppearanceSettings, HotkeySettingsPayload } from './native/types'

type Props = {
  state: SettingsControllerState
  isAppearanceDirty: boolean
  isHotkeyDirty: boolean
  isRecordingHotkey: boolean
  demo: boolean
  onSetTab: (tab: 'general' | 'appearance') => void
  onUpdateDraft: (patch: Partial<AppearanceSettings>) => void
  onUpdateHotkeyDraft: (patch: Partial<HotkeySettingsPayload>) => void
  onResetHotkeyDefault: () => void
  onRecordingHotkeyChange: (recording: boolean) => void
  onToggleAutostart: (nextEnabled: boolean) => void
  onRefreshSettings: () => void
  onSaveSettings: () => void
  onResetAppearance: () => void
  onCancel: () => void
}

export const SettingsPanel = memo(function SettingsPanel({
  state,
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

  const generalTabRef = useRef<HTMLButtonElement>(null)
  const appearanceTabRef = useRef<HTMLButtonElement>(null)
  const hotkeyRecorderRef = useRef<HTMLButtonElement>(null)
  const [hexInput, setHexInput] = useState<string>(draftAppearance.accent ?? '')
  const [hexInvalid, setHexInvalid] = useState(false)
  const [heldModifiers, setHeldModifiers] = useState<HotkeyModifier[]>([])
  const [recorderHint, setRecorderHint] = useState<string | null>(null)

  const isDirty = isAppearanceDirty || isHotkeyDirty
  const busySave = busyAppearance || busyHotkey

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
    const targetRef = activeTab === 'general' ? generalTabRef.current : appearanceTabRef.current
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

  function handleTabKeyDown(e: KeyboardEvent<HTMLButtonElement>) {
    if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
      e.preventDefault()
      const next = activeTab === 'general' ? 'appearance' : 'general'
      onSetTab(next)
      ;(next === 'general' ? generalTabRef.current : appearanceTabRef.current)?.focus()
    } else if (e.key === 'Home') {
      e.preventDefault()
      onSetTab('general')
      generalTabRef.current?.focus()
    } else if (e.key === 'End') {
      e.preventDefault()
      onSetTab('appearance')
      appearanceTabRef.current?.focus()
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
      onClick={e => {
        if (e.target === e.currentTarget && !busySave) {
          stopRecording(true)
          onCancel()
        }
      }}
    >
      <div className="modal-card settings-card custom-scroll">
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
            disabled={busySave}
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
            <Sliders size={13} />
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
            <Palette size={13} />
            <span>外观</span>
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
        ) : (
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
        )}
      </div>
    </div>
  )
})
