import { resolveItemCategory } from './dragClassify.ts'
import type {
  CleanupMissingItemsPayload,
  CleanupMissingItemsResult,
  CopyItemPathResult,
  DesktopItem,
  ItemMetaEntry,
  ItemMetaState,
  OpenItemAsAdminResult,
  RelocateMissingItemPayload,
  RelocateMissingItemResult,
  RevealItemInExplorerResult,
  SetItemMetaPayload,
  SetItemMetaResult,
} from './native/types'

export const MAX_ITEM_ALIAS_LENGTH = 80
export const MAX_ITEM_NOTE_LENGTH = 200

const ALIAS_CONTROL_CHAR_RE = /[\u0000-\u001f\u007f]/
const NOTE_CONTROL_CHAR_RE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

export const EMPTY_ITEM_META_STATE: Readonly<ItemMetaState> = Object.freeze({
  version: 1,
  items: Object.freeze({}),
})

export type ItemMetaMap = Readonly<Record<string, ItemMetaEntry>>

export type ItemContextActionId =
  | 'open'
  | 'reveal'
  | 'run-as-admin'
  | 'copy-path'
  | 'edit-meta'
  | 'relocate'
  | 'cleanup-one'

export type ItemContextMenuAction = {
  id: ItemContextActionId
  label: string
  disabled: boolean
  disabledReason: string | null
  highlight?: 'accent' | 'danger'
  dividerBefore?: boolean
}

export type ContextMenuPositionInput = {
  anchorX: number
  anchorY: number
  menuWidth: number
  menuHeight: number
  viewportWidth: number
  viewportHeight: number
  margin?: number
}

export type ContextMenuPosition = {
  left: number
  top: number
  flippedX: boolean
  flippedY: boolean
}

export type ItemMetaDraftValidation =
  | { ok: true; alias: string; note: string }
  | { ok: false; field: 'alias' | 'note'; message: string }

export type ItemMetaAdapter = {
  getItemMeta?(): Promise<ItemMetaState>
  setItemMeta?(payload: SetItemMetaPayload): Promise<SetItemMetaResult>
  revealItemInExplorer?(itemId: string): Promise<RevealItemInExplorerResult>
  openItemAsAdmin?(itemId: string): Promise<OpenItemAsAdminResult>
  copyItemPath?(itemId: string): Promise<CopyItemPathResult>
  relocateMissingItem?(payload: RelocateMissingItemPayload): Promise<RelocateMissingItemResult>
  cleanupMissingItems?(payload?: CleanupMissingItemsPayload): Promise<CleanupMissingItemsResult>
}

export type ItemMetaControllerState = {
  supported: boolean
  loaded: boolean
  items: Record<string, ItemMetaEntry>
  busySaving: boolean
  busyActionItemId: string | null
  busyCleanup: boolean
  error: string | null
}

export type ClipboardLike = {
  writeText?(text: string): Promise<void>
}

export type ItemActionFeedback = {
  text: string
  tone: 'info' | 'error'
}

export type SaveItemMetaOutcome =
  | { ok: true; result: SetItemMetaResult }
  | { ok: false; code: string; message: string }

export type RevealOutcome =
  | { ok: true; path: string; feedback: ItemActionFeedback }
  | { ok: false; code: string; feedback: ItemActionFeedback }

export type AdminRunOutcome =
  | { ok: true; cancelled: boolean; feedback: ItemActionFeedback }
  | { ok: false; code: string; feedback: ItemActionFeedback }

export type CopyPathOutcome =
  | { ok: true; path: string; copied: boolean; fallbackUsed: boolean; feedback: ItemActionFeedback }
  | { ok: false; code: string; feedback: ItemActionFeedback }

export type RelocateOutcome =
  | { ok: true; result: RelocateMissingItemResult; feedback: ItemActionFeedback | null }
  | { ok: false; code: string; feedback: ItemActionFeedback }

export type CleanupOutcome =
  | { ok: true; result: CleanupMissingItemsResult; feedback: ItemActionFeedback }
  | { ok: false; code: string; feedback: ItemActionFeedback }

