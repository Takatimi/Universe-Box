import type {
  DesktopItem,
  LaunchGroupResult,
  LaunchProfileEntry,
  LaunchProfilesState,
  LaunchTargetGroupPayload,
  SetLaunchProfilePayload,
  SetLaunchProfileResult,
} from './native/types'
import { sortItems } from './workspaceModel.ts'

export const LAUNCH_CONFIRM_THRESHOLD = 5
export const DEFAULT_LAUNCH_DELAY_MS = 250
export const LAUNCH_DELAY_OPTIONS = [0, 250, 500, 1000] as const

export const EMPTY_LAUNCH_PROFILES: Readonly<LaunchProfilesState> = Object.freeze({
  version: 1,
  default_delay_ms: DEFAULT_LAUNCH_DELAY_MS,
  targets: Object.freeze({}),
})

export type TargetLaunchPlan = {
  targetId: string
  configured: boolean
  delayMs: number
  targetItems: DesktopItem[]
  selectedItems: DesktopItem[]
  launchableItems: DesktopItem[]
  missingSelectedItems: DesktopItem[]
  staleItemIds: string[]
  totalAssignedCount: number
  launchableCount: number
  missingCount: number
  needsConfirm: boolean
  canLaunch: boolean
  disabledReason: string | null
}

export type LaunchConfigDraftEntry = {
  item: DesktopItem
  enabled: boolean
}

export type LaunchConfigDraft = {
  targetId: string
  configured: boolean
  delayMs: number
  entries: LaunchConfigDraftEntry[]
  staleItemIds: string[]
}

export type LaunchSummaryFeedback = {
  text: string
  tone: 'info' | 'error'
}

export type LaunchProfilesAdapter = {
  getLaunchProfiles?(): Promise<LaunchProfilesState>
  setLaunchProfile?(payload: SetLaunchProfilePayload): Promise<SetLaunchProfileResult>
  launchTargetGroup?(payload: LaunchTargetGroupPayload): Promise<LaunchGroupResult>
}

export type LaunchProfilesControllerState = {
  supported: boolean
  loaded: boolean
  profiles: LaunchProfilesState
  busyTargetId: string | null
  busySaving: boolean
  error: string | null
}

export type SaveLaunchProfileOutcome =
  | { ok: true; result: SetLaunchProfileResult }
  | { ok: false; code: string; message: string }

export type LaunchTargetOutcome =
  | { ok: true; result: LaunchGroupResult }
  | { ok: false; code: string; message: string }

export function cloneLaunchProfilesState(state: LaunchProfilesState): LaunchProfilesState {
  const targets: Record<string, LaunchProfileEntry> = {}
  for (const [key, entry] of Object.entries(state.targets)) {
    targets[key] = {
      item_ids: [...entry.item_ids],
      delay_ms: entry.delay_ms,
    }
  }
  return {
    version: state.version,
    default_delay_ms: state.default_delay_ms,
    targets,
  }
}

export function normalizeLaunchProfilesState(
  value?: Partial<LaunchProfilesState> | null,
): LaunchProfilesState {
  const version =
    typeof value?.version === 'number' && Number.isInteger(value.version) && value.version >= 1
      ? value.version
      : 1
  const defaultDelay =
    typeof value?.default_delay_ms === 'number' &&
    Number.isInteger(value.default_delay_ms) &&
    value.default_delay_ms >= 0
      ? value.default_delay_ms
      : DEFAULT_LAUNCH_DELAY_MS
  const targets: Record<string, LaunchProfileEntry> = {}

  if (value?.targets && typeof value.targets === 'object' && !Array.isArray(value.targets)) {
    for (const [targetId, rawEntry] of Object.entries(value.targets)) {
      if (!targetId.trim() || !rawEntry || typeof rawEntry !== 'object') continue
      const rawIds = Array.isArray(rawEntry.item_ids) ? rawEntry.item_ids : []
      const seen = new Set<string>()
      const item_ids: string[] = []
      for (const id of rawIds) {
        if (typeof id === 'string' && id.trim().length > 0 && !seen.has(id.trim())) {
          seen.add(id.trim())
          item_ids.push(id.trim())
        }
      }
      const delay_ms =
        typeof rawEntry.delay_ms === 'number' &&
        Number.isInteger(rawEntry.delay_ms) &&
        rawEntry.delay_ms >= 0
          ? rawEntry.delay_ms
          : defaultDelay
      targets[targetId] = { item_ids, delay_ms }
    }
  }

  return {
    version,
    default_delay_ms: defaultDelay,
    targets,
  }
}

