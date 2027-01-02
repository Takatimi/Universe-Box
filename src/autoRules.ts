import type {
  ApplyAutoClassifyPayload,
  ApplyAutoClassifyResult,
  AutoClassifyMatchedBy,
  AutoClassifyRule,
  AutoClassifySuggestion,
  AutoRuleMatchMode,
  AutoRulesConfig,
  DesktopItem,
  PreviewAutoClassifyPayload,
  PreviewAutoClassifyResult,
  SaveAutoRulesPayload,
  Target,
  Workspace,
} from './native/types'
import { normalizeFileExtension, resolveItemCategory } from './dragClassify.ts'

export const MAX_AUTO_RULES = 64 as const
export const MAX_AUTO_RULE_NAME_LENGTH = 48
export const MAX_AUTO_RULE_EXT_LENGTH = 20
export const MAX_AUTO_RULE_KEYWORD_LENGTH = 48

const CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const INVALID_EXT_CHARS_RE = /[\s/\\:*?"<>|]/
const TOKEN_SPLIT_RE = /[,，;；\s]+/

export const DEFAULT_AUTO_RULES_CONFIG: Readonly<AutoRulesConfig> = Object.freeze({
  version: 1,
  autoApplyOnNew: false,
  rules: [],
  maxRules: 64,
})

export type AutoRulePresetId = 'office-docs' | 'media-images' | 'dev-tools'

export type AutoRulePresetDefinition = {
  id: AutoRulePresetId
  name: string
  description: string
  extensions: readonly string[]
  keywords: readonly string[]
  matchMode: AutoRuleMatchMode
  preferredTargetIds: readonly string[]
  preferredTargetNames: readonly string[]
}

export const AUTO_RULE_PRESETS: readonly AutoRulePresetDefinition[] = Object.freeze([
  {
    id: 'office-docs',
    name: '办公文档',
    description: '常见文档与演示文稿',
    extensions: ['.doc', '.docx', '.xls', '.xlsx', '.ppt', '.pptx', '.pdf', '.txt', '.md'],
    keywords: ['报告', '合同', '会议', '方案'],
    matchMode: 'any',
    preferredTargetIds: ['work', 'files'],
    preferredTargetNames: ['办公', '文档', '文件', '工作', '资料'],
  },
  {
    id: 'media-images',
    name: '影音图像',
    description: '图片、音视频与设计素材',
    extensions: ['.png', '.jpg', '.jpeg', '.webp', '.gif', '.svg', '.mp4', '.mkv', '.mov', '.mp3', '.wav'],
    keywords: ['照片', '视频', '设计', '素材'],
    matchMode: 'any',
    preferredTargetIds: ['media'],
    preferredTargetNames: ['影音', '媒体', '图像', '设计', '娱乐'],
  },
  {
    id: 'dev-tools',
    name: '开发/工具',
    description: '脚本、代码、工具软件与压缩包',
    extensions: ['.exe', '.lnk', '.ps1', '.bat', '.cmd', '.py', '.ts', '.js', '.json', '.zip', '.7z'],
    keywords: ['工具', '脚本', '开发', '终端'],
    matchMode: 'any',
    preferredTargetIds: ['tools'],
    preferredTargetNames: ['工具', '开发', '软件', '代码', '效率'],
  },
])

export type NormalizedExtensionResult =
  | { ok: true; value: string }
  | { ok: false; raw: string; reason: string }

export function normalizeRuleExtension(raw: string): NormalizedExtensionResult {
  const trimmed = raw.trim()
  if (!trimmed) {
    return { ok: false, raw, reason: '扩展名不能为空' }
  }
  const stripped = trimmed.toLowerCase().replace(/^\.+/, '')
  if (!stripped) {
    return { ok: false, raw: trimmed, reason: `「${trimmed}」缺少有效扩展名字符` }
  }
  if (stripped.length > MAX_AUTO_RULE_EXT_LENGTH) {
    return { ok: false, raw: trimmed, reason: `「${trimmed}」超过 ${MAX_AUTO_RULE_EXT_LENGTH} 个字符` }
  }
  if (INVALID_EXT_CHARS_RE.test(stripped) || CONTROL_CHAR_RE.test(stripped)) {
    return { ok: false, raw: trimmed, reason: `「${trimmed}」包含非法扩展名字符` }
  }
  return { ok: true, value: `.${stripped}` }
}

export type ParsedExtensionsInput = {
  extensions: string[]
  invalidTokens: string[]
}

export function parseExtensionsInput(raw: string): ParsedExtensionsInput {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { extensions: [], invalidTokens: [] }
  }
  const tokens = raw
    .split(TOKEN_SPLIT_RE)
    .map(token => token.trim())
    .filter(Boolean)
  const extensions: string[] = []
  const invalidTokens: string[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    const res = normalizeRuleExtension(token)
    if (!res.ok) {
      invalidTokens.push(res.raw)
      continue
    }
    if (!seen.has(res.value)) {
      seen.add(res.value)
      extensions.push(res.value)
    }
  }
  return { extensions, invalidTokens }
}

