import type {
  AppearanceSettings,
  AppearanceTheme,
  ApplyAutoClassifyPayload,
  ApplyAutoClassifyResult,
  AssignItemsBatchPayload,
  AssignItemsBatchResult,
  AutoClassifyRule,
  AutoRulesConfig,
  AutostartStatus,
  CleanupMissingItemsPayload,
  CleanupMissingItemsResult,
  ClearUsageStatsPayload,
  ConfigBackupSection,
  ConfigBackupSummary,
  CopyItemPathResult,
  DesktopItem,
  ExportConfigPayload,
  ExportConfigResult,
  HideToTrayResult,
  HotkeySettingsPayload,
  HotkeySettingsState,
  ImportConfigPayload,
  ImportConfigResult,
  ItemMetaEntry,
  ItemMetaState,
  LaunchGroupItemResult,
  LaunchGroupResult,
  LaunchProfileEntry,
  LaunchProfilesState,
  LaunchTargetGroupPayload,
  OpenItemAsAdminResult,
  PickImportConfigPayload,
  PickImportConfigResult,
  PickMode,
  PinKind,
  PreviewAutoClassifyPayload,
  PreviewAutoClassifyResult,
  RelocateMissingItemPayload,
  RelocateMissingItemResult,
  RevealItemInExplorerResult,
  SaveAutoRulesPayload,
  SetItemMetaPayload,
  SetItemMetaResult,
  SetLaunchProfilePayload,
  SetLaunchProfileResult,
  SetSortModePayload,
  SettingsSnapshot,
  Target,
  TargetPatch,
  TargetRole,
  UsageSortMode,
  UsageStatEntry,
  UsageStatsState,
  Workspace,
} from './native/types'
import {
  cloneAutoRulesConfig,
  computeAutoClassifySuggestions,
  MAX_AUTO_RULES,
  normalizeRuleExtension,
  simulateLocalApplyAutoClassify,
} from './autoRules.ts'
import {
  CONFIG_BACKUP_SECTIONS,
  normalizeSelectedSections,
  resolveExportSections,
} from './configBackup.ts'
import { resolveItemCategory } from './dragClassify.ts'
import { DEFAULT_HOTKEY_ACCELERATOR, normalizeAccelerator } from './hotkey.ts'
import { sortItems } from './workspaceModel.ts'

const CONTROL_CHAR_PATTERN = /[\u0000-\u001f\u007f]/
const THEME_PATTERN = /^[a-zA-Z0-9_-]{1,32}$/
const HEX_ACCENT_PATTERN = /^#[0-9a-fA-F]{6}$/
const VALID_APPEARANCE_THEMES = new Set<AppearanceTheme>([
  'deep_space',
  'aurora',
  'nebula',
  'amber',
])
const MAX_TARGET_NAME_LENGTH = 24
const MAX_TARGETS = 64

function makeError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string }
  err.code = code
  return err
}

function createInitialTargets(): Target[] {
  return [
    {
      id: 'main',
      name: '主星球',
      role: 'main',
      parentId: null,
      order: 0,
      pinned: true,
      planetTheme: 'nebula_cyan',
    },
    {
      id: 'work',
      name: '办公',
      role: 'satellite',
      parentId: 'main',
      order: 0,
      orbitIndex: 0,
      planetTheme: 'dev_core__cyan',
    },
    {
      id: 'tools',
      name: '工具',
      role: 'satellite',
      parentId: 'main',
      order: 1,
      orbitIndex: 1,
      planetTheme: 'app_hub__teal',
    },
    {
      id: 'media',
      name: '影音',
      role: 'satellite',
      parentId: 'main',
      order: 2,
      orbitIndex: 2,
      planetTheme: 'media_orb__gold',
    },
    {
      id: 'files',
      name: '文件',
      role: 'satellite',
      parentId: 'main',
      order: 3,
      orbitIndex: 3,
      planetTheme: 'doc_vault__violet',
    },
  ]
}

const inboxExamples: ReadonlyArray<
  readonly [
    name: string,
    kind: 'file' | 'folder' | 'shortcut',
    source: 'user' | 'public',
    meta?: { category?: 'app' | 'file' | 'folder' | 'other'; targetExt?: string | null },
  ]
> = [
  ['项目资料', 'folder', 'user', { category: 'folder', targetExt: null }],
  ['设计草稿.png', 'file', 'user', { category: 'file', targetExt: '.png' }],
  ['浏览器.lnk', 'shortcut', 'public', { category: 'app', targetExt: '.exe' }],
  ['会议记录.docx', 'file', 'user', { category: 'file', targetExt: '.docx' }],
  ['照片', 'folder', 'user', { category: 'folder', targetExt: null }],
  ['计算器 (UWP)', 'shortcut', 'user', { category: 'other', targetExt: null }],
  ['产品方案.pdf', 'file', 'user', { category: 'file', targetExt: '.pdf' }],
  ['LICENSE', 'file', 'user', { category: 'file', targetExt: null }],
  ['Readme.txt', 'file', 'user', { category: 'file', targetExt: '.txt' }],
]

const externalSamples = [
  { name: '季度路线图.pptx', kind: 'file' as const, pinyinKeys: ['jiduluxiantu', 'jdlxt'] },
  { name: '素材库', kind: 'folder' as const, pinyinKeys: ['sucaiku', 'sck'] },
  { name: '设计规范.pdf', kind: 'file' as const, pinyinKeys: ['shejiguifan', 'sjgf'] },
  { name: '发布脚本.ps1', kind: 'file' as const, pinyinKeys: ['fabujiaoben', 'fbjb'] },
]

function createInitialItems(): DesktopItem[] {
  const inbox: DesktopItem[] = inboxExamples.map(([name, kind, source, meta], i) => ({
    id: 'demo-' + i,
    name,
    kind,
    source,
    iconUrl: null,
    targetId: null,
    ...(meta?.category ? { category: meta.category } : {}),
    ...(meta && 'targetExt' in meta ? { targetExt: meta.targetExt } : {}),
  }))

  const m2Extras: DesktopItem[] = [
    {
      id: 'demo-uwp-store',
      name: 'Microsoft Store',
      kind: 'shortcut',
      source: 'user',
      iconUrl: null,
      targetId: 'tools',
      pinned: true,
      pinOrder: 1,
      category: 'other',
      targetExt: null,
      pinyinKeys: ['weiruanshangdian', 'wrsd', 'store'],
    },
    {
      id: 'demo-ext-0',
      name: '外部归档手册.pdf',
      kind: 'file',
      source: 'external',
      iconUrl: null,
      targetId: 'files',
      pinned: true,
      pinOrder: 2,
      pinyinKeys: ['waibuguidangshouce', 'wbgdsc'],
    },
    {
      id: 'demo-ext-missing',
      name: '旧版合同备份.docx',
      kind: 'file',
      source: 'external',
      iconUrl: null,
      targetId: 'files',
      missing: true,
      pinyinKeys: ['jiubanhetongbeifen', 'jbhtbf'],
    },
  ]

  return [...inbox, ...m2Extras]
}

let targets: Target[] = createInitialTargets()
let items: DesktopItem[] = createInitialItems()
let nextTargetSeq = 1
let nextExternalSeq = 1
let nextPinOrder = 10

function createDefaultAppearance(): AppearanceSettings {
  return {
    theme: 'deep_space',
    accent: null,
    stardust_density: 50,
    soft_motion: true,
  }
}

function createDefaultAutostart(): AutostartStatus {
  return {
    enabled: false,
    supported: true,
    conflict: false,
    error: null,
  }
}

function createDefaultHotkey(): HotkeySettingsState {
  return {
    enabled: true,
    accelerator: DEFAULT_HOTKEY_ACCELERATOR,
    focus_search: true,
    registered: true,
    status: 'active',
    error: null,
    default_accelerator: DEFAULT_HOTKEY_ACCELERATOR,
  }
}

let mockAppearance: AppearanceSettings = createDefaultAppearance()
let mockAutostart: AutostartStatus = createDefaultAutostart()
let mockHotkey: HotkeySettingsState = createDefaultHotkey()
let mockConflictAccelerators = new Set<string>()

function createDefaultLaunchProfiles(): LaunchProfilesState {
  return {
    version: 1,
    default_delay_ms: 250,
    targets: {},
  }
}

