import type {
  AssignItemsBatchPayload,
  AssignItemsBatchResult,
  DesktopItem,
  Workspace,
} from './native/types'

export type SelectionScope = 'staging' | 'drawer'

export type BatchSelectionState = {
  scope: SelectionScope | null
  selectedIds: string[]
  anchorId: string | null
}

export const EMPTY_BATCH_SELECTION: Readonly<BatchSelectionState> = Object.freeze({
  scope: null,
  selectedIds: [],
  anchorId: null,
})

export const INTERNAL_DRAG_BATCH_MIME = 'application/x-universe-items-batch'

export type SelectionClickModifiers = {
  ctrlKey?: boolean
  metaKey?: boolean
  shiftKey?: boolean
  toggleMode?: boolean
}

export type BatchAssignAdapter = {
  assignItemsBatch?(payload: AssignItemsBatchPayload): Promise<AssignItemsBatchResult>
}

export type BatchAssignOutcome =
  | { ok: true; result: AssignItemsBatchResult; simulated: boolean }
  | { ok: false; code: string; message: string; error: unknown }

export type BatchToastFeedback = {
  text: string
  tone: 'info' | 'error'
}

export function clearBatchSelection(): BatchSelectionState {
  return {
    scope: null,
    selectedIds: [],
    anchorId: null,
  }
}

function dedupeOrdered(ids: readonly string[]): string[] {
  const seen = new Set<string>()
  const out: string[] = []
  for (const raw of ids) {
    const clean = typeof raw === 'string' ? raw.trim() : ''
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    out.push(clean)
  }
  return out
}

function orderByVisible(
  selectedSet: ReadonlySet<string>,
  orderedVisibleIds: readonly string[],
): string[] {
  const out: string[] = []
  const seen = new Set<string>()
  for (const id of orderedVisibleIds) {
    if (!selectedSet.has(id) || seen.has(id)) continue
    seen.add(id)
    out.push(id)
  }
  return out
}

export function getScopedSelectedIds(
  state: BatchSelectionState,
  scope: SelectionScope,
): string[] {
  return state.scope === scope ? state.selectedIds : []
}

export function isItemSelected(
  state: BatchSelectionState,
  scope: SelectionScope,
  itemId: string,
): boolean {
  return state.scope === scope && state.selectedIds.includes(itemId)
}

export function reconcileSelection(
  state: BatchSelectionState,
  scope: SelectionScope,
  validVisibleIds: readonly string[],
): BatchSelectionState {
  if (state.scope !== scope) return state
  if (state.selectedIds.length === 0) {
    return state.scope === null && state.anchorId === null ? state : clearBatchSelection()
  }

  const validSet = new Set(validVisibleIds)
  const filtered = state.selectedIds.filter(id => validSet.has(id))
  if (filtered.length === 0) {
    return clearBatchSelection()
  }

  const nextAnchor =
    state.anchorId && validSet.has(state.anchorId)
      ? state.anchorId
      : filtered[filtered.length - 1] ?? null

  if (
    filtered.length === state.selectedIds.length &&
    nextAnchor === state.anchorId &&
    filtered.every((id, idx) => id === state.selectedIds[idx])
  ) {
    return state
  }

  return {
    scope,
    selectedIds: filtered,
    anchorId: nextAnchor,
  }
}

export function reconcileSelectionAgainstWorkspace(
  state: BatchSelectionState,
  items: readonly DesktopItem[],
  openDrawerTargetId: string | null,
): BatchSelectionState {
  if (state.scope === null || state.selectedIds.length === 0) {
    return state.scope === null && state.anchorId === null ? state : clearBatchSelection()
  }
  if (state.scope === 'drawer') {
    if (!openDrawerTargetId) return clearBatchSelection()
    const drawerValidIds = items
      .filter(item => item.targetId === openDrawerTargetId)
      .map(item => item.id)
    return reconcileSelection(state, 'drawer', drawerValidIds)
  }
  const stagingValidIds = items
    .filter(item => item.targetId === null)
    .map(item => item.id)
  return reconcileSelection(state, 'staging', stagingValidIds)
}

export function toggleItemSelection(
  state: BatchSelectionState,
  scope: SelectionScope,
  itemId: string,
  orderedVisibleIds: readonly string[],
): BatchSelectionState {
  const cleanId = itemId.trim()
  const visible = dedupeOrdered(orderedVisibleIds)
  if (!cleanId || !visible.includes(cleanId)) {
    return reconcileSelection(state, scope, visible)
  }

  const baseSelected = state.scope === scope ? state.selectedIds : []
  const nextSet = new Set(baseSelected.filter(id => visible.includes(id)))
  const wasSelected = nextSet.has(cleanId)

  if (wasSelected) {
    nextSet.delete(cleanId)
  } else {
    nextSet.add(cleanId)
  }

  const orderedSelected = orderByVisible(nextSet, visible)
  if (orderedSelected.length === 0) {
    return clearBatchSelection()
  }

  const nextAnchor = wasSelected
    ? state.scope === scope && state.anchorId && nextSet.has(state.anchorId)
      ? state.anchorId
      : orderedSelected[orderedSelected.length - 1]
    : cleanId

  return {
    scope,
    selectedIds: orderedSelected,
    anchorId: nextAnchor,
  }
}