export type ParsedKeywordsInput = {
  keywords: string[]
  invalidTokens: string[]
}

export function parseKeywordsInput(raw: string): ParsedKeywordsInput {
  if (typeof raw !== 'string' || !raw.trim()) {
    return { keywords: [], invalidTokens: [] }
  }
  const tokens = raw
    .split(TOKEN_SPLIT_RE)
    .map(token => token.trim())
    .filter(Boolean)
  const keywords: string[] = []
  const invalidTokens: string[] = []
  const seen = new Set<string>()
  for (const token of tokens) {
    if (token.length > MAX_AUTO_RULE_KEYWORD_LENGTH || CONTROL_CHAR_RE.test(token)) {
      invalidTokens.push(token)
      continue
    }
    const key = token.toLowerCase()
    if (!seen.has(key)) {
      seen.add(key)
      keywords.push(token)
    }
  }
  return { keywords, invalidTokens }
}

export function formatExtensionsInput(extensions: readonly string[]): string {
  return extensions.join(', ')
}

export function formatKeywordsInput(keywords: readonly string[]): string {
  return keywords.join(', ')
}

export type RuleDraftInput = {
  id?: string
  name: string
  enabled: boolean
  targetId: string
  extensionsText: string
  keywordsText: string
  matchMode: AutoRuleMatchMode
}

export type ValidateRuleDraftResult =
  | { ok: true; rule: AutoClassifyRule; warnings: string[] }
  | { ok: false; errors: string[] }

export function createRuleId(existingIds: ReadonlySet<string>, prefix = 'rule'): string {
  for (let i = 1; i <= 10000; i++) {
    const candidate = `${prefix}-${i}`
    if (!existingIds.has(candidate)) return candidate
  }
  return `${prefix}-${Date.now().toString(36)}`
}

export function validateRuleDraft(
  draft: RuleDraftInput,
  targets: readonly Target[],
  existingRules: readonly AutoClassifyRule[],
): ValidateRuleDraftResult {
  const errors: string[] = []
  const warnings: string[] = []

  const cleanName = draft.name.trim()
  if (!cleanName) {
    errors.push('请输入规则名称')
  } else if (cleanName.length > MAX_AUTO_RULE_NAME_LENGTH) {
    errors.push(`规则名称不能超过 ${MAX_AUTO_RULE_NAME_LENGTH} 个字符`)
  } else if (CONTROL_CHAR_RE.test(cleanName)) {
    errors.push('规则名称不能包含控制字符')
  }

  const targetId = draft.targetId.trim()
  if (!targetId || !targets.some(t => t.id === targetId)) {
    errors.push('请选择有效的目标星球或卫星')
  }

  const parsedExt = parseExtensionsInput(draft.extensionsText)
  if (parsedExt.invalidTokens.length > 0) {
    errors.push(`扩展名格式无效：${parsedExt.invalidTokens.join('、')}`)
  }

  const parsedKw = parseKeywordsInput(draft.keywordsText)
  if (parsedKw.invalidTokens.length > 0) {
    errors.push(`关键词过长或含非法字符：${parsedKw.invalidTokens.join('、')}`)
  }

  if (parsedExt.extensions.length === 0 && parsedKw.keywords.length === 0) {
    errors.push('请至少填写一个扩展名或一个名称关键词')
  }

  const matchMode: AutoRuleMatchMode = draft.matchMode === 'all' ? 'all' : 'any'
  if (
    matchMode === 'all' &&
    (parsedExt.extensions.length === 0 || parsedKw.keywords.length === 0) &&
    (parsedExt.extensions.length > 0 || parsedKw.keywords.length > 0)
  ) {
    warnings.push('「同时满足」模式下建议同时填写扩展名与关键词，当前仅按已填条件匹配')
  }

  const existingIds = new Set(existingRules.map(r => r.id))
  const isEditing = Boolean(draft.id && existingIds.has(draft.id))
  if (!isEditing && existingRules.length >= MAX_AUTO_RULES) {
    errors.push(`规则数量已达上限（最多 ${MAX_AUTO_RULES} 条）`)
  }

  if (errors.length > 0) {
    return { ok: false, errors }
  }

  const id =
    draft.id && draft.id.trim().length > 0
      ? draft.id.trim()
      : createRuleId(existingIds, 'rule')

  return {
    ok: true,
    rule: {
      id,
      name: cleanName,
      enabled: Boolean(draft.enabled),
      targetId,
      extensions: parsedExt.extensions,
      keywords: parsedKw.keywords,
      matchMode,
    },
    warnings,
  }
}