let mockLaunchProfiles: LaunchProfilesState = createDefaultLaunchProfiles()
let mockLaunchBusy = false
let mockLaunchFailItemIds = new Set<string>()
let mockItemMeta: Record<string, ItemMetaEntry> = {}
let mockAdminCancelled = false
let mockRelocateCancelled = false
let mockCustomPaths: Record<string, string> = {}

const VALID_MOCK_SORT_MODES = new Set<UsageSortMode>(['default', 'most_used', 'recent'])

function createDefaultUsageStats(): UsageStatsState {
  return {
    version: 1,
    sort_mode: 'default',
    items: {},
  }
}

let mockUsageStats: UsageStatsState = createDefaultUsageStats()
let mockUsageClockSeq = 0

function createDefaultMockAutoRules(): AutoRulesConfig {
  return {
    version: 1,
    autoApplyOnNew: false,
    maxRules: 64,
    rules: [
      {
        id: 'demo-rule-office',
        name: '办公文档',
        enabled: true,
        targetId: 'work',
        extensions: ['.docx', '.pdf', '.pptx', '.xlsx'],
        keywords: ['会议', '方案'],
        matchMode: 'any',
      },
      {
        id: 'demo-rule-media',
        name: '影音图像',
        enabled: true,
        targetId: 'media',
        extensions: ['.png', '.jpg', '.mp4'],
        keywords: ['照片'],
        matchMode: 'any',
      },
    ],
  }
}

let mockAutoRules: AutoRulesConfig = createDefaultMockAutoRules()

function cloneUsageStats(): UsageStatsState {
  const clonedItems: Record<string, UsageStatEntry> = {}
  for (const [id, entry] of Object.entries(mockUsageStats.items)) {
    clonedItems[id] = {
      launch_count: entry.launch_count,
      last_opened_at: entry.last_opened_at,
    }
  }
  return {
    version: mockUsageStats.version,
    sort_mode: mockUsageStats.sort_mode,
    items: clonedItems,
  }
}

function recordMockUsage(itemId: string) {
  const prev = mockUsageStats.items[itemId]
  const nowTs = Date.now() + mockUsageClockSeq++
  mockUsageStats.items[itemId] = {
    launch_count: (prev?.launch_count ?? 0) + 1,
    last_opened_at: Math.max(prev?.last_opened_at ?? 0, nowTs),
  }
}

function cloneItemMetaMap(): Record<string, ItemMetaEntry> {
  const cloned: Record<string, ItemMetaEntry> = {}
  for (const [key, entry] of Object.entries(mockItemMeta)) {
    cloned[key] = { alias: entry.alias, note: entry.note }
  }
  return cloned
}

function resolveMockItemPath(item: DesktopItem): string {
  if (mockCustomPaths[item.id]) return mockCustomPaths[item.id]
  if (item.source === 'external') {
    return `D:\\Workspace\\External\\${item.name}`
  }
  if (item.source === 'public') {
    return `C:\\Users\\Public\\Desktop\\${item.name}`
  }
  return `C:\\Users\\Demo\\Desktop\\${item.name}`
}

function cloneLaunchProfiles(): LaunchProfilesState {
  const clonedTargets: Record<string, LaunchProfileEntry> = {}
  for (const [key, entry] of Object.entries(mockLaunchProfiles.targets)) {
    clonedTargets[key] = {
      item_ids: [...entry.item_ids],
      delay_ms: entry.delay_ms,
    }
  }
  return {
    version: mockLaunchProfiles.version,
    default_delay_ms: mockLaunchProfiles.default_delay_ms,
    targets: clonedTargets,
  }
}

function cloneSettings(): SettingsSnapshot {
  return {
    appearance: { ...mockAppearance },
    autostart: { ...mockAutostart },
  }
}

function cloneWorkspace(): Workspace {
  return {
    schemaVersion: 2,
    targets: targets.map(t => ({ ...t })),
    items: items.map(item => ({
      ...item,
      pinyinKeys: item.pinyinKeys ? [...item.pinyinKeys] : undefined,
    })),
  }
}

function resolveRole(target: Target): TargetRole {
  return target.role ?? (target.id === 'main' ? 'main' : 'satellite')
}

function resolveParentId(target: Target): string | null {
  if (resolveRole(target) === 'main') return null
  return target.parentId ?? 'main'
}

function validateName(raw: string): string {
  const trimmed = raw.trim()
  if (trimmed.length === 0 || trimmed.length > MAX_TARGET_NAME_LENGTH) {
    throw makeError('INVALID_ARGUMENT', '名称长度需在 1 到 24 个字符之间')
  }
  if (CONTROL_CHAR_PATTERN.test(trimmed)) {
    throw makeError('INVALID_ARGUMENT', '名称不能包含控制字符')
  }
  return trimmed
}

export function resetMockWorkspace() {
  targets = createInitialTargets()
  items = createInitialItems()
  nextTargetSeq = 1
  nextExternalSeq = 1
  nextPinOrder = 10
  mockLaunchProfiles = createDefaultLaunchProfiles()
  mockLaunchBusy = false
  mockLaunchFailItemIds = new Set<string>()
  mockItemMeta = {}
  mockAdminCancelled = false
  mockRelocateCancelled = false
  mockCustomPaths = {}
  mockUsageStats = createDefaultUsageStats()
  mockUsageClockSeq = 0
  mockAutoRules = createDefaultMockAutoRules()
  resetMockConfigBackup()
}

export function resetMockAutoRules(override?: Partial<AutoRulesConfig>) {
  const base = createDefaultMockAutoRules()
  mockAutoRules = cloneAutoRulesConfig({
    version: 1,
    autoApplyOnNew: override?.autoApplyOnNew ?? base.autoApplyOnNew,
    rules: override?.rules ?? base.rules,
    maxRules: 64,
  })
}

export function addMockDesktopItemForTest(item: DesktopItem): Workspace {
  let nextItem: DesktopItem = {
    ...item,
    pinyinKeys: item.pinyinKeys ? [...item.pinyinKeys] : undefined,
  }
  if (mockAutoRules.autoApplyOnNew && nextItem.targetId === null && !nextItem.missing) {
    const matched = computeAutoClassifySuggestions([nextItem], targets, mockAutoRules.rules)
    if (matched.length > 0) {
      nextItem = { ...nextItem, targetId: matched[0].targetId }
    }
  }
  items = [...items, nextItem]
  return cloneWorkspace()
}

export function resetMockUsageStats() {
  mockUsageStats = createDefaultUsageStats()
  mockUsageClockSeq = 0
}

export function configureMockUsageStatsForTest(patch: Partial<UsageStatsState>) {
  if (patch.sort_mode && VALID_MOCK_SORT_MODES.has(patch.sort_mode)) {
    mockUsageStats.sort_mode = patch.sort_mode
  }
  if (patch.items) {
    const next: Record<string, UsageStatEntry> = {}
    for (const [id, entry] of Object.entries(patch.items)) {
      next[id] = {
        launch_count: entry.launch_count,
        last_opened_at: entry.last_opened_at,
      }
    }
    mockUsageStats.items = next
  }
}

export function resetMockItemMeta() {
  mockItemMeta = {}
  mockAdminCancelled = false
  mockRelocateCancelled = false
  mockCustomPaths = {}
}

export function configureMockContextActionsForTest(options: {
  adminCancelled?: boolean
  relocateCancelled?: boolean
}) {
  if (options.adminCancelled !== undefined) {
    mockAdminCancelled = options.adminCancelled
  }
  if (options.relocateCancelled !== undefined) {
    mockRelocateCancelled = options.relocateCancelled
  }
}

export function resetMockLaunchProfiles() {
  mockLaunchProfiles = createDefaultLaunchProfiles()
  mockLaunchBusy = false
  mockLaunchFailItemIds = new Set<string>()
}

export function configureMockLaunchForTest(options: {
  busy?: boolean
  failItemIds?: string[]
}) {
  if (options.busy !== undefined) {
    mockLaunchBusy = options.busy
  }
  if (options.failItemIds !== undefined) {
    mockLaunchFailItemIds = new Set(options.failItemIds)
  }
}

export function resetMockSettings() {
  mockAppearance = createDefaultAppearance()
  mockAutostart = createDefaultAutostart()
  mockHotkey = createDefaultHotkey()
  mockConflictAccelerators = new Set<string>()
}

export function configureMockAutostartForTest(patch: Partial<AutostartStatus>) {
  mockAutostart = { ...mockAutostart, ...patch }
}