export function shouldConfirmGroupLaunch(launchableCount: number): boolean {
  return launchableCount > LAUNCH_CONFIRM_THRESHOLD
}

/**
 * Resolves the effective launch list for a planet or satellite:
 * - Default (no saved profile): all items currently assigned to targetId in stable sort order.
 * - Custom profile: items matching profile.item_ids in saved order, automatically filtering
 *   out any stale IDs that were moved away from this target or removed.
 * - Missing items are tracked in missingSelectedItems and excluded from launchableItems so
 *   button counts, disabled reasons, and the >5 confirmation threshold reflect real launchables.
 */
export function resolveTargetLaunchPlan(
  targetId: string,
  items: readonly DesktopItem[],
  profiles: LaunchProfilesState,
): TargetLaunchPlan {
  const targetItems = sortItems(items.filter(item => item.targetId === targetId))
  const byId = new Map(targetItems.map(item => [item.id, item]))
  const entry = profiles.targets[targetId]
  const configured = Boolean(entry)
  const delayMs = configured
    ? entry.delay_ms
    : (profiles.default_delay_ms ?? DEFAULT_LAUNCH_DELAY_MS)

  const selectedItems: DesktopItem[] = []
  const staleItemIds: string[] = []

  if (entry) {
    const seen = new Set<string>()
    for (const rawId of entry.item_ids) {
      const id = rawId.trim()
      if (!id || seen.has(id)) continue
      seen.add(id)
      const found = byId.get(id)
      if (found) {
        selectedItems.push(found)
      } else {
        staleItemIds.push(id)
      }
    }
  } else {
    selectedItems.push(...targetItems)
  }

  const launchableItems = selectedItems.filter(item => !item.missing)
  const missingSelectedItems = selectedItems.filter(item => Boolean(item.missing))

  let disabledReason: string | null = null
  if (targetItems.length === 0) {
    disabledReason = '该星球暂无已归类条目'
  } else if (configured && selectedItems.length === 0) {
    disabledReason = '当前启动清单未勾选任何条目，请在「配置启动」中勾选'
  } else if (launchableItems.length === 0 && missingSelectedItems.length > 0) {
    disabledReason = '待启动条目均已失联，暂无可启动项'
  }

  return {
    targetId,
    configured,
    delayMs,
    targetItems,
    selectedItems,
    launchableItems,
    missingSelectedItems,
    staleItemIds,
    totalAssignedCount: targetItems.length,
    launchableCount: launchableItems.length,
    missingCount: missingSelectedItems.length,
    needsConfirm: shouldConfirmGroupLaunch(launchableItems.length),
    canLaunch: launchableItems.length > 0,
    disabledReason,
  }
}

/**
 * Builds the editable draft list for the "场景启动配置" panel.
 * - Custom profile: configured items first in saved order (enabled: true), followed by
 *   remaining items currently in this planet (enabled: false). Moved/deleted stale IDs are omitted.
 * - Default mode: all items in stable sort order, with non-missing items enabled by default.
 */