function extractNameExt(name: string): string | null {
  const clean = name.trim()
  if (!clean) return null
  const dotIdx = clean.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return null
  return normalizeFileExtension(clean.slice(dotIdx))
}

/**
 * Extracts candidate lowercase dot-prefixed extensions for an item so auto-classify rules
 * work across regular files, `.exe` apps, and `.lnk` shortcuts while excluding folders & UWP.
 */
export function resolveItemExtensionsForRule(
  item: Pick<DesktopItem, 'kind' | 'name' | 'category' | 'targetExt'>,
): string[] {
  const category = resolveItemCategory(item)
  if (category === 'folder' || category === 'other') {
    return []
  }
  const exts: string[] = []
  const seen = new Set<string>()
  const push = (ext: string | null) => {
    if (ext && !seen.has(ext)) {
      seen.add(ext)
      exts.push(ext)
    }
  }

  if (typeof item.targetExt === 'string') {
    push(normalizeFileExtension(item.targetExt))
    // For .lnk shortcuts targeting .exe or files, also expose .lnk so rules listing .lnk can match
    const nameExt = extractNameExt(item.name)
    if (nameExt) push(nameExt)
    return exts
  }

  // Explicit targetExt === null marks extensionless regular files or unresolved links
  if (item.targetExt === null) {
    return []
  }

  push(extractNameExt(item.name))
  return exts
}

export type SingleRuleMatch = {
  matchedBy: AutoClassifyMatchedBy
  matchedValue: string
}

export function matchItemWithRule(
  item: DesktopItem,
  rule: AutoClassifyRule,
): SingleRuleMatch | null {
  if (!rule.enabled) return null
  if (item.targetId !== null) return null
  if (item.missing) return null

  const hasExt = rule.extensions.length > 0
  const hasKw = rule.keywords.length > 0
  if (!hasExt && !hasKw) return null

  let extMatch: string | null = null
  if (hasExt) {
    const itemExts = resolveItemExtensionsForRule(item)
    if (itemExts.length > 0) {
      const itemExtSet = new Set(itemExts)
      for (const candidate of rule.extensions) {
        const norm = normalizeFileExtension(candidate)
        if (norm && itemExtSet.has(norm)) {
          extMatch = norm
          break
        }
      }
    }
  }

  let kwMatch: string | null = null
  if (hasKw) {
    const lowerName = item.name.toLowerCase()
    for (const kw of rule.keywords) {
      const cleanKw = kw.trim()
      if (cleanKw && lowerName.includes(cleanKw.toLowerCase())) {
        kwMatch = cleanKw
        break
      }
    }
  }

  if (hasExt && hasKw) {
    if (rule.matchMode === 'all') {
      if (extMatch && kwMatch) {
        return { matchedBy: 'both', matchedValue: `${extMatch} + ${kwMatch}` }
      }
      return null
    }
    if (extMatch && kwMatch) {
      return { matchedBy: 'both', matchedValue: `${extMatch} + ${kwMatch}` }
    }
    if (extMatch) {
      return { matchedBy: 'extension', matchedValue: extMatch }
    }
    if (kwMatch) {
      return { matchedBy: 'keyword', matchedValue: kwMatch }
    }
    return null
  }

  if (hasExt) {
    return extMatch ? { matchedBy: 'extension', matchedValue: extMatch } : null
  }

  return kwMatch ? { matchedBy: 'keyword', matchedValue: kwMatch } : null
}