export function configureMockHotkeyForTest(
  patch: Partial<HotkeySettingsState>,
  conflictAccelerators?: string[],
) {
  mockHotkey = { ...mockHotkey, ...patch }
  if (conflictAccelerators !== undefined) {
    mockConflictAccelerators = new Set(conflictAccelerators)
  }
}

export async function getWorkspace(): Promise<Workspace> {
  return cloneWorkspace()
}

export async function assignItem(itemId: string, targetId: string | null): Promise<Workspace> {
  if (!items.some(item => item.id === itemId)) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  if (targetId !== null && !targets.some(t => t.id === targetId)) {
    throw makeError('TARGET_NOT_FOUND', '目标已失效')
  }
  items = items.map(item => (item.id === itemId ? { ...item, targetId } : item))
  return cloneWorkspace()
}

export async function assignItemsBatch(
  payload: AssignItemsBatchPayload,
): Promise<AssignItemsBatchResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '批量归类参数无效')
  }
  if (!Array.isArray(payload.item_ids) || payload.item_ids.length === 0) {
    throw makeError('INVALID_ARGUMENT', '请至少选择一个条目')
  }
  if (
    payload.target_id !== null &&
    (typeof payload.target_id !== 'string' || payload.target_id.trim().length === 0)
  ) {
    throw makeError('INVALID_ARGUMENT', '目标星球参数无效')
  }
  const targetId = payload.target_id === null ? null : payload.target_id.trim()
  if (targetId !== null && !targets.some(t => t.id === targetId)) {
    throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
  }

  const seen = new Set<string>()
  const uniqueIds: string[] = []
  for (const raw of payload.item_ids) {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw makeError('INVALID_ARGUMENT', '条目 ID 不能为空')
    }
    const id = raw.trim()
    if (!seen.has(id)) {
      seen.add(id)
      uniqueIds.push(id)
    }
  }

  const byId = new Map(items.map(item => [item.id, item]))
  const updatedIds: string[] = []
  const skippedIds: string[] = []
  const updateSet = new Set<string>()

  for (const id of uniqueIds) {
    const found = byId.get(id)
    if (!found || found.targetId === targetId) {
      skippedIds.push(id)
      continue
    }
    updatedIds.push(id)
    updateSet.add(id)
  }

  if (updateSet.size > 0) {
    items = items.map(item => (updateSet.has(item.id) ? { ...item, targetId } : item))
  }

  return {
    target_id: targetId,
    updated_ids: updatedIds,
    updated_count: updatedIds.length,
    skipped_ids: skippedIds,
    snapshot: cloneWorkspace(),
  }
}

export async function launchItem(itemId: string): Promise<void> {
  const item = items.find(entry => entry.id === itemId)
  if (!item) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  if (item.missing) {
    throw makeError('ITEM_NOT_FOUND', '外部原件已失联，无法启动')
  }
  recordMockUsage(itemId)
}

export async function createTarget(
  name: string,
  role: TargetRole,
  parentId?: string | null,
): Promise<Workspace> {
  if (targets.length >= MAX_TARGETS) {
    throw makeError('TARGET_LIMIT_EXCEEDED', '星球数量已达上限')
  }
  const cleanName = validateName(name)
  if (role !== 'main' && role !== 'satellite') {
    throw makeError('INVALID_ARGUMENT', '无效的星球类型')
  }

  let resolvedParent: string | null = null
  if (role === 'satellite') {
    const candidate = parentId ?? targets.find(t => resolveRole(t) === 'main')?.id ?? null
    const parent = targets.find(t => t.id === candidate && resolveRole(t) === 'main')
    if (!parent) {
      throw makeError('TARGET_NOT_FOUND', '所属主星球不存在')
    }
    resolvedParent = parent.id
  }

  const siblings = targets.filter(t => resolveParentId(t) === resolvedParent)
  const maxOrder = siblings.reduce((max, t, idx) => Math.max(max, t.order ?? idx), -1)
  const id = `${role === 'main' ? 'star' : 'sat'}-${nextTargetSeq++}`

  const created: Target = {
    id,
    name: cleanName,
    role,
    parentId: resolvedParent,
    order: maxOrder + 1,
    pinned: false,
  }
  targets = [...targets, created]
  return cloneWorkspace()
}

export async function updateTarget(targetId: string, patch: TargetPatch): Promise<Workspace> {
  const existing = targets.find(t => t.id === targetId)
  if (!existing) {
    throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
  }

  const updated: Target = { ...existing }
  if (patch.name !== undefined) {
    updated.name = validateName(patch.name)
  }
  if (patch.parentId !== undefined) {
    if (patch.parentId === targetId) {
      throw makeError('INVALID_ARGUMENT', '星球不能将自身设为父级')
    }
    if (resolveRole(existing) === 'main') {
      if (patch.parentId !== null) {
        throw makeError('INVALID_ARGUMENT', '主星球不能归属于其他星球')
      }
      updated.parentId = null
    } else {
      if (patch.parentId === null) {
        throw makeError('INVALID_ARGUMENT', '卫星必须归属于主星球')
      }
      const parent = targets.find(t => t.id === patch.parentId)
      if (!parent) {
        throw makeError('TARGET_NOT_FOUND', '所属主星球不存在')
      }
      if (resolveRole(parent) !== 'main') {
        throw makeError('INVALID_ARGUMENT', '父级目标必须为主星球')
      }
      updated.parentId = parent.id
    }
  }
  if (patch.order !== undefined) {
    if (!Number.isInteger(patch.order) || patch.order < 0) {
      throw makeError('INVALID_ARGUMENT', '排序权重必须为非负整数')
    }
    updated.order = patch.order
  }
  if (patch.orbitIndex !== undefined) {
    if (patch.orbitIndex === null) {
      delete updated.orbitIndex
    } else {
      if (!Number.isInteger(patch.orbitIndex) || patch.orbitIndex < 0 || patch.orbitIndex > 15) {
        throw makeError('INVALID_ARGUMENT', '轨道序号必须为 0..15 的整数')
      }
      updated.orbitIndex = patch.orbitIndex
    }
  }
  if (patch.orbitRadius !== undefined) {
    if (patch.orbitRadius === null) {
      delete updated.orbitRadius
    } else {
      if (!Number.isFinite(patch.orbitRadius) || patch.orbitRadius < 0.5 || patch.orbitRadius > 2.0) {
        throw makeError('INVALID_ARGUMENT', '轨道半径倍率需在 0.5 到 2.0 之间')
      }
      updated.orbitRadius = patch.orbitRadius
    }
  }
  if (patch.orbitSpeed !== undefined) {
    if (patch.orbitSpeed === null) {
      delete updated.orbitSpeed
    } else {
      if (!Number.isFinite(patch.orbitSpeed) || patch.orbitSpeed < 0.25 || patch.orbitSpeed > 4.0) {
        throw makeError('INVALID_ARGUMENT', '公转速度倍率需在 0.25 到 4.0 之间')
      }
      updated.orbitSpeed = patch.orbitSpeed
    }
  }
  if (patch.planetTheme !== undefined) {
    if (patch.planetTheme === null) {
      delete updated.planetTheme
    } else {
      const cleanTheme = patch.planetTheme.trim()
      if (!THEME_PATTERN.test(cleanTheme)) {
        throw makeError('INVALID_ARGUMENT', '星球主题无效')
      }
      updated.planetTheme = cleanTheme
    }
  }

  targets = targets.map(t => (t.id === targetId ? updated : t))
  return cloneWorkspace()
}

export async function deleteTarget(
  targetId: string,
  reassignToTargetId: string | null,
): Promise<Workspace> {
  const target = targets.find(t => t.id === targetId)
  if (!target) {
    throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
  }

  const role = resolveRole(target)
  const mainTargets = targets.filter(t => resolveRole(t) === 'main')
  if (role === 'main' && mainTargets.length <= 1) {
    throw makeError('TARGET_PROTECTED', '至少需要保留一个主星球')
  }

  if (reassignToTargetId === targetId) {
    throw makeError('INVALID_ARGUMENT', '回退目标不能是被删除的星球')
  }
  if (reassignToTargetId !== null && !targets.some(t => t.id === reassignToTargetId)) {
    throw makeError('TARGET_NOT_FOUND', '回退目标不存在')
  }

  const fallbackMainId =
    role === 'main' ? mainTargets.find(t => t.id !== targetId)?.id ?? null : null

  targets = targets
    .filter(t => t.id !== targetId)
    .map(t => {
      if (role === 'main' && resolveRole(t) === 'satellite' && resolveParentId(t) === targetId) {
        return { ...t, parentId: fallbackMainId }
      }
      return t
    })

  items = items.map(item =>
    item.targetId === targetId ? { ...item, targetId: reassignToTargetId } : item,
  )

  return cloneWorkspace()
}