export function buildLaunchConfigDraft(
  targetId: string,
  items: readonly DesktopItem[],
  profiles: LaunchProfilesState,
): LaunchConfigDraft {
  const targetItems = sortItems(items.filter(item => item.targetId === targetId))
  const byId = new Map(targetItems.map(item => [item.id, item]))
  const entry = profiles.targets[targetId]
  const configured = Boolean(entry)
  const delayMs = configured
    ? entry.delay_ms
    : (profiles.default_delay_ms ?? DEFAULT_LAUNCH_DELAY_MS)

  if (!entry) {
    return {
      targetId,
      configured: false,
      delayMs,
      entries: targetItems.map(item => ({
        item,
        enabled: !item.missing,
      })),
      staleItemIds: [],
    }
  }

  const orderedEntries: LaunchConfigDraftEntry[] = []
  const staleItemIds: string[] = []
  const included = new Set<string>()

  for (const rawId of entry.item_ids) {
    const id = rawId.trim()
    if (!id || included.has(id)) continue
    const found = byId.get(id)
    if (found) {
      included.add(id)
      orderedEntries.push({ item: found, enabled: true })
    } else {
      staleItemIds.push(id)
    }
  }

  for (const item of targetItems) {
    if (!included.has(item.id)) {
      orderedEntries.push({ item, enabled: false })
    }
  }

  return {
    targetId,
    configured: true,
    delayMs,
    entries: orderedEntries,
    staleItemIds,
  }
}

export function toggleLaunchDraftItem(
  entries: readonly LaunchConfigDraftEntry[],
  itemId: string,
): LaunchConfigDraftEntry[] {
  return entries.map(entry =>
    entry.item.id === itemId ? { ...entry, enabled: !entry.enabled } : entry,
  )
}

export function moveLaunchDraftItem(
  entries: readonly LaunchConfigDraftEntry[],
  itemId: string,
  direction: -1 | 1,
): LaunchConfigDraftEntry[] {
  const index = entries.findIndex(entry => entry.item.id === itemId)
  if (index === -1) return [...entries]
  const nextIndex = index + direction
  if (nextIndex < 0 || nextIndex >= entries.length) return [...entries]
  const next = [...entries]
  ;[next[index], next[nextIndex]] = [next[nextIndex], next[index]]
  return next
}

export function extractLaunchProfileItemIds(
  entries: readonly LaunchConfigDraftEntry[],
): string[] {
  return entries.filter(entry => entry.enabled).map(entry => entry.item.id)
}