/**
 * Evaluates rules in exact array order (priority); first matching enabled rule wins per
 * unassigned, non-missing item whose target still exists. Never touches assigned or missing items.
 */
export function computeAutoClassifySuggestions(
  items: readonly DesktopItem[],
  targets: readonly Target[],
  rules: readonly AutoClassifyRule[],
): AutoClassifySuggestion[] {
  if (items.length === 0 || targets.length === 0 || rules.length === 0) {
    return []
  }
  const validTargetIds = new Set(targets.map(t => t.id))
  const activeRules = rules.filter(r => r.enabled && validTargetIds.has(r.targetId))
  if (activeRules.length === 0) return []

  const suggestions: AutoClassifySuggestion[] = []
  for (const item of items) {
    if (item.targetId !== null || item.missing) continue
    for (const rule of activeRules) {
      const match = matchItemWithRule(item, rule)
      if (match) {
        suggestions.push({
          itemId: item.id,
          ruleId: rule.id,
          ruleName: rule.name,
          targetId: rule.targetId,
          matchedBy: match.matchedBy,
          matchedValue: match.matchedValue,
        })
        break
      }
    }
  }
  return suggestions
}

export function simulateLocalApplyAutoClassify(
  workspace: Workspace,
  rules: readonly AutoClassifyRule[],
  payload?: ApplyAutoClassifyPayload,
): ApplyAutoClassifyResult {
  const allSuggestions = computeAutoClassifySuggestions(workspace.items, workspace.targets, rules)
  const filterRuleId =
    typeof payload?.ruleId === 'string' && payload.ruleId.trim().length > 0
      ? payload.ruleId.trim()
      : null
  const requestedItemIds =
    payload?.itemIds && payload.itemIds.length > 0
      ? Array.from(new Set(payload.itemIds.map(id => id.trim()).filter(Boolean)))
      : null
  const requestedItemSet = requestedItemIds ? new Set(requestedItemIds) : null

  const suggestionByItem = new Map<string, AutoClassifySuggestion>()
  for (const suggestion of allSuggestions) {
    if (filterRuleId && suggestion.ruleId !== filterRuleId) continue
    if (requestedItemSet && !requestedItemSet.has(suggestion.itemId)) continue
    suggestionByItem.set(suggestion.itemId, suggestion)
  }

  const appliedIds: string[] = []
  const skippedIds: string[] = []

  if (requestedItemIds) {
    for (const id of requestedItemIds) {
      if (suggestionByItem.has(id)) {
        appliedIds.push(id)
      } else {
        skippedIds.push(id)
      }
    }
  } else {
    for (const suggestion of suggestionByItem.values()) {
      appliedIds.push(suggestion.itemId)
    }
  }

  const nextItems = workspace.items.map(item => {
    const matched = suggestionByItem.get(item.id)
    if (!matched || item.targetId !== null || item.missing) {
      return {
        ...item,
        pinyinKeys: item.pinyinKeys ? [...item.pinyinKeys] : undefined,
      }
    }
    return {
      ...item,
      targetId: matched.targetId,
      pinyinKeys: item.pinyinKeys ? [...item.pinyinKeys] : undefined,
    }
  })

  return {
    appliedCount: appliedIds.length,
    appliedIds,
    skippedIds,
    snapshot: {
      schemaVersion: workspace.schemaVersion ?? 2,
      targets: workspace.targets.map(t => ({ ...t })),
      items: nextItems,
    },
  }
}