export async function reorderTargets(orderedIds: string[]): Promise<Workspace> {
  if (!Array.isArray(orderedIds) || orderedIds.length === 0) {
    throw makeError('INVALID_ARGUMENT', '排序列表不能为空')
  }

  const byId = new Map(targets.map(t => [t.id, t]))
  const resolved: Target[] = []
  const seen = new Set<string>()
  for (const id of orderedIds) {
    if (seen.has(id)) {
      throw makeError('INVALID_ARGUMENT', '排序列表存在重复星球')
    }
    seen.add(id)
    const found = byId.get(id)
    if (!found) {
      throw makeError('TARGET_NOT_FOUND', '排序列表包含不存在的星球')
    }
    resolved.push(found)
  }

  const firstParent = resolveParentId(resolved[0])
  const firstRole = resolveRole(resolved[0])
  if (resolved.some(t => resolveParentId(t) !== firstParent || resolveRole(t) !== firstRole)) {
    throw makeError('INVALID_ARGUMENT', '仅支持对同一层级星球排序')
  }

  const orderMap = new Map(orderedIds.map((id, idx) => [id, idx]))
  targets = targets.map(t => (orderMap.has(t.id) ? { ...t, order: orderMap.get(t.id) } : t))
  return cloneWorkspace()
}

export async function setPinned(kind: PinKind, id: string, pinned: boolean): Promise<Workspace> {
  if (kind === 'target') {
    if (!targets.some(t => t.id === id)) {
      throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
    }
    targets = targets.map(t => (t.id === id ? { ...t, pinned } : t))
    return cloneWorkspace()
  }

  if (kind === 'item') {
    if (!items.some(i => i.id === id)) {
      throw makeError('ITEM_NOT_FOUND', '条目已失效')
    }
    const order = pinned ? nextPinOrder++ : undefined
    items = items.map(i => (i.id === id ? { ...i, pinned, pinOrder: order } : i))
    return cloneWorkspace()
  }

  throw makeError('INVALID_ARGUMENT', '无效的置顶类型')
}

export async function pickExternalItems(
  targetId: string | null,
  mode?: PickMode,
): Promise<Workspace> {
  if (targetId !== null && !targets.some(t => t.id === targetId)) {
    throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
  }
  if (mode !== undefined && mode !== 'file' && mode !== 'folder') {
    throw makeError('INVALID_ARGUMENT', '无效的选择模式')
  }
  const pool = mode
    ? externalSamples.filter(entry => entry.kind === mode)
    : externalSamples
  const list = pool.length > 0 ? pool : externalSamples
  const sample = list[(nextExternalSeq - 1) % list.length]
  const id = `demo-ext-picked-${nextExternalSeq++}`
  const suffix = nextExternalSeq > externalSamples.length + 1 ? ` (${nextExternalSeq - 1})` : ''
  const added: DesktopItem = {
    id,
    name: `${sample.name}${suffix}`,
    kind: sample.kind,
    source: 'external',
    iconUrl: null,
    targetId,
    pinned: false,
    missing: false,
    pinyinKeys: [...sample.pinyinKeys],
  }
  items = [...items, added]
  return cloneWorkspace()
}

export async function removeExternalItem(itemId: string): Promise<Workspace> {
  const existing = items.find(i => i.id === itemId)
  if (!existing) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  if (existing.source !== 'external') {
    throw makeError('INVALID_ARGUMENT', '仅支持移除外部引用条目')
  }
  items = items.filter(i => i.id !== itemId)
  delete mockUsageStats.items[itemId]
  return cloneWorkspace()
}

export async function commitExternalDrop(_nonce: string, _targetId: string): Promise<Workspace> {
  throw makeError(
    'UNSUPPORTED_FILE',
    '预览模式不支持系统文件原生拖入，请在客户端实机体验',
  )
}

export async function onDesktopChanged() {
  return () => {}
}

export async function onWindowVisibilityChanged() {
  return () => {}
}

export async function getSettings(): Promise<SettingsSnapshot> {
  return cloneSettings()
}

export async function setAutostart(enabled: boolean): Promise<SettingsSnapshot> {
  if (typeof enabled !== 'boolean') {
    throw makeError('INVALID_ARGUMENT', '自启动参数必须为布尔值')
  }
  if (!mockAutostart.supported) {
    throw makeError('ACCESS_DENIED', '当前环境不支持 Windows 当前用户登录自启动')
  }
  if (mockAutostart.conflict && enabled) {
    throw makeError(
      'ACCESS_DENIED',
      '检测到同名冲突的 Windows 登录启动项，已保护原配置未覆盖',
    )
  }
  mockAutostart = {
    ...mockAutostart,
    enabled,
    error: null,
  }
  return cloneSettings()
}

export async function saveAppearance(
  appearance: AppearanceSettings,
): Promise<SettingsSnapshot> {
  if (!appearance || typeof appearance !== 'object' || Array.isArray(appearance)) {
    throw makeError('INVALID_ARGUMENT', '外观配置格式无效')
  }
  if (!VALID_APPEARANCE_THEMES.has(appearance.theme)) {
    throw makeError('INVALID_ARGUMENT', '不支持的主题预设')
  }
  let accent: string | null = null
  if (appearance.accent !== null) {
    if (typeof appearance.accent !== 'string' || !HEX_ACCENT_PATTERN.test(appearance.accent)) {
      throw makeError('INVALID_ARGUMENT', '强调色需为 null 或 #RRGGBB 十六进制色值')
    }
    accent = appearance.accent.toLowerCase()
  }
  if (
    typeof appearance.stardust_density !== 'number' ||
    !Number.isInteger(appearance.stardust_density) ||
    appearance.stardust_density < 0 ||
    appearance.stardust_density > 100
  ) {
    throw makeError('INVALID_ARGUMENT', '星尘密度需为 0 到 100 的整数')
  }
  if (typeof appearance.soft_motion !== 'boolean') {
    throw makeError('INVALID_ARGUMENT', '柔和动效参数必须为布尔值')
  }
  mockAppearance = {
    theme: appearance.theme,
    accent,
    stardust_density: appearance.stardust_density,
    soft_motion: appearance.soft_motion,
  }
  return cloneSettings()
}

export async function resetAppearance(): Promise<SettingsSnapshot> {
  mockAppearance = createDefaultAppearance()
  return cloneSettings()
}

export async function getHotkeySettings(): Promise<HotkeySettingsState> {
  return { ...mockHotkey }
}

export async function setHotkeySettings(
  payload: HotkeySettingsPayload,
): Promise<HotkeySettingsState> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '快捷键配置格式无效')
  }
  if (typeof payload.enabled !== 'boolean') {
    throw makeError('INVALID_ARGUMENT', '启用开关必须为布尔值')
  }
  if (typeof payload.focus_search !== 'boolean') {
    throw makeError('INVALID_ARGUMENT', '自动聚焦开关必须为布尔值')
  }
  const validation = normalizeAccelerator(payload.accelerator)
  if (!validation.ok) {
    throw makeError('INVALID_ARGUMENT', validation.message)
  }
  if (payload.enabled && mockConflictAccelerators.has(validation.accelerator)) {
    return {
      ...mockHotkey,
      status: 'conflict',
      error: `快捷键 ${validation.accelerator} 已被系统或其他软件占用，已保留原快捷键 ${mockHotkey.accelerator}`,
    }
  }
  mockHotkey = {
    enabled: payload.enabled,
    accelerator: validation.accelerator,
    focus_search: payload.focus_search,
    registered: payload.enabled,
    status: payload.enabled ? 'active' : 'disabled',
    error: null,
    default_accelerator: mockHotkey.default_accelerator,
  }
  return { ...mockHotkey }
}

export async function hideToTray(): Promise<HideToTrayResult> {
  return { ok: true }
}

export async function getLaunchProfiles(): Promise<LaunchProfilesState> {
  return cloneLaunchProfiles()
}

