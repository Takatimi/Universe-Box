import type {
  ConfigBackupSection,
  ConfigBackupSummary,
  ExportConfigPayload,
  ExportConfigResult,
  ExportConfigSuccessResult,
  ImportConfigPayload,
  ImportConfigResult,
  PickImportConfigPayload,
  PickImportConfigResult,
  PickImportConfigSuccessResult,
} from './native/types'

export const CONFIG_BACKUP_SECTIONS: readonly ConfigBackupSection[] = Object.freeze([
  'workspace',
  'appearance',
  'hotkey',
  'launchProfiles',
  'itemMeta',
  'autoRules',
  'usageStats',
])

const VALID_SECTION_SET: ReadonlySet<string> = new Set(CONFIG_BACKUP_SECTIONS)

export type ConfigBackupSectionMeta = {
  readonly id: ConfigBackupSection
  readonly label: string
  readonly description: string
}

export const CONFIG_BACKUP_SECTION_META: Readonly<
  Record<ConfigBackupSection, ConfigBackupSectionMeta>
> = Object.freeze({
  workspace: {
    id: 'workspace',
    label: '星系与桌面归类',
    description: '主星球、卫星、轨道外观、归类关系、置顶与外部快捷方式',
  },
  appearance: {
    id: 'appearance',
    label: '外观与主题',
    description: '主题预设、自定义强调色、星尘密度与柔和动效',
  },
  hotkey: {
    id: 'hotkey',
    label: '全局快捷键',
    description: '呼出组合键、启停状态与呼出时自动聚焦搜索框',
  },
  launchProfiles: {
    id: 'launchProfiles',
    label: '星球一键启动方案',
    description: '各星球的一键启动项顺序与间隔毫秒配置',
  },
  itemMeta: {
    id: 'itemMeta',
    label: '条目别名与备注',
    description: '自定义显示别名与悬停备注内容',
  },
  autoRules: {
    id: 'autoRules',
    label: '自动归类规则',
    description: '扩展名/关键词自动匹配规则与新项自动应用开关',
  },
  usageStats: {
    id: 'usageStats',
    label: '使用频次与最近打开',
    description: '本地打开次数、最近打开时间与排序偏好',
  },
})

export const CONFIG_BACKUP_SAFE_NOTICE =
  '还原前会在应用数据目录自动留存本地恢复备份，不会修改本机开机自启状态'

export function isValidConfigBackupSection(value: unknown): value is ConfigBackupSection {
  return typeof value === 'string' && VALID_SECTION_SET.has(value)
}

/**
 * Normalizes a list of candidate section names against available sections,
 * deduplicating and sorting in canonical CONFIG_BACKUP_SECTIONS display order.
 */
export function normalizeSelectedSections(
  selected: readonly unknown[],
  available: readonly ConfigBackupSection[] = CONFIG_BACKUP_SECTIONS,
): ConfigBackupSection[] {
  const availableSet = new Set<ConfigBackupSection>()
  for (const sec of available) {
    if (isValidConfigBackupSection(sec)) {
      availableSet.add(sec)
    }
  }
  const pickedSet = new Set<ConfigBackupSection>()
  for (const raw of selected) {
    if (isValidConfigBackupSection(raw) && availableSet.has(raw)) {
      pickedSet.add(raw)
    }
  }
  return CONFIG_BACKUP_SECTIONS.filter(sec => pickedSet.has(sec))
}

/**
 * Resolves the canonical list of sections to export based on includeUsageStats flag
 * and an optional explicit section subset.
 */
export function resolveExportSections(
  includeUsageStats: boolean,
  explicitSections?: readonly ConfigBackupSection[],
): ConfigBackupSection[] {
  const base =
    explicitSections !== undefined
      ? normalizeSelectedSections(explicitSections, CONFIG_BACKUP_SECTIONS)
      : [...CONFIG_BACKUP_SECTIONS]
  if (includeUsageStats) {
    return base
  }
  return base.filter(sec => sec !== 'usageStats')
}

export function toggleBackupSection(
  selected: readonly ConfigBackupSection[],
  section: ConfigBackupSection,
  available: readonly ConfigBackupSection[],
): ConfigBackupSection[] {
  const normalized = normalizeSelectedSections(selected, available)
  if (!available.includes(section)) {
    return normalized
  }
  if (normalized.includes(section)) {
    return normalized.filter(sec => sec !== section)
  }
  return normalizeSelectedSections([...normalized, section], available)
}

