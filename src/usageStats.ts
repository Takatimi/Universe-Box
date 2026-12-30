import type {
  ClearUsageStatsPayload,
  SetSortModePayload,
  UsageSortMode,
  UsageStatEntry,
  UsageStatsState,
} from './native/types'

export type { UsageSortMode, UsageStatEntry, UsageStatsState }

export type SearchSortMode = 'relevance' | 'most_used' | 'recent'
export type UsageStatsMap = Readonly<Record<string, UsageStatEntry>>

export const USAGE_SORT_MODES: readonly UsageSortMode[] = ['default', 'most_used', 'recent']

export const USAGE_SORT_MODE_OPTIONS: ReadonlyArray<{
  readonly id: UsageSortMode
  readonly label: string
  readonly title: string
}> = [
  { id: 'default', label: '默认', title: '按默认顺序（置顶与名称）展示' },
  { id: 'most_used', label: '最常用', title: '按本地打开频次降序展示' },
  { id: 'recent', label: '最近', title: '按最近打开时间降序展示' },
]

export const SEARCH_SORT_MODE_OPTIONS: ReadonlyArray<{
  readonly id: SearchSortMode
  readonly label: string
  readonly title: string
}> = [
  { id: 'relevance', label: '相关度', title: '按匹配相关度排序，同分优先高频与近期常用项' },
  { id: 'most_used', label: '最常用', title: '按本地打开频次降序排序命中结果' },
  { id: 'recent', label: '最近', title: '按最近打开时间降序排序命中结果' },
]

export const EMPTY_USAGE_STATS_STATE: Readonly<UsageStatsState> = Object.freeze({
  version: 1,
  sort_mode: 'default',
  items: Object.freeze({}),
})

export type UsageStatsAdapter = {
  getUsageStats?(): Promise<UsageStatsState>
  setSortMode?(payload: SetSortModePayload): Promise<UsageStatsState>
  clearUsageStats?(payload?: ClearUsageStatsPayload): Promise<UsageStatsState>
}

export type UsageStatsControllerState = {
  supported: boolean
  loaded: boolean
  sortMode: UsageSortMode
  items: Record<string, UsageStatEntry>
  busySortMode: boolean
  busyClearing: boolean
  error: string | null
}

export type SetSortModeOutcome =
  | { ok: true; sortMode: UsageSortMode; persisted: boolean }
  | { ok: false; code: string; message: string }

export type ClearUsageStatsOutcome =
  | { ok: true; persisted: boolean; clearedCount: number }
  | { ok: false; code: string; message: string }

const VALID_SORT_MODE_SET: ReadonlySet<string> = new Set(USAGE_SORT_MODES)

export function normalizeUsageSortMode(value: unknown): UsageSortMode {
  if (typeof value === 'string' && VALID_SORT_MODE_SET.has(value)) {
    return value as UsageSortMode
  }
  return 'default'
}

export function cloneUsageStatsMap(
  map?: UsageStatsMap | null,
): Record<string, UsageStatEntry> {
  const cloned: Record<string, UsageStatEntry> = {}
  if (!map || typeof map !== 'object') return cloned
  for (const [id, raw] of Object.entries(map)) {
    if (!id.trim() || !raw || typeof raw !== 'object') continue
    const launchCount =
      typeof raw.launch_count === 'number' &&
      Number.isInteger(raw.launch_count) &&
      raw.launch_count >= 0
        ? raw.launch_count
        : 0
    const lastOpenedAt =
      typeof raw.last_opened_at === 'number' &&
      Number.isFinite(raw.last_opened_at) &&
      raw.last_opened_at >= 0
        ? raw.last_opened_at
        : 0
    if (launchCount === 0 && lastOpenedAt === 0) continue
    cloned[id] = {
      launch_count: launchCount,
      last_opened_at: lastOpenedAt,
    }
  }
  return cloned
}

export function normalizeUsageStatsState(
  value?: Partial<UsageStatsState> | null,
): UsageStatsState {
  const version =
    typeof value?.version === 'number' && Number.isInteger(value.version) && value.version >= 1
      ? value.version
      : 1
  return {
    version,
    sort_mode: normalizeUsageSortMode(value?.sort_mode),
    items: cloneUsageStatsMap(value?.items),
  }
}

export function getItemUsageStat(
  statsMap: UsageStatsMap | null | undefined,
  itemId: string,
): UsageStatEntry | null {
  if (!statsMap) return null
  const entry = statsMap[itemId]
  if (!entry || typeof entry !== 'object') return null
  const launchCount =
    typeof entry.launch_count === 'number' &&
    Number.isInteger(entry.launch_count) &&
    entry.launch_count > 0
      ? entry.launch_count
      : 0
  const lastOpenedAt =
    typeof entry.last_opened_at === 'number' &&
    Number.isFinite(entry.last_opened_at) &&
    entry.last_opened_at > 0
      ? entry.last_opened_at
      : 0
  if (launchCount === 0 && lastOpenedAt === 0) return null
  return {
    launch_count: launchCount,
    last_opened_at: lastOpenedAt,
  }
}