export async function setLaunchProfile(
  payload: SetLaunchProfilePayload,
): Promise<SetLaunchProfileResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '场景启动配置参数无效')
  }
  const targetId = typeof payload.target_id === 'string' ? payload.target_id.trim() : ''
  if (!targetId) {
    throw makeError('INVALID_ARGUMENT', '目标星球 ID 不能为空')
  }
  if (!targets.some(t => t.id === targetId)) {
    throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
  }

  let delayMs = mockLaunchProfiles.default_delay_ms
  if (payload.delay_ms !== undefined) {
    if (
      typeof payload.delay_ms !== 'number' ||
      !Number.isInteger(payload.delay_ms) ||
      payload.delay_ms < 0 ||
      payload.delay_ms > 30000
    ) {
      throw makeError('INVALID_ARGUMENT', '启动间隔需为 0 到 30000 之间的整数毫秒')
    }
    delayMs = payload.delay_ms
  }

  if (payload.item_ids === null) {
    delete mockLaunchProfiles.targets[targetId]
    return {
      target_id: targetId,
      configured: false,
      item_ids: null,
      delay_ms: mockLaunchProfiles.default_delay_ms,
      profiles: cloneLaunchProfiles(),
    }
  }

  if (!Array.isArray(payload.item_ids)) {
    throw makeError('INVALID_ARGUMENT', 'item_ids 必须为字符串数组或 null')
  }

  const seen = new Set<string>()
  const cleanedIds: string[] = []
  for (const raw of payload.item_ids) {
    if (typeof raw !== 'string' || raw.trim().length === 0) {
      throw makeError('INVALID_ARGUMENT', 'item_ids 包含无效条目 ID')
    }
    const id = raw.trim()
    if (seen.has(id)) continue
    seen.add(id)
    cleanedIds.push(id)
  }

  mockLaunchProfiles.targets[targetId] = {
    item_ids: cleanedIds,
    delay_ms: delayMs,
  }

  return {
    target_id: targetId,
    configured: true,
    item_ids: [...cleanedIds],
    delay_ms: delayMs,
    profiles: cloneLaunchProfiles(),
  }
}

export async function launchTargetGroup(
  payload: LaunchTargetGroupPayload,
): Promise<LaunchGroupResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '一键启动参数无效')
  }
  const targetId = typeof payload.target_id === 'string' ? payload.target_id.trim() : ''
  if (!targetId) {
    throw makeError('INVALID_ARGUMENT', '目标星球 ID 不能为空')
  }
  if (!targets.some(t => t.id === targetId)) {
    throw makeError('TARGET_NOT_FOUND', '目标星球不存在')
  }
  if (mockLaunchBusy) {
    throw makeError('BUSY', '当前已有星球一键启动任务正在执行，请稍候再试')
  }

  const targetItems = sortItems(items.filter(item => item.targetId === targetId))
  const byId = new Map(targetItems.map(item => [item.id, item]))
  const profile = mockLaunchProfiles.targets[targetId]

  let orderedItems: DesktopItem[]
  if (payload.item_ids !== undefined) {
    if (!Array.isArray(payload.item_ids)) {
      throw makeError('INVALID_ARGUMENT', 'item_ids 必须为字符串数组')
    }
    const seen = new Set<string>()
    orderedItems = []
    for (const id of payload.item_ids) {
      if (seen.has(id)) continue
      seen.add(id)
      const found = byId.get(id)
      if (found) orderedItems.push(found)
    }
  } else if (profile) {
    const seen = new Set<string>()
    orderedItems = []
    for (const id of profile.item_ids) {
      if (seen.has(id)) continue
      seen.add(id)
      const found = byId.get(id)
      if (found) orderedItems.push(found)
    }
  } else {
    orderedItems = targetItems
  }

  const results: LaunchGroupItemResult[] = []
  let launched = 0
  let skippedMissing = 0
  let failed = 0

  for (const item of orderedItems) {
    if (item.missing) {
      skippedMissing++
      results.push({
        id: item.id,
        name: item.name,
        status: 'skipped_missing',
        error: '原件或目标已失联',
      })
      continue
    }
    if (mockLaunchFailItemIds.has(item.id)) {
      failed++
      results.push({
        id: item.id,
        name: item.name,
        status: 'failed',
        error: '模拟启动失败',
      })
      continue
    }
    launched++
    recordMockUsage(item.id)
    results.push({
      id: item.id,
      name: item.name,
      status: 'launched',
      error: null,
    })
  }

  return {
    target_id: targetId,
    total: orderedItems.length,
    launched,
    skipped_missing: skippedMissing,
    failed,
    results,
  }
}

export async function getItemMeta(): Promise<ItemMetaState> {
  return {
    version: 1,
    items: cloneItemMetaMap(),
  }
}

export async function setItemMeta(payload: SetItemMetaPayload): Promise<SetItemMetaResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '别名与备注参数无效')
  }
  const itemId = typeof payload.item_id === 'string' ? payload.item_id.trim() : ''
  if (!itemId) {
    throw makeError('INVALID_ARGUMENT', '条目 ID 不能为空')
  }
  if (!items.some(i => i.id === itemId)) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  if (typeof payload.alias !== 'string' || typeof payload.note !== 'string') {
    throw makeError('INVALID_ARGUMENT', '别名与备注必须为字符串')
  }
  const alias = payload.alias.trim()
  const note = payload.note.trim()
  if (alias.length > 80) {
    throw makeError('INVALID_ARGUMENT', '别名长度不能超过 80 个字符')
  }
  if (note.length > 200) {
    throw makeError('INVALID_ARGUMENT', '备注长度不能超过 200 个字符')
  }
  if (!alias && !note) {
    delete mockItemMeta[itemId]
  } else {
    mockItemMeta[itemId] = { alias, note }
  }
  return {
    item_id: itemId,
    alias,
    note,
    items: cloneItemMetaMap(),
  }
}

export async function revealItemInExplorer(
  itemId: string,
): Promise<RevealItemInExplorerResult> {
  const item = items.find(i => i.id === itemId)
  if (!item) {
    throw makeError('NOT_FOUND', '条目已失效')
  }
  if (resolveItemCategory(item) === 'other') {
    throw makeError('UNSUPPORTED', 'UWP 应用无本地目录，无法在资源管理器中打开')
  }
  if (item.missing) {
    throw makeError('NOT_FOUND', '目标文件已失联，无法打开所在目录')
  }
  return { path: resolveMockItemPath(item) }
}

export async function openItemAsAdmin(itemId: string): Promise<OpenItemAsAdminResult> {
  const item = items.find(i => i.id === itemId)
  if (!item) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  const category = resolveItemCategory(item)
  if (item.missing) {
    throw makeError('NOT_FOUND', '条目已失联，无法以管理员身份运行')
  }
  if (category === 'other' || category === 'folder') {
    throw makeError('UNSUPPORTED', '文件夹或 UWP 应用不支持以管理员身份运行')
  }
  if (mockAdminCancelled) {
    return { ok: false, cancelled: true }
  }
  recordMockUsage(itemId)
  return { ok: true, cancelled: false }
}

export async function copyItemPath(itemId: string): Promise<CopyItemPathResult> {
  const item = items.find(i => i.id === itemId)
  if (!item) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  if (resolveItemCategory(item) === 'other') {
    throw makeError('UNSUPPORTED', 'UWP 应用无本地文件路径')
  }
  const path = resolveMockItemPath(item)
  let copied = false
  try {
    const clip = (globalThis as { navigator?: { clipboard?: { writeText?: (t: string) => Promise<void> } } })
      .navigator?.clipboard
    if (clip && typeof clip.writeText === 'function') {
      await clip.writeText(path)
      copied = true
    }
  } catch {
    copied = false
  }
  return { path, copied }
}

export async function relocateMissingItem(
  payload: RelocateMissingItemPayload,
): Promise<RelocateMissingItemResult> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '重新定位参数无效')
  }
  const itemId = typeof payload.item_id === 'string' ? payload.item_id.trim() : ''
  if (!itemId) {
    throw makeError('INVALID_ARGUMENT', '条目 ID 不能为空')
  }
  const item = items.find(i => i.id === itemId)
  if (!item) {
    throw makeError('ITEM_NOT_FOUND', '条目已失效')
  }
  if (item.source !== 'external' || !item.missing) {
    throw makeError('UNSUPPORTED', '仅失联外部引用条目支持重新定位新路径')
  }
  if (mockRelocateCancelled) {
    return { cancelled: true }
  }
  const nextPath =
    typeof payload.new_path === 'string' && payload.new_path.trim().length > 0
      ? payload.new_path.trim()
      : `D:\\Workspace\\Relocated\\${item.name}`
  const baseName = nextPath.split(/[\\/]/).filter(Boolean).pop() || item.name
  mockCustomPaths[itemId] = nextPath
  items = items.map(entry =>
    entry.id === itemId ? { ...entry, name: baseName, missing: false } : entry,
  )
  return {
    cancelled: false,
    item_id: itemId,
    path: nextPath,
    snapshot: cloneWorkspace(),
  }
}