export function cloneItemMetaMap(
  map?: ItemMetaMap | null,
): Record<string, ItemMetaEntry> {
  const cloned: Record<string, ItemMetaEntry> = {}
  if (!map || typeof map !== 'object') return cloned
  for (const [id, entry] of Object.entries(map)) {
    if (!id.trim() || !entry || typeof entry !== 'object') continue
    const alias = typeof entry.alias === 'string' ? entry.alias.trim() : ''
    const note = typeof entry.note === 'string' ? entry.note.trim() : ''
    if (!alias && !note) continue
    cloned[id] = { alias, note }
  }
  return cloned
}

export function normalizeItemMetaState(
  value?: Partial<ItemMetaState> | null,
): ItemMetaState {
  const version =
    typeof value?.version === 'number' && Number.isInteger(value.version) && value.version >= 1
      ? value.version
      : 1
  return {
    version,
    items: cloneItemMetaMap(value?.items),
  }
}

export function getItemMetaEntry(
  metaMap: ItemMetaMap | null | undefined,
  itemId: string,
): ItemMetaEntry | null {
  if (!metaMap) return null
  const entry = metaMap[itemId]
  if (!entry) return null
  const alias = typeof entry.alias === 'string' ? entry.alias.trim() : ''
  const note = typeof entry.note === 'string' ? entry.note.trim() : ''
  if (!alias && !note) return null
  return { alias, note }
}

export function resolveItemDisplayName(
  item: Pick<DesktopItem, 'id' | 'name'>,
  metaMap?: ItemMetaMap | null,
): string {
  const entry = getItemMetaEntry(metaMap, item.id)
  return entry && entry.alias.length > 0 ? entry.alias : item.name
}

export function resolveItemNote(
  item: Pick<DesktopItem, 'id'>,
  metaMap?: ItemMetaMap | null,
): string {
  return getItemMetaEntry(metaMap, item.id)?.note ?? ''
}

export function resolveItemSingleLineNote(
  item: Pick<DesktopItem, 'id'>,
  metaMap?: ItemMetaMap | null,
): string {
  const raw = resolveItemNote(item, metaMap)
  if (!raw) return ''
  return raw.replace(/\s+/g, ' ').trim()
}

export function hasCustomAlias(
  item: Pick<DesktopItem, 'id' | 'name'>,
  metaMap?: ItemMetaMap | null,
): boolean {
  const entry = getItemMetaEntry(metaMap, item.id)
  return Boolean(entry && entry.alias.length > 0)
}

export function buildItemTooltip(
  item: Pick<DesktopItem, 'id' | 'name'>,
  metaMap?: ItemMetaMap | null,
  hint?: string,
): string {
  const entry = getItemMetaEntry(metaMap, item.id)
  const parts: string[] = []
  if (entry?.alias) {
    parts.push(`${entry.alias}（原名：${item.name}）`)
  } else {
    parts.push(item.name)
  }
  if (entry?.note) {
    parts.push(`备注：${entry.note.replace(/\s+/g, ' ').trim()}`)
  }
  if (hint) {
    parts.push(hint)
  }
  return parts.join(' — ')
}

export function validateItemMetaDraft(
  rawAlias: string,
  rawNote: string,
): ItemMetaDraftValidation {
  const alias = rawAlias.trim()
  const note = rawNote.trim()
  if (alias.length > MAX_ITEM_ALIAS_LENGTH) {
    return {
      ok: false,
      field: 'alias',
      message: `别名最多 ${MAX_ITEM_ALIAS_LENGTH} 个字符（当前 ${alias.length}）`,
    }
  }
  if (ALIAS_CONTROL_CHAR_RE.test(alias)) {
    return {
      ok: false,
      field: 'alias',
      message: '别名不能包含换行或控制字符',
    }
  }
  if (note.length > MAX_ITEM_NOTE_LENGTH) {
    return {
      ok: false,
      field: 'note',
      message: `备注最多 ${MAX_ITEM_NOTE_LENGTH} 个字符（当前 ${note.length}）`,
    }
  }
  if (NOTE_CONTROL_CHAR_RE.test(note)) {
    return {
      ok: false,
      field: 'note',
      message: '备注包含不受支持的控制字符',
    }
  }
  return { ok: true, alias, note }
}

/**
 * Builds the Feature 3 context menu action matrix for a DesktopItem:
 * - 打开: disabled when missing
 * - 打开所在目录: disabled when UWP ('other') or missing
 * - 以管理员身份运行: disabled when folder, UWP ('other'), or missing
 * - 复制路径: disabled when UWP ('other') (allowed when missing so user can inspect path)
 * - 编辑别名与备注: always enabled
 * - 重新定位新路径 & 清理此无效项: visible & highlighted ONLY when missing && source === 'external'
 */