export function selectRangeToItem(
  state: BatchSelectionState,
  scope: SelectionScope,
  itemId: string,
  orderedVisibleIds: readonly string[],
  additive = false,
): BatchSelectionState {
  const cleanId = itemId.trim()
  const visible = dedupeOrdered(orderedVisibleIds)
  const targetIdx = visible.indexOf(cleanId)
  if (!cleanId || targetIdx === -1) {
    return reconcileSelection(state, scope, visible)
  }

  let anchorId: string | null = null
  let anchorIdx = -1
  if (state.scope === scope) {
    if (state.anchorId) {
      const idx = visible.indexOf(state.anchorId)
      if (idx !== -1) {
        anchorId = state.anchorId
        anchorIdx = idx
      }
    }
    if (anchorIdx === -1 && state.selectedIds.length > 0) {
      for (let i = state.selectedIds.length - 1; i >= 0; i--) {
        const idx = visible.indexOf(state.selectedIds[i])
        if (idx !== -1) {
          anchorId = state.selectedIds[i]
          anchorIdx = idx
          break
        }
      }
    }
  }

  if (anchorIdx === -1) {
    return {
      scope,
      selectedIds: [cleanId],
      anchorId: cleanId,
    }
  }

  const lo = Math.min(anchorIdx, targetIdx)
  const hi = Math.max(anchorIdx, targetIdx)
  const nextSet = new Set<string>()
  if (additive && state.scope === scope) {
    for (const id of state.selectedIds) {
      if (visible.includes(id)) nextSet.add(id)
    }
  }
  for (let i = lo; i <= hi; i++) {
    nextSet.add(visible[i])
  }

  return {
    scope,
    selectedIds: orderByVisible(nextSet, visible),
    anchorId,
  }
}

export function handleItemSelectionClick(
  state: BatchSelectionState,
  scope: SelectionScope,
  itemId: string,
  orderedVisibleIds: readonly string[],
  modifiers: SelectionClickModifiers,
): { handled: boolean; nextState: BatchSelectionState } {
  const ctrlOrMeta = Boolean(modifiers.ctrlKey || modifiers.metaKey)
  if (modifiers.shiftKey) {
    return {
      handled: true,
      nextState: selectRangeToItem(state, scope, itemId, orderedVisibleIds, ctrlOrMeta),
    }
  }
  if (ctrlOrMeta || modifiers.toggleMode) {
    return {
      handled: true,
      nextState: toggleItemSelection(state, scope, itemId, orderedVisibleIds),
    }
  }
  return {
    handled: false,
    nextState: state,
  }
}

export function selectAllInScope(
  scope: SelectionScope,
  orderedVisibleIds: readonly string[],
): BatchSelectionState {
  const visible = dedupeOrdered(orderedVisibleIds)
  if (visible.length === 0) {
    return clearBatchSelection()
  }
  return {
    scope,
    selectedIds: visible,
    anchorId: visible[0],
  }
}

export function canBatchUnassign(
  selectedIds: readonly string[],
  items: readonly DesktopItem[],
  scope: SelectionScope,
): boolean {
  if (selectedIds.length === 0) return false
  if (scope === 'drawer') return true
  const selectedSet = new Set(selectedIds)
  return items.some(item => selectedSet.has(item.id) && item.targetId !== null)
}

/**
 * Resolves the effective item IDs moved when a drag starts on `draggedItemId`:
 * - If `draggedItemId` is part of the active scope selection AND selection size > 1,
 *   drags the entire selected batch together.
 * - Otherwise (dragging an unselected item, or only 1 item selected), preserves single-item drag.
 */
export function resolveDragItemIds(
  draggedItemId: string,
  selection: BatchSelectionState,
  scope: SelectionScope,
  validScopeIds?: readonly string[],
): string[] {
  const cleanId = draggedItemId.trim()
  if (!cleanId) return []
  if (
    selection.scope === scope &&
    selection.selectedIds.length > 1 &&
    selection.selectedIds.includes(cleanId)
  ) {
    if (validScopeIds) {
      const validSet = new Set(validScopeIds)
      const filtered = selection.selectedIds.filter(id => validSet.has(id))
      if (filtered.length > 1 && filtered.includes(cleanId)) {
        return filtered
      }
    } else {
      return [...selection.selectedIds]
    }
  }
  return [cleanId]
}

export function encodeBatchDragPayload(itemIds: readonly string[]): string {
  return JSON.stringify(dedupeOrdered(itemIds))
}