export function resolvePresetTargetId(
  preset: AutoRulePresetDefinition,
  targets: readonly Target[],
  fallbackTargetId?: string | null,
): string | null {
  if (targets.length === 0) return null
  for (const preferredId of preset.preferredTargetIds) {
    const byId = targets.find(t => t.id === preferredId)
    if (byId) return byId.id
  }
  for (const preferredName of preset.preferredTargetNames) {
    const byExact = targets.find(t => t.name.trim() === preferredName)
    if (byExact) return byExact.id
  }
  for (const preferredName of preset.preferredTargetNames) {
    const byPartial = targets.find(t => t.name.toLowerCase().includes(preferredName.toLowerCase()))
    if (byPartial) return byPartial.id
  }
  if (fallbackTargetId && targets.some(t => t.id === fallbackTargetId)) {
    return fallbackTargetId
  }
  const firstSat = targets.find(t => (t.role ?? (t.id === 'main' ? 'main' : 'satellite')) === 'satellite')
  return firstSat?.id ?? targets[0].id
}

export type CreatePresetRuleResult =
  | { ok: true; rule: AutoClassifyRule; targetName: string }
  | { ok: false; code: 'LIMIT_REACHED' | 'NO_TARGETS' | 'ALREADY_EXISTS'; message: string }

export function createPresetRule(
  presetId: AutoRulePresetId,
  targets: readonly Target[],
  existingRules: readonly AutoClassifyRule[],
  fallbackTargetId?: string | null,
): CreatePresetRuleResult {
  const preset = AUTO_RULE_PRESETS.find(p => p.id === presetId)
  if (!preset) {
    return { ok: false, code: 'NO_TARGETS', message: '未找到对应的规则预设' }
  }
  if (existingRules.length >= MAX_AUTO_RULES) {
    return {
      ok: false,
      code: 'LIMIT_REACHED',
      message: `规则数量已达上限（最多 ${MAX_AUTO_RULES} 条）`,
    }
  }
  if (existingRules.some(r => r.name.trim() === preset.name)) {
    return {
      ok: false,
      code: 'ALREADY_EXISTS',
      message: `预设「${preset.name}」已在当前草稿中，可直接编辑调整`,
    }
  }
  const targetId = resolvePresetTargetId(preset, targets, fallbackTargetId)
  if (!targetId) {
    return { ok: false, code: 'NO_TARGETS', message: '当前暂无可用星球目标' }
  }
  const targetName = targets.find(t => t.id === targetId)?.name ?? targetId
  const existingIds = new Set(existingRules.map(r => r.id))
  const rule: AutoClassifyRule = {
    id: createRuleId(existingIds, `preset-${preset.id}`),
    name: preset.name,
    enabled: true,
    targetId,
    extensions: [...preset.extensions],
    keywords: [...preset.keywords],
    matchMode: preset.matchMode,
  }
  return { ok: true, rule, targetName }
}

export function moveRuleInList(
  rules: readonly AutoClassifyRule[],
  ruleId: string,
  delta: -1 | 1,
): AutoClassifyRule[] {
  const idx = rules.findIndex(r => r.id === ruleId)
  if (idx < 0) return [...rules]
  const nextIdx = idx + delta
  if (nextIdx < 0 || nextIdx >= rules.length) return [...rules]
  const next = [...rules]
  const [moved] = next.splice(idx, 1)
  next.splice(nextIdx, 0, moved)
  return next
}

export function toggleRuleEnabledInList(
  rules: readonly AutoClassifyRule[],
  ruleId: string,
): AutoClassifyRule[] {
  return rules.map(r => (r.id === ruleId ? { ...r, enabled: !r.enabled } : r))
}

export function upsertRuleInList(
  rules: readonly AutoClassifyRule[],
  rule: AutoClassifyRule,
): AutoClassifyRule[] {
  const idx = rules.findIndex(r => r.id === rule.id)
  if (idx >= 0) {
    const next = [...rules]
    next[idx] = rule
    return next
  }
  return [...rules, rule]
}

export function deleteRuleFromList(
  rules: readonly AutoClassifyRule[],
  ruleId: string,
): AutoClassifyRule[] {
  return rules.filter(r => r.id !== ruleId)
}

