import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { create } from 'zustand'
import {
  ArrowUpRight,
  File,
  Folder,
  Globe,
  Link2,
  Loader2,
  Orbit as OrbitIcon,
  Pause,
  Pin,
  Play,
  Plus,
  Rocket,
  Settings,
  Sparkles,
  Undo2,
} from 'lucide-react'
import {
  createSettingsController,
  isSameAppearance,
  resolveAppearance,
  type SettingsControllerState,
} from './appearance'
import {
  createAutoRulesController,
  formatApplyAutoClassifyToast,
  type AutoRulesControllerState,
} from './autoRules'
import { AutoRulesModal } from './AutoRulesModal'
import {
  createConfigBackupController,
  formatSectionLabelList,
  type ConfigBackupControllerState,
} from './configBackup'
import {
  clearBatchSelection,
  decodeBatchDragPayload,
  EMPTY_BATCH_SELECTION,
  executeBatchAssign,
  formatBatchAssignToast,
  handleItemSelectionClick,
  INTERNAL_DRAG_BATCH_MIME,
  reconcileSelection,
  reconcileSelectionAgainstWorkspace,
  selectAllInScope,
  type BatchSelectionState,
  type SelectionClickModifiers,
} from './batchSelection'
import { BridgeModal, type BridgeModalMode } from './BridgeModal'
import {
  decodeSatelliteTheme,
  encodeSatelliteTheme,
  getPlanetVisualType,
  getSatPalette,
  type PlanetVisualTypeId,
  type SatColorId,
  type SatEmblemTypeId,
} from './bridgeTheme'
import {
  ALL_FILE_EXTENSIONS,
  cancelOrEndDrag,
  enterDragTarget,
  executeDropClassify,
  executeExternalDrop,
  INITIAL_DRAG_STATE,
  INTERNAL_DRAG_MIME,
  isAnyDragActive,
  isExternalFileTransfer,
  isInternalItemTransfer,
  isOrbitMotionActive,
  leaveDragTarget,
  planAutoOrganize,
  popRollbackBatch,
  pushRollbackBatch,
  resolveCompatibleDropEffect,
  startDragItem,
  startExternalDrag,
  type DragClassifyState,
  type ExternalDropEnvelope,
  type RollbackBatch,
  type StagingFilter,
} from './dragClassify'
import { connectHost } from './host'
import {
  bindHotkeyShowListener,
  isSameHotkeyDraft,
  resolveEscapeAction,
} from './hotkey'
import {
  ItemContextMenu,
  ItemMetaModal,
  MissingCleanupModal,
  type ContextMenuRequest,
} from './ItemContextMenu'
import {
  buildItemTooltip,
  createItemMetaController,
  getMissingExternalItems,
  resolveItemDisplayName,
  type ItemContextActionId,
  type ItemMetaControllerState,
} from './itemMeta'
import { LaunchConfirmModal, LaunchProfileModal } from './LaunchModals'
import {
  createLaunchProfilesController,
  formatLaunchGroupSummary,
  resolveTargetLaunchPlan,
  type LaunchProfilesControllerState,
} from './launchProfiles'
import * as mock from './mock'
import type {
  AppearanceSettings,
  ApplyAutoClassifyPayload,
  ApplyAutoClassifyResult,
  AssignItemsBatchPayload,
  AssignItemsBatchResult,
  AutoClassifyRule,
  AutoClassifySuggestion,
  AutoRulesConfig,
  CleanupMissingItemsPayload,
  CleanupMissingItemsResult,
  ClearUsageStatsPayload,
  CopyItemPathResult,
  DesktopItem,
  ExportConfigPayload,
  ExportConfigResult,
  HotkeySettingsPayload,
  HotkeySettingsState,
  ImportConfigPayload,
  ImportConfigResult,
  ItemMetaState,
  LaunchGroupResult,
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
  UsageStatsState,
  Workspace,
} from './native/types'
import type { MotionPhase } from './motionScheduler'
import { OrbitDrawer } from './OrbitDrawer'
import { OrbitStage, type OpenDrawerTarget } from './OrbitStage'
import { createSession } from './session'
import { SettingsPanel } from './SettingsPanel'
import { StagingBay } from './StagingBay'
import { TelemetrySearchBar } from './TelemetrySearchBar'
import { UsageClearModal } from './UsageClearModal'
import {
  countTrackedUsageItems,
  createUsageStatsController,
  hasAnyUsageStats,
  sortItemsByUsage,
  type UsageStatsControllerState,
} from './usageStats'
import {
  getMainStars,
  getSatellitesForMain,
  resolveActiveMainId,
  resolveMainIdForTarget,
  resolveTargetRole,
  sortItems,
} from './workspaceModel'
import './style.css'

type Adapter = {
  getWorkspace(): Promise<Workspace>
  assignItem(id: string, target: string | null): Promise<Workspace>
  assignItemsBatch?(payload: AssignItemsBatchPayload): Promise<AssignItemsBatchResult>
  launchItem(id: string): Promise<unknown>
  createTarget?(name: string, role: TargetRole, parentId?: string | null): Promise<Workspace>
  updateTarget?(targetId: string, patch: TargetPatch): Promise<Workspace>
  deleteTarget?(targetId: string, reassignToTargetId: string | null): Promise<Workspace>
  reorderTargets?(orderedIds: string[]): Promise<Workspace>
  setPinned?(kind: PinKind, id: string, pinned: boolean): Promise<Workspace>
  pickExternalItems?(targetId: string | null, mode?: PickMode): Promise<Workspace>
  removeExternalItem?(itemId: string): Promise<Workspace>
  commitExternalDrop?(nonce: string, targetId: string): Promise<Workspace>
  getSettings?(): Promise<SettingsSnapshot>
  setAutostart?(enabled: boolean): Promise<SettingsSnapshot>
  saveAppearance?(appearance: AppearanceSettings): Promise<SettingsSnapshot>
  resetAppearance?(): Promise<SettingsSnapshot>
  getHotkeySettings?(): Promise<HotkeySettingsState>
  setHotkeySettings?(payload: HotkeySettingsPayload): Promise<HotkeySettingsState>
  hideToTray?(): Promise<unknown>
  getLaunchProfiles?(): Promise<LaunchProfilesState>
  setLaunchProfile?(payload: SetLaunchProfilePayload): Promise<SetLaunchProfileResult>
  launchTargetGroup?(payload: LaunchTargetGroupPayload): Promise<LaunchGroupResult>
  getItemMeta?(): Promise<ItemMetaState>
  setItemMeta?(payload: SetItemMetaPayload): Promise<SetItemMetaResult>
  revealItemInExplorer?(itemId: string): Promise<RevealItemInExplorerResult>
  openItemAsAdmin?(itemId: string): Promise<OpenItemAsAdminResult>
  copyItemPath?(itemId: string): Promise<CopyItemPathResult>
  relocateMissingItem?(payload: RelocateMissingItemPayload): Promise<RelocateMissingItemResult>
  cleanupMissingItems?(payload?: CleanupMissingItemsPayload): Promise<CleanupMissingItemsResult>
  getUsageStats?(): Promise<UsageStatsState>
  setSortMode?(payload: SetSortModePayload): Promise<UsageStatsState>
  clearUsageStats?(payload?: ClearUsageStatsPayload): Promise<UsageStatsState>
  getAutoRules?(): Promise<AutoRulesConfig>
  saveAutoRules?(payload: SaveAutoRulesPayload): Promise<AutoRulesConfig>
  previewAutoClassify?(payload?: PreviewAutoClassifyPayload): Promise<PreviewAutoClassifyResult>
  applyAutoClassify?(payload?: ApplyAutoClassifyPayload): Promise<ApplyAutoClassifyResult>
  exportConfig?(payload?: ExportConfigPayload): Promise<ExportConfigResult>
  pickImportConfig?(payload?: PickImportConfigPayload): Promise<PickImportConfigResult>
  importConfig?(payload: ImportConfigPayload): Promise<ImportConfigResult>
  onDesktopChanged(callback: () => void): Promise<() => void>
  onWindowVisibilityChanged(callback: (visible: boolean) => void): Promise<() => void>
}

const adapters = import.meta.glob<Adapter>('./native/index.ts', { eager: true })

type ToastMessage = {
  id: number
  text: string
  tone: 'info' | 'error'
}

type State = {
  data?: Workspace
  activeMainId: string | null
  openDrawerTarget: OpenDrawerTarget
  desktopFilter: StagingFilter
  fileExtQuery: string
  fileExtExact: boolean
  searchQuery: string
  searchOpenSignal: number
  userMotionEnabled: boolean
  windowVisible: boolean
  drag: DragClassifyState
  batchSelection: BatchSelectionState
  stagingMultiSelectMode: boolean
  drawerMultiSelectMode: boolean
  busyBatchAssign: boolean
  modalMode: BridgeModalMode
  settings: SettingsControllerState
  configBackup: ConfigBackupControllerState
  launchProfiles: LaunchProfilesControllerState
  launchConfigTargetId: string | null
  launchConfirmTargetId: string | null
  launchConfigError: string | null
  itemMeta: ItemMetaControllerState
  usageStats: UsageStatsControllerState
  usageClearConfirmOpen: boolean
  autoRules: AutoRulesControllerState
  autoRulesModalOpen: boolean
  contextMenu: ContextMenuRequest | null
  itemMetaEditId: string | null
  itemMetaError: string | null
  missingCleanupIds: string[] | null
  rollbackStack: RollbackBatch[]
  shockwaveTick: number
  toast: ToastMessage | null
  error?: string
}

const root = createRoot(document.getElementById('root')!)
root.render(
  <div className="boot-screen" role="status">
    正在等待桌面连接…
  </div>,
)
let disconnect: (() => void) | undefined

const unsubscribe = connectHost(window, demo => {
  disconnect?.()
  if (demo) {
    disconnect = mount(mock, true)
    return
  }
  root.render(
    <div className="boot-screen" role="status">
      正在连接桌面…
    </div>,
  )
  try {
    const api = adapters['./native/index.ts']
    disconnect = mount(api, false)
  } catch {
    root.render(
      <div className="boot-screen" role="alert">
        桌面适配层未就绪，请检查应用构建。
      </div>,
    )
  }
})

import.meta.hot?.dispose(() => {
  unsubscribe()
  disconnect?.()
  root.unmount()
})

function formatError(reason: unknown): string {
  if (reason && typeof reason === 'object') {
    const code = 'code' in reason ? String((reason as { code?: unknown }).code) : ''
    if (code === 'NOT_READY') return '桌面尚未就绪，请稍后重试'
    if (code === 'INVALID_ARGUMENT') return '拖入或操作参数无效，已保留原状态'
    if (code === 'DUPLICATE_ITEM') return '所选外部项目已存在，未重复添加'
    if (code === 'UNSUPPORTED_FILE') {
      return '拖入项目不受支持或当前批次已失效/处于安全隔离期，请稍后重新拖入（仅限本地常规文件/文件夹，原件未变动）'
    }
    if (code === 'TARGET_PROTECTED') return '至少需要保留一个主星球，无法删除'
    if (code === 'TARGET_LIMIT_EXCEEDED') return '星球数量已达上限（64 个）'
    if (code === 'ITEM_NOT_FOUND' || code === 'NOT_FOUND') return '项目已变更或失效，请刷新后重试'
    if (code === 'UNSUPPORTED') return '当前条目类型不支持此操作'
    if (code === 'TARGET_NOT_FOUND') return '目标星球或卫星不存在，请刷新'
    if (code === 'IO_ERROR') return '归类数据持久化失败，已保留原状态'
    if (code === 'ACCESS_DENIED') return '权限不足，操作未能完成'
    if (code === 'BUSY') {
      if ('message' in reason && typeof (reason as { message?: unknown }).message === 'string') {
        return (reason as { message: string }).message
      }
      return '已有批量启动任务正在执行，请稍候再试'
    }
    if ('message' in reason && typeof (reason as { message?: unknown }).message === 'string') {
      return (reason as { message: string }).message
    }
  }
  return '操作失败，请重试'
}

