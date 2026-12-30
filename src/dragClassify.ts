import type { DesktopItem, DesktopItemCategory, Target, Workspace } from './native/types'

export type DragTargetKind = 'main' | 'satellite' | 'staging'
export type DragSourceMode = 'none' | 'internal' | 'external'

export type DragClassifyState = {
  dragMode: DragSourceMode
  draggingItemId: string | null
  draggingItemIds: string[]
  externalDragActive: boolean
  externalFileCount: number
  dragOverTargetId: string | null
  dragOverKind: DragTargetKind | null
}

export const INITIAL_DRAG_STATE: DragClassifyState = {
  dragMode: 'none',
  draggingItemId: null,
  draggingItemIds: [],
  externalDragActive: false,
  externalFileCount: 0,
  dragOverTargetId: null,
  dragOverKind: null,
}

export function isAnyDragActive(state: DragClassifyState): boolean {
  return state.draggingItemId !== null || state.externalDragActive
}

export function startDragItem(itemId: string, batchItemIds?: readonly string[]): DragClassifyState {
  const cleaned = itemId.trim()
  if (!cleaned) return INITIAL_DRAG_STATE
  const ids: string[] = []
  const seen = new Set<string>()
  if (batchItemIds && batchItemIds.length > 0) {
    for (const raw of batchItemIds) {
      const id = typeof raw === 'string' ? raw.trim() : ''
      if (id && !seen.has(id)) {
        seen.add(id)
        ids.push(id)
      }
    }
  }
  if (!seen.has(cleaned)) {
    ids.unshift(cleaned)
  }
  return {
    dragMode: 'internal',
    draggingItemId: cleaned,
    draggingItemIds: ids,
    externalDragActive: false,
    externalFileCount: 0,
    dragOverTargetId: null,
    dragOverKind: null,
  }
}

export function startExternalDrag(fileCount = 0): DragClassifyState {
  return {
    dragMode: 'external',
    draggingItemId: null,
    draggingItemIds: [],
    externalDragActive: true,
    externalFileCount: Math.max(0, Math.floor(fileCount)),
    dragOverTargetId: null,
    dragOverKind: null,
  }
}