export function cloneAutoRulesConfig(config: AutoRulesConfig): AutoRulesConfig {
  return {
    version: 1,
    autoApplyOnNew: Boolean(config.autoApplyOnNew),
    maxRules: 64,
    rules: config.rules.map(rule => ({
      ...rule,
      extensions: [...rule.extensions],
      keywords: [...rule.keywords],
    })),
  }
}

export function isSameAutoRulesConfig(
  a: Pick<AutoRulesConfig, 'autoApplyOnNew' | 'rules'>,
  b: Pick<AutoRulesConfig, 'autoApplyOnNew' | 'rules'>,
): boolean {
  if (a.autoApplyOnNew !== b.autoApplyOnNew) return false
  if (a.rules.length !== b.rules.length) return false
  for (let i = 0; i < a.rules.length; i++) {
    const ra = a.rules[i]
    const rb = b.rules[i]
    if (
      ra.id !== rb.id ||
      ra.name !== rb.name ||
      ra.enabled !== rb.enabled ||
      ra.targetId !== rb.targetId ||
      ra.matchMode !== rb.matchMode ||
      ra.extensions.length !== rb.extensions.length ||
      ra.keywords.length !== rb.keywords.length
    ) {
      return false
    }
    for (let j = 0; j < ra.extensions.length; j++) {
      if (ra.extensions[j] !== rb.extensions[j]) return false
    }
    for (let j = 0; j < ra.keywords.length; j++) {
      if (ra.keywords[j] !== rb.keywords[j]) return false
    }
  }
  return true
}

export function formatMatchedReason(suggestion: AutoClassifySuggestion): string {
  if (suggestion.matchedBy === 'extension') {
    return `扩展名 ${suggestion.matchedValue}`
  }
  if (suggestion.matchedBy === 'keyword') {
    return `关键词「${suggestion.matchedValue}」`
  }
  return `双重命中 ${suggestion.matchedValue}`
}

export type AutoClassifyToastFeedback = {
  text: string
  tone: 'info' | 'error'
}

export function formatApplyAutoClassifyToast(
  result: ApplyAutoClassifyResult,
): AutoClassifyToastFeedback {
  if (result.appliedCount <= 0) {
    return {
      text: '当前暂无可自动归类的未整理项',
      tone: 'info',
    }
  }
  if (result.skippedIds.length > 0) {
    return {
      text: `自动归类完成：已归类 ${result.appliedCount} 项（跳过 ${result.skippedIds.length} 项）`,
      tone: 'info',
    }
  }
  return {
    text: `自动归类完成：已归类 ${result.appliedCount} 项`,
    tone: 'info',
  }
}

/**
 * Pure Tab focus-trap index resolver for modal keyboard accessibility.
 */
export function resolveNextFocusTrapIndex(
  currentIndex: number,
  totalCount: number,
  shiftKey: boolean,
): number {
  if (totalCount <= 0) return -1
  if (shiftKey) {
    if (currentIndex <= 0 || currentIndex >= totalCount) {
      return totalCount - 1
    }
    return currentIndex - 1
  }
  if (currentIndex < 0 || currentIndex >= totalCount - 1) {
    return 0
  }
  return currentIndex + 1
}

export type AutoRulesAdapter = {
  getAutoRules?(): Promise<AutoRulesConfig>
  saveAutoRules?(payload: SaveAutoRulesPayload): Promise<AutoRulesConfig>
  previewAutoClassify?(payload?: PreviewAutoClassifyPayload): Promise<PreviewAutoClassifyResult>
  applyAutoClassify?(payload?: ApplyAutoClassifyPayload): Promise<ApplyAutoClassifyResult>
}

export type AutoRulesControllerState = {
  supported: boolean
  loaded: boolean
  config: AutoRulesConfig
  suggestions: AutoClassifySuggestion[]
  busyLoading: boolean
  busySaving: boolean
  busyPreviewing: boolean
  busyApplying: boolean
  error: string | null
}

function getErrorCode(err: unknown): string {
  if (err && typeof err === 'object' && 'code' in err) {
    return String((err as { code?: unknown }).code)
  }
  return ''
}