export function formatBackupByteSize(byteSize: number): string {
  if (!Number.isFinite(byteSize) || byteSize < 0) return '0 B'
  if (byteSize < 1024) return `${Math.round(byteSize)} B`
  if (byteSize < 1024 * 1024) return `${(byteSize / 1024).toFixed(1)} KB`
  return `${(byteSize / (1024 * 1024)).toFixed(2)} MB`
}

export function formatBackupTimestamp(iso: string): string {
  const trimmed = typeof iso === 'string' ? iso.trim() : ''
  if (!trimmed) return '未知时间'
  const date = new Date(trimmed)
  if (Number.isNaN(date.getTime())) return trimmed
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`
}

export function formatSectionLabelList(sections: readonly ConfigBackupSection[]): string {
  const normalized = normalizeSelectedSections(sections, CONFIG_BACKUP_SECTIONS)
  if (normalized.length === 0) return '无'
  return normalized.map(sec => CONFIG_BACKUP_SECTION_META[sec].label).join('、')
}

export function formatSectionCountDetail(
  section: ConfigBackupSection,
  summary: ConfigBackupSummary,
): string {
  switch (section) {
    case 'workspace': {
      const parts = [
        `${summary.targetCount} 星球`,
        `${summary.assignmentCount} 归类`,
        `${summary.pinnedCount} 置顶`,
      ]
      if (summary.externalCount > 0) {
        parts.push(`${summary.externalCount} 外部引用`)
      }
      return parts.join(' · ')
    }
    case 'appearance':
      return summary.hasAppearance ? '包含主题与配色' : '无自定义外观'
    case 'hotkey':
      return summary.hasHotkey ? '包含全局快捷键配置' : '无快捷键配置'
    case 'launchProfiles':
      return `${summary.launchProfileCount} 个启动方案`
    case 'itemMeta':
      return `${summary.itemMetaCount} 条别名/备注`
    case 'autoRules':
      return `${summary.ruleCount} 条规则`
    case 'usageStats':
      return `${summary.usageStatsCount} 条统计记录`
  }
}

export function formatSummaryCompact(summary: ConfigBackupSummary): string {
  return `${summary.targetCount} 星球 · ${summary.assignmentCount} 归类 · ${summary.pinnedCount} 置顶 · ${summary.ruleCount} 规则`
}

function getErrorCode(reason: unknown): string {
  return reason && typeof reason === 'object' && 'code' in reason
    ? String((reason as { code?: unknown }).code)
    : ''
}

export function isBackupBridgeUnavailableError(reason: unknown): boolean {
  const code = getErrorCode(reason)
  return code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE'
}

export function formatConfigBackupError(reason: unknown, fallback: string): string {
  if (reason && typeof reason === 'object') {
    const code = getErrorCode(reason)
    const rawMsg =
      'message' in reason && typeof (reason as { message?: unknown }).message === 'string'
        ? (reason as { message: string }).message.trim()
        : ''
    if (code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE') {
      return '当前运行环境未接入本地配置备份桥接，暂不可导入或导出配置'
    }
    if (code === 'NOT_READY') return '应用尚未就绪，请稍后重试'
    if (code === 'BUSY') return rawMsg || '当前已有备份或还原任务正在执行，请稍候'
    if (code === 'INVALID_BACKUP') {
      return rawMsg || '备份文件格式无效或版本不兼容，未改动当前配置'
    }
    if (code === 'BACKUP_TOO_LARGE') {
      return rawMsg || '备份文件超过大小限制（最大 4 MB），未改动当前配置'
    }
    if (code === 'UNSUPPORTED_FILE') {
      return rawMsg || '备份文件格式不受支持或已损坏，未改动当前配置'
    }
    if (code === 'INVALID_ARGUMENT') {
      return rawMsg || '备份文件校验失败或内容损坏，未改动当前配置'
    }
    if (code === 'NOT_FOUND') return rawMsg || '未找到指定的备份文件，请重新选择'
    if (code === 'ACCESS_DENIED') return rawMsg || '无法读取或写入目标路径，请检查文件权限'
    if (code === 'IO_ERROR') return rawMsg || '读写备份文件失败，已保留当前配置'
    if (rawMsg) return rawMsg
  }
  return fallback
}

export type ConfigBackupApiAdapter = {
  exportConfig?: (payload?: ExportConfigPayload) => Promise<ExportConfigResult>
  pickImportConfig?: (payload?: PickImportConfigPayload) => Promise<PickImportConfigResult>
  importConfig?: (payload: ImportConfigPayload) => Promise<ImportConfigResult>
}

export type ConfigBackupControllerState = {
  supported: boolean
  includeUsageStats: boolean
  busyExporting: boolean
  busyPicking: boolean
  busyImporting: boolean
  lastExport: ExportConfigSuccessResult | null
  pendingImport: PickImportConfigSuccessResult | null
  selectedImportSections: ConfigBackupSection[]
  lastImport: ImportConfigResult | null
  exportError: string | null
  importError: string | null
}

export type ExportBackupOutcome =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; result: ExportConfigSuccessResult }
  | { ok: false; message: string }

export type PickImportBackupOutcome =
  | { ok: true; cancelled: true }
  | { ok: true; cancelled: false; preview: PickImportConfigSuccessResult }
  | { ok: false; message: string }

export type ConfirmImportBackupOutcome =
  | { ok: true; result: ImportConfigResult }
  | { ok: false; message: string }

export function createConfigBackupController(
  api: ConfigBackupApiAdapter,
  onChange?: (state: ConfigBackupControllerState) => void,
) {
  const initialSupported = Boolean(
    api.exportConfig && api.pickImportConfig && api.importConfig,
  )

  let state: ConfigBackupControllerState = {
    supported: initialSupported,
    includeUsageStats: true,
    busyExporting: false,
    busyPicking: false,
    busyImporting: false,
    lastExport: null,
    pendingImport: null,
    selectedImportSections: [],
    lastImport: null,
    exportError: null,
    importError: null,
  }

  function emit(patch: Partial<ConfigBackupControllerState>) {
    state = { ...state, ...patch }
    onChange?.(state)
  }

  function getState(): ConfigBackupControllerState {
    return state
  }

  function isBusy(): boolean {
    return state.busyExporting || state.busyPicking || state.busyImporting
  }

  function hasPendingImport(): boolean {
    return state.pendingImport !== null
  }

  function setIncludeUsageStats(includeUsageStats: boolean) {
    if (typeof includeUsageStats !== 'boolean') return
    emit({ includeUsageStats, exportError: null })
  }

  function toggleImportSection(section: ConfigBackupSection) {
    if (!state.pendingImport || state.busyImporting) return
    const next = toggleBackupSection(
      state.selectedImportSections,
      section,
      state.pendingImport.availableSections,
    )
    emit({ selectedImportSections: next, importError: null })
  }

  function setImportSections(sections: readonly ConfigBackupSection[]) {
    if (!state.pendingImport || state.busyImporting) return
    const next = normalizeSelectedSections(sections, state.pendingImport.availableSections)
    emit({ selectedImportSections: next, importError: null })
  }

  function cancelPendingImport() {
    if (state.busyImporting) return
    if (!state.pendingImport && !state.importError) return
    emit({
      pendingImport: null,
      selectedImportSections: [],
      importError: null,
    })
  }

  function resetTransientState() {
    if (isBusy()) return
    emit({
      pendingImport: null,
      selectedImportSections: [],
      exportError: null,
      importError: null,
    })
  }

  async function exportNow(options?: {
    path?: string
    sections?: ConfigBackupSection[]
  }): Promise<ExportBackupOutcome> {
    if (isBusy()) {
      return { ok: false, message: '正在执行备份或还原操作，请稍候' }
    }
    if (!api.exportConfig || !state.supported) {
      const msg = '当前运行环境未接入本地配置备份桥接，暂不可导出配置'
      emit({ supported: false, exportError: msg })
      return { ok: false, message: msg }
    }

    const payload: ExportConfigPayload = {
      includeUsageStats: state.includeUsageStats,
    }
    if (options?.path && options.path.trim().length > 0) {
      payload.path = options.path.trim()
    }
    if (options?.sections && options.sections.length > 0) {
      payload.sections = resolveExportSections(state.includeUsageStats, options.sections)
    }

    emit({ busyExporting: true, exportError: null })
    try {
      const res = await api.exportConfig(payload)
      if (res.cancelled) {
        emit({ busyExporting: false, exportError: null })
        return { ok: true, cancelled: true }
      }
      emit({
        busyExporting: false,
        lastExport: res,
        exportError: null,
      })
      return { ok: true, cancelled: false, result: res }
    } catch (err) {
      const msg = formatConfigBackupError(err, '导出配置失败，请重试')
      if (isBackupBridgeUnavailableError(err)) {
        emit({ supported: false, busyExporting: false, exportError: msg })
      } else {
        emit({ busyExporting: false, exportError: msg })
      }
      return { ok: false, message: msg }
    }
  }

  async function pickForImport(options?: {
    path?: string
  }): Promise<PickImportBackupOutcome> {
    if (isBusy()) {
      return { ok: false, message: '正在执行备份或还原操作，请稍候' }
    }
    if (!api.pickImportConfig || !state.supported) {
      const msg = '当前运行环境未接入本地配置备份桥接，暂不可导入配置'
      emit({ supported: false, importError: msg })
      return { ok: false, message: msg }
    }

    const payload: PickImportConfigPayload = {}
    if (options?.path && options.path.trim().length > 0) {
      payload.path = options.path.trim()
    }

    emit({ busyPicking: true, importError: null })
    try {
      const res = await api.pickImportConfig(payload)
      if (res.cancelled) {
        emit({ busyPicking: false, importError: null })
        return { ok: true, cancelled: true }
      }
      const normalizedAvailable = normalizeSelectedSections(
        res.availableSections,
        CONFIG_BACKUP_SECTIONS,
      )
      const normalizedPreview: PickImportConfigSuccessResult = {
        ...res,
        availableSections: normalizedAvailable,
      }
      emit({
        busyPicking: false,
        pendingImport: normalizedPreview,
        selectedImportSections: [...normalizedAvailable],
        lastImport: null,
        importError: null,
      })
      return { ok: true, cancelled: false, preview: normalizedPreview }
    } catch (err) {
      const msg = formatConfigBackupError(err, '读取或校验备份文件失败，未改动当前配置')
      if (isBackupBridgeUnavailableError(err)) {
        emit({
          supported: false,
          busyPicking: false,
          pendingImport: null,
          selectedImportSections: [],
          importError: msg,
        })
      } else {
        emit({
          busyPicking: false,
          pendingImport: null,
          selectedImportSections: [],
          importError: msg,
        })
      }
      return { ok: false, message: msg }
    }
  }

  async function confirmImport(): Promise<ConfirmImportBackupOutcome> {
    if (isBusy()) {
      return { ok: false, message: '正在执行备份或还原操作，请稍候' }
    }
    if (!api.importConfig || !state.supported) {
      const msg = '当前运行环境未接入本地配置备份桥接，暂不可还原配置'
      emit({ supported: false, importError: msg })
      return { ok: false, message: msg }
    }
    const preview = state.pendingImport
    if (!preview) {
      const msg = '请先选择并预览要还原的备份文件'
      emit({ importError: msg })
      return { ok: false, message: msg }
    }

    const sections = normalizeSelectedSections(
      state.selectedImportSections,
      preview.availableSections,
    )
    if (sections.length === 0) {
      const msg = '请至少勾选一个要还原的配置分区'
      emit({ importError: msg })
      return { ok: false, message: msg }
    }

    emit({ busyImporting: true, importError: null })
    try {
      const result = await api.importConfig({
        path: preview.path,
        sections,
      })
      emit({
        busyImporting: false,
        pendingImport: null,
        selectedImportSections: [],
        lastImport: result,
        importError: null,
      })
      return { ok: true, result }
    } catch (err) {
      const msg = formatConfigBackupError(err, '还原配置失败，当前配置未受影响')
      if (isBackupBridgeUnavailableError(err)) {
        emit({ supported: false, busyImporting: false, importError: msg })
      } else {
        emit({ busyImporting: false, importError: msg })
      }
      return { ok: false, message: msg }
    }
  }

  return {
    getState,
    isBusy,
    hasPendingImport,
    setIncludeUsageStats,
    toggleImportSection,
    setImportSections,
    cancelPendingImport,
    resetTransientState,
    exportNow,
    pickForImport,
    confirmImport,
  }
}