export function decodeBatchDragPayload(raw: string | null | undefined): string[] {
  if (typeof raw !== 'string' || !raw.trim()) return []
  try {
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return dedupeOrdered(parsed.filter((v): v is string => typeof v === 'string'))
  } catch {
    return []
  }
}

function makeLocalError(code: string, message: string): Error & { code: string } {
  const err = new Error(message) as Error & { code: string }
  err.code = code
  return err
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

/**
 * Pure local batch assignment simulator for no-bridge / offline preview graceful degradation.
 * Never mutates the input workspace snapshot.
 */
export function simulateLocalBatchAssign(
  workspace: Workspace,
  payload: AssignItemsBatchPayload,
): AssignItemsBatchResult {
  const uniqueIds = dedupeOrdered(payload.item_ids)
  if (uniqueIds.length === 0) {
    throw makeLocalError('INVALID_ARGUMENT', '请至少选择 1 个条目')
  }
  const targetId = payload.target_id === null ? null : payload.target_id.trim()
  if (targetId !== null && !workspace.targets.some(t => t.id === targetId)) {
    throw makeLocalError('TARGET_NOT_FOUND', '目标星球或卫星不存在，请刷新')
  }

  const byId = new Map(workspace.items.map(item => [item.id, item]))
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

  const nextItems = workspace.items.map(item =>
    updateSet.has(item.id)
      ? {
          ...item,
          targetId,
          pinyinKeys: item.pinyinKeys ? [...item.pinyinKeys] : undefined,
        }
      : {
          ...item,
          pinyinKeys: item.pinyinKeys ? [...item.pinyinKeys] : undefined,
        },
  )

  return {
    target_id: targetId,
    updated_ids: updatedIds,
    updated_count: updatedIds.length,
    skipped_ids: skippedIds,
    snapshot: {
      ...workspace,
      targets: workspace.targets.map(t => ({ ...t })),
      items: nextItems,
    },
  }
}

/**
 * Executes a single-call batch assign / unassign against the backend bridge (`assign_items_batch`).
 * - Calls `assignItemsBatch({ item_ids, target_id })` at most ONCE per batch.
 * - Gracefully degrades to local simulation when pywebview bridge is absent or lacks `assign_items_batch`.
 * - Preserves original state and surfaces backend errors (IO_ERROR / TARGET_NOT_FOUND / etc.) cleanly.
 */
export async function executeBatchAssign(params: {
  itemIds: readonly string[]
  targetId: string | null
  workspace: Workspace
  assignItemsBatch?: BatchAssignAdapter['assignItemsBatch']
}): Promise<BatchAssignOutcome> {
  const uniqueIds = dedupeOrdered(params.itemIds)
  if (uniqueIds.length === 0) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      message: '请先选择至少 1 个条目',
      error: null,
    }
  }

  const targetId = params.targetId === null ? null : params.targetId.trim()
  if (params.targetId !== null && !targetId) {
    return {
      ok: false,
      code: 'INVALID_ARGUMENT',
      message: '目标星球参数无效，已保留原状态',
      error: null,
    }
  }

  const payload: AssignItemsBatchPayload = {
    item_ids: uniqueIds,
    target_id: targetId,
  }

  if (typeof params.assignItemsBatch === 'function') {
    try {
      const result = await params.assignItemsBatch(payload)
      return { ok: true, result, simulated: false }
    } catch (error) {
      const code = readErrorCode(error) || 'INTERNAL'
      if (!isBridgeUnavailableCode(code)) {
        return {
          ok: false,
          code,
          message: readErrorMessage(error, '批量归类失败，已保留原状态'),
          error,
        }
      }
      // Graceful fallback when running without pywebview bridge or on legacy bridge
    }
  }

  try {
    const simulated = simulateLocalBatchAssign(params.workspace, payload)
    return { ok: true, result: simulated, simulated: true }
  } catch (error) {
    const code = readErrorCode(error) || 'INTERNAL'
    return {
      ok: false,
      code,
      message: readErrorMessage(error, '批量归类失败，已保留原状态'),
      error,
    }
  }
}

export function formatBatchAssignToast(
  result: AssignItemsBatchResult,
  targetName: string | null,
): BatchToastFeedback {
  const skippedSuffix =
    result.skipped_ids.length > 0 ? `（跳过 ${result.skipped_ids.length} 项）` : ''

  if (result.target_id === null) {
    if (result.updated_count === 0) {
      return {
        text: '所选条目均已在桌面待整理区或已失效，未发生变更',
        tone: 'info',
      }
    }
    return {
      text: `已将 ${result.updated_count} 项移回桌面待整理区${skippedSuffix}`,
      tone: 'info',
    }
  }

  const label = targetName && targetName.trim() ? targetName.trim() : '目标星球'
  if (result.updated_count === 0) {
    return {
      text: `所选条目均已位于「${label}」或已失效，未发生变更`,
      tone: 'info',
    }
  }
  return {
    text: `已将 ${result.updated_count} 项归类至「${label}」${skippedSuffix}`,
    tone: 'info',
  }
}