export function countTrackedUsageItems(statsMap?: UsageStatsMap | null): number {
  if (!statsMap) return 0
  let count = 0
  for (const id of Object.keys(statsMap)) {
    if (getItemUsageStat(statsMap, id)) count++
  }
  return count
}

export function hasAnyUsageStats(statsMap?: UsageStatsMap | null): boolean {
  return countTrackedUsageItems(statsMap) > 0
}

/**
 * Normalizes both Unix-seconds (e.g. Python time.time()) and Unix-milliseconds
 * (e.g. JS Date.now()) into epoch milliseconds for human-readable relative time formatting.
 */
export function toUsageEpochMs(timestamp: number): number {
  if (!Number.isFinite(timestamp) || timestamp <= 0) return 0
  // Threshold 1e11 distinguishes epoch seconds (~1.7e9) from epoch milliseconds (~1.7e12)
  if (timestamp < 1e11) {
    return Math.round(timestamp * 1000)
  }
  return Math.round(timestamp)
}

/**
 * Stable usage-aware sorting:
 * - 'default': preserves existing default ordering unchanged.
 * - 'most_used': launch_count desc -> last_opened_at desc -> original order (unopened keep original order).
 * - 'recent': last_opened_at desc -> unopened placed after opened keeping original order.
 */
export function sortItemsByUsage<T extends { id: string }>(
  items: readonly T[],
  sortMode: UsageSortMode,
  statsMap?: UsageStatsMap | null,
): T[] {
  if (items.length <= 1 || sortMode === 'default') {
    return [...items]
  }

  const decorated = items.map((item, index) => {
    const stat = getItemUsageStat(statsMap, item.id)
    return {
      item,
      index,
      launchCount: stat?.launch_count ?? 0,
      lastOpenedAt: stat?.last_opened_at ?? 0,
    }
  })

  if (sortMode === 'most_used') {
    decorated.sort((a, b) => {
      if (b.launchCount !== a.launchCount) return b.launchCount - a.launchCount
      if (b.lastOpenedAt !== a.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt
      return a.index - b.index
    })
  } else if (sortMode === 'recent') {
    decorated.sort((a, b) => {
      if (b.lastOpenedAt !== a.lastOpenedAt) return b.lastOpenedAt - a.lastOpenedAt
      return a.index - b.index
    })
  }

  return decorated.map(entry => entry.item)
}

export function formatUsageCountBadge(entry: UsageStatEntry | null): string | null {
  if (!entry || entry.launch_count <= 0) return null
  return `×${entry.launch_count}`
}

export function formatRelativeTimeHint(
  lastOpenedAt: number,
  nowMs: number = Date.now(),
): string | null {
  if (!Number.isFinite(lastOpenedAt) || lastOpenedAt <= 0) return null
  const tsMs = toUsageEpochMs(lastOpenedAt)
  if (tsMs <= 0) return null
  const diffSec = Math.floor((nowMs - tsMs) / 1000)
  if (diffSec < 60) return '刚刚'
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)}分钟前`
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}小时前`
  if (diffSec < 86400 * 30) return `${Math.floor(diffSec / 86400)}天前`
  const date = new Date(tsMs)
  const nowDate = new Date(nowMs)
  const month = date.getMonth() + 1
  const day = date.getDate()
  if (date.getFullYear() === nowDate.getFullYear()) {
    return `${month}/${day}`
  }
  return `${date.getFullYear()}/${month}/${day}`
}

export function formatUsageTooltipSummary(
  entry: UsageStatEntry | null,
  nowMs: number = Date.now(),
): string | null {
  if (!entry || (entry.launch_count <= 0 && entry.last_opened_at <= 0)) return null
  const parts: string[] = []
  if (entry.launch_count > 0) {
    parts.push(`已打开 ${entry.launch_count} 次`)
  }
  const rel = formatRelativeTimeHint(entry.last_opened_at, nowMs)
  if (rel) {
    parts.push(`最近：${rel}`)
  }
  return parts.length > 0 ? parts.join(' · ') : null
}

/**
 * Determines which usage ranking mode empty-query Ctrl+K quick list uses:
 * - Explicit 'most_used' / 'recent' in search bar takes precedence.
 * - Otherwise follows the user's persisted global sort preference ('recent' -> 'recent', else 'most_used').
 */