function getErrorMessage(err: unknown, fallback: string): string {
  if (err && typeof err === 'object' && 'message' in err) {
    const msg = (err as { message?: unknown }).message
    if (typeof msg === 'string' && msg.trim().length > 0) {
      return msg.trim()
    }
  }
  return fallback
}

function isBridgeUnavailableError(err: unknown): boolean {
  const code = getErrorCode(err)
  return code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE'
}

export function createAutoRulesController(
  api: AutoRulesAdapter,
  onChange?: (state: AutoRulesControllerState) => void,
) {
  let state: AutoRulesControllerState = {
    supported: Boolean(api.getAutoRules && api.saveAutoRules),
    loaded: false,
    config: cloneAutoRulesConfig(DEFAULT_AUTO_RULES_CONFIG),
    suggestions: [],
    busyLoading: false,
    busySaving: false,
    busyPreviewing: false,
    busyApplying: false,
    error: null,
  }

  let inFlightLoad: Promise<boolean> | null = null
  let previewSeq = 0

  function emit(patch: Partial<AutoRulesControllerState>) {
    state = { ...state, ...patch }
    onChange?.(state)
  }

  async function load(silent = false): Promise<boolean> {
    if (!api.getAutoRules) {
      emit({ supported: false, loaded: true, busyLoading: false })
      return false
    }
    if (inFlightLoad) return inFlightLoad
    emit({ busyLoading: true, ...(silent ? {} : { error: null }) })
    const promise = (async () => {
      try {
        const config = await api.getAutoRules!()
        emit({
          supported: true,
          loaded: true,
          config: cloneAutoRulesConfig(config),
          busyLoading: false,
          error: null,
        })
        return true
      } catch (err) {
        if (isBridgeUnavailableError(err)) {
          emit({
            supported: false,
            loaded: true,
            busyLoading: false,
            error: null,
          })
          return false
        }
        emit({
          busyLoading: false,
          ...(silent ? {} : { error: getErrorMessage(err, '读取自动归类规则失败') }),
        })
        return false
      } finally {
        inFlightLoad = null
      }
    })()
    inFlightLoad = promise
    return promise
  }

  async function refreshPreview(workspace: Workspace | undefined): Promise<AutoClassifySuggestion[]> {
    const seq = ++previewSeq
    if (!workspace) {
      emit({ suggestions: [], busyPreviewing: false })
      return []
    }
    if (!api.previewAutoClassify || !state.supported) {
      const local = computeAutoClassifySuggestions(
        workspace.items,
        workspace.targets,
        state.config.rules,
      )
      if (seq === previewSeq) {
        emit({ suggestions: local, busyPreviewing: false })
      }
      return local
    }
    emit({ busyPreviewing: true })
    try {
      const res = await api.previewAutoClassify()
      if (seq === previewSeq) {
        emit({ suggestions: res.suggestions, busyPreviewing: false })
      }
      return res.suggestions
    } catch (err) {
      const fallback = computeAutoClassifySuggestions(
        workspace.items,
        workspace.targets,
        state.config.rules,
      )
      if (seq === previewSeq) {
        emit({
          suggestions: fallback,
          busyPreviewing: false,
          ...(isBridgeUnavailableError(err) ? { supported: false } : {}),
        })
      }
      return fallback
    }
  }

  async function previewDraft(
    workspace: Workspace | undefined,
    draftRules: readonly AutoClassifyRule[],
  ): Promise<{ ok: true; suggestions: AutoClassifySuggestion[]; simulated: boolean } | { ok: false; message: string }> {
    if (!workspace) {
      return { ok: true, suggestions: [], simulated: true }
    }
    if (!api.previewAutoClassify || !state.supported) {
      return {
        ok: true,
        suggestions: computeAutoClassifySuggestions(workspace.items, workspace.targets, draftRules),
        simulated: true,
      }
    }
    try {
      const res = await api.previewAutoClassify({ rules: [...draftRules] })
      return { ok: true, suggestions: res.suggestions, simulated: false }
    } catch (err) {
      if (isBridgeUnavailableError(err)) {
        emit({ supported: false })
        return {
          ok: true,
          suggestions: computeAutoClassifySuggestions(workspace.items, workspace.targets, draftRules),
          simulated: true,
        }
      }
      return {
        ok: false,
        message: getErrorMessage(err, '预览自动归类建议失败'),
      }
    }
  }

  async function saveConfig(
    payload: SaveAutoRulesPayload,
  ): Promise<{ ok: true; config: AutoRulesConfig; simulated: boolean } | { ok: false; message: string }> {
    emit({ busySaving: true, error: null })
    if (!api.saveAutoRules || !state.supported) {
      const localConfig: AutoRulesConfig = {
        version: 1,
        autoApplyOnNew:
          payload.autoApplyOnNew !== undefined
            ? payload.autoApplyOnNew
            : state.config.autoApplyOnNew,
        rules: payload.rules.map(r => ({
          ...r,
          extensions: [...r.extensions],
          keywords: [...r.keywords],
        })),
        maxRules: 64,
      }
      emit({ config: localConfig, busySaving: false, error: null })
      return { ok: true, config: localConfig, simulated: true }
    }
    try {
      const saved = await api.saveAutoRules(payload)
      const cloned = cloneAutoRulesConfig(saved)
      emit({ config: cloned, busySaving: false, error: null })
      return { ok: true, config: cloned, simulated: false }
    } catch (err) {
      if (isBridgeUnavailableError(err)) {
        const localConfig: AutoRulesConfig = {
          version: 1,
          autoApplyOnNew:
            payload.autoApplyOnNew !== undefined
              ? payload.autoApplyOnNew
              : state.config.autoApplyOnNew,
          rules: payload.rules.map(r => ({
            ...r,
            extensions: [...r.extensions],
            keywords: [...r.keywords],
          })),
          maxRules: 64,
        }
        emit({ supported: false, config: localConfig, busySaving: false, error: null })
        return { ok: true, config: localConfig, simulated: true }
      }
      const message = getErrorMessage(err, '保存自动归类规则失败')
      emit({ busySaving: false, error: message })
      return { ok: false, message }
    }
  }

  async function applySuggestions(
    workspace: Workspace,
    payload?: ApplyAutoClassifyPayload,
  ): Promise<
    | { ok: true; result: ApplyAutoClassifyResult; simulated: boolean }
    | { ok: false; message: string; error: unknown }
  > {
    emit({ busyApplying: true, error: null })
    if (!api.applyAutoClassify || !state.supported) {
      const simulatedResult = simulateLocalApplyAutoClassify(
        workspace,
        state.config.rules,
        payload,
      )
      const remaining = computeAutoClassifySuggestions(
        simulatedResult.snapshot.items,
        simulatedResult.snapshot.targets,
        state.config.rules,
      )
      emit({ suggestions: remaining, busyApplying: false, error: null })
      return { ok: true, result: simulatedResult, simulated: true }
    }
    try {
      const result = await api.applyAutoClassify(payload)
      const remaining = computeAutoClassifySuggestions(
        result.snapshot.items,
        result.snapshot.targets,
        state.config.rules,
      )
      emit({ suggestions: remaining, busyApplying: false, error: null })
      return { ok: true, result, simulated: false }
    } catch (err) {
      if (isBridgeUnavailableError(err)) {
        const simulatedResult = simulateLocalApplyAutoClassify(
          workspace,
          state.config.rules,
          payload,
        )
        const remaining = computeAutoClassifySuggestions(
          simulatedResult.snapshot.items,
          simulatedResult.snapshot.targets,
          state.config.rules,
        )
        emit({ supported: false, suggestions: remaining, busyApplying: false, error: null })
        return { ok: true, result: simulatedResult, simulated: true }
      }
      const message = getErrorMessage(err, '执行自动归类失败')
      emit({ busyApplying: false, error: message })
      return { ok: false, message, error: err }
    }
  }

  function hydrateConfig(config: AutoRulesConfig) {
    emit({
      loaded: true,
      config: cloneAutoRulesConfig(config),
      error: null,
    })
  }

  return {
    getState: () => state,
    load,
    hydrateConfig,
    refreshPreview,
    previewDraft,
    saveConfig,
    applySuggestions,
  }
}