function mount(api: Adapter, demo: boolean) {
  let toastSeq = 0
  let toastTimer: ReturnType<typeof setTimeout> | undefined
  let coldStartRetryTimer: ReturnType<typeof setTimeout> | undefined
  let coldStartRetries = 0
  const COLD_START_RETRY_DELAYS = [200, 400, 600, 800, 1000, 1500]
  // B4: Record draggingItemId synchronously in ref during onDragStart, and defer React visual state
  // to requestAnimationFrame so synchronous re-render never aborts WebView2/Edge native drag initiation.
  let draggingItemIdRef: string | null = null
  let draggingItemIdsRef: string[] = []
  let dragStartRafId: number | null = null

  function clearDragState() {
    draggingItemIdRef = null
    draggingItemIdsRef = []
    if (dragStartRafId !== null) {
      cancelAnimationFrame(dragStartRafId)
      dragStartRafId = null
    }
    set({ drag: cancelOrEndDrag() })
  }

  function beginInternalDrag(itemId: string, batchItemIds?: readonly string[]) {
    const cleaned = itemId.trim()
    if (!cleaned) return
    if (useStore.getState().contextMenu) {
      set({ contextMenu: null })
    }
    const nextIds: string[] = []
    const seen = new Set<string>()
    if (batchItemIds && batchItemIds.length > 0) {
      for (const raw of batchItemIds) {
        const id = typeof raw === 'string' ? raw.trim() : ''
        if (id && !seen.has(id)) {
          seen.add(id)
          nextIds.push(id)
        }
      }
    }
    if (!seen.has(cleaned)) {
      nextIds.unshift(cleaned)
    }
    draggingItemIdRef = cleaned
    draggingItemIdsRef = nextIds
    if (dragStartRafId !== null) {
      cancelAnimationFrame(dragStartRafId)
    }
    dragStartRafId = requestAnimationFrame(() => {
      dragStartRafId = null
      if (draggingItemIdRef === cleaned) {
        set({ drag: startDragItem(cleaned, nextIds) })
      }
    })
  }

  const settingsController = createSettingsController(api, nextSettings => {
    set({ settings: nextSettings })
  })

  const configBackupController = createConfigBackupController(api, nextConfigBackup => {
    set({ configBackup: nextConfigBackup })
  })

  const launchController = createLaunchProfilesController(api, nextLaunchProfiles => {
    set({ launchProfiles: nextLaunchProfiles })
  })

  const itemMetaController = createItemMetaController(api, nextItemMeta => {
    set({ itemMeta: nextItemMeta })
  })

  const usageStatsController = createUsageStatsController(api, nextUsageStats => {
    set({ usageStats: nextUsageStats })
  })

  const autoRulesController = createAutoRulesController(api, nextAutoRules => {
    set({ autoRules: nextAutoRules })
  })

  const useStore = create<State>(() => ({
    activeMainId: null,
    openDrawerTarget: null,
    desktopFilter: 'all',
    fileExtQuery: ALL_FILE_EXTENSIONS,
    fileExtExact: false,
    searchQuery: '',
    searchOpenSignal: 0,
    userMotionEnabled: true,
    windowVisible: demo,
    drag: INITIAL_DRAG_STATE,
    batchSelection: EMPTY_BATCH_SELECTION,
    stagingMultiSelectMode: false,
    drawerMultiSelectMode: false,
    busyBatchAssign: false,
    modalMode: null,
    settings: settingsController.getState(),
    configBackup: configBackupController.getState(),
    launchProfiles: launchController.getState(),
    launchConfigTargetId: null,
    launchConfirmTargetId: null,
    launchConfigError: null,
    itemMeta: itemMetaController.getState(),
    usageStats: usageStatsController.getState(),
    usageClearConfirmOpen: false,
    autoRules: autoRulesController.getState(),
    autoRulesModalOpen: false,
    contextMenu: null,
    itemMetaEditId: null,
    itemMetaError: null,
    missingCleanupIds: null,
    rollbackStack: [],
    shockwaveTick: 0,
    toast: null,
  }))
  const set = useStore.setState

  function clearToastTimer() {
    if (toastTimer) {
      clearTimeout(toastTimer)
      toastTimer = undefined
    }
  }

  function showToast(text: string, tone: 'info' | 'error' = 'info') {
    const id = ++toastSeq
    set({ toast: { id, text, tone } })
    clearToastTimer()
    toastTimer = setTimeout(() => {
      toastTimer = undefined
      if (useStore.getState().toast?.id === id) {
        set({ toast: null })
      }
    }, tone === 'error' ? 3600 : 2400)
  }

  function triggerShockwave() {
    set(s => ({ shockwaveTick: s.shockwaveTick + 1 }))
  }

  function fail(reason: unknown) {
    const code =
      reason && typeof reason === 'object' && 'code' in reason
        ? String((reason as { code?: unknown }).code)
        : ''
    // Cold-start transient readiness guard: if initial workspace has not loaded yet and host
    // transiently reports NOT_READY / PYWEBVIEW_UNAVAILABLE, auto-retry with bounded backoff
    // so users never need to manually refresh.
    if (
      !useStore.getState().data &&
      (code === 'NOT_READY' || code === 'PYWEBVIEW_UNAVAILABLE') &&
      coldStartRetries < COLD_START_RETRY_DELAYS.length
    ) {
      const delay = COLD_START_RETRY_DELAYS[coldStartRetries++]
      if (coldStartRetryTimer) clearTimeout(coldStartRetryTimer)
      coldStartRetryTimer = setTimeout(() => {
        coldStartRetryTimer = undefined
        if (!useStore.getState().data) {
          void session.start()
        }
      }, delay)
      return
    }
    const msg = formatError(reason)
    set({ error: msg })
    showToast(msg, 'error')
  }

  const session = createSession<Workspace>(
    api,
    api.getWorkspace,
    data => {
      coldStartRetries = 0
      if (coldStartRetryTimer) {
        clearTimeout(coldStartRetryTimer)
        coldStartRetryTimer = undefined
      }
      const state = useStore.getState()
      const nextMainId = resolveActiveMainId(data.targets, state.activeMainId)
      const drawerStillValid =
        state.openDrawerTarget !== null &&
        data.targets.some(t => t.id === state.openDrawerTarget?.id)
      const launchConfigStillValid =
        state.launchConfigTargetId !== null &&
        data.targets.some(t => t.id === state.launchConfigTargetId)
      const launchConfirmStillValid =
        state.launchConfirmTargetId !== null &&
        data.targets.some(t => t.id === state.launchConfirmTargetId)
      const itemMetaEditStillValid =
        state.itemMetaEditId !== null &&
        data.items.some(i => i.id === state.itemMetaEditId)
      let nextContextMenu: ContextMenuRequest | null = null
      const currentMenu = state.contextMenu
      if (currentMenu?.kind === 'item') {
        const refreshedItem = data.items.find(i => i.id === currentMenu.item.id)
        if (refreshedItem) {
          nextContextMenu = { ...currentMenu, item: refreshedItem }
        }
      } else if (currentMenu?.kind === 'target') {
        const refreshedTarget = data.targets.find(t => t.id === currentMenu.target.id)
        if (refreshedTarget) {
          nextContextMenu = { ...currentMenu, target: refreshedTarget }
        }
      }
      let nextCleanupIds: string[] | null = null
      if (state.missingCleanupIds && state.missingCleanupIds.length > 0) {
        const validMissingIds = new Set(getMissingExternalItems(data.items).map(i => i.id))
        const filteredIds = state.missingCleanupIds.filter(id => validMissingIds.has(id))
        nextCleanupIds = filteredIds.length > 0 ? filteredIds : null
      }
      const nextOpenDrawerTarget = drawerStillValid ? state.openDrawerTarget : null
      const nextBatchSelection = reconcileSelectionAgainstWorkspace(
        state.batchSelection,
        data.items,
        nextOpenDrawerTarget?.id ?? null,
      )
      set({
        data,
        error: undefined,
        activeMainId: nextMainId,
        openDrawerTarget: nextOpenDrawerTarget,
        batchSelection: nextBatchSelection,
        drawerMultiSelectMode: nextOpenDrawerTarget ? state.drawerMultiSelectMode : false,
        launchConfigTargetId: launchConfigStillValid ? state.launchConfigTargetId : null,
        launchConfirmTargetId: launchConfirmStillValid ? state.launchConfirmTargetId : null,
        contextMenu: nextContextMenu,
        itemMetaEditId: itemMetaEditStillValid ? state.itemMetaEditId : null,
        itemMetaError: itemMetaEditStillValid ? state.itemMetaError : null,
        missingCleanupIds: nextCleanupIds,
      })
      if (
        (!settingsController.getState().loaded && api.getSettings) ||
        (api.getHotkeySettings &&
          !settingsController.getState().hotkeyLoaded &&
          settingsController.getState().hotkeySupported)
      ) {
        void settingsController.load(true)
      }
      if (
        api.getLaunchProfiles &&
        !launchController.getState().loaded &&
        launchController.getState().supported
      ) {
        void launchController.load(true)
      }
      if (
        api.getItemMeta &&
        !itemMetaController.getState().loaded &&
        itemMetaController.getState().supported
      ) {
        void itemMetaController.load(true)
      }
      if (
        api.getUsageStats &&
        !usageStatsController.getState().loaded &&
        usageStatsController.getState().supported
      ) {
        void usageStatsController.load(true)
      }
      if (api.getAutoRules && !autoRulesController.getState().loaded) {
        void autoRulesController.load(true).then(() => {
          void autoRulesController.refreshPreview(useStore.getState().data)
        })
      } else {
        void autoRulesController.refreshPreview(data)
      }
    },
    visible => {
      if (!visible) {
        clearToastTimer()
        if (useStore.getState().toast !== null || useStore.getState().contextMenu !== null) {
          set({ windowVisible: false, toast: null, contextMenu: null })
          return
        }
      }
      set({ windowVisible: visible })
    },
    fail,
  )

  function runMutation(op: () => Promise<Workspace>, successToast?: string, fireShockwave = false) {
    set({ error: undefined })
    return session.update(async () => {
      const next = await op()
      if (fireShockwave) triggerShockwave()
      if (successToast) showToast(successToast, 'info')
      return next
    })
  }

  function assign(itemId: string, targetId: string | null, customToast?: string, fireShockwave = false) {
    const state = useStore.getState()
    const item = state.data?.items.find(i => i.id === itemId)
    const target = targetId ? state.data?.targets.find(t => t.id === targetId) : null
    const defaultMsg =
      customToast ??
      (targetId === null
        ? `已将「${item?.name ?? '项目'}」移回桌面待整理区`
        : target && resolveTargetRole(target) === 'main'
          ? `已将「${item?.name ?? '项目'}」归入主星球`
          : `已将「${item?.name ?? '项目'}」归入卫星「${target?.name ?? ''}」`)
    void runMutation(
      () => api.assignItem(itemId, targetId),
      defaultMsg,
      fireShockwave || Boolean(target && resolveTargetRole(target) === 'main'),
    )
  }

  function executeBatchAssignAction(
    itemIds: readonly string[],
    targetId: string | null,
    options?: { fireShockwave?: boolean },
  ) {
    const state = useStore.getState()
    const currentWorkspace = state.data
    if (!currentWorkspace || itemIds.length === 0) return

    const target = targetId ? currentWorkspace.targets.find(t => t.id === targetId) : null
    const targetName = target?.name ?? null
    const shouldFireShockwave = Boolean(
      options?.fireShockwave || (target && resolveTargetRole(target) === 'main'),
    )

    set({ error: undefined, busyBatchAssign: true })
    void session
      .update(async () => {
        const latestWorkspace = useStore.getState().data ?? currentWorkspace
        const outcome = await executeBatchAssign({
          itemIds,
          targetId,
          workspace: latestWorkspace,
          assignItemsBatch: api.assignItemsBatch,
        })
        if (!outcome.ok) {
          throw outcome.error ?? Object.assign(new Error(outcome.message), { code: outcome.code })
        }
        set({
          batchSelection: clearBatchSelection(),
          stagingMultiSelectMode: false,
          drawerMultiSelectMode: false,
        })
        if (shouldFireShockwave && outcome.result.updated_count > 0) {
          triggerShockwave()
        }
        const feedback = formatBatchAssignToast(outcome.result, targetName)
        showToast(feedback.text, feedback.tone)
        return outcome.result.snapshot
      })
      .finally(() => {
        set({ busyBatchAssign: false })
      })
  }

  function resolveEffectiveDragBatchIds(
    transferredId: string | null,
    transferredBatchIds?: readonly string[],
  ): { singleId: string | null; batchIds: string[] } {
    const state = useStore.getState()
    const fromTransfer =
      transferredBatchIds && transferredBatchIds.length > 0 ? [...transferredBatchIds] : []
    const fromRef = draggingItemIdsRef.length > 0 ? [...draggingItemIdsRef] : []
    const fromState = state.drag.draggingItemIds.length > 0 ? [...state.drag.draggingItemIds] : []
    const batchIds =
      fromTransfer.length > 1
        ? fromTransfer
        : fromRef.length > 1
          ? fromRef
          : fromState.length > 1
            ? fromState
            : []
    const singleId = transferredId || draggingItemIdRef || state.drag.draggingItemId
    return { singleId, batchIds }
  }

  function handleDropOnTarget(
    targetId: string,
    kind: 'main' | 'satellite',
    transferredId: string | null,
    transferredBatchIds?: readonly string[],
  ) {
    const state = useStore.getState()
    const { singleId, batchIds } = resolveEffectiveDragBatchIds(
      transferredId,
      transferredBatchIds,
    )
    // Always clear drag & highlight immediately so motion resumes & no stale highlight remains
    clearDragState()
    if (batchIds.length > 1) {
      executeBatchAssignAction(batchIds, targetId, { fireShockwave: kind === 'main' })
      return
    }
    const itemId = singleId
    if (!itemId) return

    const item = state.data?.items.find(i => i.id === itemId)
    const target = state.data?.targets.find(t => t.id === targetId)
    const targetName = target?.name ?? (kind === 'main' ? '主星球' : '卫星')

    void session.update(async () => {
      const outcome = await executeDropClassify({
        itemId,
        targetId,
        assignItem: api.assignItem,
      })
      if (outcome.status === 'ignored') {
        const current = useStore.getState().data
        if (current) return current
        return api.getWorkspace()
      }
      if (outcome.status === 'failed') {
        throw outcome.error
      }
      if (kind === 'main') triggerShockwave()
      showToast(
        kind === 'main'
          ? `已将「${item?.name ?? '项目'}」归入主星球`
          : `已将「${item?.name ?? '项目'}」归入卫星「${targetName}」`,
        'info',
      )
      return outcome.workspace
    })
  }

  function handleDropToStaging(
    transferredId: string | null,
    transferredBatchIds?: readonly string[],
  ) {
    const state = useStore.getState()
    const { singleId, batchIds } = resolveEffectiveDragBatchIds(
      transferredId,
      transferredBatchIds,
    )
    clearDragState()
    if (batchIds.length > 1) {
      const byId = new Map((state.data?.items ?? []).map(i => [i.id, i]))
      const assignedIds = batchIds.filter(id => {
        const found = byId.get(id)
        return Boolean(found && found.targetId !== null)
      })
      if (assignedIds.length === 0) return
      executeBatchAssignAction(assignedIds, null)
      return
    }
    const itemId = singleId
    if (!itemId) return
    const item = state.data?.items.find(i => i.id === itemId)
    // Only unbind when actively dragged from an assigned planet/satellite into StagingBay
    if (!item || item.targetId === null) return
    assign(itemId, null)
  }

  function handleExternalDropOnTarget(
    targetId: string,
    kind: 'main' | 'satellite',
    files: File[],
  ) {
    const state = useStore.getState()
    // Immediately clear drag & highlight so orbits resume and no stale highlight remains
    clearDragState()

    if (!files || files.length === 0) {
      showToast('未检测到可拖入的文件或文件夹（原件未变动）', 'info')
      return
    }

    const webview = (
      window as Window & {
        chrome?: {
          webview?: {
            postMessageWithAdditionalObjects?: (
              message: ExternalDropEnvelope,
              objs: unknown[],
            ) => void
          }
        }
      }
    ).chrome?.webview
    const postFiles =
      typeof webview?.postMessageWithAdditionalObjects === 'function'
        ? webview.postMessageWithAdditionalObjects.bind(webview)
        : null

    if (!postFiles || !api.commitExternalDrop) {
      showToast('预览模式不支持系统文件原生拖入，请在客户端实机体验', 'info')
      return
    }

    const target = state.data?.targets.find(t => t.id === targetId)
    const targetName = target?.name ?? (kind === 'main' ? '主星球' : '卫星')

    // Single-event atomic external drop protocol (`ub-external-drop`):
    // (1) Sync postMessageWithAdditionalObjects({ type: 'ub-external-drop', nonce, targetId }, objs)
    // -> (2) Serialized commit_external_drop(nonce, targetId) via session.update.
    // Any sync failure in (1) aborts cleanly without invoking (2) or mutating state.
    void executeExternalDrop({
      targetId,
      targetKind: kind,
      files,
      postMessageWithAdditionalObjects: postFiles,
      commitExternalDrop: (nonce, tid) =>
        new Promise<Workspace>((resolve, reject) => {
          void session.update(async () => {
            try {
              const next = await api.commitExternalDrop!(nonce, tid)
              resolve(next)
              return next
            } catch (err) {
              reject(err)
              throw err
            }
          })
        }),
    }).then(outcome => {
      if (outcome.status === 'imported') {
        if (kind === 'main') triggerShockwave()
        showToast(
          kind === 'main'
            ? `已创建应用内快捷方式并归入主星球「${targetName}」（原件未移动）`
            : `已创建应用内快捷方式并归入卫星「${targetName}」（原件未移动）`,
          'info',
        )
        return
      }
      if (outcome.status === 'failed') {
        // When post failed, session.update was never called; surface error directly.
        if (outcome.stage !== 'commit') {
          fail(outcome.error)
        }
        return
      }
      if (outcome.reason === 'preview-unsupported') {
        showToast('预览模式不支持系统文件原生拖入，请在客户端实机体验', 'info')
      } else {
        showToast('仅拖到主星球或卫星上才会创建引用，已取消本次拖入（原件未变动）', 'info')
      }
    })
  }

  function launch(item: DesktopItem) {
    const label = resolveItemDisplayName(item, useStore.getState().itemMeta.items)
    if (item.missing) {
      showToast(
        item.source === 'external'
          ? `外部引用失联：${label}，可右键重新定位新路径或清理无效项`
          : `快捷方式目标已失联：${label}，请检查桌面原快捷方式目标`,
        'error',
      )
      return
    }
    api
      .launchItem(item.id)
      .then(() => {
        void usageStatsController.recordLaunch(item.id)
        triggerShockwave()
        showToast(demo ? `正在极速启动：${label}` : `已请求启动：${label}`, 'info')
      })
      .catch(fail)
  }

  function handleChangeSortMode(nextMode: UsageSortMode) {
    void usageStatsController.setSortMode(nextMode).then(outcome => {
      if (!outcome.ok) {
        showToast(outcome.message, 'error')
      }
    })
  }

  function handleConfirmClearUsage() {
    void usageStatsController.clearStats().then(outcome => {
      if (outcome.ok) {
        set({ usageClearConfirmOpen: false })
        showToast(
          demo
            ? '已清空预览模式下的使用统计记录'
            : '已清空本地使用频次与最近打开记录',
          'info',
        )
      } else {
        showToast(outcome.message, 'error')
      }
    })
  }

  async function handleSaveAutoRules(payload: SaveAutoRulesPayload): Promise<boolean> {
    const outcome = await autoRulesController.saveConfig(payload)
    if (!outcome.ok) {
      showToast(outcome.message, 'error')
      return false
    }
    await autoRulesController.refreshPreview(useStore.getState().data)
    showToast(
      demo
        ? `已在预览中保存 ${outcome.config.rules.length} 条自动归类规则`
        : `已保存 ${outcome.config.rules.length} 条自动归类规则`,
      'info',
    )
    return true
  }

  async function handleApplyAutoClassify(
    payload?: ApplyAutoClassifyPayload,
  ): Promise<boolean> {
    const currentWorkspace = useStore.getState().data
    if (!currentWorkspace) return false
    const outcome = await autoRulesController.applySuggestions(currentWorkspace, payload)
    if (!outcome.ok) {
      showToast(outcome.message, 'error')
      return false
    }
    await applyWorkspaceSnapshotOrRefresh(outcome.result.snapshot)
    if (outcome.result.appliedCount > 0) {
      triggerShockwave()
    }
    const feedback = formatApplyAutoClassifyToast(outcome.result)
    showToast(feedback.text, feedback.tone)
    return true
  }

  async function handleApplyAutoRulesFromModal(options: {
    draftAutoApplyOnNew: boolean
    draftRules: readonly AutoClassifyRule[]
    isDirty: boolean
    itemIds?: string[]
    ruleId?: string
  }): Promise<boolean> {
    if (options.isDirty) {
      const savedOk = await handleSaveAutoRules({
        autoApplyOnNew: options.draftAutoApplyOnNew,
        rules: [...options.draftRules],
      })
      if (!savedOk) return false
    }
    const applyPayload: ApplyAutoClassifyPayload = {}
    if (options.itemIds && options.itemIds.length > 0) {
      applyPayload.itemIds = options.itemIds
    }
    if (options.ruleId) {
      applyPayload.ruleId = options.ruleId
    }
    return handleApplyAutoClassify(applyPayload)
  }

  function applyWorkspaceSnapshotOrRefresh(snapshot?: Workspace) {
    if (snapshot) {
      return session.update(async () => snapshot)
    }
    return session.refresh()
  }

  function handleSaveItemMeta(itemId: string, alias: string, note: string) {
    set({ itemMetaError: null })
    const item = useStore.getState().data?.items.find(i => i.id === itemId)
    void itemMetaController
      .saveMeta({ item_id: itemId, alias, note })
      .then(outcome => {
        if (outcome.ok) {
          set({ itemMetaEditId: null, itemMetaError: null })
          const finalLabel = outcome.result.alias || item?.name || '条目'
          showToast(
            outcome.result.alias || outcome.result.note
              ? `已更新「${finalLabel}」别名与备注`
              : `已恢复原名「${item?.name ?? finalLabel}」`,
            'info',
          )
        } else {
          set({ itemMetaError: outcome.message })
          showToast(outcome.message, 'error')
        }
      })
  }

  function handleClearItemMeta(itemId: string) {
    set({ itemMetaError: null })
    const item = useStore.getState().data?.items.find(i => i.id === itemId)
    void itemMetaController.clearMeta(itemId).then(outcome => {
      if (outcome.ok) {
        set({ itemMetaEditId: null, itemMetaError: null })
        showToast(`已清空别名与备注，恢复原名「${item?.name ?? ''}」`, 'info')
      } else {
        set({ itemMetaError: outcome.message })
        showToast(outcome.message, 'error')
      }
    })
  }

  function handleConfirmMissingCleanup(itemIds: string[]) {
    if (itemIds.length === 0) {
      set({ missingCleanupIds: null })
      return
    }
    void itemMetaController.cleanupMissing(itemIds).then(async outcome => {
      if (!outcome.ok) {
        showToast(outcome.feedback.text, outcome.feedback.tone)
        return
      }
      set({ missingCleanupIds: null })
      await applyWorkspaceSnapshotOrRefresh(outcome.result.snapshot)
      if (api.getUsageStats && usageStatsController.getState().supported) {
        void usageStatsController.load(true)
      }
      showToast(outcome.feedback.text, outcome.feedback.tone)
    })
  }

  function handleItemContextAction(action: ItemContextActionId, item: DesktopItem) {
    if (action === 'open') {
      launch(item)
      return
    }
    if (action === 'reveal') {
      void itemMetaController.revealInExplorer(item, { demo }).then(outcome => {
        showToast(outcome.feedback.text, outcome.feedback.tone)
      })
      return
    }
    if (action === 'run-as-admin') {
      void itemMetaController.openAsAdmin(item, { demo }).then(outcome => {
        if (outcome.ok && !outcome.cancelled) {
          void usageStatsController.recordLaunch(item.id)
          triggerShockwave()
        }
        showToast(outcome.feedback.text, outcome.feedback.tone)
      })
      return
    }
    if (action === 'copy-path') {
      void itemMetaController.copyPath(item, { demo }).then(outcome => {
        showToast(outcome.feedback.text, outcome.feedback.tone)
      })
      return
    }
    if (action === 'edit-meta') {
      set({
        contextMenu: null,
        itemMetaEditId: item.id,
        itemMetaError: null,
        modalMode: null,
      })
      return
    }
    if (action === 'relocate') {
      void itemMetaController.relocateMissing(item).then(async outcome => {
        if (!outcome.ok) {
          showToast(outcome.feedback.text, outcome.feedback.tone)
          return
        }
        if (outcome.result.cancelled) {
          return
        }
        await applyWorkspaceSnapshotOrRefresh(outcome.result.snapshot)
        if (api.getItemMeta) {
          void itemMetaController.load(true)
        }
        if (api.getUsageStats && usageStatsController.getState().supported) {
          void usageStatsController.load(true)
        }
        if (outcome.feedback) {
          showToast(outcome.feedback.text, outcome.feedback.tone)
        }
      })
      return
    }
    if (action === 'cleanup-one') {
      set({
        contextMenu: null,
        missingCleanupIds: [item.id],
      })
    }
  }

  function executeLaunchTargetGroup(target: Target) {
    void launchController.launchTarget(target.id).then(outcome => {
      if (outcome.ok) {
        const launchedIds = outcome.result.results
          .filter(entry => entry.status === 'launched')
          .map(entry => entry.id)
        if (launchedIds.length > 0) {
          void usageStatsController.recordLaunches(launchedIds)
        }
        if (outcome.result.launched > 0) {
          triggerShockwave()
        }
        const feedback = formatLaunchGroupSummary(target.name, outcome.result, { demo })
        showToast(feedback.text, feedback.tone)
      } else {
        showToast(outcome.message, 'error')
      }
    })
  }

  function requestLaunchTargetGroup(target: Target) {
    const st = useStore.getState()
    if (st.launchProfiles.busyTargetId !== null) {
      showToast('正在执行星球一键启动，请等待当前批次完成', 'error')
      return
    }
    if (!st.launchProfiles.supported) {
      showToast('当前运行环境未接入桌面桥接，暂不支持星球一键启动', 'error')
      return
    }
    const items = st.data?.items ?? []
    const plan = resolveTargetLaunchPlan(target.id, items, st.launchProfiles.profiles)
    if (!plan.canLaunch) {
      showToast(plan.disabledReason ?? '当前星球暂无可启动项', 'info')
      return
    }
    if (plan.needsConfirm) {
      set({ launchConfirmTargetId: target.id })
      return
    }
    executeLaunchTargetGroup(target)
  }

  function handleSaveLaunchProfile(targetId: string, itemIds: string[], delayMs: number) {
    set({ launchConfigError: null })
    const targetName =
      useStore.getState().data?.targets.find(t => t.id === targetId)?.name ?? '当前星球'
    void launchController
      .saveProfile({
        target_id: targetId,
        item_ids: itemIds,
        delay_ms: delayMs,
      })
      .then(outcome => {
        if (outcome.ok) {
          set({ launchConfigTargetId: null, launchConfigError: null })
          showToast(
            demo
              ? `已在预览中保存「${targetName}」启动配置（${itemIds.length} 项，间隔 ${delayMs}ms）`
              : `已保存「${targetName}」场景启动配置（${itemIds.length} 项，间隔 ${delayMs}ms）`,
            'info',
          )
        } else {
          set({ launchConfigError: outcome.message })
          showToast(outcome.message, 'error')
        }
      })
  }

  function handleResetLaunchProfile(targetId: string) {
    set({ launchConfigError: null })
    const targetName =
      useStore.getState().data?.targets.find(t => t.id === targetId)?.name ?? '当前星球'
    void launchController.resetProfile(targetId).then(outcome => {
      if (outcome.ok) {
        set({ launchConfigError: null })
        showToast(
          demo
            ? `已在预览中恢复「${targetName}」默认启动（启动全部未失联项）`
            : `已恢复「${targetName}」默认启动（启动本星全部未失联项）`,
          'info',
        )
      } else {
        set({ launchConfigError: outcome.message })
        showToast(outcome.message, 'error')
      }
    })
  }

  function createPlanet(name: string, planetType: PlanetVisualTypeId) {
    if (!api.createTarget) {
      fail(new Error('当前宿主版本暂不支持新建星球'))
      return
    }
    void runMutation(
      async () => {
        const prevIds = new Set((useStore.getState().data?.targets ?? []).map(t => t.id))
        let next = await api.createTarget!(name, 'main', null)
        const created = next.targets.find(t => !prevIds.has(t.id))
        if (created) {
          if (api.updateTarget) {
            next = await api.updateTarget(created.id, { planetTheme: planetType })
          }
          set({ activeMainId: created.id, openDrawerTarget: null })
        }
        return next
      },
      `已创建星球「${name.trim()}」`,
      true,
    )
  }

  function createSatellite(
    name: string,
    orbitIndex: number,
    satType: SatEmblemTypeId,
    color: SatColorId,
  ) {
    if (!api.createTarget) {
      fail(new Error('当前宿主版本暂不支持添加卫星'))
      return
    }
    const parentId = useStore.getState().activeMainId
    void runMutation(
      async () => {
        const prevIds = new Set((useStore.getState().data?.targets ?? []).map(t => t.id))
        let next = await api.createTarget!(name, 'satellite', parentId)
        const created = next.targets.find(t => !prevIds.has(t.id))
        if (created) {
          if (api.updateTarget) {
            next = await api.updateTarget(created.id, {
              orbitIndex,
              planetTheme: encodeSatelliteTheme(satType, color),
            })
          }
          set({ openDrawerTarget: { type: 'sat', id: created.id } })
        }
        return next
      },
      `已部署卫星「${name.trim()}」`,
    )
  }

  function updateTarget(targetId: string, patch: TargetPatch) {
    if (!api.updateTarget) {
      fail(new Error('当前宿主版本暂不支持修改星球配置'))
      return
    }
    void runMutation(() => api.updateTarget!(targetId, patch), '已保存星轨与外观配置', true)
  }

  function deleteTarget(targetId: string, reassignToTargetId: string | null) {
    if (!api.deleteTarget) {
      fail(new Error('当前宿主版本暂不支持删除星球'))
      return
    }
    void runMutation(
      () => api.deleteTarget!(targetId, reassignToTargetId),
      '已删除轨道并迁移关联项目',
    )
  }

  function reorderTargets(orderedIds: string[]) {
    if (!api.reorderTargets) {
      fail(new Error('当前宿主版本暂不支持排序'))
      return
    }
    void runMutation(() => api.reorderTargets!(orderedIds), '已更新星系排序')
  }

  function togglePin(kind: PinKind, id: string, nextPinned: boolean, label?: string) {
    if (!api.setPinned) {
      fail(new Error('当前宿主版本暂不支持置顶'))
      return
    }
    const msg =
      kind === 'item'
        ? nextPinned
          ? `已置顶「${label ?? '项目'}」至底部指挥坞`
          : `已取消置顶「${label ?? '项目'}」`
        : nextPinned
          ? `已置顶「${label ?? '星球'}」`
          : `已取消置顶「${label ?? '星球'}」`
    void runMutation(() => api.setPinned!(kind, id, nextPinned), msg)
  }

  function pickExternal(targetId: string | null, mode: PickMode) {
    if (!api.pickExternalItems) {
      fail(new Error('当前宿主版本暂不支持挂载外部快捷方式'))
      return
    }
    void runMutation(
      () => api.pickExternalItems!(targetId, mode),
      mode === 'folder'
        ? '已建立外部文件夹快捷方式（原件未移动）'
        : '已建立外部文件快捷方式（原件未移动）',
      true,
    )
  }

  function removeExternal(item: DesktopItem) {
    if (!api.removeExternalItem) {
      fail(new Error('当前宿主版本暂不支持移除外部快捷方式'))
      return
    }
    void runMutation(
      async () => {
        const next = await api.removeExternalItem!(item.id)
        if (api.getUsageStats && usageStatsController.getState().supported) {
          void usageStatsController.load(true)
        }
        return next
      },
      `已移除外部快捷方式「${item.name}」（原文件未受影响）`,
    )
  }

  function handleAutoOrganize() {
    const state = useStore.getState()
    const data = state.data
    if (!data) return
    const resolvedMainId = resolveActiveMainId(data.targets, state.activeMainId)
    const activeMain = data.targets.find(t => t.id === resolvedMainId)
    const activeSatellites = resolvedMainId
      ? getSatellitesForMain(data.targets, resolvedMainId)
      : []
    const plan = planAutoOrganize(data.items, activeMain, activeSatellites)
    if (plan.length === 0) {
      showToast('桌面待整理区已清空', 'info')
      return
    }

    void session.update(async () => {
      let latest = data
      const applied: Array<{ itemId: string; prevTargetId: string | null }> = []
      try {
        for (const step of plan) {
          latest = await api.assignItem(step.itemId, step.nextTargetId)
          applied.push({ itemId: step.itemId, prevTargetId: step.prevTargetId })
        }
      } catch (err) {
        if (applied.length > 0) {
          set(s => ({
            data: latest,
            rollbackStack: pushRollbackBatch(s.rollbackStack, applied),
          }))
        }
        throw err
      }
      set(s => ({
        rollbackStack: pushRollbackBatch(s.rollbackStack, applied),
      }))
      triggerShockwave()
      showToast(`一键整理完成：已归类 ${applied.length} 项，已保留可回退快照`, 'info')
      return latest
    })
  }

  function handleRollback() {
    const state = useStore.getState()
    const { batch, rest } = popRollbackBatch(state.rollbackStack)
    if (!batch || !state.data) return

    void session.update(async () => {
      let latest = useStore.getState().data ?? state.data!
      const validIds = new Set(latest.items.map(i => i.id))
      for (const entry of batch) {
        if (!validIds.has(entry.itemId)) continue
        latest = await api.assignItem(entry.itemId, entry.prevTargetId)
      }
      set({ rollbackStack: rest, openDrawerTarget: null })
      showToast('已完整回退至整理前状态', 'info')
      return latest
    })
  }

  function BridgeToast() {
    const toast = useStore(s => s.toast)
    return (
      <div
        id="bridgeToast"
        role="status"
        aria-live="polite"
        className={`bridge-toast${toast ? ' is-visible' : ''}${toast?.tone === 'error' ? ' is-error' : ''}`}
      >
        {toast?.text ?? ''}
      </div>
    )
  }

  function App() {
    const data = useStore(s => s.data)
    const activeMainId = useStore(s => s.activeMainId)
    const openDrawerTarget = useStore(s => s.openDrawerTarget)
    const desktopFilter = useStore(s => s.desktopFilter)
    const fileExtQuery = useStore(s => s.fileExtQuery)
    const fileExtExact = useStore(s => s.fileExtExact)
    const searchQuery = useStore(s => s.searchQuery)
    const searchOpenSignal = useStore(s => s.searchOpenSignal)
    const userMotionEnabled = useStore(s => s.userMotionEnabled)
    const windowVisible = useStore(s => s.windowVisible)
    const drag = useStore(s => s.drag)
    const batchSelection = useStore(s => s.batchSelection)
    const stagingMultiSelectMode = useStore(s => s.stagingMultiSelectMode)
    const drawerMultiSelectMode = useStore(s => s.drawerMultiSelectMode)
    const busyBatchAssign = useStore(s => s.busyBatchAssign)
    const modalMode = useStore(s => s.modalMode)
    const settings = useStore(s => s.settings)
    const configBackup = useStore(s => s.configBackup)
    const launchProfiles = useStore(s => s.launchProfiles)
    const launchConfigTargetId = useStore(s => s.launchConfigTargetId)
    const launchConfirmTargetId = useStore(s => s.launchConfirmTargetId)
    const launchConfigError = useStore(s => s.launchConfigError)
    const itemMeta = useStore(s => s.itemMeta)
    const usageStats = useStore(s => s.usageStats)
    const usageClearConfirmOpen = useStore(s => s.usageClearConfirmOpen)
    const autoRules = useStore(s => s.autoRules)
    const autoRulesModalOpen = useStore(s => s.autoRulesModalOpen)
    const contextMenu = useStore(s => s.contextMenu)
    const itemMetaEditId = useStore(s => s.itemMetaEditId)
    const itemMetaError = useStore(s => s.itemMetaError)
    const missingCleanupIds = useStore(s => s.missingCleanupIds)
    const rollbackStack = useStore(s => s.rollbackStack)
    const shockwaveTick = useStore(s => s.shockwaveTick)
    const error = useStore(s => s.error)

    const appShellRef = useRef<HTMLDivElement>(null)
    const bridgeWrapRef = useRef<HTMLElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const searchInputRef = useRef<HTMLInputElement>(null)
    const settingsBtnRef = useRef<HTMLButtonElement>(null)
    const autoRulesBtnRef = useRef<HTMLButtonElement>(null)
    const hotkeyRecordingRef = useRef(false)
    const [hotkeyRecording, setHotkeyRecordingState] = useState(false)
    const [reducedMotion, setReducedMotion] = useState(false)
    const [docVisible, setDocVisible] = useState(() =>
      typeof document !== 'undefined' ? !document.hidden : true,
    )

    const setHotkeyRecording = useCallback((recording: boolean) => {
      hotkeyRecordingRef.current = recording
      setHotkeyRecordingState(recording)
    }, [])

    const handleSearchQueryChange = useCallback((next: string) => {
      set({ searchQuery: next })
    }, [])

    const handleMotionPhaseChange = useCallback((phase: MotionPhase) => {
      appShellRef.current?.classList.toggle('is-idle', phase === 'idle')
    }, [])

    const effectiveAppearance = settings.open
      ? settings.draftAppearance
      : settings.savedAppearance
    const appearanceDirty = !isSameAppearance(settings.draftAppearance, settings.savedAppearance)
    const hotkeyDirty =
      settings.hotkeySupported && !isSameHotkeyDraft(settings.draftHotkey, settings.savedHotkey)
    const resolvedAppearance = useMemo(
      () => resolveAppearance(effectiveAppearance),
      [effectiveAppearance],
    )

    // Apply active or live-preview appearance CSS tokens onto root element
    useEffect(() => {
      const rootEl = document.documentElement
      rootEl.dataset.appearanceTheme = effectiveAppearance.theme
      for (const [prop, value] of Object.entries(resolvedAppearance.cssVars)) {
        rootEl.style.setProperty(prop, value)
      }
      return () => {
        delete rootEl.dataset.appearanceTheme
        for (const prop of Object.keys(resolvedAppearance.cssVars)) {
          rootEl.style.removeProperty(prop)
        }
      }
    }, [effectiveAppearance.theme, resolvedAppearance])

    // Watch prefers-reduced-motion
    useEffect(() => {
      if (typeof window.matchMedia !== 'function') return
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
      setReducedMotion(mq.matches)
      const onChange = () => setReducedMotion(mq.matches)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }, [])

    // Sync body class for native full-bleed host window
    useEffect(() => {
      document.body.classList.toggle('is-native-host', !demo)
      return () => document.body.classList.remove('is-native-host')
    }, [])

    // Watch browser visibilitychange & pagehide/pageshow in BOTH demo and native modes
    // so minimized/occluded/tray windows immediately stop frames & timers.
    useEffect(() => {
      const syncVis = () => {
        const vis = !document.hidden
        setDocVisible(vis)
        if (!vis) {
          clearToastTimer()
          if (useStore.getState().toast !== null) {
            set({ toast: null })
          }
        }
        if (demo) {
          set({ windowVisible: vis })
        }
      }
      const onPageHide = () => {
        setDocVisible(false)
        clearToastTimer()
        if (demo) set({ windowVisible: false })
      }
      const onPageShow = () => {
        const vis = !document.hidden
        setDocVisible(vis)
        if (demo) set({ windowVisible: vis })
      }
      document.addEventListener('visibilitychange', syncVis)
      window.addEventListener('pagehide', onPageHide)
      window.addEventListener('pageshow', onPageShow)
      return () => {
        document.removeEventListener('visibilitychange', syncVis)
        window.removeEventListener('pagehide', onPageHide)
        window.removeEventListener('pageshow', onPageShow)
      }
    }, [])

    // Listen for host global-hotkey show event to safely focus (and select existing) search input
    useEffect(() => {
      return bindHotkeyShowListener(window, () => {
        const st = useStore.getState()
        return {
          settingsOpen: st.settings.open,
          modalOpen: Boolean(
            st.modalMode ||
              st.launchConfigTargetId ||
              st.launchConfirmTargetId ||
              st.itemMetaEditId ||
              st.missingCleanupIds ||
              st.usageClearConfirmOpen ||
              st.autoRulesModalOpen,
          ),
          input: searchInputRef.current,
        }
      })
    }, [])

    // Global keyboard shortcuts: Ctrl+K / '/' focuses telemetry search; strict Escape priority
    useEffect(() => {
      function onKeyDown(e: KeyboardEvent) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          const st = useStore.getState()
          if (
            hotkeyRecordingRef.current ||
            st.settings.open ||
            st.launchConfigTargetId ||
            st.launchConfirmTargetId ||
            st.itemMetaEditId ||
            st.missingCleanupIds ||
            st.usageClearConfirmOpen ||
            st.autoRulesModalOpen
          ) {
            return
          }
          if (st.contextMenu) {
            set({ contextMenu: null })
          }
          e.preventDefault()
          set(s => ({ searchOpenSignal: s.searchOpenSignal + 1 }))
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
          return
        }
        if (e.key === 'Escape') {
          if (e.defaultPrevented || e.isComposing) return
          const st = useStore.getState()
          const action = resolveEscapeAction({
            isDragging: isAnyDragActive(st.drag) || draggingItemIdRef !== null,
            isRecordingHotkey: hotkeyRecordingRef.current,
            contextMenuOpen: Boolean(st.contextMenu),
            itemMetaModalOpen: Boolean(st.itemMetaEditId),
            missingCleanupOpen: Boolean(st.missingCleanupIds),
            usageClearConfirmOpen: st.usageClearConfirmOpen,
            launchConfirmOpen: Boolean(st.launchConfirmTargetId),
            launchConfigOpen: Boolean(st.launchConfigTargetId),
            autoRulesModalOpen: st.autoRulesModalOpen,
            configImportConfirmOpen: Boolean(
              st.settings.open && st.configBackup.pendingImport !== null,
            ),
            settingsOpen: st.settings.open,
            modalOpen: Boolean(st.modalMode),
            hasSelection: st.batchSelection.selectedIds.length > 0,
            drawerOpen: Boolean(st.openDrawerTarget),
            searchQuery: st.searchQuery,
          })
          if (action === 'cancel-drag') {
            e.preventDefault()
            // Strict requirement: cancelling drag NEVER calls assignItem(itemId, null) or commitExternalDrop
            const wasExternal = st.drag.externalDragActive
            clearDragState()
            if (wasExternal) {
              showToast('已取消外部拖入（原件未变动）', 'info')
            }
            return
          }
          if (action === 'cancel-hotkey-recording') {
            e.preventDefault()
            setHotkeyRecording(false)
            return
          }
          if (action === 'close-context-menu') {
            e.preventDefault()
            set({ contextMenu: null })
            return
          }
          if (action === 'close-item-meta-modal') {
            e.preventDefault()
            if (!st.itemMeta.busySaving) {
              set({ itemMetaEditId: null, itemMetaError: null })
            }
            return
          }
          if (action === 'close-missing-cleanup') {
            e.preventDefault()
            if (!st.itemMeta.busyCleanup) {
              set({ missingCleanupIds: null })
            }
            return
          }
          if (action === 'close-usage-clear-confirm') {
            e.preventDefault()
            if (!st.usageStats.busyClearing) {
              set({ usageClearConfirmOpen: false })
            }
            return
          }
          if (action === 'close-launch-confirm') {
            e.preventDefault()
            if (st.launchProfiles.busyTargetId === null) {
              set({ launchConfirmTargetId: null })
            }
            return
          }
          if (action === 'close-launch-config') {
            e.preventDefault()
            if (!st.launchProfiles.busySaving) {
              set({ launchConfigTargetId: null, launchConfigError: null })
            }
            return
          }
          if (action === 'close-auto-rules-modal') {
            e.preventDefault()
            if (!st.autoRules.busySaving && !st.autoRules.busyApplying) {
              set({ autoRulesModalOpen: false })
              requestAnimationFrame(() => autoRulesBtnRef.current?.focus())
            }
            return
          }
          if (action === 'cancel-config-import-preview') {
            e.preventDefault()
            if (!st.configBackup.busyImporting) {
              configBackupController.cancelPendingImport()
            }
            return
          }
          if (action === 'close-settings') {
            if (st.settings.open) {
              e.preventDefault()
              if (
                !st.settings.busyAppearance &&
                !st.settings.busyHotkey &&
                !configBackupController.isBusy()
              ) {
                configBackupController.resetTransientState()
                settingsController.cancel()
                settingsBtnRef.current?.focus()
              }
            }
            return
          }
          if (action === 'close-modal') {
            e.preventDefault()
            set({ modalMode: null })
            return
          }
          if (action === 'clear-selection') {
            e.preventDefault()
            set({
              batchSelection: clearBatchSelection(),
              stagingMultiSelectMode: false,
              drawerMultiSelectMode: false,
            })
            return
          }
          if (action === 'close-drawer') {
            e.preventDefault()
            set(s => ({
              openDrawerTarget: null,
              drawerMultiSelectMode: false,
              batchSelection:
                s.batchSelection.scope === 'drawer' ? clearBatchSelection() : s.batchSelection,
            }))
            return
          }
          if (action === 'clear-search') {
            e.preventDefault()
            set({ searchQuery: '' })
            return
          }
          if (action === 'hide-to-tray') {
            e.preventDefault()
            if (api.hideToTray) {
              void api.hideToTray().catch(() => {
                // Gracefully degrade when host bridge does not expose hide_to_tray
              })
              if (demo) {
                showToast('预览模式不收起至系统托盘（桌面客户端按 Esc 可一键收起）', 'info')
              }
            }
            return
          }
        }
        if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          const st = useStore.getState()
          if (
            hotkeyRecordingRef.current ||
            st.settings.open ||
            st.launchConfigTargetId ||
            st.launchConfirmTargetId ||
            st.itemMetaEditId ||
            st.missingCleanupIds ||
            st.usageClearConfirmOpen ||
            st.autoRulesModalOpen
          ) {
            return
          }
          const tag = (e.target as HTMLElement | null)?.tagName
          if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
            e.preventDefault()
            searchInputRef.current?.focus()
          }
        }
      }
      window.addEventListener('keydown', onKeyDown)
      return () => window.removeEventListener('keydown', onKeyDown)
    }, [setHotkeyRecording])

    // Global drag lifecycle guards:
    // 1. Cleanly reset internal/external drag state on dragend or window blur (no stuck freeze/highlight).
    // 2. Intercept external OS file/folder dragenter/dragover/dragleave/drop at window level so orbits freeze
    //    immediately and dropping on blank space NEVER navigates or opens originals.
    useEffect(() => {
      let externalDepth = 0

      function onWindowDragEnd() {
        externalDepth = 0
        if (isAnyDragActive(useStore.getState().drag) || draggingItemIdRef !== null) {
          clearDragState()
        }
      }

      function onWindowBlur() {
        externalDepth = 0
        if (useStore.getState().drag.externalDragActive) {
          clearDragState()
        }
      }

      function onWindowDragEnter(e: globalThis.DragEvent) {
        if (!isExternalFileTransfer(e.dataTransfer)) return
        e.preventDefault()
        externalDepth += 1
        const st = useStore.getState()
        if (!st.drag.externalDragActive) {
          set({ drag: startExternalDrag(e.dataTransfer?.files?.length ?? 0) })
        }
      }

      function onWindowDragOver(e: globalThis.DragEvent) {
        if (!isExternalFileTransfer(e.dataTransfer)) return
        e.preventDefault()
        const st = useStore.getState()
        if (!st.drag.externalDragActive) {
          set({ drag: startExternalDrag(e.dataTransfer?.files?.length ?? 0) })
        }
        const targetEl = (e.target as HTMLElement | null)?.closest?.(
          '[data-drop-target="main"], [data-drop-target="satellite"], [data-drop-target="main-rail"], [data-drop-target="satellite-rail"]',
        )
        if (!targetEl && e.dataTransfer) {
          e.dataTransfer.dropEffect = 'none'
          if (st.drag.dragOverTargetId !== null) {
            set(s => ({
              drag: { ...s.drag, dragOverTargetId: null, dragOverKind: null },
            }))
          }
        }
      }

      function onWindowDragLeave(e: globalThis.DragEvent) {
        if (!useStore.getState().drag.externalDragActive) return
        externalDepth = Math.max(0, externalDepth - 1)
        if (externalDepth === 0 || e.relatedTarget === null) {
          externalDepth = 0
          clearDragState()
        }
      }

      function onWindowDrop(e: globalThis.DragEvent) {
        if (!isExternalFileTransfer(e.dataTransfer) && !useStore.getState().drag.externalDragActive) {
          return
        }
        // Blank-area or StagingBay external drop: prevent browser/WebView2 from opening the file,
        // clear drag/highlight cleanly, and NEVER call postMessageWithAdditionalObjects or commitExternalDrop.
        e.preventDefault()
        externalDepth = 0
        clearDragState()
        showToast('未落到主星球或卫星上，已取消外部拖入（原件未变动）', 'info')
      }

      window.addEventListener('dragend', onWindowDragEnd)
      window.addEventListener('blur', onWindowBlur)
      window.addEventListener('dragenter', onWindowDragEnter)
      window.addEventListener('dragover', onWindowDragOver)
      window.addEventListener('dragleave', onWindowDragLeave)
      window.addEventListener('drop', onWindowDrop)
      return () => {
        window.removeEventListener('dragend', onWindowDragEnd)
        window.removeEventListener('blur', onWindowBlur)
        window.removeEventListener('dragenter', onWindowDragEnter)
        window.removeEventListener('dragover', onWindowDragOver)
        window.removeEventListener('dragleave', onWindowDragLeave)
        window.removeEventListener('drop', onWindowDrop)
      }
    }, [])

    const items = data?.items ?? []
    const targets = data?.targets ?? []

    const mainStars = useMemo(() => getMainStars(targets), [targets])
    const resolvedMainId = useMemo(
      () => resolveActiveMainId(targets, activeMainId),
      [targets, activeMainId],
    )
    const activeMain = useMemo(
      () => mainStars.find(m => m.id === resolvedMainId) ?? mainStars[0],
      [mainStars, resolvedMainId],
    )
    const activeSatellites = useMemo(
      () => (activeMain ? getSatellitesForMain(targets, activeMain.id) : []),
      [targets, activeMain],
    )
    const satellitesByMain = useMemo(() => {
      const map = new Map<string, Target[]>()
      for (const star of mainStars) {
        map.set(star.id, getSatellitesForMain(targets, star.id))
      }
      return map
    }, [targets, mainStars])

    const counts = useMemo(() => {
      const map = new Map<string | null, number>()
      for (const { targetId } of items) {
        map.set(targetId, (map.get(targetId) ?? 0) + 1)
      }
      return map
    }, [items])

    const activeSystemIds = useMemo(() => {
      const ids = new Set<string>()
      if (activeMain) ids.add(activeMain.id)
      for (const sat of activeSatellites) ids.add(sat.id)
      return ids
    }, [activeMain, activeSatellites])

    // Pinned quick-launch items for bottom command dock (all pinned items in active galaxy, sorted stably)
    const pinnedDockItems = useMemo(() => {
      const scoped = items.filter(
        i => i.pinned && i.targetId !== null && activeSystemIds.has(i.targetId),
      )
      return sortItems(scoped)
    }, [items, activeSystemIds])

    // Drawer items sorted by default (pinned + pinOrder + name) and then active usage sort mode
    const drawerItems = useMemo(() => {
      if (!openDrawerTarget) return []
      const base = sortItems(items.filter(i => i.targetId === openDrawerTarget.id))
      return sortItemsByUsage(base, usageStats.sortMode, usageStats.items)
    }, [items, openDrawerTarget, usageStats.sortMode, usageStats.items])

    const trackedUsageCount = useMemo(
      () => countTrackedUsageItems(usageStats.items),
      [usageStats.items],
    )
    const hasUsageStats = trackedUsageCount > 0

    const activeMainLaunchPlan = useMemo(
      () =>
        activeMain
          ? resolveTargetLaunchPlan(activeMain.id, items, launchProfiles.profiles)
          : null,
      [activeMain, items, launchProfiles.profiles],
    )

    const drawerLaunchPlan = useMemo(
      () =>
        openDrawerTarget
          ? resolveTargetLaunchPlan(openDrawerTarget.id, items, launchProfiles.profiles)
          : null,
      [openDrawerTarget, items, launchProfiles.profiles],
    )

    const launchConfigTarget = useMemo(
      () =>
        launchConfigTargetId
          ? targets.find(t => t.id === launchConfigTargetId) ?? null
          : null,
      [launchConfigTargetId, targets],
    )

    const launchConfirmTarget = useMemo(
      () =>
        launchConfirmTargetId
          ? targets.find(t => t.id === launchConfirmTargetId) ?? null
          : null,
      [launchConfirmTargetId, targets],
    )

    const launchConfirmPlan = useMemo(
      () =>
        launchConfirmTarget
          ? resolveTargetLaunchPlan(launchConfirmTarget.id, items, launchProfiles.profiles)
          : null,
      [launchConfirmTarget, items, launchProfiles.profiles],
    )

    const itemMetaEditItem = useMemo(
      () => (itemMetaEditId ? items.find(i => i.id === itemMetaEditId) ?? null : null),
      [itemMetaEditId, items],
    )

    const missingCleanupItems = useMemo(() => {
      if (!missingCleanupIds || missingCleanupIds.length === 0) return null
      const idSet = new Set(missingCleanupIds)
      const matched = getMissingExternalItems(items).filter(i => idSet.has(i.id))
      return matched.length > 0 ? matched : null
    }, [missingCleanupIds, items])

    const contextTargetLaunchPlan = useMemo(
      () =>
        contextMenu?.kind === 'target'
          ? resolveTargetLaunchPlan(contextMenu.target.id, items, launchProfiles.profiles)
          : null,
      [contextMenu, items, launchProfiles.profiles],
    )

    const contextTargetMissingExternalItems = useMemo(
      () =>
        contextMenu?.kind === 'target'
          ? getMissingExternalItems(items.filter(i => i.targetId === contextMenu.target.id))
          : [],
      [contextMenu, items],
    )

    // Motion is active only when user enabled it, BOTH host & document visible, no reduced-motion, AND NOT dragging
    const effectiveVisible = windowVisible && docVisible
    const motionActive = isOrbitMotionActive({
      userMotionEnabled,
      windowVisible,
      docVisible,
      draggingItemId: drag.draggingItemId,
      externalDragActive: drag.externalDragActive,
      reducedMotion,
    })
    const anyDragActive = isAnyDragActive(drag)

    // Stabilize hot callbacks so memoized OrbitStage / StagingBay / OrbitDrawer skip unrelated re-renders
    const handleSelectMain = useCallback((mainId: string) => {
      set(s => {
        const closing = s.openDrawerTarget?.type === 'main' && s.openDrawerTarget.id === mainId
        return {
          openDrawerTarget: closing ? null : { type: 'main', id: mainId },
          drawerMultiSelectMode: closing ? false : s.drawerMultiSelectMode,
          batchSelection:
            s.batchSelection.scope === 'drawer' ? clearBatchSelection() : s.batchSelection,
        }
      })
    }, [])

    const handleSelectSatellite = useCallback((satId: string) => {
      set(s => {
        const closing = s.openDrawerTarget?.type === 'sat' && s.openDrawerTarget.id === satId
        return {
          openDrawerTarget: closing ? null : { type: 'sat', id: satId },
          drawerMultiSelectMode: closing ? false : s.drawerMultiSelectMode,
          batchSelection:
            s.batchSelection.scope === 'drawer' ? clearBatchSelection() : s.batchSelection,
        }
      })
    }, [])

    const handleDragEnterStageTarget = useCallback(
      (targetId: string, kind: 'main' | 'satellite', isExternal?: boolean) => {
        const cur = useStore.getState().drag
        if (
          cur.dragOverTargetId === targetId &&
          cur.dragOverKind === kind &&
          (isExternal ? cur.externalDragActive : Boolean(cur.draggingItemId))
        ) {
          return
        }
        set(s => {
          const base = isExternal
            ? s.drag.externalDragActive
              ? s.drag
              : startExternalDrag(s.drag.externalFileCount)
            : s.drag.draggingItemId
              ? s.drag
              : draggingItemIdRef
                ? startDragItem(draggingItemIdRef, draggingItemIdsRef)
                : s.drag
          const next = enterDragTarget(base, targetId, kind)
          return next === s.drag ? s : { drag: next }
        })
      },
      [],
    )

    const handleDragLeaveStageTarget = useCallback((targetId: string) => {
      if (useStore.getState().drag.dragOverTargetId !== targetId) return
      set(s => {
        const next = leaveDragTarget(s.drag, targetId)
        return next === s.drag ? s : { drag: next }
      })
    }, [])

    const handleChangeFilter = useCallback((filter: StagingFilter) => {
      set({ desktopFilter: filter })
    }, [])

    const handleChangeFileExt = useCallback((query: string, exact: boolean) => {
      set({ fileExtQuery: query, fileExtExact: exact })
    }, [])

    const handleRefreshStaging = useCallback(() => {
      if (useStore.getState().data) void session.refresh()
      else void session.start()
    }, [])

    const handleDragEnterStaging = useCallback(() => {
      const st = useStore.getState()
      const activeId = draggingItemIdRef || st.drag.draggingItemId
      const activeIds =
        draggingItemIdsRef.length > 0
          ? draggingItemIdsRef
          : st.drag.draggingItemIds.length > 0
            ? st.drag.draggingItemIds
            : activeId
              ? [activeId]
              : []
      if (!activeId || activeIds.length === 0) return
      const byId = new Map((st.data?.items ?? []).map(i => [i.id, i]))
      const hasAssigned = activeIds.some(id => {
        const item = byId.get(id)
        return Boolean(item && item.targetId !== null)
      })
      // Only highlight StagingBay when dragging at least one assigned item back to unbind
      if (!hasAssigned) return
      if (st.drag.dragOverTargetId === '__staging__' && st.drag.dragOverKind === 'staging') return
      set(s => {
        const base = s.drag.draggingItemId ? s.drag : startDragItem(activeId, activeIds)
        const next = enterDragTarget(base, '__staging__', 'staging')
        return next === s.drag ? s : { drag: next }
      })
    }, [])

    const handleDragLeaveStaging = useCallback(() => {
      if (useStore.getState().drag.dragOverTargetId !== '__staging__') return
      set(s => {
        const next = leaveDragTarget(s.drag, '__staging__')
        return next === s.drag ? s : { drag: next }
      })
    }, [])

    const handleQuickAssign = useCallback((itemId: string, targetId: string) => {
      assign(itemId, targetId)
    }, [])

    const handleToggleStagingMultiSelect = useCallback(() => {
      set(s => {
        const isActive =
          s.stagingMultiSelectMode ||
          (s.batchSelection.scope === 'staging' && s.batchSelection.selectedIds.length > 0)
        if (isActive) {
          return {
            stagingMultiSelectMode: false,
            batchSelection:
              s.batchSelection.scope === 'staging' ? clearBatchSelection() : s.batchSelection,
          }
        }
        return {
          stagingMultiSelectMode: true,
          drawerMultiSelectMode: false,
        }
      })
    }, [])

    const handleToggleDrawerMultiSelect = useCallback(() => {
      set(s => {
        const isActive =
          s.drawerMultiSelectMode ||
          (s.batchSelection.scope === 'drawer' && s.batchSelection.selectedIds.length > 0)
        if (isActive) {
          return {
            drawerMultiSelectMode: false,
            batchSelection:
              s.batchSelection.scope === 'drawer' ? clearBatchSelection() : s.batchSelection,
          }
        }
        return {
          drawerMultiSelectMode: true,
          stagingMultiSelectMode: false,
        }
      })
    }, [])

    const handleStagingSelectionClick = useCallback(
      (
        itemId: string,
        orderedVisibleIds: readonly string[],
        modifiers: SelectionClickModifiers,
      ) => {
        set(s => {
          const { handled, nextState } = handleItemSelectionClick(
            s.batchSelection,
            'staging',
            itemId,
            orderedVisibleIds,
            modifiers,
          )
          if (!handled) return s
          return {
            batchSelection: nextState,
            drawerMultiSelectMode: false,
          }
        })
      },
      [],
    )

    const handleDrawerSelectionClick = useCallback(
      (
        itemId: string,
        orderedVisibleIds: readonly string[],
        modifiers: SelectionClickModifiers,
      ) => {
        set(s => {
          const { handled, nextState } = handleItemSelectionClick(
            s.batchSelection,
            'drawer',
            itemId,
            orderedVisibleIds,
            modifiers,
          )
          if (!handled) return s
          return {
            batchSelection: nextState,
            stagingMultiSelectMode: false,
          }
        })
      },
      [],
    )

    const handleSelectAllStaging = useCallback((orderedVisibleIds: readonly string[]) => {
      set({
        batchSelection: selectAllInScope('staging', orderedVisibleIds),
        drawerMultiSelectMode: false,
      })
    }, [])

    const handleSelectAllDrawer = useCallback((orderedVisibleIds: readonly string[]) => {
      set({
        batchSelection: selectAllInScope('drawer', orderedVisibleIds),
        stagingMultiSelectMode: false,
      })
    }, [])

    const handleClearBatchSelection = useCallback(() => {
      set({
        batchSelection: clearBatchSelection(),
        stagingMultiSelectMode: false,
        drawerMultiSelectMode: false,
      })
    }, [])

    const handleReconcileStagingSelection = useCallback((orderedVisibleIds: readonly string[]) => {
      set(s => {
        if (s.batchSelection.scope !== 'staging') return s
        const next = reconcileSelection(s.batchSelection, 'staging', orderedVisibleIds)
        return next === s.batchSelection ? s : { batchSelection: next }
      })
    }, [])

    const handleReconcileDrawerSelection = useCallback((orderedVisibleIds: readonly string[]) => {
      set(s => {
        if (s.batchSelection.scope !== 'drawer') return s
        const next = reconcileSelection(s.batchSelection, 'drawer', orderedVisibleIds)
        return next === s.batchSelection ? s : { batchSelection: next }
      })
    }, [])

    const handleBatchAssign = useCallback((itemIds: readonly string[], targetId: string | null) => {
      executeBatchAssignAction(itemIds, targetId)
    }, [])

    const handleCloseDrawer = useCallback(() => {
      set(s => ({
        openDrawerTarget: null,
        drawerMultiSelectMode: false,
        batchSelection:
          s.batchSelection.scope === 'drawer' ? clearBatchSelection() : s.batchSelection,
      }))
    }, [])
    const handleAssignFromDrawer = useCallback(
      (itemId: string, targetId: string | null) => assign(itemId, targetId),
      [],
    )
    const handleTogglePinItem = useCallback(
      (item: DesktopItem) => togglePin('item', item.id, !item.pinned, item.name),
      [],
    )
    const handleTogglePinTarget = useCallback(
      (target: Target) => togglePin('target', target.id, !target.pinned, target.name),
      [],
    )
    const handleCustomizeSat = useCallback(
      (satId: string) => set({ modalMode: { type: 'edit-sat', targetId: satId } }),
      [],
    )
    const handleOpenAddExternal = useCallback(
      (targetId: string) =>
        set({ modalMode: { type: 'add-external', defaultTargetId: targetId } }),
      [],
    )
    const handleLaunchGroupFromDrawer = useCallback((target: Target) => {
      requestLaunchTargetGroup(target)
    }, [])
    const handleOpenLaunchConfig = useCallback((targetId: string) => {
      set({
        launchConfigTargetId: targetId,
        launchConfigError: null,
        modalMode: null,
        contextMenu: null,
      })
    }, [])
    const handleOpenItemContextMenu = useCallback(
      (item: DesktopItem, x: number, y: number) => {
        set({ contextMenu: { kind: 'item', item, x, y } })
      },
      [],
    )
    const handleOpenTargetContextMenu = useCallback(
      (target: Target, x: number, y: number) => {
        set({ contextMenu: { kind: 'target', target, x, y } })
      },
      [],
    )
    const handleCloseContextMenu = useCallback(() => {
      set({ contextMenu: null })
    }, [])
    const handleOpenMissingCleanup = useCallback((targetItems: DesktopItem[]) => {
      const ids = getMissingExternalItems(targetItems).map(i => i.id)
      if (ids.length === 0) return
      set({
        contextMenu: null,
        missingCleanupIds: ids,
      })
    }, [])
    const handleRequestClearUsage = useCallback(() => {
      if (!hasAnyUsageStats(useStore.getState().usageStats.items)) return
      set({
        contextMenu: null,
        usageClearConfirmOpen: true,
      })
    }, [])
    const handleSelectSortMode = useCallback((mode: UsageSortMode) => {
      handleChangeSortMode(mode)
    }, [])
    const handleOpenAutoRules = useCallback(() => {
      set({
        contextMenu: null,
        modalMode: null,
        autoRulesModalOpen: true,
      })
      if (api.getAutoRules && !autoRulesController.getState().loaded) {
        void autoRulesController.load(true)
      }
    }, [])
    const handleCloseAutoRules = useCallback(() => {
      set({ autoRulesModalOpen: false })
      requestAnimationFrame(() => autoRulesBtnRef.current?.focus())
    }, [])
    const handleApplyAllSuggestions = useCallback(() => {
      void handleApplyAutoClassify()
    }, [])
    const handleApplySingleSuggestion = useCallback((suggestion: AutoClassifySuggestion) => {
      void handleApplyAutoClassify({
        itemIds: [suggestion.itemId],
        ruleId: suggestion.ruleId,
      })
    }, [])
    const handlePreviewDraftRules = useCallback(
      (draftRules: readonly AutoClassifyRule[]) =>
        autoRulesController.previewDraft(useStore.getState().data, draftRules),
      [],
    )

    // Quick-put destination: open drawer target if any, else active main planet
    const quickAssignTarget = useMemo(() => {
      if (openDrawerTarget) {
        return targets.find(t => t.id === openDrawerTarget.id) ?? activeMain
      }
      return activeMain
    }, [openDrawerTarget, targets, activeMain])

    return (
      <div
        ref={appShellRef}
        id="appShell"
        data-appearance-theme={effectiveAppearance.theme}
        className={`app-shell${!demo ? ' is-native' : ''}${!effectiveVisible ? ' is-window-hidden' : ''}${!motionActive ? ' motion-paused' : ''}${!effectiveAppearance.soft_motion ? ' soft-motion-off' : ''}${anyDragActive ? ' is-dragging-item' : ''}${drag.externalDragActive ? ' is-external-dragging' : ''}`}
      >
        {/* Main Workspace Body (relies on native OS window titlebar & controls; zero duplicate fake controls) */}
        <div className="workspace-body">
          {/* Left Compact Navigation Rail (~212px) */}
          <aside className="nav-rail" aria-label="我的星系导航">
            <div className="nav-rail-top">
              {api.createTarget && (
                <div className="nav-new-planet-wrap">
                  <button
                    id="btnNewPlanet"
                    type="button"
                    className="new-planet-btn"
                    title="新建星球"
                    onClick={() => set({ modalMode: { type: 'new-planet' } })}
                  >
                    <Plus size={16} className="text-sky-300 shrink-0" />
                    <span className="rail-label truncate">新建星球</span>
                  </button>
                </div>
              )}

              <div className="rail-section-title">
                <span>我的星系</span>
              </div>

              <nav id="planetRailList" className="planet-rail-list custom-scroll" aria-label="主星球与卫星列表">
                {mainStars.map(star => {
                  const active = star.id === activeMain?.id
                  const starSats = satellitesByMain.get(star.id) ?? []
                  const total =
                    (counts.get(star.id) ?? 0) +
                    starSats.reduce((sum, s) => sum + (counts.get(s.id) ?? 0), 0)
                  const visual = getPlanetVisualType(star.planetTheme, star.id)
                  const isRailDropActive = Boolean(anyDragActive && drag.dragOverTargetId === star.id)
                  const batchDragCount = drag.draggingItemIds.length > 1 ? drag.draggingItemIds.length : 0
                  return (
                    <div key={star.id} className="rail-planet-group">
                      <button
                        type="button"
                        data-drop-target="main-rail"
                        data-target-id={star.id}
                        data-drop-active={isRailDropActive ? 'true' : 'false'}
                        className={`rail-item${active ? ' active' : ''}${isRailDropActive ? ' drop-active' : ''}`}
                        aria-pressed={active}
                        onClick={() =>
                          set(s => ({
                            activeMainId: star.id,
                            openDrawerTarget: null,
                            drawerMultiSelectMode: false,
                            batchSelection:
                              s.batchSelection.scope === 'drawer'
                                ? clearBatchSelection()
                                : s.batchSelection,
                          }))
                        }
                        onDragEnter={e => {
                          const isExt = isExternalFileTransfer(e.dataTransfer)
                          const isInt =
                            !isExt &&
                            isInternalItemTransfer(
                              e.dataTransfer,
                              draggingItemIdRef || drag.draggingItemId,
                            )
                          if (!isExt && !isInt) return
                          const effect = resolveCompatibleDropEffect(
                            e.dataTransfer?.effectAllowed,
                            isExt ? 'external' : 'internal',
                          )
                          e.preventDefault()
                          e.stopPropagation()
                          if (e.dataTransfer) {
                            e.dataTransfer.dropEffect = effect
                          }
                          set(s => {
                            const base = isExt
                              ? s.drag.externalDragActive
                                ? s.drag
                                : startExternalDrag(e.dataTransfer?.files?.length ?? 0)
                              : s.drag.draggingItemId
                                ? s.drag
                                : draggingItemIdRef
                                  ? startDragItem(draggingItemIdRef, draggingItemIdsRef)
                                  : s.drag
                            return { drag: enterDragTarget(base, star.id, 'main') }
                          })
                        }}
                        onDragOver={e => {
                          const isExt = isExternalFileTransfer(e.dataTransfer)
                          const isInt =
                            !isExt &&
                            isInternalItemTransfer(
                              e.dataTransfer,
                              draggingItemIdRef || drag.draggingItemId,
                            )
                          if (!isExt && !isInt) return
                          const effect = resolveCompatibleDropEffect(
                            e.dataTransfer?.effectAllowed,
                            isExt ? 'external' : 'internal',
                          )
                          e.preventDefault()
                          e.stopPropagation()
                          if (e.dataTransfer) {
                            e.dataTransfer.dropEffect = effect
                          }
                          const cur = useStore.getState().drag
                          if (
                            cur.dragOverTargetId === star.id &&
                            cur.dragOverKind === 'main' &&
                            (isExt ? cur.externalDragActive : Boolean(cur.draggingItemId))
                          ) {
                            return
                          }
                          set(s => {
                            const base = isExt
                              ? s.drag.externalDragActive
                                ? s.drag
                                : startExternalDrag(e.dataTransfer?.files?.length ?? 0)
                              : s.drag.draggingItemId
                                ? s.drag
                                : draggingItemIdRef
                                  ? startDragItem(draggingItemIdRef, draggingItemIdsRef)
                                  : s.drag
                            const next = enterDragTarget(base, star.id, 'main')
                            return next === s.drag ? s : { drag: next }
                          })
                        }}
                        onDragLeave={e => {
                          if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                          set(s => ({ drag: leaveDragTarget(s.drag, star.id) }))
                        }}
                        onDrop={e => {
                          const isExt = isExternalFileTransfer(e.dataTransfer)
                          const isInt =
                            !isExt &&
                            isInternalItemTransfer(
                              e.dataTransfer,
                              draggingItemIdRef || drag.draggingItemId,
                            )
                          if (!isExt && !isInt) return
                          e.preventDefault()
                          e.stopPropagation()
                          if (isExt) {
                            handleExternalDropOnTarget(star.id, 'main', Array.from(e.dataTransfer?.files ?? []))
                            return
                          }
                          const custom = e.dataTransfer?.getData(INTERNAL_DRAG_MIME)
                          const plain = e.dataTransfer?.getData('text/plain')
                          const batchRaw = e.dataTransfer?.getData(INTERNAL_DRAG_BATCH_MIME)
                          const transferredId = (custom && custom.trim()) || (plain && plain.trim()) || null
                          const transferredBatchIds = decodeBatchDragPayload(batchRaw)
                          handleDropOnTarget(
                            star.id,
                            'main',
                            transferredId,
                            transferredBatchIds.length > 0 ? transferredBatchIds : undefined,
                          )
                        }}
                      >
                        <span className="rail-item-left">
                          <Globe
                            size={15}
                            className="shrink-0"
                            style={{ color: active ? visual.accent : '#94a3b8' }}
                          />
                          <span className="rail-label truncate">
                            {star.pinned && <span className="rail-pin-star">★</span>}
                            {star.name}
                          </span>
                        </span>
                        {isRailDropActive && !drag.externalDragActive && batchDragCount > 1 ? (
                          <span className="rail-drop-batch-pill">移动 {batchDragCount} 项</span>
                        ) : (
                          <span className="rail-count">{total}</span>
                        )}
                      </button>

                      {/* Satellite drop & quick-open targets under the active main star */}
                      {active && starSats.length > 0 && (
                        <div className="rail-sat-list" aria-label={`${star.name} 分类卫星`}>
                          {starSats.map(sat => {
                            const satOpen = openDrawerTarget?.type === 'sat' && openDrawerTarget.id === sat.id
                            const isSatDropActive = Boolean(anyDragActive && drag.dragOverTargetId === sat.id)
                            const satPalette = getSatPalette(
                              decodeSatelliteTheme(sat.planetTheme, sat.id).color,
                            )
                            const satCount = counts.get(sat.id) ?? 0
                            return (
                              <button
                                key={sat.id}
                                type="button"
                                data-drop-target="satellite-rail"
                                data-target-id={sat.id}
                                data-drop-active={isSatDropActive ? 'true' : 'false'}
                                className={`rail-item rail-sat-item${satOpen ? ' active' : ''}${isSatDropActive ? ' drop-active' : ''}`}
                                aria-pressed={satOpen}
                                title={`卫星「${sat.name}」(${satCount} 项) · 点击展开或拖入归类`}
                                onClick={() => handleSelectSatellite(sat.id)}
                                onContextMenu={e => {
                                  e.preventDefault()
                                  e.stopPropagation()
                                  handleOpenTargetContextMenu(sat, e.clientX, e.clientY)
                                }}
                                onDragEnter={e => {
                                  const isExt = isExternalFileTransfer(e.dataTransfer)
                                  const isInt =
                                    !isExt &&
                                    isInternalItemTransfer(
                                      e.dataTransfer,
                                      draggingItemIdRef || drag.draggingItemId,
                                    )
                                  if (!isExt && !isInt) return
                                  const effect = resolveCompatibleDropEffect(
                                    e.dataTransfer?.effectAllowed,
                                    isExt ? 'external' : 'internal',
                                  )
                                  e.preventDefault()
                                  e.stopPropagation()
                                  if (e.dataTransfer) {
                                    e.dataTransfer.dropEffect = effect
                                  }
                                  set(s => {
                                    const base = isExt
                                      ? s.drag.externalDragActive
                                        ? s.drag
                                        : startExternalDrag(e.dataTransfer?.files?.length ?? 0)
                                      : s.drag.draggingItemId
                                        ? s.drag
                                        : draggingItemIdRef
                                          ? startDragItem(draggingItemIdRef, draggingItemIdsRef)
                                          : s.drag
                                    return { drag: enterDragTarget(base, sat.id, 'satellite') }
                                  })
                                }}
                                onDragOver={e => {
                                  const isExt = isExternalFileTransfer(e.dataTransfer)
                                  const isInt =
                                    !isExt &&
                                    isInternalItemTransfer(
                                      e.dataTransfer,
                                      draggingItemIdRef || drag.draggingItemId,
                                    )
                                  if (!isExt && !isInt) return
                                  const effect = resolveCompatibleDropEffect(
                                    e.dataTransfer?.effectAllowed,
                                    isExt ? 'external' : 'internal',
                                  )
                                  e.preventDefault()
                                  e.stopPropagation()
                                  if (e.dataTransfer) {
                                    e.dataTransfer.dropEffect = effect
                                  }
                                  const cur = useStore.getState().drag
                                  if (
                                    cur.dragOverTargetId === sat.id &&
                                    cur.dragOverKind === 'satellite' &&
                                    (isExt ? cur.externalDragActive : Boolean(cur.draggingItemId))
                                  ) {
                                    return
                                  }
                                  set(s => {
                                    const base = isExt
                                      ? s.drag.externalDragActive
                                        ? s.drag
                                        : startExternalDrag(e.dataTransfer?.files?.length ?? 0)
                                      : s.drag.draggingItemId
                                        ? s.drag
                                        : draggingItemIdRef
                                          ? startDragItem(draggingItemIdRef, draggingItemIdsRef)
                                          : s.drag
                                    const next = enterDragTarget(base, sat.id, 'satellite')
                                    return next === s.drag ? s : { drag: next }
                                  })
                                }}
                                onDragLeave={e => {
                                  if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
                                  set(s => ({ drag: leaveDragTarget(s.drag, sat.id) }))
                                }}
                                onDrop={e => {
                                  const isExt = isExternalFileTransfer(e.dataTransfer)
                                  const isInt =
                                    !isExt &&
                                    isInternalItemTransfer(
                                      e.dataTransfer,
                                      draggingItemIdRef || drag.draggingItemId,
                                    )
                                  if (!isExt && !isInt) return
                                  e.preventDefault()
                                  e.stopPropagation()
                                  if (isExt) {
                                    handleExternalDropOnTarget(
                                      sat.id,
                                      'satellite',
                                      Array.from(e.dataTransfer?.files ?? []),
                                    )
                                    return
                                  }
                                  const custom = e.dataTransfer?.getData(INTERNAL_DRAG_MIME)
                                  const plain = e.dataTransfer?.getData('text/plain')
                                  const batchRaw = e.dataTransfer?.getData(INTERNAL_DRAG_BATCH_MIME)
                                  const transferredId =
                                    (custom && custom.trim()) || (plain && plain.trim()) || null
                                  const transferredBatchIds = decodeBatchDragPayload(batchRaw)
                                  handleDropOnTarget(
                                    sat.id,
                                    'satellite',
                                    transferredId,
                                    transferredBatchIds.length > 0 ? transferredBatchIds : undefined,
                                  )
                                }}
                              >
                                <span className="rail-item-left">
                                  <span
                                    className="rail-sat-dot"
                                    style={{ backgroundColor: satPalette.hex }}
                                    aria-hidden="true"
                                  />
                                  <span className="rail-label truncate">
                                    {sat.pinned && <span className="rail-pin-star">★</span>}
                                    {sat.name}
                                  </span>
                                </span>
                                {isSatDropActive && !drag.externalDragActive && batchDragCount > 1 ? (
                                  <span className="rail-drop-batch-pill">移动 {batchDragCount} 项</span>
                                ) : (
                                  <span className="rail-count">{satCount}</span>
                                )}
                              </button>
                            )
                          })}
                        </div>
                      )}
                    </div>
                  )
                })}
              </nav>

              <div className="rail-aux-group">
                {activeMain && (
                  <button
                    id="btnRailLaunchActive"
                    type="button"
                    className={`rail-item rail-launch-btn${
                      launchProfiles.busyTargetId === activeMain.id ? ' is-busy' : ''
                    }`}
                    disabled={
                      !launchProfiles.supported ||
                      launchProfiles.busyTargetId !== null ||
                      !activeMainLaunchPlan?.canLaunch
                    }
                    aria-busy={launchProfiles.busyTargetId === activeMain.id}
                    title={
                      launchProfiles.busyTargetId !== null
                        ? '正在执行星球一键启动，请稍候…'
                        : !launchProfiles.supported
                          ? '当前运行环境暂不支持星球一键启动'
                          : activeMainLaunchPlan?.canLaunch
                            ? `一键启动「${activeMain.name}」的 ${activeMainLaunchPlan.launchableCount} 项（间隔 ${activeMainLaunchPlan.delayMs}ms）`
                            : `${activeMain.name}：${activeMainLaunchPlan?.disabledReason ?? '暂无可启动项'}`
                    }
                    onClick={() => requestLaunchTargetGroup(activeMain)}
                  >
                    <span className="rail-item-left">
                      {launchProfiles.busyTargetId === activeMain.id ? (
                        <Loader2 size={15} className="shrink-0 launch-spin-icon" />
                      ) : (
                        <Rocket size={15} className="shrink-0 rail-launch-icon" />
                      )}
                      <span className="rail-label truncate">
                        {launchProfiles.busyTargetId === activeMain.id
                          ? '启动中…'
                          : `一键启动 (${activeMainLaunchPlan?.launchableCount ?? 0})`}
                      </span>
                    </span>
                  </button>
                )}
                {api.createTarget && (
                  <button
                    id="btnAddSatelliteRail"
                    type="button"
                    className="rail-item"
                    onClick={() => set({ modalMode: { type: 'new-sat' } })}
                  >
                    <span className="rail-item-left">
                      <OrbitIcon size={15} className="shrink-0 text-purple-400" />
                      <span className="rail-label truncate">添加分类卫星</span>
                    </span>
                  </button>
                )}
                {api.pickExternalItems && (
                  <button
                    id="btnAddExternalRail"
                    type="button"
                    className="rail-item"
                    onClick={() =>
                      set({
                        modalMode: {
                          type: 'add-external',
                          defaultTargetId: openDrawerTarget?.id ?? activeMain?.id ?? null,
                        },
                      })
                    }
                  >
                    <span className="rail-item-left">
                      <Link2 size={15} className="shrink-0 text-teal-400" />
                      <span className="rail-label truncate">外部快捷方式</span>
                    </span>
                  </button>
                )}
                <button
                  ref={settingsBtnRef}
                  id="btnOpenSettings"
                  type="button"
                  className={`rail-item${settings.open ? ' active' : ''}`}
                  title="系统设置"
                  aria-label="打开设置"
                  aria-haspopup="dialog"
                  aria-expanded={settings.open}
                  onClick={() => {
                    if (settings.open) {
                      if (configBackupController.isBusy()) return
                      setHotkeyRecording(false)
                      configBackupController.resetTransientState()
                      settingsController.cancel()
                      return
                    }
                    set({
                      modalMode: null,
                      launchConfigTargetId: null,
                      launchConfirmTargetId: null,
                      launchConfigError: null,
                      contextMenu: null,
                      itemMetaEditId: null,
                      itemMetaError: null,
                      missingCleanupIds: null,
                      usageClearConfirmOpen: false,
                      autoRulesModalOpen: false,
                    })
                    settingsController.open('general')
                    if (api.getSettings || api.getHotkeySettings) {
                      void settingsController.load(true)
                    }
                  }}
                >
                  <span className="rail-item-left">
                    <Settings size={15} className="shrink-0 rail-settings-icon" />
                    <span className="rail-label truncate">设置</span>
                  </span>
                </button>
                <button
                  id="btnToggleMotion"
                  type="button"
                  className="rail-item"
                  onClick={() => {
                    const next = !userMotionEnabled
                    set({ userMotionEnabled: next })
                    showToast(next ? '已恢复星系轻量环绕' : '已暂停环绕与粒子动效', 'info')
                  }}
                >
                  <span className="rail-item-left">
                    {userMotionEnabled ? (
                      <Pause size={15} className="shrink-0 text-sky-400" />
                    ) : (
                      <Play size={15} className="shrink-0 text-amber-300" />
                    )}
                    <span id="motionLabel" className="rail-label truncate">
                      {userMotionEnabled ? '轻量环绕：运行' : '轻量环绕：省电暂停'}
                    </span>
                  </span>
                </button>
              </div>
            </div>

            <div className="nav-rail-footer">
              <div className={`resource-pill${userMotionEnabled ? '' : ' is-paused'}`}>
                <span
                  className={`resource-dot${motionActive ? ' is-running' : ''}`}
                  aria-hidden="true"
                />
                <span id="resourceBadge" className="backend-copy resource-text">
                  {userMotionEnabled ? '轻量运行' : '动效暂停'}
                </span>
              </div>
              <div className="backend-copy version-copy">Universe Box 0.4.4</div>
            </div>
          </aside>

          {/* Panoramic Deep-Space Bridge Main Canvas + Right Staging Bay */}
          <main
            className="bridge-canvas-wrap"
            id="bridgeWrap"
            ref={bridgeWrapRef}
            onClick={e => {
              if (
                openDrawerTarget &&
                !(e.target as HTMLElement).closest('#orbitDrawer') &&
                !(e.target as HTMLElement).closest('#singularityStage') &&
                !(e.target as HTMLElement).closest('.satellite-orb')
              ) {
                set(s => ({
                  openDrawerTarget: null,
                  drawerMultiSelectMode: false,
                  batchSelection:
                    s.batchSelection.scope === 'drawer'
                      ? clearBatchSelection()
                      : s.batchSelection,
                }))
              }
            }}
          >
            {/* Full-bleed 3D projected orbital particle & track canvas */}
            <canvas
              ref={canvasRef}
              id="orbitalCanvas"
              className="orbital-canvas"
              aria-hidden="true"
            />

            {/* Panoramic bridge viewport highlight border */}
            <div className="bridge-viewport-frame" aria-hidden="true" />

            {/* Central Galaxy Stage Section */}
            <section id="galaxyZone" className="galaxy-zone">
              {/* Top Floating Telemetry & Offline Pinyin Search Capsule */}
              <TelemetrySearchBar
                inputRef={searchInputRef}
                query={searchQuery}
                onQueryChange={handleSearchQueryChange}
                openSignal={searchOpenSignal}
                activeMain={activeMain}
                workspace={data}
                itemMetaMap={itemMeta.items}
                usageStatsMap={usageStats.items}
                globalSortMode={usageStats.sortMode}
                onEditPlanet={() => {
                  if (activeMain) {
                    set({ modalMode: { type: 'edit-planet', targetId: activeMain.id } })
                  }
                }}
                onSelectTarget={target => {
                  const mainId = resolveMainIdForTarget(targets, target.id)
                  const role = resolveTargetRole(target)
                  set({
                    activeMainId: mainId ?? activeMain?.id ?? null,
                    openDrawerTarget: {
                      type: role === 'main' ? 'main' : 'sat',
                      id: target.id,
                    },
                  })
                }}
                onLaunchItem={launch}
                onLocateItem={item => {
                  if (!item.targetId) {
                    set({ openDrawerTarget: null, desktopFilter: 'all' })
                    showToast(
                      `「${resolveItemDisplayName(item, itemMeta.items)}」位于桌面待整理区`,
                      'info',
                    )
                    return
                  }
                  const target = targets.find(t => t.id === item.targetId)
                  if (!target) return
                  const mainId = resolveMainIdForTarget(targets, target.id)
                  const role = resolveTargetRole(target)
                  set({
                    activeMainId: mainId ?? activeMain?.id ?? null,
                    openDrawerTarget: {
                      type: role === 'main' ? 'main' : 'sat',
                      id: target.id,
                    },
                  })
                }}
                onRemoveExternal={removeExternal}
                onContextMenuItem={handleOpenItemContextMenu}
              />

              {error && (
                <div role="alert" className="bridge-error-banner">
                  {error}
                </div>
              )}

              {/* Batch Drag Visual Indicator Badge ("移动 N 项") */}
              {drag.draggingItemIds.length > 1 && !drag.externalDragActive && (
                <div
                  id="batchDragIndicator"
                  className="batch-drag-indicator"
                  role="status"
                  aria-live="polite"
                >
                  <span className="batch-drag-badge">
                    移动 {drag.draggingItemIds.length} 项
                  </span>
                  <span className="batch-drag-hint">
                    {drag.dragOverKind === 'staging'
                      ? '松手移回桌面待整理区'
                      : drag.dragOverTargetId
                        ? `松手归类至「${targets.find(t => t.id === drag.dragOverTargetId)?.name ?? '目标星球'}」`
                        : '拖放至左侧星系主星/卫星、轨道星球或待整理区'}
                  </span>
                </div>
              )}

              {/* Central Nebula Crystal Main Planet + Orbiting Satellites + 3D Canvas */}
              <OrbitStage
                bridgeWrapRef={bridgeWrapRef}
                canvasRef={canvasRef}
                mainStar={activeMain}
                satellites={activeSatellites}
                counts={counts}
                openDrawerTarget={openDrawerTarget}
                motionActive={motionActive}
                appearance={effectiveAppearance}
                draggingItemId={drag.draggingItemId}
                draggingBatchCount={drag.draggingItemIds.length}
                externalDragActive={drag.externalDragActive}
                dragOverTargetId={drag.dragOverTargetId}
                shockwaveTick={shockwaveTick}
                onMotionPhaseChange={handleMotionPhaseChange}
                onSelectMain={handleSelectMain}
                onSelectSatellite={handleSelectSatellite}
                onContextMenuTarget={handleOpenTargetContextMenu}
                onDragEnterTarget={handleDragEnterStageTarget}
                onDragLeaveTarget={handleDragLeaveStageTarget}
                onDropOnTarget={handleDropOnTarget}
                onExternalDropOnTarget={handleExternalDropOnTarget}
              />

              {/* Main Planet / Satellite Content Drawer */}
              <OrbitDrawer
                openDrawerTarget={openDrawerTarget}
                activeMain={activeMain}
                allTargets={targets}
                mainStars={mainStars}
                items={drawerItems}
                itemMetaMap={itemMeta.items}
                sortMode={usageStats.sortMode}
                usageStatsMap={usageStats.items}
                hasUsageStats={hasUsageStats}
                busyClearingUsage={usageStats.busyClearing}
                draggingItemId={drag.draggingItemId}
                draggingItemIds={drag.draggingItemIds}
                batchSelection={batchSelection}
                multiSelectMode={drawerMultiSelectMode}
                busyBatchAssign={busyBatchAssign}
                canPin={Boolean(api.setPinned)}
                canUpdateTarget={Boolean(api.updateTarget)}
                canPickExternal={Boolean(api.pickExternalItems)}
                canRemoveExternal={Boolean(api.removeExternalItem)}
                launchPlan={drawerLaunchPlan}
                canLaunchGroup={launchProfiles.supported}
                isLaunchingThisTarget={Boolean(
                  openDrawerTarget && launchProfiles.busyTargetId === openDrawerTarget.id,
                )}
                isAnyLaunching={launchProfiles.busyTargetId !== null}
                onClose={handleCloseDrawer}
                onChangeSortMode={handleSelectSortMode}
                onRequestClearUsage={handleRequestClearUsage}
                onToggleMultiSelectMode={handleToggleDrawerMultiSelect}
                onItemSelectionClick={handleDrawerSelectionClick}
                onSelectAllVisible={handleSelectAllDrawer}
                onClearSelection={handleClearBatchSelection}
                onReconcileSelection={handleReconcileDrawerSelection}
                onBatchAssign={handleBatchAssign}
                onLaunchItem={launch}
                onContextMenuItem={handleOpenItemContextMenu}
                onOpenMissingCleanup={handleOpenMissingCleanup}
                onLaunchGroup={handleLaunchGroupFromDrawer}
                onOpenLaunchConfig={handleOpenLaunchConfig}
                onTogglePinItem={handleTogglePinItem}
                onTogglePinTarget={handleTogglePinTarget}
                onAssignItem={handleAssignFromDrawer}
                onRemoveExternal={removeExternal}
                onDragStartItem={beginInternalDrag}
                onDragEndItem={clearDragState}
                onCustomizeSat={handleCustomizeSat}
                onOpenAddExternal={handleOpenAddExternal}
              />

              {/* Bottom Floating Obsidian Glass Command Dock */}
              <div id="commandDock" className="command-dock">
                <div className="dock-pinned-zone custom-scroll">
                  <span className="dock-pinned-label">
                    <Pin size={13} />
                    <span className="dock-pinned-word">置顶</span>
                  </span>
                  <div id="pinnedDockList" className="dock-pinned-list">
                    {pinnedDockItems.length === 0 ? (
                      <span className="dock-pinned-empty">点主星球或卫星置顶常用 App</span>
                    ) : (
                      pinnedDockItems.map(item => {
                        const Icon =
                          item.kind === 'folder'
                            ? Folder
                            : item.kind === 'shortcut'
                              ? ArrowUpRight
                              : File
                        const dockLabel = resolveItemDisplayName(item, itemMeta.items)
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className="dock-pill-btn"
                            title={buildItemTooltip(item, itemMeta.items, '点击启动，右键打开实用菜单')}
                            onClick={() => launch(item)}
                            onContextMenu={e => {
                              e.preventDefault()
                              e.stopPropagation()
                              handleOpenItemContextMenu(item, e.clientX, e.clientY)
                            }}
                          >
                            {item.iconUrl ? (
                              <img
                                src={item.iconUrl}
                                alt=""
                                width={15}
                                height={15}
                                loading="lazy"
                                decoding="async"
                                draggable={false}
                                className="dock-item-img"
                              />
                            ) : (
                              <Icon size={14} className="text-sky-300 shrink-0" />
                            )}
                            <span className="truncate max-w-[110px]">{dockLabel}</span>
                          </button>
                        )
                      })
                    )}
                  </div>
                </div>

                <div className="dock-divider" aria-hidden="true" />

                <button
                  type="button"
                  id="btnRollback"
                  disabled={rollbackStack.length === 0}
                  className="dock-pill-btn"
                  title="回退上一次桌面整理"
                  onClick={handleRollback}
                >
                  <Undo2 size={14} className="text-amber-300" />
                  <span>回退</span>
                  {rollbackStack.length > 0 && (
                    <span id="rollbackCount" className="rollback-badge">
                      {rollbackStack.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  id="btnAutoOrganize"
                  className="dock-trigger-btn"
                  onClick={handleAutoOrganize}
                >
                  <Sparkles size={15} className="text-sky-200" />
                  <span>一键整理桌面</span>
                </button>
              </div>
            </section>

            {/* Right Floating Glass Staging Bay (~274px) */}
            <StagingBay
              items={items}
              itemMetaMap={itemMeta.items}
              sortMode={usageStats.sortMode}
              usageStatsMap={usageStats.items}
              hasUsageStats={hasUsageStats}
              busyClearingUsage={usageStats.busyClearing}
              filter={desktopFilter}
              fileExtQuery={fileExtQuery}
              fileExtExact={fileExtExact}
              draggingItemId={drag.draggingItemId}
              draggingItemIds={drag.draggingItemIds}
              isStagingDropActive={Boolean(
                drag.draggingItemId &&
                  drag.dragOverKind === 'staging' &&
                  drag.dragOverTargetId === '__staging__',
              )}
              batchSelection={batchSelection}
              multiSelectMode={stagingMultiSelectMode}
              busyBatchAssign={busyBatchAssign}
              allTargets={targets}
              mainStars={mainStars}
              quickAssignTargetId={quickAssignTarget?.id ?? null}
              quickAssignLabel={quickAssignTarget?.name ?? '主星球'}
              hasData={Boolean(data)}
              busyCleanup={itemMeta.busyCleanup}
              autoRuleSuggestions={autoRules.suggestions}
              busyApplyingAutoRules={autoRules.busyApplying}
              autoRulesButtonRef={autoRulesBtnRef}
              onChangeFilter={handleChangeFilter}
              onChangeFileExt={handleChangeFileExt}
              onChangeSortMode={handleSelectSortMode}
              onRequestClearUsage={handleRequestClearUsage}
              onRefresh={handleRefreshStaging}
              onOpenAutoRules={handleOpenAutoRules}
              onApplyAllSuggestions={handleApplyAllSuggestions}
              onApplySingleSuggestion={handleApplySingleSuggestion}
              onToggleMultiSelectMode={handleToggleStagingMultiSelect}
              onItemSelectionClick={handleStagingSelectionClick}
              onSelectAllVisible={handleSelectAllStaging}
              onClearSelection={handleClearBatchSelection}
              onReconcileSelection={handleReconcileStagingSelection}
              onBatchAssign={handleBatchAssign}
              onDragStartItem={beginInternalDrag}
              onDragEndItem={clearDragState}
              onDragEnterStaging={handleDragEnterStaging}
              onDragLeaveStaging={handleDragLeaveStaging}
              onDropToStaging={handleDropToStaging}
              onQuickAssign={handleQuickAssign}
              onLaunchItem={launch}
              onContextMenuItem={handleOpenItemContextMenu}
              onOpenMissingCleanup={handleOpenMissingCleanup}
            />

            {/* Floating Toast Feedback (isolated store subscription to avoid full-App re-renders) */}
            <BridgeToast />
          </main>
        </div>

        {/* Unified Deep-Space Modal */}
        <BridgeModal
          mode={modalMode}
          activeMain={activeMain}
          allTargets={targets}
          mainStars={mainStars}
          activeSatellites={activeSatellites}
          onClose={() => set({ modalMode: null })}
          onCreatePlanet={createPlanet}
          onUpdateTarget={updateTarget}
          onCreateSatellite={createSatellite}
          onDeleteTarget={deleteTarget}
          onReorderTargets={reorderTargets}
          onTogglePinTarget={target =>
            togglePin('target', target.id, !target.pinned, target.name)
          }
          onPickExternal={pickExternal}
        />

        {/* Planet / Satellite Scene Launch Config & >5 Safety Confirm Modals */}
        <LaunchProfileModal
          target={launchConfigTarget}
          items={items}
          itemMetaMap={itemMeta.items}
          profiles={launchProfiles.profiles}
          supported={launchProfiles.supported}
          busySaving={launchProfiles.busySaving}
          demo={demo}
          error={launchConfigError}
          onClose={() => set({ launchConfigTargetId: null, launchConfigError: null })}
          onSave={handleSaveLaunchProfile}
          onResetDefault={handleResetLaunchProfile}
        />

        <LaunchConfirmModal
          target={launchConfirmTarget}
          plan={launchConfirmPlan}
          itemMetaMap={itemMeta.items}
          busyLaunching={launchProfiles.busyTargetId !== null}
          onClose={() => set({ launchConfirmTargetId: null })}
          onConfirm={target => {
            set({ launchConfirmTargetId: null })
            executeLaunchTargetGroup(target)
          }}
        />

        {/* Feature 3: Unified Compact Context Menu, Alias/Note Editor & Missing Cleanup Confirm */}
        <ItemContextMenu
          request={contextMenu}
          itemMetaMap={itemMeta.items}
          targetLaunchPlan={contextTargetLaunchPlan}
          targetItemCount={
            contextMenu?.kind === 'target' ? (counts.get(contextMenu.target.id) ?? 0) : 0
          }
          targetMissingExternalItems={contextTargetMissingExternalItems}
          targetDrawerOpen={Boolean(
            contextMenu?.kind === 'target' && openDrawerTarget?.id === contextMenu.target.id,
          )}
          canPin={Boolean(api.setPinned)}
          canUpdateTarget={Boolean(api.updateTarget)}
          canPickExternal={Boolean(api.pickExternalItems)}
          canLaunchGroup={launchProfiles.supported}
          isAnyLaunching={launchProfiles.busyTargetId !== null}
          onClose={handleCloseContextMenu}
          onItemAction={handleItemContextAction}
          onToggleTargetDrawer={target => {
            if (resolveTargetRole(target) === 'main') {
              handleSelectMain(target.id)
            } else {
              handleSelectSatellite(target.id)
            }
          }}
          onLaunchTargetGroup={handleLaunchGroupFromDrawer}
          onOpenTargetLaunchConfig={handleOpenLaunchConfig}
          onTogglePinTarget={handleTogglePinTarget}
          onOpenAddExternal={handleOpenAddExternal}
          onCustomizeTarget={target => {
            if (resolveTargetRole(target) === 'main') {
              set({ modalMode: { type: 'edit-planet', targetId: target.id } })
            } else {
              handleCustomizeSat(target.id)
            }
          }}
          onCleanupTargetMissing={handleOpenMissingCleanup}
        />

        <ItemMetaModal
          item={itemMetaEditItem}
          itemMetaMap={itemMeta.items}
          supported={itemMeta.supported}
          busySaving={itemMeta.busySaving}
          demo={demo}
          error={itemMetaError}
          onClose={() => set({ itemMetaEditId: null, itemMetaError: null })}
          onSave={handleSaveItemMeta}
          onClearMeta={handleClearItemMeta}
        />

        <MissingCleanupModal
          items={missingCleanupItems}
          allTargets={targets}
          itemMetaMap={itemMeta.items}
          busyCleanup={itemMeta.busyCleanup}
          onClose={() => set({ missingCleanupIds: null })}
          onConfirm={handleConfirmMissingCleanup}
        />

        <UsageClearModal
          open={usageClearConfirmOpen}
          trackedCount={trackedUsageCount}
          busyClearing={usageStats.busyClearing}
          demo={demo}
          onClose={() => set({ usageClearConfirmOpen: false })}
          onConfirm={handleConfirmClearUsage}
        />

        <AutoRulesModal
          open={autoRulesModalOpen}
          config={autoRules.config}
          workspace={data}
          allTargets={targets}
          mainStars={mainStars}
          activeMainId={activeMain?.id ?? null}
          itemMetaMap={itemMeta.items}
          supported={autoRules.supported}
          busySaving={autoRules.busySaving}
          busyApplying={autoRules.busyApplying}
          demo={demo}
          error={autoRules.error}
          onPreviewDraft={handlePreviewDraftRules}
          onSave={handleSaveAutoRules}
          onApply={handleApplyAutoRulesFromModal}
          onClose={handleCloseAutoRules}
        />

        {/* Compact Settings Panel (General: Autostart + Global Hotkey; Appearance: Live Preview; Backup: Local JSON Export/Import) */}
        <SettingsPanel
          state={settings}
          backup={configBackup}
          isAppearanceDirty={appearanceDirty}
          isHotkeyDirty={hotkeyDirty}
          isRecordingHotkey={hotkeyRecording}
          demo={demo}
          onSetTab={tab => settingsController.setTab(tab)}
          onUpdateDraft={patch => settingsController.updateDraft(patch)}
          onUpdateHotkeyDraft={patch => settingsController.updateHotkeyDraft(patch)}
          onResetHotkeyDefault={() => settingsController.resetHotkeyDraftToDefault()}
          onRecordingHotkeyChange={setHotkeyRecording}
          onToggleAutostart={nextEnabled => {
            void settingsController.toggleAutostart(nextEnabled).then(res => {
              if (res.ok) {
                showToast(
                  nextEnabled
                    ? demo
                      ? '已在预览中开启开机自启动（未改系统）'
                      : '已开启当前 Windows 用户登录自启动'
                    : demo
                      ? '已在预览中关闭开机自启动（未改系统）'
                      : '已关闭当前 Windows 用户登录自启动',
                  'info',
                )
              } else {
                showToast(res.message ?? '切换开机自启动失败，已重读实际状态', 'error')
              }
            })
          }}
          onRefreshSettings={() => {
            void settingsController.load(false).then(ok => {
              if (ok) showToast('已重新读取实际设置状态', 'info')
            })
          }}
          onSaveSettings={() => {
            void settingsController.saveAll().then(res => {
              if (res.ok) {
                if (res.savedAppearance && res.savedHotkey) {
                  showToast('外观与全局快捷键设置已保存', 'info')
                } else if (res.savedHotkey) {
                  showToast(
                    demo
                      ? '已在预览中保存全局快捷键设置（未注册系统热键）'
                      : '全局快捷键设置已保存',
                    'info',
                  )
                } else if (res.savedAppearance) {
                  showToast('外观设置已保存，重启后自动恢复', 'info')
                }
                settingsBtnRef.current?.focus()
              } else {
                showToast(res.message ?? '保存设置失败，请检查错误提示', 'error')
              }
            })
          }}
          onResetAppearance={() => {
            void settingsController.resetAppearance().then(res => {
              if (res.ok) {
                showToast('已恢复默认深空外观（自启与快捷键未变更）', 'info')
              } else {
                showToast(res.message ?? '重置外观失败，已重读实际状态', 'error')
              }
            })
          }}
          onSetIncludeUsageStats={include => configBackupController.setIncludeUsageStats(include)}
          onExportConfig={() => {
            void configBackupController.exportNow().then(outcome => {
              if (!outcome.ok) {
                showToast(outcome.message, 'error')
                return
              }
              if (outcome.cancelled) return
              showToast(
                demo
                  ? `已在预览中导出虚拟配置备份（${outcome.result.sectionsIncluded.length} 个分区）`
                  : `配置已导出至本地 JSON（${outcome.result.sectionsIncluded.length} 个分区）`,
                'info',
              )
            })
          }}
          onPickImportConfig={() => {
            void configBackupController.pickForImport().then(outcome => {
              if (!outcome.ok) {
                showToast(outcome.message, 'error')
              }
            })
          }}
          onToggleImportSection={section => configBackupController.toggleImportSection(section)}
          onSelectAllImportSections={() => {
            const avail = configBackupController.getState().pendingImport?.availableSections
            if (avail) {
              configBackupController.setImportSections(avail)
            }
          }}
          onCancelImportPreview={() => configBackupController.cancelPendingImport()}
          onConfirmImportConfig={() => {
            void configBackupController.confirmImport().then(async outcome => {
              if (!outcome.ok) {
                showToast(outcome.message, 'error')
                return
              }
              const res = outcome.result
              await applyWorkspaceSnapshotOrRefresh(res.snapshot)
              settingsController.hydrateFromImport(res.appearance, res.hotkey)
              if (res.autoRules) {
                autoRulesController.hydrateConfig(res.autoRules)
              }
              void autoRulesController.refreshPreview(res.snapshot)
              if (api.getLaunchProfiles && launchController.getState().supported) {
                void launchController.load(true)
              }
              if (api.getItemMeta && itemMetaController.getState().supported) {
                void itemMetaController.load(true)
              }
              if (api.getUsageStats && usageStatsController.getState().supported) {
                void usageStatsController.load(true)
              }
              triggerShockwave()
              showToast(
                `已还原配置（${formatSectionLabelList(res.importedSections)}）`,
                'info',
              )
            })
          }}
          onCancel={() => {
            if (configBackupController.isBusy()) return
            setHotkeyRecording(false)
            configBackupController.resetTransientState()
            settingsController.cancel()
            settingsBtnRef.current?.focus()
          }}
        />
      </div>
    )
  }

  root.render(<App />)
  void session.start()
  if (api.getSettings || api.getHotkeySettings) {
    void settingsController.load(true)
  }
  if (api.getLaunchProfiles) {
    void launchController.load(true)
  }
  if (api.getItemMeta) {
    void itemMetaController.load(true)
  }
  if (api.getUsageStats) {
    void usageStatsController.load(true)
  }
  if (api.getAutoRules) {
    void autoRulesController.load(true)
  }
  window.addEventListener('pagehide', session.stop)
  function restore(event: PageTransitionEvent) {
    if (event.persisted) void session.start()
  }
  window.addEventListener('pageshow', restore)
  return () => {
    if (toastTimer) clearTimeout(toastTimer)
    if (coldStartRetryTimer) clearTimeout(coldStartRetryTimer)
    if (dragStartRafId !== null) cancelAnimationFrame(dragStartRafId)
    session.stop()
    window.removeEventListener('pagehide', session.stop)
    window.removeEventListener('pageshow', restore)
  }
}