export function resolveEmptySearchUsageMode(
  searchSortMode: SearchSortMode,
  globalSortMode: UsageSortMode,
): 'most_used' | 'recent' {
  if (searchSortMode === 'recent') return 'recent'
  if (searchSortMode === 'most_used') return 'most_used'
  return globalSortMode === 'recent' ? 'recent' : 'most_used'
}

export function applyLocalLaunchesToMap(
  current: UsageStatsMap,
  itemIds: readonly string[],
  nowMs: number = Date.now(),
): Record<string, UsageStatEntry> {
  const next = cloneUsageStatsMap(current)
  let seq = 0
  for (const rawId of itemIds) {
    const id = typeof rawId === 'string' ? rawId.trim() : ''
    if (!id) continue
    const prev = next[id]
    const prevTs = prev?.last_opened_at ?? 0
    // Keep unit consistent if existing timestamps are Unix seconds vs milliseconds
    const useSeconds = prevTs > 0 && prevTs < 1e11
    const baseTs = useSeconds ? Math.floor(nowMs / 1000) + seq : nowMs + seq
    next[id] = {
      launch_count: (prev?.launch_count ?? 0) + 1,
      last_opened_at: Math.max(prevTs, baseTs),
    }
    seq++
  }
  return next
}

function readErrorCode(reason: unknown): string {
  if (reason && typeof reason === 'object' && 'code' in reason) {
    return String((reason as { code?: unknown }).code ?? '')
  }
  return ''
}

function readErrorMessage(reason: unknown, fallback: string): string {
  if (
    reason &&
    typeof reason === 'object' &&
    'message' in reason &&
    typeof (reason as { message?: unknown }).message === 'string' &&
    (reason as { message: string }).message.trim().length > 0
  ) {
    return (reason as { message: string }).message.trim()
  }
  return fallback
}

function isBridgeUnavailableCode(code: string): boolean {
  return code === 'BRIDGE_ERROR' || code === 'PYWEBVIEW_UNAVAILABLE'
}