export async function cleanupMissingItems(
  payload?: CleanupMissingItemsPayload,
): Promise<CleanupMissingItemsResult> {
  const requestedIds =
    payload && Array.isArray(payload.item_ids)
      ? Array.from(new Set(payload.item_ids.map(id => String(id).trim()).filter(Boolean)))
      : null

  const byId = new Map(items.map(i => [i.id, i]))
  const removedIds: string[] = []
  const skippedIds: string[] = []

  if (requestedIds !== null) {
    for (const id of requestedIds) {
      const found = byId.get(id)
      if (found && found.source === 'external' && found.missing) {
        removedIds.push(id)
      } else {
        skippedIds.push(id)
      }
    }
  } else {
    for (const item of items) {
      if (item.source === 'external' && item.missing) {
        removedIds.push(item.id)
      }
    }
  }

  const removedSet = new Set(removedIds)
  if (removedSet.size > 0) {
    items = items.filter(i => !removedSet.has(i.id))
    for (const id of removedIds) {
      delete mockItemMeta[id]
      delete mockCustomPaths[id]
      delete mockUsageStats.items[id]
    }
  }

  return {
    removed_ids: removedIds,
    removed_count: removedIds.length,
    skipped_ids: skippedIds,
    snapshot: cloneWorkspace(),
  }
}

export async function getUsageStats(): Promise<UsageStatsState> {
  return cloneUsageStats()
}

export async function setSortMode(payload: SetSortModePayload): Promise<UsageStatsState> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '排序参数无效')
  }
  if (
    typeof payload.sort_mode !== 'string' ||
    !VALID_MOCK_SORT_MODES.has(payload.sort_mode as UsageSortMode)
  ) {
    throw makeError('INVALID_ARGUMENT', '排序模式需为 default、most_used 或 recent')
  }
  mockUsageStats.sort_mode = payload.sort_mode as UsageSortMode
  return cloneUsageStats()
}

export async function clearUsageStats(
  payload?: ClearUsageStatsPayload,
): Promise<UsageStatsState> {
  if (payload !== undefined && payload !== null) {
    if (typeof payload !== 'object' || Array.isArray(payload)) {
      throw makeError('INVALID_ARGUMENT', '清空统计参数无效')
    }
    if (payload.item_id !== undefined && payload.item_id !== null) {
      if (typeof payload.item_id !== 'string' || payload.item_id.trim().length === 0) {
        throw makeError('INVALID_ARGUMENT', '条目 ID 不能为空')
      }
      delete mockUsageStats.items[payload.item_id.trim()]
      return cloneUsageStats()
    }
  }
  mockUsageStats.items = {}
  return cloneUsageStats()
}

function sanitizeMockAutoRules(rawRules: AutoClassifyRule[]): AutoClassifyRule[] {
  if (!Array.isArray(rawRules)) {
    throw makeError('INVALID_ARGUMENT', '规则列表必须为数组')
  }
  if (rawRules.length > MAX_AUTO_RULES) {
    throw makeError('INVALID_ARGUMENT', `规则总数不能超过 ${MAX_AUTO_RULES} 条`)
  }
  const seenIds = new Set<string>()
  const sanitized: AutoClassifyRule[] = []
  for (let i = 0; i < rawRules.length; i++) {
    const raw = rawRules[i]
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      throw makeError('INVALID_ARGUMENT', `第 ${i + 1} 条规则格式无效`)
    }
    const id = typeof raw.id === 'string' ? raw.id.trim() : ''
    const name = typeof raw.name === 'string' ? raw.name.trim() : ''
    const targetId = typeof raw.targetId === 'string' ? raw.targetId.trim() : ''
    if (!id || seenIds.has(id)) {
      throw makeError('INVALID_ARGUMENT', '规则 ID 无效或重复')
    }
    if (!name || name.length > 48 || CONTROL_CHAR_PATTERN.test(name)) {
      throw makeError('INVALID_ARGUMENT', '规则名称需在 1 到 48 个字符之间')
    }
    if (!targetId) {
      throw makeError('INVALID_ARGUMENT', '目标星球不能为空')
    }
    if (typeof raw.enabled !== 'boolean') {
      throw makeError('INVALID_ARGUMENT', '规则启用状态必须为布尔值')
    }
    if (raw.matchMode !== 'any' && raw.matchMode !== 'all') {
      throw makeError('INVALID_ARGUMENT', '匹配模式仅支持 any 或 all')
    }
    const extensions: string[] = []
    const extSeen = new Set<string>()
    for (const token of Array.isArray(raw.extensions) ? raw.extensions : []) {
      const norm = normalizeRuleExtension(String(token))
      if (!norm.ok) {
        throw makeError('INVALID_ARGUMENT', norm.reason)
      }
      if (!extSeen.has(norm.value)) {
        extSeen.add(norm.value)
        extensions.push(norm.value)
      }
    }
    const keywords: string[] = []
    const kwSeen = new Set<string>()
    for (const token of Array.isArray(raw.keywords) ? raw.keywords : []) {
      const clean = String(token).trim()
      if (!clean || clean.length > 48 || CONTROL_CHAR_PATTERN.test(clean)) {
        throw makeError('INVALID_ARGUMENT', '名称关键词格式无效')
      }
      const key = clean.toLowerCase()
      if (!kwSeen.has(key)) {
        kwSeen.add(key)
        keywords.push(clean)
      }
    }
    if (extensions.length === 0 && keywords.length === 0) {
      throw makeError('INVALID_ARGUMENT', `规则「${name}」至少需要配置一个扩展名或关键词`)
    }
    seenIds.add(id)
    sanitized.push({
      id,
      name,
      enabled: raw.enabled,
      targetId,
      extensions,
      keywords,
      matchMode: raw.matchMode,
    })
  }
  return sanitized
}

export async function getAutoRules(): Promise<AutoRulesConfig> {
  return cloneAutoRulesConfig(mockAutoRules)
}

export async function saveAutoRules(payload: SaveAutoRulesPayload): Promise<AutoRulesConfig> {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw makeError('INVALID_ARGUMENT', '自动归类规则参数无效')
  }
  const rules = sanitizeMockAutoRules(payload.rules)
  if (
    payload.autoApplyOnNew !== undefined &&
    typeof payload.autoApplyOnNew !== 'boolean'
  ) {
    throw makeError('INVALID_ARGUMENT', 'autoApplyOnNew 必须为布尔值')
  }
  mockAutoRules = {
    version: 1,
    autoApplyOnNew:
      payload.autoApplyOnNew !== undefined
        ? payload.autoApplyOnNew
        : mockAutoRules.autoApplyOnNew,
    rules,
    maxRules: 64,
  }
  return cloneAutoRulesConfig(mockAutoRules)
}

export async function previewAutoClassify(
  payload?: PreviewAutoClassifyPayload,
): Promise<PreviewAutoClassifyResult> {
  const rulesToUse =
    payload && payload.rules !== undefined
      ? sanitizeMockAutoRules(payload.rules)
      : mockAutoRules.rules
  const suggestions = computeAutoClassifySuggestions(items, targets, rulesToUse)
  const totalUnassigned = items.filter(item => item.targetId === null && !item.missing).length
  return {
    suggestions,
    totalUnassigned,
  }
}

export async function applyAutoClassify(
  payload?: ApplyAutoClassifyPayload,
): Promise<ApplyAutoClassifyResult> {
  const ws = cloneWorkspace()
  const result = simulateLocalApplyAutoClassify(ws, mockAutoRules.rules, payload)
  if (result.appliedCount > 0) {
    const appliedTargetMap = new Map(
      result.snapshot.items.map(item => [item.id, item.targetId]),
    )
    items = items.map(item =>
      appliedTargetMap.has(item.id)
        ? { ...item, targetId: appliedTargetMap.get(item.id) ?? item.targetId }
        : item,
    )
  }
  return {
    appliedCount: result.appliedCount,
    appliedIds: result.appliedIds,
    skippedIds: result.skippedIds,
    snapshot: cloneWorkspace(),
  }
}

