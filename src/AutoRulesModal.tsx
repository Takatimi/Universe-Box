import {
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowRight,
  ArrowUp,
  Check,
  Edit3,
  Loader2,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react'
import type {
  AutoClassifyRule,
  AutoClassifySuggestion,
  AutoRuleMatchMode,
  AutoRulesConfig,
  SaveAutoRulesPayload,
  Target,
  Workspace,
} from './native/types'
import {
  AUTO_RULE_PRESETS,
  cloneAutoRulesConfig,
  createPresetRule,
  deleteRuleFromList,
  formatExtensionsInput,
  formatKeywordsInput,
  formatMatchedReason,
  isSameAutoRulesConfig,
  MAX_AUTO_RULES,
  moveRuleInList,
  parseExtensionsInput,
  parseKeywordsInput,
  resolveNextFocusTrapIndex,
  toggleRuleEnabledInList,
  upsertRuleInList,
  validateRuleDraft,
  type AutoRulePresetId,
} from './autoRules'
import { resolveItemDisplayName, type ItemMetaMap } from './itemMeta'
import { getSatellitesForMain } from './workspaceModel'

export type AutoRulesModalProps = {
  open: boolean
  config: AutoRulesConfig
  workspace: Workspace | undefined
  allTargets: Target[]
  mainStars: Target[]
  activeMainId: string | null
  itemMetaMap?: ItemMetaMap
  supported: boolean
  busySaving: boolean
  busyApplying: boolean
  demo: boolean
  error: string | null
  onPreviewDraft: (
    draftRules: readonly AutoClassifyRule[],
  ) => Promise<
    | { ok: true; suggestions: AutoClassifySuggestion[]; simulated: boolean }
    | { ok: false; message: string }
  >
  onSave: (payload: SaveAutoRulesPayload) => Promise<boolean>
  onApply: (options: {
    draftAutoApplyOnNew: boolean
    draftRules: readonly AutoClassifyRule[]
    isDirty: boolean
    itemIds?: string[]
    ruleId?: string
  }) => Promise<boolean>
  onClose: () => void
}

type EditorState = {
  mode: 'create' | 'edit'
  ruleId?: string
  name: string
  enabled: boolean
  targetId: string
  extensionsText: string
  keywordsText: string
  matchMode: AutoRuleMatchMode
}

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

export const AutoRulesModal = memo(function AutoRulesModal({
  open,
  config,
  workspace,
  allTargets,
  mainStars,
  activeMainId,
  itemMetaMap,
  supported,
  busySaving,
  busyApplying,
  demo,
  error,
  onPreviewDraft,
  onSave,
  onApply,
  onClose,
}: AutoRulesModalProps) {
  const cardRef = useRef<HTMLDivElement>(null)
  const closeBtnRef = useRef<HTMLButtonElement>(null)
  const previewSeqRef = useRef(0)

  const [draftAutoApplyOnNew, setDraftAutoApplyOnNew] = useState(config.autoApplyOnNew)
  const [draftRules, setDraftRules] = useState<AutoClassifyRule[]>(() =>
    cloneAutoRulesConfig(config).rules,
  )
  const [editor, setEditor] = useState<EditorState | null>(null)
  const [editorErrors, setEditorErrors] = useState<string[]>([])
  const [editorWarnings, setEditorWarnings] = useState<string[]>([])
  const [presetNotice, setPresetNotice] = useState<string | null>(null)
  const [previewSuggestions, setPreviewSuggestions] = useState<AutoClassifySuggestion[]>([])
  const [previewLoading, setPreviewLoading] = useState(false)
  const [previewError, setPreviewError] = useState<string | null>(null)

  const wasOpenRef = useRef(false)

  useEffect(() => {
    if (open && !wasOpenRef.current) {
      const cloned = cloneAutoRulesConfig(config)
      setDraftAutoApplyOnNew(cloned.autoApplyOnNew)
      setDraftRules(cloned.rules)
      setEditor(null)
      setEditorErrors([])
      setEditorWarnings([])
      setPresetNotice(null)
      setPreviewError(null)
      requestAnimationFrame(() => {
        closeBtnRef.current?.focus()
      })
    }
    wasOpenRef.current = open
  }, [open, config])

  useEffect(() => {
    if (!open) return
    const seq = ++previewSeqRef.current
    setPreviewLoading(true)
    setPreviewError(null)
    void onPreviewDraft(draftRules).then(outcome => {
      if (seq !== previewSeqRef.current) return
      setPreviewLoading(false)
      if (outcome.ok) {
        setPreviewSuggestions(outcome.suggestions)
        setPreviewError(null)
      } else {
        setPreviewError(outcome.message)
      }
    })
  }, [open, draftRules, workspace, onPreviewDraft])

  const satellitesByMain = useMemo(() => {
    const map = new Map<string, Target[]>()
    for (const star of mainStars) {
      map.set(star.id, getSatellitesForMain(allTargets, star.id))
    }
    return map
  }, [allTargets, mainStars])

  const targetById = useMemo(() => new Map(allTargets.map(t => [t.id, t])), [allTargets])

  const itemById = useMemo(
    () => new Map((workspace?.items ?? []).map(item => [item.id, item])),
    [workspace?.items],
  )

  const matchCountByRuleId = useMemo(() => {
    const counts = new Map<string, number>()
    for (const s of previewSuggestions) {
      counts.set(s.ruleId, (counts.get(s.ruleId) ?? 0) + 1)
    }
    return counts
  }, [previewSuggestions])

  const parsedEditorExt = useMemo(
    () => (editor ? parseExtensionsInput(editor.extensionsText) : { extensions: [], invalidTokens: [] }),
    [editor],
  )
  const parsedEditorKw = useMemo(
    () => (editor ? parseKeywordsInput(editor.keywordsText) : { keywords: [], invalidTokens: [] }),
    [editor],
  )

  const defaultTargetId = useMemo(() => {
    if (activeMainId) {
      const sats = satellitesByMain.get(activeMainId) ?? []
      if (sats.length > 0) return sats[0].id
      if (targetById.has(activeMainId)) return activeMainId
    }
    return allTargets[0]?.id ?? ''
  }, [activeMainId, satellitesByMain, targetById, allTargets])

  if (!open) return null

  const busy = busySaving || busyApplying
  const isDirty = !isSameAutoRulesConfig(
    { autoApplyOnNew: draftAutoApplyOnNew, rules: draftRules },
    config,
  )
  const limitReached = draftRules.length >= MAX_AUTO_RULES

  function handleOverlayKeyDown(e: ReactKeyboardEvent<HTMLDivElement>) {
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
      e.preventDefault()
      e.stopPropagation()
      return
    }
    if (e.key === 'Tab' && cardRef.current) {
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

  function openCreateEditor() {
    if (limitReached) return
    setPresetNotice(null)
    setEditorErrors([])
    setEditorWarnings([])
    setEditor({
      mode: 'create',
      name: '',
      enabled: true,
      targetId: defaultTargetId,
      extensionsText: '',
      keywordsText: '',
      matchMode: 'any',
    })
  }

  function openEditEditor(rule: AutoClassifyRule) {
    setPresetNotice(null)
    setEditorErrors([])
    setEditorWarnings([])
    setEditor({
      mode: 'edit',
      ruleId: rule.id,
      name: rule.name,
      enabled: rule.enabled,
      targetId: targetById.has(rule.targetId) ? rule.targetId : defaultTargetId,
      extensionsText: formatExtensionsInput(rule.extensions),
      keywordsText: formatKeywordsInput(rule.keywords),
      matchMode: rule.matchMode,
    })
  }

  function handleCommitRuleDraft() {
    if (!editor) return
    const result = validateRuleDraft(
      {
        id: editor.ruleId,
        name: editor.name,
        enabled: editor.enabled,
        targetId: editor.targetId,
        extensionsText: editor.extensionsText,
        keywordsText: editor.keywordsText,
        matchMode: editor.matchMode,
      },
      allTargets,
      draftRules,
    )
    if (!result.ok) {
      setEditorErrors(result.errors)
      setEditorWarnings([])
      return
    }
    setDraftRules(prev => upsertRuleInList(prev, result.rule))
    setEditor(null)
    setEditorErrors([])
    setEditorWarnings(result.warnings)
    setPresetNotice(
      editor.mode === 'create'
        ? `已将规则「${result.rule.name}」加入草稿，点击「保存规则」后生效`
        : `已更新规则「${result.rule.name}」草稿，点击「保存规则」后生效`,
    )
  }

  function handleAddPreset(presetId: AutoRulePresetId) {
    const res = createPresetRule(presetId, allTargets, draftRules, activeMainId)
    if (!res.ok) {
      setPresetNotice(res.message)
      return
    }
    setDraftRules(prev => [...prev, res.rule])
    setPresetNotice(`已将预设「${res.rule.name}」加入草稿（目标：${res.targetName}），保存后生效`)
  }

  async function handleSaveClick() {
    if (busy) return
    const ok = await onSave({
      autoApplyOnNew: draftAutoApplyOnNew,
      rules: draftRules,
    })
    if (ok) {
      setPresetNotice(null)
    }
  }

  async function handleApplyClick(itemIds?: string[], ruleId?: string) {
    if (busy) return
    const ok = await onApply({
      draftAutoApplyOnNew,
      draftRules,
      isDirty,
      itemIds,
      ruleId,
    })
    if (ok) {
      setPresetNotice(null)
    }
  }

  return (
    <div
      id="autoRulesOverlay"
      className="modal-overlay auto-rules-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="autoRulesTitle"
      onKeyDown={handleOverlayKeyDown}
      onClick={e => {
        if (e.target === e.currentTarget && !busy) {
          onClose()
        }
      }}
    >
      <div ref={cardRef} className="modal-card auto-rules-card custom-scroll">
        {/* Header */}
        <div className="modal-head auto-rules-head">
          <div className="auto-rules-title-group">
            <span className="settings-head-icon" aria-hidden="true">
              <Wand2 size={15} />
            </span>
            <h4 id="autoRulesTitle" className="modal-title truncate">
              自动归类规则
            </h4>
            <span className="auto-rules-count-chip">
              {draftRules.length} / {MAX_AUTO_RULES}
            </span>
            {isDirty && (
              <span id="autoRulesDirtyBadge" className="settings-preview-badge">
                有未保存更改
              </span>
            )}
          </div>
          <button
            ref={closeBtnRef}
            id="autoRulesCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭自动归类规则弹窗"
            disabled={busy}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        {/* Master switch: auto apply on newly discovered unassigned desktop items */}
        <div className="settings-card-box auto-rules-toggle-box">
          <div className="settings-row">
            <div className="settings-row-info">
              <div className="settings-row-title-line">
                <span className="settings-row-title">新桌面项自动应用</span>
                <span
                  id="autoApplyOnNewStatus"
                  className={`settings-status-chip${draftAutoApplyOnNew ? ' is-on' : ''}`}
                >
                  {draftAutoApplyOnNew ? '已开启' : '已关闭'}
                </span>
              </div>
              <p className="settings-row-desc">
                默认关闭。开启后仅对后续桌面新增的未归类条目自动按规则归类，
                <strong>绝不覆盖已有星球归类或失联项</strong>。
              </p>
            </div>
            <button
              id="autoApplyOnNewSwitch"
              type="button"
              role="switch"
              aria-checked={draftAutoApplyOnNew}
              aria-label="切换新桌面项自动应用"
              disabled={busy}
              className={`settings-switch${draftAutoApplyOnNew ? ' is-checked' : ''}`}
              onClick={() => setDraftAutoApplyOnNew(prev => !prev)}
            >
              <span className="settings-switch-thumb" aria-hidden="true" />
            </button>
          </div>
        </div>

        {/* One-click Preset Templates (draft only, requires clicking Save to persist) */}
        <div className="auto-rules-preset-bar">
          <div className="auto-rules-section-head">
            <span className="auto-rules-section-title">一键添加预设模板</span>
            <span className="settings-field-hint">仅加入草稿，保存后落盘</span>
          </div>
          <div className="auto-rules-preset-chips">
            {AUTO_RULE_PRESETS.map(preset => {
              const existsInDraft = draftRules.some(r => r.name.trim() === preset.name)
              return (
                <button
                  key={preset.id}
                  id={`btnPreset-${preset.id}`}
                  type="button"
                  disabled={busy || limitReached}
                  className={`auto-rule-preset-btn${existsInDraft ? ' is-added' : ''}`}
                  title={`${preset.description}（自动匹配现有星球/卫星，点击加入草稿）`}
                  onClick={() => handleAddPreset(preset.id)}
                >
                  {existsInDraft ? (
                    <Check size={11} aria-hidden="true" />
                  ) : (
                    <Plus size={11} aria-hidden="true" />
                  )}
                  <span>{preset.name}</span>
                </button>
              )
            })}
          </div>
          {presetNotice && (
            <div id="autoRulesPresetNotice" className="auto-rules-notice" role="status">
              {presetNotice}
            </div>
          )}
        </div>

        {/* Rule List Header */}
        <div className="auto-rules-section">
          <div className="auto-rules-section-head">
            <div className="auto-rules-section-title-row">
              <span className="auto-rules-section-title">
                规则优先级列表（{draftRules.length}/{MAX_AUTO_RULES}）
              </span>
              <span className="settings-field-hint">按顺序匹配，首条启用规则胜出</span>
            </div>
            <button
              id="btnAddAutoRule"
              type="button"
              className="auto-rules-add-btn"
              disabled={busy || limitReached}
              title={
                limitReached
                  ? `已达 ${MAX_AUTO_RULES} 条规则上限`
                  : '新建一条自动归类规则（加入草稿）'
              }
              onClick={openCreateEditor}
            >
              <Plus size={12} aria-hidden="true" />
              <span>新建规则</span>
            </button>
          </div>

          {/* Inline Rule Editor */}
          {editor && (
            <div id="autoRuleEditor" className="auto-rule-editor-box">
              <div className="auto-rule-editor-head">
                <span className="auto-rule-editor-title">
                  {editor.mode === 'create' ? '新建自动归类规则' : '编辑自动归类规则'}
                </span>
                <button
                  type="button"
                  className="modal-close-btn"
                  aria-label="收起规则编辑器"
                  onClick={() => {
                    setEditor(null)
                    setEditorErrors([])
                  }}
                >
                  <X size={14} />
                </button>
              </div>

              <div className="auto-rule-editor-grid">
                <label className="auto-rule-field">
                  <span className="modal-label">规则名称</span>
                  <input
                    id="autoRuleNameInput"
                    type="text"
                    className="modal-input"
                    maxLength={48}
                    placeholder="如：办公文档、设计素材"
                    value={editor.name}
                    onChange={e => {
                      const val = e.target.value
                      setEditor(prev => (prev ? { ...prev, name: val } : null))
                      setEditorErrors([])
                    }}
                  />
                </label>

                <label className="auto-rule-field">
                  <span className="modal-label">目标星球 / 卫星</span>
                  <select
                    id="autoRuleTargetSelect"
                    className="modal-input auto-rule-select"
                    value={editor.targetId}
                    onChange={e => {
                      const val = e.target.value
                      setEditor(prev => (prev ? { ...prev, targetId: val } : null))
                      setEditorErrors([])
                    }}
                  >
                    {mainStars.map(star => (
                      <optgroup key={star.id} label={star.name}>
                        <option value={star.id}>{star.name}（主星球）</option>
                        {(satellitesByMain.get(star.id) ?? []).map(sat => (
                          <option key={sat.id} value={sat.id}>
                            └ {sat.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>
                </label>
              </div>

              <label className="auto-rule-field">
                <div className="settings-field-head">
                  <span className="modal-label m-0">文件扩展名</span>
                  <span className="settings-field-hint">
                    逗号或空格分隔，自动补 . 并转小写
                  </span>
                </div>
                <input
                  id="autoRuleExtInput"
                  type="text"
                  className="modal-input"
                  placeholder="例如：pdf, docx, png（可留空）"
                  value={editor.extensionsText}
                  onChange={e => {
                    const val = e.target.value
                    setEditor(prev => (prev ? { ...prev, extensionsText: val } : null))
                    setEditorErrors([])
                  }}
                />
                {(parsedEditorExt.extensions.length > 0 ||
                  parsedEditorExt.invalidTokens.length > 0) && (
                  <div className="auto-rule-token-preview">
                    {parsedEditorExt.extensions.map(ext => (
                      <span key={ext} className="auto-rule-token-chip is-ext">
                        {ext}
                      </span>
                    ))}
                    {parsedEditorExt.invalidTokens.map((bad, idx) => (
                      <span key={`${bad}-${idx}`} className="auto-rule-token-chip is-invalid">
                        无效: {bad}
                      </span>
                    ))}
                  </div>
                )}
              </label>

              <label className="auto-rule-field">
                <div className="settings-field-head">
                  <span className="modal-label m-0">名称关键词</span>
                  <span className="settings-field-hint">
                    逗号或空格分隔，忽略大小写包含匹配
                  </span>
                </div>
                <input
                  id="autoRuleKwInput"
                  type="text"
                  className="modal-input"
                  placeholder="例如：会议, 报告, 合同（可留空）"
                  value={editor.keywordsText}
                  onChange={e => {
                    const val = e.target.value
                    setEditor(prev => (prev ? { ...prev, keywordsText: val } : null))
                    setEditorErrors([])
                  }}
                />
                {parsedEditorKw.keywords.length > 0 && (
                  <div className="auto-rule-token-preview">
                    {parsedEditorKw.keywords.map(kw => (
                      <span key={kw} className="auto-rule-token-chip is-kw">
                        {kw}
                      </span>
                    ))}
                  </div>
                )}
              </label>

              <div className="auto-rule-field">
                <div className="settings-field-head">
                  <span className="modal-label m-0">匹配模式</span>
                  <span className="settings-field-hint">
                    {editor.matchMode === 'all'
                      ? '同时满足扩展名与名称关键词才命中'
                      : '命中任一扩展名或任一关键词即生效'}
                  </span>
                </div>
                <div className="auto-rule-mode-group" role="group" aria-label="规则匹配模式">
                  <button
                    id="autoRuleMatchAny"
                    type="button"
                    aria-pressed={editor.matchMode === 'any'}
                    className={`auto-rule-mode-btn${editor.matchMode === 'any' ? ' is-active' : ''}`}
                    onClick={() =>
                      setEditor(prev => (prev ? { ...prev, matchMode: 'any' } : null))
                    }
                  >
                    任一命中 (any)
                  </button>
                  <button
                    id="autoRuleMatchAll"
                    type="button"
                    aria-pressed={editor.matchMode === 'all'}
                    className={`auto-rule-mode-btn${editor.matchMode === 'all' ? ' is-active' : ''}`}
                    onClick={() =>
                      setEditor(prev => (prev ? { ...prev, matchMode: 'all' } : null))
                    }
                  >
                    同时满足 (all)
                  </button>
                </div>
              </div>

              {editorErrors.length > 0 && (
                <div id="autoRuleEditorError" className="settings-alert is-error" role="alert">
                  <AlertTriangle size={14} className="shrink-0" />
                  <span>{editorErrors.join('；')}</span>
                </div>
              )}

              <div className="auto-rule-editor-actions">
                <button
                  type="button"
                  className="modal-cancel-btn"
                  onClick={() => {
                    setEditor(null)
                    setEditorErrors([])
                  }}
                >
                  取消编辑
                </button>
                <button
                  id="btnSaveRuleDraft"
                  type="button"
                  className="modal-submit-btn"
                  onClick={handleCommitRuleDraft}
                >
                  {editor.mode === 'create' ? '加入草稿' : '更新草稿'}
                </button>
              </div>
            </div>
          )}

          {editorWarnings.length > 0 && (
            <div className="settings-alert is-warn" role="status">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{editorWarnings.join('；')}</span>
            </div>
          )}

          {/* Rules List */}
          {draftRules.length === 0 ? (
            <div className="launch-empty-box">
              暂无自动归类规则，可点击上方常用预设模板或「新建规则」添加。
            </div>
          ) : (
            <div
              id="autoRulesList"
              className="auto-rules-list custom-scroll"
              role="list"
              aria-label="自动归类规则列表"
            >
              {draftRules.map((rule, idx) => {
                const target = targetById.get(rule.targetId)
                const hitCount = matchCountByRuleId.get(rule.id) ?? 0
                const isEditingThis = editor?.mode === 'edit' && editor.ruleId === rule.id
                const extSummary = rule.extensions.slice(0, 4).join(' ')
                const extMore = rule.extensions.length > 4 ? ` +${rule.extensions.length - 4}` : ''
                const kwSummary = rule.keywords.slice(0, 3).join(' / ')
                const kwMore = rule.keywords.length > 3 ? ` +${rule.keywords.length - 3}` : ''

                return (
                  <div
                    key={rule.id}
                    role="listitem"
                    data-auto-rule-id={rule.id}
                    className={`auto-rule-row${rule.enabled ? ' is-enabled' : ' is-disabled'}${isEditingThis ? ' is-editing' : ''}`}
                  >
                    <div className="auto-rule-row-left">
                      <span className="auto-rule-rank" title={`优先级第 ${idx + 1} 位`}>
                        #{idx + 1}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={rule.enabled}
                        aria-label={`${rule.enabled ? '停用' : '启用'}规则 ${rule.name}`}
                        disabled={busy}
                        className={`auto-rule-mini-switch${rule.enabled ? ' is-checked' : ''}`}
                        onClick={() =>
                          setDraftRules(prev => toggleRuleEnabledInList(prev, rule.id))
                        }
                      >
                        <span className="auto-rule-mini-thumb" aria-hidden="true" />
                      </button>
                    </div>

                    <div className="auto-rule-row-body">
                      <div className="auto-rule-row-top">
                        <span className="auto-rule-name truncate" title={rule.name}>
                          {rule.name}
                        </span>
                        <span
                          className={`auto-rule-target-chip${target ? '' : ' is-missing'}`}
                          title={
                            target
                              ? `目标星球：${target.name}`
                              : '目标星球已不存在，请编辑重新指定目标'
                          }
                        >
                          <ArrowRight size={10} aria-hidden="true" />
                          <span className="truncate">{target ? target.name : '目标已失效'}</span>
                        </span>
                        <span className="auto-rule-mode-chip">
                          {rule.matchMode === 'all' ? '同时满足' : '任一命中'}
                        </span>
                        {hitCount > 0 && (
                          <span className="auto-rule-hit-chip">命中 {hitCount} 项</span>
                        )}
                      </div>
                      <div
                        className="auto-rule-row-meta truncate"
                        title={`扩展名：${rule.extensions.join(', ') || '无'} | 关键词：${rule.keywords.join(', ') || '无'}`}
                      >
                        {rule.extensions.length > 0 && (
                          <span className="auto-rule-meta-part">
                            扩展名: {extSummary}
                            {extMore}
                          </span>
                        )}
                        {rule.extensions.length > 0 && rule.keywords.length > 0 && (
                          <span className="auto-rule-meta-sep">·</span>
                        )}
                        {rule.keywords.length > 0 && (
                          <span className="auto-rule-meta-part">
                            关键词: {kwSummary}
                            {kwMore}
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="auto-rule-row-controls">
                      <button
                        type="button"
                        className="launch-move-btn"
                        title="提高优先级（上移）"
                        aria-label={`上移规则 ${rule.name}`}
                        disabled={busy || idx === 0}
                        onClick={() => setDraftRules(prev => moveRuleInList(prev, rule.id, -1))}
                      >
                        <ArrowUp size={12} />
                      </button>
                      <button
                        type="button"
                        className="launch-move-btn"
                        title="降低优先级（下移）"
                        aria-label={`下移规则 ${rule.name}`}
                        disabled={busy || idx === draftRules.length - 1}
                        onClick={() => setDraftRules(prev => moveRuleInList(prev, rule.id, 1))}
                      >
                        <ArrowDown size={12} />
                      </button>
                      <button
                        type="button"
                        className="launch-move-btn"
                        title="编辑规则"
                        aria-label={`编辑规则 ${rule.name}`}
                        disabled={busy}
                        onClick={() => openEditEditor(rule)}
                      >
                        <Edit3 size={12} />
                      </button>
                      <button
                        type="button"
                        className="launch-move-btn is-danger"
                        title="删除规则"
                        aria-label={`删除规则 ${rule.name}`}
                        disabled={busy}
                        onClick={() => {
                          setDraftRules(prev => deleteRuleFromList(prev, rule.id))
                          if (editor?.ruleId === rule.id) {
                            setEditor(null)
                            setEditorErrors([])
                          }
                        }}
                      >
                        <Trash2 size={12} />
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {/* Live Preview Section */}
        <div id="autoRulesPreviewSection" className="auto-rules-preview-box">
          <div className="auto-rules-section-head">
            <div className="auto-rules-section-title-row">
              <Sparkles size={13} className="text-sky-300 shrink-0" aria-hidden="true" />
              <span className="auto-rules-section-title">实时命中预览</span>
              <span id="autoRulesPreviewCount" className="auto-rules-preview-badge">
                {previewLoading ? '计算中…' : `可归类 ${previewSuggestions.length} 项`}
              </span>
            </div>
            <button
              id="btnApplyAllPreviewRules"
              type="button"
              className="auto-rules-apply-all-btn"
              disabled={busy || previewLoading || previewSuggestions.length === 0}
              title={
                isDirty
                  ? '先保存当前草稿规则，并一键应用全部命中建议'
                  : '一键应用全部命中的未归类建议'
              }
              onClick={() => void handleApplyClick()}
            >
              {busyApplying ? (
                <>
                  <Loader2 size={12} className="launch-spin-icon" />
                  <span>应用中…</span>
                </>
              ) : (
                <>
                  <Sparkles size={12} />
                  <span>
                    {isDirty
                      ? `保存并应用 (${previewSuggestions.length})`
                      : `一键应用全部 (${previewSuggestions.length})`}
                  </span>
                </>
              )}
            </button>
          </div>

          {isDirty && previewSuggestions.length > 0 && (
            <div className="settings-info-note">
              当前预览基于未保存草稿；点击应用时将自动保存规则后再执行归类。
            </div>
          )}

          {previewError && (
            <div className="settings-alert is-error" role="alert">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{previewError}</span>
            </div>
          )}

          {previewSuggestions.length === 0 ? (
            <div className="auto-rules-preview-empty">
              {previewLoading
                ? '正在实时匹配待整理区未归类条目…'
                : '当前待整理区暂无命中启用规则的条目（已归类与失联项不会被覆盖）。'}
            </div>
          ) : (
            <div
              id="autoRulesPreviewList"
              className="auto-rules-preview-list custom-scroll"
              role="list"
              aria-label="自动归类实时预览列表"
            >
              {previewSuggestions.map(suggestion => {
                const item = itemById.get(suggestion.itemId)
                const target = targetById.get(suggestion.targetId)
                const itemLabel = item
                  ? resolveItemDisplayName(item, itemMetaMap)
                  : suggestion.itemId
                const targetLabel = target?.name ?? suggestion.targetId
                const reasonText = formatMatchedReason(suggestion)

                return (
                  <div
                    key={suggestion.itemId}
                    role="listitem"
                    data-preview-item-id={suggestion.itemId}
                    className="auto-rules-preview-row"
                  >
                    <div className="auto-rules-preview-main">
                      <div className="auto-rules-preview-route">
                        <span className="auto-rules-preview-item truncate" title={itemLabel}>
                          {itemLabel}
                        </span>
                        <ArrowRight size={11} className="text-sky-400 shrink-0" aria-hidden="true" />
                        <span className="auto-rules-preview-target truncate" title={targetLabel}>
                          {targetLabel}
                        </span>
                      </div>
                      <div className="auto-rules-preview-meta truncate">
                        <span>{reasonText}</span>
                        <span className="auto-rule-meta-sep">·</span>
                        <span>规则「{suggestion.ruleName}」</span>
                      </div>
                    </div>
                    <button
                      type="button"
                      className="auto-rules-preview-apply-btn"
                      disabled={busy}
                      title={`将「${itemLabel}」归入「${targetLabel}」`}
                      onClick={() => void handleApplyClick([suggestion.itemId], suggestion.ruleId)}
                    >
                      应用
                    </button>
                  </div>
                )
              })}
            </div>
          )}
        </div>

        {demo && (
          <div className="settings-info-note">
            离线预览模式仅在内存中保存与模拟自动归类规则，不触碰真实桌面文件或用户数据。
          </div>
        )}

        {!supported && !demo && (
          <div className="settings-alert is-warn" role="status">
            <AlertTriangle size={14} className="shrink-0" />
            <span>当前运行环境未接入自动归类桌面桥接，规则变更仅在本次会话内存中生效。</span>
          </div>
        )}

        {error && (
          <div id="autoRulesErrorBanner" className="settings-alert is-error" role="alert">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        {/* Footer */}
        <div className="launch-modal-footer auto-rules-footer">
          <span className="settings-footer-note">
            {isDirty ? '有未保存的规则变更' : '按 Esc 可快速关闭弹窗'}
          </span>
          <div className="launch-footer-right">
            <button
              id="btnCancelAutoRules"
              type="button"
              className="modal-cancel-btn"
              disabled={busy}
              onClick={onClose}
            >
              {isDirty ? '取消' : '关闭'}
            </button>
            <button
              id="btnSaveAutoRules"
              type="button"
              className="modal-submit-btn"
              disabled={busy || !isDirty}
              onClick={() => void handleSaveClick()}
            >
              {busySaving ? (
                <>
                  <Loader2 size={13} className="launch-spin-icon" />
                  <span>保存中…</span>
                </>
              ) : (
                <span>保存规则</span>
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  )
})