export function buildItemContextMenuActions(
  item: Pick<DesktopItem, 'id' | 'name' | 'kind' | 'source' | 'missing' | 'category' | 'targetExt'>,
): ItemContextMenuAction[] {
  const category = resolveItemCategory(item)
  const isMissing = Boolean(item.missing)
  const isUwp = category === 'other'
  const isFolder = category === 'folder'
  const isMissingExternal = isMissing && item.source === 'external'

  const actions: ItemContextMenuAction[] = [
    {
      id: 'open',
      label: '打开',
      disabled: isMissing,
      disabledReason: isMissing ? '条目已失联，无法打开' : null,
    },
    {
      id: 'reveal',
      label: '打开所在目录',
      disabled: isUwp || isMissing,
      disabledReason: isUwp
        ? 'UWP 应用无本地目录'
        : isMissing
          ? '条目已失联，无法打开所在目录'
          : null,
    },
    {
      id: 'run-as-admin',
      label: '以管理员身份运行',
      disabled: isFolder || isUwp || isMissing,
      disabledReason: isMissing
        ? '条目已失联，无法以管理员身份运行'
        : isUwp
          ? 'UWP 应用不支持以管理员身份运行'
          : isFolder
            ? '文件夹不支持以管理员身份运行'
            : null,
    },
    {
      id: 'copy-path',
      label: '复制路径',
      disabled: isUwp,
      disabledReason: isUwp ? 'UWP 应用无本地文件路径' : null,
    },
    {
      id: 'edit-meta',
      label: '编辑别名与备注',
      disabled: false,
      disabledReason: null,
      dividerBefore: true,
    },
  ]

  if (isMissingExternal) {
    actions.push(
      {
        id: 'relocate',
        label: '重新定位新路径',
        disabled: false,
        disabledReason: null,
        highlight: 'accent',
        dividerBefore: true,
      },
      {
        id: 'cleanup-one',
        label: '清理此无效项',
        disabled: false,
        disabledReason: null,
        highlight: 'danger',
      },
    )
  }

  return actions
}

/**
 * Clamps context menu coordinates inside the viewport with flip-to-fit logic so the menu
 * never overflows right, bottom, left, or top edges.
 */
export function computeContextMenuPosition(
  input: ContextMenuPositionInput,
): ContextMenuPosition {
  const margin = Math.max(0, input.margin ?? 8)
  const vw = Math.max(0, input.viewportWidth)
  const vh = Math.max(0, input.viewportHeight)
  const mw = Math.max(0, input.menuWidth)
  const mh = Math.max(0, input.menuHeight)

  const maxLeft = Math.max(margin, vw - mw - margin)
  const maxTop = Math.max(margin, vh - mh - margin)

  let left = input.anchorX
  let flippedX = false
  if (input.anchorX + mw + margin > vw) {
    left = input.anchorX - mw
    flippedX = true
  }
  left = Math.min(Math.max(margin, left), maxLeft)

  let top = input.anchorY
  let flippedY = false
  if (input.anchorY + mh + margin > vh) {
    top = input.anchorY - mh
    flippedY = true
  }
  top = Math.min(Math.max(margin, top), maxTop)

  return {
    left: Math.round(left),
    top: Math.round(top),
    flippedX,
    flippedY,
  }
}

export function getMissingExternalItems(items: readonly DesktopItem[]): DesktopItem[] {
  return items.filter(item => Boolean(item.missing) && item.source === 'external')
}

export function formatCleanupMissingSummary(
  result: CleanupMissingItemsResult,
): ItemActionFeedback {
  if (result.removed_count === 0) {
    return {
      text:
        result.skipped_ids.length > 0
          ? `未移除任何项目（跳过 ${result.skipped_ids.length} 项非失联或非外部引用）`
          : '当前没有可清理的失联外部引用项',
      tone: 'info',
    }
  }
  if (result.skipped_ids.length > 0) {
    return {
      text: `已清理 ${result.removed_count} 项失效引用，跳过 ${result.skipped_ids.length} 项（未删除电脑文件）`,
      tone: 'info',
    }
  }
  return {
    text: `已清理 ${result.removed_count} 项失效引用（仅移除软件内引用，未删除电脑文件）`,
    tone: 'info',
  }
}