type MockBackupPayloadSections = {
  workspace?: {
    targets: Target[]
    items: DesktopItem[]
  }
  appearance?: AppearanceSettings
  hotkey?: HotkeySettingsPayload
  launchProfiles?: LaunchProfilesState
  itemMeta?: Record<string, ItemMetaEntry>
  autoRules?: AutoRulesConfig
  usageStats?: UsageStatsState
}

type MockBackupDocument = {
  backupVersion: number
  appVersion: string
  exportedAt: string
  sections: MockBackupPayloadSections
}

const DEFAULT_MOCK_SAMPLE_BACKUP_PATH =
  'C:\\Users\\Demo\\Documents\\universe-box-backup-sample.json'

let mockVirtualBackups = new Map<string, string>()
let mockLastBackupPath: string | null = null
let mockBackupSeq = 1
let mockExportCancelled = false
let mockPickImportCancelled = false
let mockPickImportError: { code: string; message: string } | null = null
let mockImportError: { code: string; message: string } | null = null

function createSeededSampleBackupJson(): string {
  const sampleTargets = createInitialTargets()
  sampleTargets.push({
    id: 'sat-backup-design',
    name: '灵感设计',
    role: 'satellite',
    parentId: 'main',
    order: 4,
    orbitIndex: 4,
    planetTheme: 'design_studio__magenta',
  })
  const sampleItems = createInitialItems().map(item =>
    item.id === 'demo-0' ? { ...item, targetId: 'work', pinned: true, pinOrder: 3 } : item,
  )
  const doc: MockBackupDocument = {
    backupVersion: 1,
    appVersion: '0.4.4',
    exportedAt: '2027-01-01T10:30:00.000Z',
    sections: {
      workspace: {
        targets: sampleTargets,
        items: sampleItems,
      },
      appearance: {
        theme: 'aurora',
        accent: '#2dd4bf',
        stardust_density: 65,
        soft_motion: true,
      },
      hotkey: {
        enabled: true,
        accelerator: 'Ctrl+Shift+U',
        focus_search: true,
      },
      launchProfiles: {
        version: 1,
        default_delay_ms: 250,
        targets: {
          work: { item_ids: ['demo-0'], delay_ms: 250 },
        },
      },
      itemMeta: {
        'demo-0': { alias: '核心项目库', note: '示例备份中的别名备注' },
      },
      autoRules: createDefaultMockAutoRules(),
      usageStats: {
        version: 1,
        sort_mode: 'most_used',
        items: {
          'demo-0': { launch_count: 5, last_opened_at: 1735727400000 },
        },
      },
    },
  }
  return JSON.stringify(doc, null, 2)
}

function ensureMockBackupSeeded() {
  if (mockVirtualBackups.size === 0) {
    mockVirtualBackups.set(DEFAULT_MOCK_SAMPLE_BACKUP_PATH, createSeededSampleBackupJson())
  }
}

export function resetMockConfigBackup() {
  mockVirtualBackups = new Map<string, string>()
  mockLastBackupPath = null
  mockBackupSeq = 1
  mockExportCancelled = false
  mockPickImportCancelled = false
  mockPickImportError = null
  mockImportError = null
  ensureMockBackupSeeded()
}

export function configureMockConfigBackupForTest(options: {
  exportCancelled?: boolean
  pickImportCancelled?: boolean
  pickImportError?: { code: string; message: string } | null
  importError?: { code: string; message: string } | null
}) {
  if (options.exportCancelled !== undefined) mockExportCancelled = options.exportCancelled
  if (options.pickImportCancelled !== undefined) {
    mockPickImportCancelled = options.pickImportCancelled
  }
  if (options.pickImportError !== undefined) mockPickImportError = options.pickImportError
  if (options.importError !== undefined) mockImportError = options.importError
}

export function registerMockBackupRawForTest(path: string, rawJson: string) {
  mockVirtualBackups.set(path, rawJson)
  mockLastBackupPath = path
}

export function getMockVirtualBackupJson(path: string): string | undefined {
  return mockVirtualBackups.get(path)
}

function summarizeMockBackupSections(sections: MockBackupPayloadSections): ConfigBackupSummary {
  const wsTargets = sections.workspace?.targets ?? []
  const wsItems = sections.workspace?.items ?? []
  return {
    targetCount: wsTargets.length,
    assignmentCount: wsItems.filter(item => item.targetId !== null).length,
    pinnedCount:
      wsItems.filter(item => Boolean(item.pinned)).length +
      wsTargets.filter(target => Boolean(target.pinned)).length,
    externalCount: wsItems.filter(item => item.source === 'external').length,
    ruleCount: sections.autoRules?.rules.length ?? 0,
    launchProfileCount: sections.launchProfiles
      ? Object.keys(sections.launchProfiles.targets).length
      : 0,
    itemMetaCount: sections.itemMeta ? Object.keys(sections.itemMeta).length : 0,
    usageStatsCount: sections.usageStats ? Object.keys(sections.usageStats.items).length : 0,
    hasAppearance: Boolean(sections.appearance),
    hasHotkey: Boolean(sections.hotkey),
  }
}

function buildMockBackupDocument(sectionsIncluded: readonly ConfigBackupSection[]): MockBackupDocument {
  const sectionSet = new Set(sectionsIncluded)
  const sections: MockBackupPayloadSections = {}
  if (sectionSet.has('workspace')) {
    const ws = cloneWorkspace()
    sections.workspace = { targets: ws.targets, items: ws.items }
  }
  if (sectionSet.has('appearance')) {
    sections.appearance = { ...mockAppearance }
  }
  if (sectionSet.has('hotkey')) {
    sections.hotkey = {
      enabled: mockHotkey.enabled,
      accelerator: mockHotkey.accelerator,
      focus_search: mockHotkey.focus_search,
    }
  }
  if (sectionSet.has('launchProfiles')) {
    sections.launchProfiles = cloneLaunchProfiles()
  }
  if (sectionSet.has('itemMeta')) {
    sections.itemMeta = cloneItemMetaMap()
  }
  if (sectionSet.has('autoRules')) {
    sections.autoRules = cloneAutoRulesConfig(mockAutoRules)
  }
  if (sectionSet.has('usageStats')) {
    sections.usageStats = cloneUsageStats()
  }
  return {
    backupVersion: 1,
    appVersion: '0.4.4',
    exportedAt: new Date().toISOString(),
    sections,
  }
}

function parseMockBackupDocument(rawJson: string): {
  doc: MockBackupDocument
  availableSections: ConfigBackupSection[]
  summary: ConfigBackupSummary
  warnings: string[]
} {
  let parsed: unknown
  try {
    parsed = JSON.parse(rawJson)
  } catch {
    throw makeError('UNSUPPORTED_FILE', '备份文件不是有效的 JSON 格式，未改动当前配置')
  }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw makeError('UNSUPPORTED_FILE', '备份文件结构损坏，缺少根配置对象')
  }
  const obj = parsed as Record<string, unknown>
  if (obj.backupVersion !== 1 && obj.backupVersion !== '1') {
    throw makeError('UNSUPPORTED_FILE', '不支持的备份文件版本，仅兼容 v1 备份格式')
  }
  if (!obj.sections || typeof obj.sections !== 'object' || Array.isArray(obj.sections)) {
    throw makeError('UNSUPPORTED_FILE', '备份文件缺少有效配置分区（sections）')
  }
  const sectionsObj = obj.sections as Record<string, unknown>
  const availableSections: ConfigBackupSection[] = []
  for (const sec of CONFIG_BACKUP_SECTIONS) {
    if (sectionsObj[sec] !== undefined && sectionsObj[sec] !== null) {
      availableSections.push(sec)
    }
  }
  if (availableSections.length === 0) {
    throw makeError('INVALID_ARGUMENT', '备份文件中不包含任何可还原的有效分区')
  }
  const doc: MockBackupDocument = {
    backupVersion: 1,
    appVersion: typeof obj.appVersion === 'string' ? obj.appVersion : '0.4.4',
    exportedAt:
      typeof obj.exportedAt === 'string' && obj.exportedAt.trim().length > 0
        ? obj.exportedAt.trim()
        : new Date().toISOString(),
    sections: sectionsObj as MockBackupPayloadSections,
  }
  const warnings: string[] = []
  if (doc.sections.workspace && doc.sections.workspace.items.some(i => i.source === 'external')) {
    warnings.push('包含外部快捷方式引用，若对应本地路径已移动，还原后将标记为失联并可右键重定位')
  }
  return {
    doc,
    availableSections,
    summary: summarizeMockBackupSections(doc.sections),
    warnings,
  }
}

