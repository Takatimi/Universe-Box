import type { DesktopItem, Target, Workspace } from './native/types'

export type DragTargetKind = 'main' | 'satellite'

export type DragClassifyState = {
  draggingItemId: string | null
  dragOverTargetId: string | null
  dragOverKind: DragTargetKind | null
}

export const INITIAL_DRAG_STATE: DragClassifyState = {
  draggingItemId: null,
  dragOverTargetId: null,
  dragOverKind: null,
}

export function startDragItem(itemId: string): DragClassifyState {
  const cleaned = itemId.trim()
  if (!cleaned) return INITIAL_DRAG_STATE
  return {
    draggingItemId: cleaned,
    dragOverTargetId: null,
    dragOverKind: null,
  }
}

export function enterDragTarget(
  state: DragClassifyState,
  targetId: string,
  kind: DragTargetKind,
): DragClassifyState {
  if (!state.draggingItemId) return state
  if (state.dragOverTargetId === targetId && state.dragOverKind === kind) return state
  return {
    ...state,
    dragOverTargetId: targetId,
    dragOverKind: kind,
  }
}

export function leaveDragTarget(
  state: DragClassifyState,
  targetId: string,
): DragClassifyState {
  if (state.dragOverTargetId !== targetId) return state
  return {
    ...state,
    dragOverTargetId: null,
    dragOverKind: null,
  }
}

export function cancelOrEndDrag(): DragClassifyState {
  return INITIAL_DRAG_STATE
}

export type OrbitMotionControlInput = {
  userMotionEnabled: boolean
  windowVisible: boolean
  draggingItemId: string | null
  reducedMotion?: boolean
}

/**
 * Determines whether orbital revolution should actively advance.
 * While dragging any item from the staging bay, motion is ALWAYS frozen so
 * planets & satellites remain completely stationary under the pointer.
 * Once dragging ends or cancels, the user's prior `userMotionEnabled` choice
 * is restored seamlessly.
 */
export function isOrbitMotionActive(input: OrbitMotionControlInput): boolean {
  if (!input.userMotionEnabled) return false
  if (!input.windowVisible) return false
  if (input.reducedMotion) return false
  if (input.draggingItemId !== null) return false
  return true
}

export type DropClassifyOutcome =
  | { status: 'ignored' }
  | { status: 'assigned'; workspace: Workspace; itemId: string; targetId: string }
  | { status: 'failed'; itemId: string; targetId: string; error: unknown }

/**
 * Executes drop classification cleanly without optimistic local corruption:
 * - Blank or invalid drops (empty itemId or targetId) return `ignored` without mutating state.
 * - Valid drops call the authoritative `assignItem` persistence contract.
 * - Rejected persistence calls return `failed` so callers preserve existing state & report error.
 */
export async function executeDropClassify(params: {
  itemId: string | null | undefined
  targetId: string | null | undefined
  assignItem: (itemId: string, targetId: string | null) => Promise<Workspace>
}): Promise<DropClassifyOutcome> {
  const itemId = typeof params.itemId === 'string' ? params.itemId.trim() : ''
  const targetId = typeof params.targetId === 'string' ? params.targetId.trim() : ''
  if (!itemId || !targetId) {
    return { status: 'ignored' }
  }
  try {
    const workspace = await params.assignItem(itemId, targetId)
    return { status: 'assigned', workspace, itemId, targetId }
  } catch (error) {
    return { status: 'failed', itemId, targetId, error }
  }
}

export type StagingFilter = 'all' | 'app' | 'file'

const APP_EXTENSION_RE = /\.(exe|lnk|url|appref-ms|bat|cmd|msi)$/i

export function isAppLikeItem(item: Pick<DesktopItem, 'kind' | 'name'>): boolean {
  return item.kind === 'shortcut' || APP_EXTENSION_RE.test(item.name)
}

export function filterStagingItems(
  items: readonly DesktopItem[],
  filter: StagingFilter,
): DesktopItem[] {
  const unassigned = items.filter(item => item.targetId === null)
  if (filter === 'all') return unassigned
  if (filter === 'app') return unassigned.filter(item => isAppLikeItem(item))
  return unassigned.filter(item => !isAppLikeItem(item))
}

export type RollbackEntry = {
  readonly itemId: string
  readonly prevTargetId: string | null
}

export type RollbackBatch = readonly RollbackEntry[]

const MAX_ROLLBACK_DEPTH = 3

export function pushRollbackBatch(
  stack: readonly RollbackBatch[],
  batch: RollbackBatch,
): RollbackBatch[] {
  if (batch.length === 0) return [...stack]
  const next = [...stack, batch]
  return next.length > MAX_ROLLBACK_DEPTH ? next.slice(next.length - MAX_ROLLBACK_DEPTH) : next
}

export function popRollbackBatch(stack: readonly RollbackBatch[]): {
  batch: RollbackBatch | null
  rest: RollbackBatch[]
} {
  if (stack.length === 0) return { batch: null, rest: [] }
  return {
    batch: stack[stack.length - 1],
    rest: stack.slice(0, -1),
  }
}

const DEV_RE = /(code|cursor|terminal|wt|docker|postman|git|node|python|json|ts|js|py|ps1|sh|yaml|yml|toml|sql|api|dev|开发|工具|脚本)/i
const MEDIA_RE = /(png|jpg|jpeg|webp|gif|svg|psd|mp4|mkv|mov|avi|wav|mp3|flac|obs|photoshop|blender|剪映|配乐|照片|影音|视频|音乐|播放|设计|素材)/i
const DOC_RE = /(pdf|doc|docx|xls|xlsx|ppt|pptx|md|txt|csv|notion|合同|报告|文档|手册|预算|会议|复盘|规划|资料|台账|readme)/i

export function planAutoOrganize(
  unassignedItems: readonly DesktopItem[],
  activeMain: Target | undefined,
  activeSatellites: readonly Target[],
): Array<{ itemId: string; prevTargetId: string | null; nextTargetId: string }> {
  if (!activeMain) return []

  const findSat = (patterns: readonly string[]): Target | undefined =>
    activeSatellites.find(sat => patterns.some(p => sat.name.toLowerCase().includes(p) || sat.id === p))

  const devSat = findSat(['开发', '工具', 'tools', 'dev'])
  const mediaSat = findSat(['剪辑', '影音', '影视', 'media', '设计'])
  const docSat = findSat(['文档', '文件', 'files', 'doc'])
  const workSat = findSat(['办公', '工作', 'work'])

  const plan: Array<{ itemId: string; prevTargetId: string | null; nextTargetId: string }> = []
  for (const item of unassignedItems) {
    if (item.targetId !== null) continue
    let dest: Target | undefined
    if (DEV_RE.test(item.name)) {
      dest = devSat ?? workSat ?? activeMain
    } else if (MEDIA_RE.test(item.name)) {
      dest = mediaSat ?? activeMain
    } else if (DOC_RE.test(item.name) || item.kind === 'folder') {
      dest = docSat ?? workSat ?? activeMain
    } else {
      dest = activeMain
    }
    plan.push({
      itemId: item.id,
      prevTargetId: item.targetId,
      nextTargetId: dest.id,
    })
  }
  return plan
}