export function createUsageStatsController(
  api: UsageStatsAdapter,
  onChange?: (state: UsageStatsControllerState) => void,
  options?: { now?: () => number },
) {
  const now = options?.now ?? (() => Date.now())
  const hasAnyMethod = Boolean(api.getUsageStats || api.setSortMode || api.clearUsageStats)

  let state: UsageStatsControllerState = {
    supported: hasAnyMethod,
    loaded: !api.getUsageStats,
    sortMode: 'default',
    items: {},
    busySortMode: false,
    busyClearing: false,
    error: null,
  }

  let inflightLoad: Promise<boolean> | null = null
  let mutationSeq = 0

  function emit(patch: Partial<UsageStatsControllerState>) {
    state = { ...state, ...patch }
    onChange?.(state)
  }

  function getState(): UsageStatsControllerState {
    return state
  }

  async function load(silent = false): Promise<boolean> {
    if (!api.getUsageStats) {
      if (!state.loaded || state.supported) {
        emit({ supported: false, loaded: true, error: null })
      }
      return false
    }
    if (inflightLoad) return inflightLoad

    const startSeq = mutationSeq
    let run: Promise<boolean> | null = null
    run = (async () => {
      try {
        const snapshot = await api.getUsageStats!()
        // Drop stale background fetch if a newer local launch / sort / clear occurred in-flight
        if (startSeq !== mutationSeq) {
          return true
        }
        const normalized = normalizeUsageStatsState(snapshot)
        emit({
          supported: true,
          loaded: true,
          sortMode: normalized.sort_mode,
          items: normalized.items,
          error: null,
        })
        return true
      } catch (reason) {
        const code = readErrorCode(reason)
        if (isBridgeUnavailableCode(code)) {
          emit({
            supported: false,
            loaded: true,
            error: null,
          })
          return false
        }
        if (code === 'NOT_READY') {
          return false
        }
        if (!silent) {
          emit({
            error: readErrorMessage(reason, '读取使用统计失败'),
          })
        }
        return false
      } finally {
        if (inflightLoad === run) {
          inflightLoad = null
        }
      }
    })()

    inflightLoad = run
    return run
  }

  async function setSortMode(nextMode: UsageSortMode): Promise<SetSortModeOutcome> {
    const normalizedMode = normalizeUsageSortMode(nextMode)
    const prevMode = state.sortMode
    mutationSeq++

    // Apply immediately so UI switches with zero perceived lag
    emit({
      sortMode: normalizedMode,
      busySortMode: Boolean(api.setSortMode && state.supported),
      error: null,
    })

    if (!api.setSortMode || !state.supported) {
      emit({ busySortMode: false, error: null })
      return { ok: true, sortMode: normalizedMode, persisted: false }
    }

    const callSeq = mutationSeq
    try {
      const snapshot = await api.setSortMode({ sort_mode: normalizedMode })
      if (callSeq === mutationSeq) {
        const normalized = normalizeUsageStatsState(snapshot)
        emit({
          supported: true,
          loaded: true,
          sortMode: normalized.sort_mode,
          items: normalized.items,
          busySortMode: false,
          error: null,
        })
      } else {
        emit({ busySortMode: false })
      }
      return { ok: true, sortMode: normalizedMode, persisted: true }
    } catch (reason) {
      const code = readErrorCode(reason) || 'INTERNAL'
      if (isBridgeUnavailableCode(code)) {
        // Graceful offline/legacy-bridge degradation: keep local sort preference without error
        emit({
          supported: false,
          loaded: true,
          busySortMode: false,
          error: null,
        })
        return { ok: true, sortMode: normalizedMode, persisted: false }
      }
      const message = readErrorMessage(reason, '保存排序偏好失败，已恢复原排序')
      if (callSeq === mutationSeq) {
        emit({
          sortMode: prevMode,
          busySortMode: false,
          error: message,
        })
      } else {
        emit({ busySortMode: false, error: message })
      }
      return { ok: false, code, message }
    }
  }

  function recordLaunches(itemIds: readonly string[]): Promise<boolean> {
    const cleaned = itemIds
      .map(id => (typeof id === 'string' ? id.trim() : ''))
      .filter(id => id.length > 0)
    if (cleaned.length === 0) {
      return Promise.resolve(false)
    }

    mutationSeq++
    const nextItems = applyLocalLaunchesToMap(state.items, cleaned, now())
    emit({ items: nextItems, error: null })

    // Silently sync authoritative backend counters/timestamps when bridge is available
    if (api.getUsageStats && state.supported) {
      const syncSeq = mutationSeq
      return api
        .getUsageStats()
        .then(snapshot => {
          if (syncSeq !== mutationSeq) return true
          const normalized = normalizeUsageStatsState(snapshot)
          emit({
            supported: true,
            loaded: true,
            sortMode: normalized.sort_mode,
            items: normalized.items,
            error: null,
          })
          return true
        })
        .catch(reason => {
          const code = readErrorCode(reason)
          if (isBridgeUnavailableCode(code)) {
            emit({ supported: false, loaded: true, error: null })
          }
          // Preserve optimistic in-memory stats on transient sync failure
          return false
        })
    }
    return Promise.resolve(true)
  }

  function recordLaunch(itemId: string): Promise<boolean> {
    return recordLaunches([itemId])
  }

  async function clearStats(itemId?: string): Promise<ClearUsageStatsOutcome> {
    if (state.busyClearing) {
      return { ok: false, code: 'BUSY', message: '正在清空使用统计，请稍候…' }
    }
    const cleanId = typeof itemId === 'string' && itemId.trim().length > 0 ? itemId.trim() : undefined
    const prevCount = cleanId
      ? getItemUsageStat(state.items, cleanId)
        ? 1
        : 0
      : countTrackedUsageItems(state.items)

    mutationSeq++
    const callSeq = mutationSeq

    if (!api.clearUsageStats || !state.supported) {
      const nextItems = cleanId ? cloneUsageStatsMap(state.items) : {}
      if (cleanId) delete nextItems[cleanId]
      emit({
        items: nextItems,
        busyClearing: false,
        error: null,
      })
      return { ok: true, persisted: false, clearedCount: prevCount }
    }

    emit({ busyClearing: true, error: null })
    try {
      const payload = cleanId ? { item_id: cleanId } : undefined
      const snapshot = await api.clearUsageStats(payload)
      const normalized = normalizeUsageStatsState(snapshot)
      if (callSeq === mutationSeq) {
        emit({
          supported: true,
          loaded: true,
          sortMode: normalized.sort_mode,
          items: normalized.items,
          busyClearing: false,
          error: null,
        })
      } else {
        emit({ busyClearing: false })
      }
      return { ok: true, persisted: true, clearedCount: prevCount }
    } catch (reason) {
      const code = readErrorCode(reason) || 'INTERNAL'
      if (isBridgeUnavailableCode(code)) {
        const nextItems = cleanId ? cloneUsageStatsMap(state.items) : {}
        if (cleanId) delete nextItems[cleanId]
        emit({
          supported: false,
          loaded: true,
          items: nextItems,
          busyClearing: false,
          error: null,
        })
        return { ok: true, persisted: false, clearedCount: prevCount }
      }
      const message = readErrorMessage(reason, '清空使用统计失败，请重试')
      emit({ busyClearing: false, error: message })
      return { ok: false, code, message }
    }
  }

  return {
    getState,
    load,
    setSortMode,
    recordLaunch,
    recordLaunches,
    clearStats,
  }
}