export async function exportConfig(
  payload?: ExportConfigPayload,
): Promise<ExportConfigResult> {
  ensureMockBackupSeeded()
  if (mockExportCancelled) {
    return { cancelled: true }
  }
  const includeUsageStats =
    payload?.includeUsageStats !== undefined ? Boolean(payload.includeUsageStats) : true
  const sectionsIncluded = resolveExportSections(includeUsageStats, payload?.sections)
  if (sectionsIncluded.length === 0) {
    throw makeError('INVALID_ARGUMENT', '导出配置至少需要包含一个有效分区')
  }
  const doc = buildMockBackupDocument(sectionsIncluded)
  const json = JSON.stringify(doc, null, 2)
  const byteSize = new TextEncoder().encode(json).length
  const path =
    payload?.path && payload.path.trim().length > 0
      ? payload.path.trim()
      : `C:\\Users\\Demo\\Documents\\universe-box-backup-${mockBackupSeq++}.json`
  mockVirtualBackups.set(path, json)
  mockLastBackupPath = path
  return {
    cancelled: false,
    path,
    byteSize,
    exportedAt: doc.exportedAt,
    sectionsIncluded,
    summary: summarizeMockBackupSections(doc.sections),
  }
}

export async function pickImportConfig(
  payload?: PickImportConfigPayload,
): Promise<PickImportConfigResult> {
  ensureMockBackupSeeded()
  if (mockPickImportCancelled) {
    return { cancelled: true }
  }
  if (mockPickImportError) {
    throw makeError(mockPickImportError.code, mockPickImportError.message)
  }
  const resolvedPath =
    payload?.path && payload.path.trim().length > 0
      ? payload.path.trim()
      : mockLastBackupPath ?? DEFAULT_MOCK_SAMPLE_BACKUP_PATH
  const raw = mockVirtualBackups.get(resolvedPath)
  if (raw === undefined) {
    throw makeError('NOT_FOUND', '未找到指定的本地备份文件')
  }
  const parsed = parseMockBackupDocument(raw)
  return {
    cancelled: false,
    path: resolvedPath,
    backupVersion: parsed.doc.backupVersion,
    appVersion: parsed.doc.appVersion,
    exportedAt: parsed.doc.exportedAt,
    availableSections: parsed.availableSections,
    summary: parsed.summary,
    warnings: parsed.warnings,
  }
}

export async function importConfig(
  payload: ImportConfigPayload,
): Promise<ImportConfigResult> {
  ensureMockBackupSeeded()
  if (mockImportError) {
    throw makeError(mockImportError.code, mockImportError.message)
  }
  if (!payload || typeof payload !== 'object' || typeof payload.path !== 'string' || !payload.path.trim()) {
    throw makeError('INVALID_ARGUMENT', '请提供有效的备份文件路径')
  }
  const resolvedPath = payload.path.trim()
  const raw = mockVirtualBackups.get(resolvedPath)
  if (raw === undefined) {
    throw makeError('NOT_FOUND', '未找到指定的本地备份文件')
  }
  const parsed = parseMockBackupDocument(raw)
  const requested =
    payload.sections && payload.sections.length > 0
      ? normalizeSelectedSections(payload.sections, CONFIG_BACKUP_SECTIONS)
      : [...parsed.availableSections]
  const availableSet = new Set(parsed.availableSections)
  const importedSections = requested.filter(sec => availableSet.has(sec))
  const importedSet = new Set(importedSections)
  const skippedSections = CONFIG_BACKUP_SECTIONS.filter(
    sec => (availableSet.has(sec) || requested.includes(sec)) && !importedSet.has(sec),
  )

  // Always create a local recovery backup snapshot before applying restore (never modifies autostart)
  const recoveryDoc = buildMockBackupDocument(CONFIG_BACKUP_SECTIONS)
  const backupPath = `C:\\Users\\Demo\\AppData\\Local\\UniverseBox\\backups\\pre-restore-${mockBackupSeq++}.json`
  mockVirtualBackups.set(backupPath, JSON.stringify(recoveryDoc, null, 2))

  const warnings = [...parsed.warnings]

  if (importedSet.has('workspace') && parsed.doc.sections.workspace) {
    targets = parsed.doc.sections.workspace.targets.map(t => ({ ...t }))
    items = parsed.doc.sections.workspace.items.map(i => ({
      ...i,
      pinyinKeys: i.pinyinKeys ? [...i.pinyinKeys] : undefined,
    }))
  }
  if (importedSet.has('appearance') && parsed.doc.sections.appearance) {
    const app = parsed.doc.sections.appearance
    mockAppearance = {
      theme: VALID_APPEARANCE_THEMES.has(app.theme) ? app.theme : 'deep_space',
      accent:
        typeof app.accent === 'string' && HEX_ACCENT_PATTERN.test(app.accent)
          ? app.accent.toLowerCase()
          : null,
      stardust_density:
        typeof app.stardust_density === 'number' && Number.isInteger(app.stardust_density)
          ? Math.max(0, Math.min(100, app.stardust_density))
          : 50,
      soft_motion: typeof app.soft_motion === 'boolean' ? app.soft_motion : true,
    }
  }
  if (importedSet.has('hotkey') && parsed.doc.sections.hotkey) {
    const hk = parsed.doc.sections.hotkey
    const norm = normalizeAccelerator(hk.accelerator)
    if (norm.ok) {
      if (hk.enabled && mockConflictAccelerators.has(norm.accelerator)) {
        mockHotkey = {
          ...mockHotkey,
          status: 'conflict',
          error: `快捷键 ${norm.accelerator} 与其他软件冲突，已保留原快捷键 ${mockHotkey.accelerator}`,
        }
        warnings.push(`快捷键 ${norm.accelerator} 注册冲突，已保留当前可用快捷键`)
      } else {
        mockHotkey = {
          enabled: Boolean(hk.enabled),
          accelerator: norm.accelerator,
          focus_search: Boolean(hk.focus_search),
          registered: Boolean(hk.enabled),
          status: hk.enabled ? 'active' : 'disabled',
          error: null,
          default_accelerator: mockHotkey.default_accelerator,
        }
      }
    }
  }
  if (importedSet.has('launchProfiles') && parsed.doc.sections.launchProfiles) {
    const lp = parsed.doc.sections.launchProfiles
    const nextTargets: Record<string, LaunchProfileEntry> = {}
    for (const [tid, entry] of Object.entries(lp.targets ?? {})) {
      nextTargets[tid] = {
        item_ids: [...entry.item_ids],
        delay_ms: entry.delay_ms,
      }
    }
    mockLaunchProfiles = {
      version: lp.version ?? 1,
      default_delay_ms: lp.default_delay_ms ?? 250,
      targets: nextTargets,
    }
  }
  if (importedSet.has('itemMeta') && parsed.doc.sections.itemMeta) {
    const nextMeta: Record<string, ItemMetaEntry> = {}
    for (const [iid, entry] of Object.entries(parsed.doc.sections.itemMeta)) {
      nextMeta[iid] = { alias: entry.alias, note: entry.note }
    }
    mockItemMeta = nextMeta
  }
  if (importedSet.has('autoRules') && parsed.doc.sections.autoRules) {
    mockAutoRules = cloneAutoRulesConfig(parsed.doc.sections.autoRules)
  }
  if (importedSet.has('usageStats') && parsed.doc.sections.usageStats) {
    const us = parsed.doc.sections.usageStats
    const nextItems: Record<string, UsageStatEntry> = {}
    for (const [iid, entry] of Object.entries(us.items ?? {})) {
      nextItems[iid] = {
        launch_count: entry.launch_count,
        last_opened_at: entry.last_opened_at,
      }
    }
    mockUsageStats = {
      version: us.version ?? 1,
      sort_mode: VALID_MOCK_SORT_MODES.has(us.sort_mode) ? us.sort_mode : 'default',
      items: nextItems,
    }
  }

  return {
    importedSections,
    skippedSections,
    backupPath,
    warnings,
    snapshot: cloneWorkspace(),
    appearance: { ...mockAppearance },
    hotkey: { ...mockHotkey },
    autoRules: cloneAutoRulesConfig(mockAutoRules),
  }
}