function extractErrorInfo(err: unknown, fallback: string): { code: string; message: string } {
  if (err && typeof err === 'object') {
    const code = 'code' in err && typeof err.code === 'string' ? err.code : 'INTERNAL'
    const rawMsg =
      'message' in err && typeof err.message === 'string' && err.message.trim().length > 0
        ? err.message.trim()
        : ''
    if (code === 'UNSUPPORTED') {
      return { code, message: rawMsg || '当前条目类型不支持此操作' }
    }
    if (code === 'NOT_FOUND' || code === 'ITEM_NOT_FOUND') {
      return { code, message: rawMsg || '目标文件已不存在或已失联' }
    }
    if (code === 'ACCESS_DENIED') {
      return { code, message: rawMsg || '权限不足，操作未能完成' }
    }
    if (code === 'INVALID_ARGUMENT') {
      return { code, message: rawMsg || '参数无效，请检查后重试' }
    }
    if (code === 'PYWEBVIEW_UNAVAILABLE' || code === 'BRIDGE_ERROR') {
      return { code, message: '当前运行环境未接入桌面桥接，暂不支持此操作' }
    }
    return { code, message: rawMsg || fallback }
  }
  return { code: 'INTERNAL', message: fallback }
}

export function createItemMetaController(
  api: ItemMetaAdapter,
  onChange: (state: ItemMetaControllerState) => void,
) {
  const supported = Boolean(
    typeof api.getItemMeta === 'function' || typeof api.setItemMeta === 'function',
  )

  let state: ItemMetaControllerState = {
    supported,
    loaded: false,
    items: {},
    busySaving: false,
    busyActionItemId: null,
    busyCleanup: false,
    error: null,
  }

  let pendingLoad: Promise<boolean> | null = null

  function emit(patch: Partial<ItemMetaControllerState>) {
    state = { ...state, ...patch }
    onChange(state)
  }

  async function load(silent = false): Promise<boolean> {
    if (!api.getItemMeta) {
      emit({ supported: false, loaded: true })
      return false
    }
    if (pendingLoad) {
      return pendingLoad
    }
    pendingLoad = (async () => {
      try {
        const snapshot = await api.getItemMeta!()
        const normalized = normalizeItemMetaState(snapshot)
        emit({
          supported: true,
          loaded: true,
          items: normalized.items,
          error: null,
        })
        return true
      } catch (err) {
        const info = extractErrorInfo(err, '读取自定义别名与备注失败')
        emit({
          loaded: true,
          error: silent ? state.error : info.message,
        })
        return false
      } finally {
        pendingLoad = null
      }
    })()
    return pendingLoad
  }

  async function saveMeta(payload: SetItemMetaPayload): Promise<SaveItemMetaOutcome> {
    const validation = validateItemMetaDraft(payload.alias, payload.note)
    if (!validation.ok) {
      return { ok: false, code: 'INVALID_ARGUMENT', message: validation.message }
    }
    if (!api.setItemMeta) {
      return {
        ok: false,
        code: 'PYWEBVIEW_UNAVAILABLE',
        message: '当前运行环境未接入桌面桥接，暂不支持保存别名与备注',
      }
    }
    if (state.busySaving) {
      return { ok: false, code: 'BUSY', message: '正在保存别名与备注，请稍候…' }
    }

    emit({ busySaving: true, error: null })
    try {
      const result = await api.setItemMeta({
        item_id: payload.item_id.trim(),
        alias: validation.alias,
        note: validation.note,
      })
      emit({
        supported: true,
        loaded: true,
        items: cloneItemMetaMap(result.items),
        busySaving: false,
        error: null,
      })
      return { ok: true, result }
    } catch (err) {
      const info = extractErrorInfo(err, '保存别名与备注失败')
      emit({ busySaving: false, error: info.message })
      return { ok: false, code: info.code, message: info.message }
    }
  }

  async function clearMeta(itemId: string): Promise<SaveItemMetaOutcome> {
    return saveMeta({ item_id: itemId, alias: '', note: '' })
  }

  async function revealInExplorer(
    item: Pick<DesktopItem, 'id' | 'name'>,
    options?: { demo?: boolean },
  ): Promise<RevealOutcome> {
    if (!api.revealItemInExplorer) {
      return {
        ok: false,
        code: 'PYWEBVIEW_UNAVAILABLE',
        feedback: {
          text: '当前运行环境未接入桌面桥接，暂不支持打开所在目录',
          tone: 'info',
        },
      }
    }
    emit({ busyActionItemId: item.id })
    try {
      const res = await api.revealItemInExplorer(item.id)
      emit({ busyActionItemId: null })
      return {
        ok: true,
        path: res.path,
        feedback: {
          text: options?.demo
            ? `预览模式模拟：已在资源管理器中定位「${resolveItemDisplayName(item, state.items)}」`
            : `已在资源管理器中打开「${resolveItemDisplayName(item, state.items)}」所在目录`,
          tone: 'info',
        },
      }
    } catch (err) {
      emit({ busyActionItemId: null })
      const info = extractErrorInfo(err, '打开所在目录失败')
      const message =
        info.code === 'UNSUPPORTED'
          ? 'UWP 应用无本地目录，无法在资源管理器中打开'
          : info.code === 'NOT_FOUND' || info.code === 'ITEM_NOT_FOUND'
            ? '目标文件已失联或不存在，无法打开所在目录'
            : info.message
      return {
        ok: false,
        code: info.code,
        feedback: { text: message, tone: 'error' },
      }
    }
  }

  async function openAsAdmin(
    item: Pick<DesktopItem, 'id' | 'name'>,
    options?: { demo?: boolean },
  ): Promise<AdminRunOutcome> {
    if (!api.openItemAsAdmin) {
      return {
        ok: false,
        code: 'PYWEBVIEW_UNAVAILABLE',
        feedback: {
          text: '当前运行环境未接入桌面桥接，暂不支持以管理员身份运行',
          tone: 'info',
        },
      }
    }
    const label = resolveItemDisplayName(item, state.items)
    emit({ busyActionItemId: item.id })
    try {
      const res = await api.openItemAsAdmin(item.id)
      emit({ busyActionItemId: null })
      if (res.cancelled) {
        return {
          ok: true,
          cancelled: true,
          feedback: {
            text: `已取消以管理员身份运行「${label}」`,
            tone: 'info',
          },
        }
      }
      if (!res.ok) {
        return {
          ok: false,
          code: 'LAUNCH_FAILED',
          feedback: {
            text: `以管理员身份运行「${label}」未能完成`,
            tone: 'error',
          },
        }
      }
      return {
        ok: true,
        cancelled: false,
        feedback: {
          text: options?.demo
            ? `预览模式模拟：已请求以管理员身份运行「${label}」`
            : `已请求以管理员身份运行「${label}」`,
          tone: 'info',
        },
      }
    } catch (err) {
      emit({ busyActionItemId: null })
      const info = extractErrorInfo(err, `以管理员身份运行「${label}」失败`)
      return {
        ok: false,
        code: info.code,
        feedback: { text: info.message, tone: 'error' },
      }
    }
  }

  async function copyPath(
    item: Pick<DesktopItem, 'id' | 'name'>,
    options?: { clipboard?: ClipboardLike | null; demo?: boolean },
  ): Promise<CopyPathOutcome> {
    const clip =
      options?.clipboard !== undefined
        ? options.clipboard
        : (globalThis as { navigator?: { clipboard?: ClipboardLike } }).navigator?.clipboard ?? null

    if (!api.copyItemPath) {
      // No-bridge preview fallback: try clipboard with item name or show friendly guidance
      if (clip && typeof clip.writeText === 'function') {
        try {
          await clip.writeText(item.name)
          return {
            ok: true,
            path: item.name,
            copied: true,
            fallbackUsed: true,
            feedback: {
              text: `无桌面桥接，已复制条目名称「${item.name}」到剪贴板`,
              tone: 'info',
            },
          }
        } catch {
          // Fall through to friendly notice
        }
      }
      return {
        ok: false,
        code: 'PYWEBVIEW_UNAVAILABLE',
        feedback: {
          text: '当前预览环境未接入桌面桥接，无法获取本地路径',
          tone: 'info',
        },
      }
    }

    emit({ busyActionItemId: item.id })
    try {
      const res = await api.copyItemPath(item.id)
      emit({ busyActionItemId: null })
      if (res.copied) {
        return {
          ok: true,
          path: res.path,
          copied: true,
          fallbackUsed: false,
          feedback: { text: '已复制路径到剪贴板', tone: 'info' },
        }
      }
      // Fallback to navigator.clipboard when backend returned path but did not copy directly
      if (res.path && clip && typeof clip.writeText === 'function') {
        try {
          await clip.writeText(res.path)
          return {
            ok: true,
            path: res.path,
            copied: true,
            fallbackUsed: true,
            feedback: { text: '已复制路径到剪贴板', tone: 'info' },
          }
        } catch {
          // Fall through to friendly message
        }
      }
      return {
        ok: true,
        path: res.path,
        copied: false,
        fallbackUsed: false,
        feedback: {
          text: res.path
            ? `未能自动写入剪贴板，路径：${res.path}`
            : '未能写入剪贴板，请在桌面客户端内重试',
          tone: 'info',
        },
      }
    } catch (err) {
      emit({ busyActionItemId: null })
      const info = extractErrorInfo(err, '复制路径失败')
      return {
        ok: false,
        code: info.code,
        feedback: {
          text:
            info.code === 'UNSUPPORTED'
              ? 'UWP 应用无本地文件路径'
              : info.message,
          tone: 'error',
        },
      }
    }
  }

  async function relocateMissing(
    item: Pick<DesktopItem, 'id' | 'name'>,
    newPath?: string,
  ): Promise<RelocateOutcome> {
    if (!api.relocateMissingItem) {
      return {
        ok: false,
        code: 'PYWEBVIEW_UNAVAILABLE',
        feedback: {
          text: '当前运行环境未接入桌面桥接，暂不支持重新定位路径',
          tone: 'info',
        },
      }
    }
    emit({ busyActionItemId: item.id })
    try {
      const payload: RelocateMissingItemPayload =
        newPath !== undefined ? { item_id: item.id, new_path: newPath } : { item_id: item.id }
      const result = await api.relocateMissingItem(payload)
      emit({ busyActionItemId: null })
      if (result.cancelled) {
        return {
          ok: true,
          result,
          feedback: null,
        }
      }
      // Preserve local alias/note immediately if backend returned a migrated item_id
      if (result.item_id && result.item_id !== item.id && state.items[item.id]) {
        const nextItems = cloneItemMetaMap(state.items)
        nextItems[result.item_id] = { ...nextItems[item.id] }
        delete nextItems[item.id]
        emit({ items: nextItems })
      }
      return {
        ok: true,
        result,
        feedback: {
          text: '已重新定位并保留原归类与设置',
          tone: 'info',
        },
      }
    } catch (err) {
      emit({ busyActionItemId: null })
      const info = extractErrorInfo(err, '重新定位新路径失败')
      return {
        ok: false,
        code: info.code,
        feedback: { text: info.message, tone: 'error' },
      }
    }
  }

  async function cleanupMissing(itemIds?: string[]): Promise<CleanupOutcome> {
    if (!api.cleanupMissingItems) {
      return {
        ok: false,
        code: 'PYWEBVIEW_UNAVAILABLE',
        feedback: {
          text: '当前运行环境未接入桌面桥接，暂不支持清理无效项',
          tone: 'info',
        },
      }
    }
    if (state.busyCleanup) {
      return {
        ok: false,
        code: 'BUSY',
        feedback: { text: '正在清理无效项，请稍候…', tone: 'info' },
      }
    }
    emit({ busyCleanup: true })
    try {
      const payload = itemIds ? { item_ids: itemIds } : {}
      const result = await api.cleanupMissingItems(payload)
      const nextItems = cloneItemMetaMap(state.items)
      for (const removedId of result.removed_ids) {
        delete nextItems[removedId]
      }
      emit({
        busyCleanup: false,
        items: nextItems,
      })
      return {
        ok: true,
        result,
        feedback: formatCleanupMissingSummary(result),
      }
    } catch (err) {
      emit({ busyCleanup: false })
      const info = extractErrorInfo(err, '清理无效项失败')
      return {
        ok: false,
        code: info.code,
        feedback: { text: info.message, tone: 'error' },
      }
    }
  }

  return {
    getState: () => state,
    load,
    saveMeta,
    clearMeta,
    revealInExplorer,
    openAsAdmin,
    copyPath,
    relocateMissing,
    cleanupMissing,
  }
}