export function enterDragTarget(
  state: DragClassifyState,
  targetId: string,
  kind: DragTargetKind,
): DragClassifyState {
  if (!isAnyDragActive(state)) return state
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

export type DataTransferLike = {
  types?: ArrayLike<string> | Iterable<string> | null
  files?: ArrayLike<unknown> | null
  items?: ArrayLike<{ kind?: string }> | null
}

export const INTERNAL_DRAG_MIME = 'application/x-universe-item'
export const UB_EXTERNAL_DROP_TYPE = 'ub-external-drop' as const

export type ExternalDropEnvelope = {
  type: typeof UB_EXTERNAL_DROP_TYPE
  nonce: string
  targetId: string
}

export type CompatibleDropEffect = 'copy' | 'link' | 'move' | 'none'

/**
 * Selects a Chromium/WebView2-compatible `dataTransfer.dropEffect` for the given `effectAllowed`.
 * Never returns an effect excluded by `effectAllowed` (e.g. WebView2 rejects drop with 0/6
 * if `effectAllowed === 'copy'` while handler requests `'link'` or `'move'`).
 *
 * - External drops prefer `'copy'` (fallback `'link'`, then `'move'`) — always creating in-app
 *   shortcut references without copying/moving disk originals.
 * - Internal drops prefer `'move'` (fallback `'copy'`, then `'link'`).
 * - `'none'` is strictly respected as `'none'`.
 */
export function resolveCompatibleDropEffect(
  effectAllowed: string | null | undefined,
  mode: 'external' | 'internal',
): CompatibleDropEffect {
  const raw = typeof effectAllowed === 'string' ? effectAllowed.trim().toLowerCase() : ''
  if (raw === 'none') return 'none'

  if (mode === 'external') {
    if (!raw || raw === 'all' || raw === 'uninitialized') return 'copy'
    if (raw === 'copy' || raw === 'copylink' || raw === 'copymove') return 'copy'
    if (raw === 'link' || raw === 'linkmove') return 'link'
    if (raw === 'move') return 'move'
    return 'copy'
  }

  if (!raw || raw === 'all' || raw === 'uninitialized') return 'move'
  if (raw === 'move' || raw === 'copymove' || raw === 'linkmove') return 'move'
  if (raw === 'copy' || raw === 'copylink') return 'copy'
  if (raw === 'link') return 'link'
  return 'move'
}

export function isExternalFileTransfer(dt: DataTransferLike | null | undefined): boolean {
  if (!dt) return false
  const types = dt.types ? Array.from(dt.types, t => String(t)) : []
  if (types.includes(INTERNAL_DRAG_MIME)) return false
  if ((dt.files?.length ?? 0) > 0) return true
  if (dt.items) {
    for (let i = 0; i < dt.items.length; i++) {
      if (dt.items[i]?.kind === 'file') return true
    }
  }
  return types.some(t => t === 'Files' || t.toLowerCase() === 'text/uri-list')
}

export function isInternalItemTransfer(
  dt: DataTransferLike | null | undefined,
  draggingItemId: string | null,
): boolean {
  if (draggingItemId) return true
  if (!dt) return false
  if (isExternalFileTransfer(dt)) return false
  const types = dt.types ? Array.from(dt.types, t => String(t)) : []
  return types.includes(INTERNAL_DRAG_MIME) || types.includes('text/plain')
}

export type OrbitMotionControlInput = {
  userMotionEnabled: boolean
  windowVisible: boolean
  docVisible?: boolean
  draggingItemId: string | null
  externalDragActive?: boolean
  reducedMotion?: boolean
}

/**
 * Determines whether orbital revolution should actively advance.
 * Requires BOTH host visibility (`windowVisible`) and document visibility (`docVisible`).
 * While dragging any internal item OR native OS external file/folder,
 * motion is ALWAYS frozen so planets & satellites remain completely stationary
 * under the pointer. Once dragging ends or cancels, the user's prior
 * `userMotionEnabled` choice is restored seamlessly.
 */
export function isOrbitMotionActive(input: OrbitMotionControlInput): boolean {
  if (!input.userMotionEnabled) return false
  if (!input.windowVisible) return false
  if (input.docVisible === false) return false
  if (input.reducedMotion) return false
  if (input.draggingItemId !== null) return false
  if (input.externalDragActive) return false
  return true
}

export type DropClassifyOutcome =
  | { status: 'ignored' }
  | { status: 'assigned'; workspace: Workspace; itemId: string; targetId: string }
  | { status: 'failed'; itemId: string; targetId: string; error: unknown }

/**
 * Executes internal drag drop classification cleanly without optimistic local corruption:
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

export type WebView2PostFilesFn = (
  message: ExternalDropEnvelope,
  additionalObjects: unknown[],
) => void

let externalNonceSeq = 0
const issuedExternalNonces = new Set<string>()
const MAX_TRACKED_NONCES = 512

/**
 * Generates a guaranteed-unique nonce matching backend `^[A-Za-z0-9_-]{8,128}$`.
 * Never reuses a previously issued nonce across succeeded, failed, or rapid drops.
 */
export function createExternalDropNonce(): string {
  for (let attempt = 0; attempt < 8; attempt++) {
    externalNonceSeq += 1
    const suffix = externalNonceSeq.toString(36)
    const base =
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `${Date.now().toString(36)}-${Math.random().toString(16).slice(2, 14)}`
    const nonce = `${base}-${suffix}`
    if (!issuedExternalNonces.has(nonce)) {
      if (issuedExternalNonces.size >= MAX_TRACKED_NONCES) {
        const oldest = issuedExternalNonces.values().next().value
        if (oldest !== undefined) issuedExternalNonces.delete(oldest)
      }
      issuedExternalNonces.add(nonce)
      return nonce
    }
  }
  const fallback = `drop-${Date.now().toString(36)}-${(++externalNonceSeq).toString(36)}`
  issuedExternalNonces.add(fallback)
  return fallback
}

export type ExternalDropOutcome =
  | {
      status: 'ignored'
      reason: 'non-planet-target' | 'no-files' | 'preview-unsupported'
    }
  | { status: 'imported'; workspace: Workspace; targetId: string; nonce: string }
  | {
      status: 'failed'
      stage: 'post' | 'commit'
      targetId: string
      nonce: string
      error: unknown
    }

/**
 * Single-event atomic native Windows Explorer / Desktop external drop executor (`ub-external-drop`):
 * - Only drops onto main planets (`'main'`) or satellites (`'satellite'`) create references.
 *   Blank space, Escape cancel, or StagingBay (`'staging'`) NEVER call postMessage or commit.
 * - Strictly executes with a fresh unique `nonce` and exact `targetId`:
 *   (1) Sync `postMessageWithAdditionalObjects({ type: 'ub-external-drop', nonce, targetId }, files)`
 *       (zero time window; aborts immediately on throw without calling step 2)
 *   (2) Async `await commitExternalDrop(nonce, targetId)` (caller wraps in session serial queue)
 * - In preview/mock browsers without `postMessageWithAdditionalObjects`, returns `preview-unsupported`
 *   without mutating any state.
 */
export async function executeExternalDrop<TFile = File>(params: {
  targetId: string | null | undefined
  targetKind: DragTargetKind | null | undefined
  files: readonly TFile[] | null | undefined
  nonce?: string
  postMessageWithAdditionalObjects?: WebView2PostFilesFn | null
  commitExternalDrop?: ((nonce: string, targetId: string) => Promise<Workspace>) | null
}): Promise<ExternalDropOutcome> {
  const targetId = typeof params.targetId === 'string' ? params.targetId.trim() : ''
  if (!targetId || (params.targetKind !== 'main' && params.targetKind !== 'satellite')) {
    return { status: 'ignored', reason: 'non-planet-target' }
  }

  const files = params.files ? Array.from(params.files) : []
  if (files.length === 0) {
    return { status: 'ignored', reason: 'no-files' }
  }

  if (
    typeof params.postMessageWithAdditionalObjects !== 'function' ||
    typeof params.commitExternalDrop !== 'function'
  ) {
    return { status: 'ignored', reason: 'preview-unsupported' }
  }

  const nonce =
    typeof params.nonce === 'string' && params.nonce.trim()
      ? params.nonce.trim()
      : createExternalDropNonce()

  const envelope: ExternalDropEnvelope = {
    type: UB_EXTERNAL_DROP_TYPE,
    nonce,
    targetId,
  }

  // (1) Synchronous single-event atomic postMessageWithAdditionalObjects({ type: 'ub-external-drop', nonce, targetId }, files)
  try {
    params.postMessageWithAdditionalObjects(envelope, files)
  } catch (error) {
    return { status: 'failed', stage: 'post', targetId, nonce, error }
  }

  // (2) Async commit_external_drop(nonce, targetId)
  try {
    const workspace = await params.commitExternalDrop(nonce, targetId)
    return { status: 'imported', workspace, targetId, nonce }
  } catch (error) {
    return { status: 'failed', stage: 'commit', targetId, nonce, error }
  }
}

export type StagingFilter = 'all' | 'app' | 'file' | 'folder'

export const ALL_FILE_EXTENSIONS = '.*' as const
export const COMMON_FILE_EXTENSIONS = ['.txt', '.pdf', '.doc', '.docs', '.docx'] as const

const EXE_NAME_RE = /\.exe$/i

export function normalizeFileExtension(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const trimmed = raw.trim().toLowerCase()
  if (!trimmed || trimmed === '.') return null
  const stripped = trimmed.replace(/^\.+/, '')
  if (!stripped || /[\s/\\:*?"<>|]/.test(stripped)) return null
  return `.${stripped}`
}

function extractNameExtension(name: string): string | null {
  const clean = name.trim()
  if (!clean) return null
  const dotIdx = clean.lastIndexOf('.')
  if (dotIdx <= 0 || dotIdx === clean.length - 1) return null
  return normalizeFileExtension(clean.slice(dotIdx))
}

/**
 * Resolves an item's effective category per frozen M2 contract:
 * - `'other'`: non-`.exe` UWP/Store apps (`targetExt: null`) -> visible in `all` ONLY.
 * - `'app'`: ONLY items whose real target is `.exe` (case-insensitive). If backend sends
 *   `category: 'app'` without a `.exe` target (legacy/anomalous UWP), safely demotes to `'other'`
 *   so it never leaks into `'app'` or `'file'`.
 * - `'folder'`: directories & `.lnk` targeting directories.
 * - `'file'`: regular files (including extensionless), `.url`, `.lnk` targeting non-`.exe` files.
 * - Fallback when `category` is absent:
 *   `kind === 'folder' ? 'folder' : (/\.exe$/i.test(targetExt || name) ? 'app' : 'file')`.
 */
export function resolveItemCategory(
  item: Pick<DesktopItem, 'kind' | 'name' | 'category' | 'targetExt'>,
): DesktopItemCategory {
  if (item.category === 'other') return 'other'
  if (item.category === 'folder') return 'folder'
  if (item.category === 'file') return 'file'
  if (item.category === 'app') {
    if (typeof item.targetExt === 'string') {
      return normalizeFileExtension(item.targetExt) === '.exe' ? 'app' : 'other'
    }
    if (item.targetExt === null) {
      return 'other'
    }
    return EXE_NAME_RE.test(item.name) ? 'app' : 'other'
  }
  if (item.kind === 'folder') return 'folder'
  const probe = typeof item.targetExt === 'string' && item.targetExt.trim()
    ? item.targetExt.trim()
    : item.name
  return EXE_NAME_RE.test(probe) ? 'app' : 'file'
}

/**
 * Strict acceptance rule for the "软件" (app) tab:
 * ONLY items whose real target extension is `.exe` (case-insensitive, including `.lnk` -> `.exe`).
 * UWP apps (`category === 'other'` or `category === 'app'` with non-`.exe` `targetExt`)
 * MUST NOT match here — they remain visible and launchable under "全部" (all).
 */
export function isExeSoftwareItem(
  item: Pick<DesktopItem, 'kind' | 'name' | 'category' | 'targetExt'>,
): boolean {
  return resolveItemCategory(item) === 'app'
}

export function isAppLikeItem(
  item: Pick<DesktopItem, 'kind' | 'name' | 'category' | 'targetExt'>,
): boolean {
  return isExeSoftwareItem(item)
}

/**
 * Strict acceptance rule for the "文件" (file) tab:
 * Regular files (including extensionless regular files), excluding folders, `.exe` apps,
 * and non-`.exe` UWP/Store apps (`'other'`).
 */
export function isRegularFileItem(
  item: Pick<DesktopItem, 'kind' | 'name' | 'category' | 'targetExt'>,
): boolean {
  return resolveItemCategory(item) === 'file'
}

export function resolveItemExtension(
  item: Pick<DesktopItem, 'kind' | 'name' | 'category' | 'targetExt'>,
): string | null {
  if (!isRegularFileItem(item)) return null
  if (item.targetExt === null) return null
  if (typeof item.targetExt === 'string') {
    return normalizeFileExtension(item.targetExt)
  }
  return extractNameExtension(item.name)
}

export function matchesFileExtension(
  itemExt: string | null,
  query: string | null | undefined,
  options?: { exact?: boolean },
): boolean {
  const raw = typeof query === 'string' ? query.trim().toLowerCase() : ''
  if (!raw || raw === ALL_FILE_EXTENSIONS || raw === '*') {
    return true
  }
  const cleanQuery = raw.replace(/^\.+/, '')
  if (!cleanQuery) return true
  if (!itemExt) return false
  const cleanExt = itemExt.replace(/^\.+/, '').toLowerCase()
  if (options?.exact) {
    return cleanExt === cleanQuery
  }
  return cleanExt === cleanQuery || cleanExt.startsWith(cleanQuery)
}

export type FileExtensionOption = {
  ext: string
  label: string
  count: number
  isAll?: boolean
}

export function collectFileExtensionOptions(
  items: readonly DesktopItem[],
): FileExtensionOption[] {
  const unassignedFiles = items.filter(
    item => item.targetId === null && isRegularFileItem(item),
  )
  const counts = new Map<string, number>()
  for (const item of unassignedFiles) {
    const ext = resolveItemExtension(item)
    if (ext) {
      counts.set(ext, (counts.get(ext) ?? 0) + 1)
    }
  }

  const ordered: FileExtensionOption[] = [
    {
      ext: ALL_FILE_EXTENSIONS,
      label: '.* 全文件',
      count: unassignedFiles.length,
      isAll: true,
    },
  ]

  const seen = new Set<string>([ALL_FILE_EXTENSIONS])
  for (const common of COMMON_FILE_EXTENSIONS) {
    seen.add(common)
    ordered.push({
      ext: common,
      label: common,
      count: counts.get(common) ?? 0,
    })
  }

  const dynamicExts = [...counts.keys()]
    .filter(ext => !seen.has(ext))
    .sort((a, b) => a.localeCompare(b))
  for (const ext of dynamicExts) {
    ordered.push({
      ext,
      label: ext,
      count: counts.get(ext) ?? 0,
    })
  }

  return ordered
}

export function filterStagingItems(
  items: readonly DesktopItem[],
  filter: StagingFilter,
  extensionQuery?: string,
  options?: { exactExtension?: boolean },
): DesktopItem[] {
  const unassigned = items.filter(item => item.targetId === null)
  if (filter === 'all') return unassigned
  if (filter === 'app') {
    return unassigned.filter(item => isExeSoftwareItem(item))
  }
  if (filter === 'folder') {
    return unassigned.filter(item => resolveItemCategory(item) === 'folder')
  }
  return unassigned.filter(item => {
    if (!isRegularFileItem(item)) return false
    return matchesFileExtension(resolveItemExtension(item), extensionQuery, {
      exact: options?.exactExtension,
    })
  })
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
    } else if (DOC_RE.test(item.name) || resolveItemCategory(item) === 'folder') {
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