export function formatLaunchGroupSummary(
  targetName: string,
  result: LaunchGroupResult,
  options?: { demo?: boolean },
): LaunchSummaryFeedback {
  const label = targetName.trim() || '当前星球'
  const demoSuffix = options?.demo ? '（预览模拟）' : ''

  if (result.total === 0 && result.launched === 0 && result.skipped_missing === 0 && result.failed === 0) {
    return {
      text: `「${label}」暂无可启动条目`,
      tone: 'info',
    }
  }

  if (result.skipped_missing === 0 && result.failed === 0) {
    return {
      text: `「${label}」已启动 ${result.launched} 项${demoSuffix}`,
      tone: 'info',
    }
  }

  const parts: string[] = [`已启动 ${result.launched} 项`]
  if (result.skipped_missing > 0) {
    parts.push(`跳过 ${result.skipped_missing} 项失联`)
  }
  if (result.failed > 0) {
    parts.push(`失败 ${result.failed} 项`)
  }

  return {
    text: `「${label}」${parts.join('，')}${demoSuffix}`,
    tone: result.failed > 0 ? 'error' : 'info',
  }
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

export function createLaunchProfilesController(
  api: LaunchProfilesAdapter,
  onChange?: (state: LaunchProfilesControllerState) => void,
) {
  const hasMethods = Boolean(
    api.getLaunchProfiles && api.setLaunchProfile && api.launchTargetGroup,
  )

  let state: LaunchProfilesControllerState = {
    supported: hasMethods,
    loaded: false,
    profiles: cloneLaunchProfilesState(EMPTY_LAUNCH_PROFILES),
    busyTargetId: null,
    busySaving: false,
    error: null,
  }

  let inflightLoad: Promise<boolean> | null = null

  function emit(patch: Partial<LaunchProfilesControllerState>) {
    state = { ...state, ...patch }
    onChange?.(state)
  }

  function getState(): LaunchProfilesControllerState {
    return state
  }

  async function load(silent = false): Promise<boolean> {
    if (!api.getLaunchProfiles) {
      if (state.supported) emit({ supported: false, error: null })
      return false
    }
    if (inflightLoad) return inflightLoad

    let run: Promise<boolean> | null = null
    run = (async () => {
      try {
        const raw = await api.getLaunchProfiles!()
        emit({
          supported: true,
          loaded: true,
          profiles: normalizeLaunchProfilesState(raw),
          error: null,
        })
        return true
      } catch (reason) {
        const code = readErrorCode(reason)
        if (isBridgeUnavailableCode(code)) {
          emit({
            supported: false,
            loaded: false,
            error: null,
          })
          return false
        }
        if (!silent) {
          emit({
            error: readErrorMessage(reason, '读取场景启动配置失败'),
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

  async function saveProfile(
    payload: SetLaunchProfilePayload,
  ): Promise<SaveLaunchProfileOutcome> {
    if (!api.setLaunchProfile || !state.supported) {
      return {
        ok: false,
        code: 'UNSUPPORTED',
        message: '当前运行环境未接入场景启动桥接，无法保存配置',
      }
    }
    if (state.busySaving) {
      return {
        ok: false,
        code: 'BUSY',
        message: '正在保存场景启动配置，请稍候',
      }
    }

    emit({ busySaving: true, error: null })
    try {
      const result = await api.setLaunchProfile(payload)
      emit({
        supported: true,
        loaded: true,
        profiles: normalizeLaunchProfilesState(result.profiles),
        busySaving: false,
        error: null,
      })
      return { ok: true, result }
    } catch (reason) {
      const code = readErrorCode(reason) || 'INTERNAL'
      if (isBridgeUnavailableCode(code)) {
        const message = '当前运行环境未接入桌面桥接，无法保存场景启动配置'
        emit({ supported: false, busySaving: false, error: message })
        return { ok: false, code, message }
      }
      const message = readErrorMessage(reason, '保存场景启动配置失败，请重试')
      emit({ busySaving: false, error: message })
      return { ok: false, code, message }
    }
  }

  async function resetProfile(
    targetId: string,
    delayMs?: number,
  ): Promise<SaveLaunchProfileOutcome> {
    return saveProfile({
      target_id: targetId,
      item_ids: null,
      delay_ms: delayMs ?? state.profiles.default_delay_ms,
    })
  }

  async function launchTarget(
    targetId: string,
    options?: { itemIds?: string[]; delayMs?: number },
  ): Promise<LaunchTargetOutcome> {
    if (state.busyTargetId !== null) {
      return {
        ok: false,
        code: 'BUSY',
        message: '已有星球一键启动任务正在执行，请等待当前批次完成',
      }
    }
    if (!api.launchTargetGroup || !state.supported) {
      return {
        ok: false,
        code: 'UNSUPPORTED',
        message: '当前运行环境未接入桌面桥接，暂不支持星球一键启动',
      }
    }

    const payload: LaunchTargetGroupPayload = { target_id: targetId }
    if (options?.itemIds !== undefined) payload.item_ids = options.itemIds
    if (options?.delayMs !== undefined) payload.delay_ms = options.delayMs

    emit({ busyTargetId: targetId, error: null })
    try {
      const result = await api.launchTargetGroup(payload)
      emit({ busyTargetId: null, error: null })
      return { ok: true, result }
    } catch (reason) {
      const code = readErrorCode(reason) || 'LAUNCH_FAILED'
      if (isBridgeUnavailableCode(code)) {
        const message = '当前运行环境未接入桌面桥接，暂不支持星球一键启动'
        emit({ supported: false, busyTargetId: null, error: message })
        return { ok: false, code, message }
      }
      const message =
        code === 'BUSY'
          ? readErrorMessage(reason, '后台正在执行其他批量启动任务，请稍候再试')
          : readErrorMessage(reason, '一键启动失败，请重试')
      emit({ busyTargetId: null, error: message })
      return { ok: false, code, message }
    }
  }

  return {
    getState,
    load,
    saveProfile,
    resetProfile,
    launchTarget,
  }
}
