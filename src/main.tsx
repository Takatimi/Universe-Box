import { useEffect, useMemo, useRef, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { create } from 'zustand'
import {
  ArrowUpRight,
  File,
  Folder,
  Globe,
  Link2,
  Orbit as OrbitIcon,
  Pause,
  Pin,
  Play,
  Plus,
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
import { BridgeModal, type BridgeModalMode } from './BridgeModal'
import {
  encodeSatelliteTheme,
  getPlanetVisualType,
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
import * as mock from './mock'
import type {
  AppearanceSettings,
  DesktopItem,
  PickMode,
  PinKind,
  SettingsSnapshot,
  Target,
  TargetPatch,
  TargetRole,
  Workspace,
} from './native/types'
import { OrbitDrawer } from './OrbitDrawer'
import { OrbitStage, type OpenDrawerTarget } from './OrbitStage'
import { createSession } from './session'
import { SettingsPanel } from './SettingsPanel'
import { StagingBay } from './StagingBay'
import { TelemetrySearchBar } from './TelemetrySearchBar'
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
  userMotionEnabled: boolean
  windowVisible: boolean
  drag: DragClassifyState
  modalMode: BridgeModalMode
  settings: SettingsControllerState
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
    if (code === 'ITEM_NOT_FOUND') return '项目已变更或失效，请刷新后重试'
    if (code === 'TARGET_NOT_FOUND') return '目标星球或卫星不存在，请刷新'
    if (code === 'IO_ERROR') return '归类数据持久化失败，已保留原状态'
    if (code === 'ACCESS_DENIED') return '权限不足，操作未能完成'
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
  let dragStartRafId: number | null = null

  function clearDragState() {
    draggingItemIdRef = null
    if (dragStartRafId !== null) {
      cancelAnimationFrame(dragStartRafId)
      dragStartRafId = null
    }
    set({ drag: cancelOrEndDrag() })
  }

  function beginInternalDrag(itemId: string) {
    const cleaned = itemId.trim()
    if (!cleaned) return
    draggingItemIdRef = cleaned
    if (dragStartRafId !== null) {
      cancelAnimationFrame(dragStartRafId)
    }
    dragStartRafId = requestAnimationFrame(() => {
      dragStartRafId = null
      if (draggingItemIdRef === cleaned) {
        set({ drag: startDragItem(cleaned) })
      }
    })
  }

  const settingsController = createSettingsController(api, nextSettings => {
    set({ settings: nextSettings })
  })

  const useStore = create<State>(() => ({
    activeMainId: null,
    openDrawerTarget: null,
    desktopFilter: 'all',
    fileExtQuery: ALL_FILE_EXTENSIONS,
    fileExtExact: false,
    userMotionEnabled: true,
    windowVisible: demo,
    drag: INITIAL_DRAG_STATE,
    modalMode: null,
    settings: settingsController.getState(),
    rollbackStack: [],
    shockwaveTick: 0,
    toast: null,
  }))
  const set = useStore.setState

  function showToast(text: string, tone: 'info' | 'error' = 'info') {
    const id = ++toastSeq
    set({ toast: { id, text, tone } })
    if (toastTimer) clearTimeout(toastTimer)
    toastTimer = setTimeout(() => {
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
      set({
        data,
        error: undefined,
        activeMainId: nextMainId,
        openDrawerTarget: drawerStillValid ? state.openDrawerTarget : null,
      })
      if (!settingsController.getState().loaded && api.getSettings) {
        void settingsController.load(true)
      }
    },
    visible => set({ windowVisible: visible }),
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

  function handleDropOnTarget(
    targetId: string,
    kind: 'main' | 'satellite',
    transferredId: string | null,
  ) {
    const state = useStore.getState()
    const itemId = transferredId || draggingItemIdRef || state.drag.draggingItemId
    // Always clear drag & highlight immediately so motion resumes & no stale highlight remains
    clearDragState()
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

  function handleDropToStaging(transferredId: string | null) {
    const state = useStore.getState()
    const itemId = transferredId || draggingItemIdRef || state.drag.draggingItemId
    clearDragState()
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
    if (item.missing) {
      showToast(
        item.source === 'external'
          ? `外部引用失联：${item.name}，可点击移除按钮清理引用`
          : `快捷方式目标已失联：${item.name}，请检查桌面原快捷方式目标`,
        'error',
      )
      return
    }
    api
      .launchItem(item.id)
      .then(() => {
        triggerShockwave()
        showToast(demo ? `正在极速启动：${item.name}` : `已请求启动：${item.name}`, 'info')
      })
      .catch(fail)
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
      () => api.removeExternalItem!(item.id),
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

  function App() {
    const {
      data,
      activeMainId,
      openDrawerTarget,
      desktopFilter,
      fileExtQuery,
      fileExtExact,
      userMotionEnabled,
      windowVisible,
      drag,
      modalMode,
      settings,
      rollbackStack,
      shockwaveTick,
      toast,
      error,
    } = useStore()

    const bridgeWrapRef = useRef<HTMLElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const searchInputRef = useRef<HTMLInputElement>(null)
    const settingsBtnRef = useRef<HTMLButtonElement>(null)
    const [reducedMotion, setReducedMotion] = useState(false)

    const effectiveAppearance = settings.open
      ? settings.draftAppearance
      : settings.savedAppearance
    const settingsDirty = !isSameAppearance(settings.draftAppearance, settings.savedAppearance)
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

    // Watch browser visibilitychange / blur / focus for low-CPU pausing
    useEffect(() => {
      if (!demo) return
      const syncVis = () => {
        set({ windowVisible: !document.hidden })
      }
      document.addEventListener('visibilitychange', syncVis)
      return () => document.removeEventListener('visibilitychange', syncVis)
    }, [])

    // Global keyboard shortcuts: Ctrl+K / '/' focuses telemetry search; Escape cancels drag or closes modal/drawer
    useEffect(() => {
      function onKeyDown(e: KeyboardEvent) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault()
          searchInputRef.current?.focus()
          searchInputRef.current?.select()
          return
        }
        if (e.key === 'Escape') {
          const st = useStore.getState()
          if (isAnyDragActive(st.drag) || draggingItemIdRef !== null) {
            e.preventDefault()
            // Strict requirement: cancelling drag NEVER calls assignItem(itemId, null) or commitExternalDrop
            const wasExternal = st.drag.externalDragActive
            clearDragState()
            if (wasExternal) {
              showToast('已取消外部拖入（原件未变动）', 'info')
            }
            return
          }
          if (st.settings.open) {
            e.preventDefault()
            if (!st.settings.busyAppearance) {
              settingsController.cancel()
              settingsBtnRef.current?.focus()
            }
            return
          }
          if (st.modalMode) {
            e.preventDefault()
            set({ modalMode: null })
            return
          }
          if (st.openDrawerTarget) {
            e.preventDefault()
            set({ openDrawerTarget: null })
            return
          }
        }
        if (e.key === '/' && !e.ctrlKey && !e.metaKey && !e.altKey) {
          if (useStore.getState().settings.open) return
          const tag = (e.target as HTMLElement | null)?.tagName
          if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
            e.preventDefault()
            searchInputRef.current?.focus()
          }
        }
      }
      window.addEventListener('keydown', onKeyDown)
      return () => window.removeEventListener('keydown', onKeyDown)
    }, [])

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
          '[data-drop-target="main"], [data-drop-target="satellite"], [data-drop-target="main-rail"]',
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

    // Drawer items sorted by pinned + pinOrder + name
    const drawerItems = useMemo(() => {
      if (!openDrawerTarget) return []
      return sortItems(items.filter(i => i.targetId === openDrawerTarget.id))
    }, [items, openDrawerTarget])

    // Motion is active only when user enabled it, window visible, no reduced-motion, AND NOT dragging
    const motionActive = isOrbitMotionActive({
      userMotionEnabled,
      windowVisible,
      draggingItemId: drag.draggingItemId,
      externalDragActive: drag.externalDragActive,
      reducedMotion,
    })
    const anyDragActive = isAnyDragActive(drag)

    // Quick-put destination: open drawer target if any, else active main planet
    const quickAssignTarget = useMemo(() => {
      if (openDrawerTarget) {
        return targets.find(t => t.id === openDrawerTarget.id) ?? activeMain
      }
      return activeMain
    }, [openDrawerTarget, targets, activeMain])

    return (
      <div
        id="appShell"
        data-appearance-theme={effectiveAppearance.theme}
        className={`app-shell${!demo ? ' is-native' : ''}${!motionActive ? ' motion-paused' : ''}${!effectiveAppearance.soft_motion ? ' soft-motion-off' : ''}${anyDragActive ? ' is-dragging-item' : ''}${drag.externalDragActive ? ' is-external-dragging' : ''}`}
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

              <nav id="planetRailList" className="planet-rail-list custom-scroll" aria-label="主星球列表">
                {mainStars.map(star => {
                  const active = star.id === activeMain?.id
                  const starSats = getSatellitesForMain(targets, star.id)
                  const total =
                    (counts.get(star.id) ?? 0) +
                    starSats.reduce((sum, s) => sum + (counts.get(s.id) ?? 0), 0)
                  const visual = getPlanetVisualType(star.planetTheme, star.id)
                  const isRailDropActive = Boolean(anyDragActive && drag.dragOverTargetId === star.id)
                  return (
                    <button
                      key={star.id}
                      type="button"
                      data-drop-target="main-rail"
                      data-target-id={star.id}
                      data-drop-active={isRailDropActive ? 'true' : 'false'}
                      className={`rail-item${active ? ' active' : ''}${isRailDropActive ? ' drop-active' : ''}`}
                      aria-pressed={active}
                      onClick={() =>
                        set({
                          activeMainId: star.id,
                          openDrawerTarget: null,
                        })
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
                                ? startDragItem(draggingItemIdRef)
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
                        set(s => {
                          const base = isExt
                            ? s.drag.externalDragActive
                              ? s.drag
                              : startExternalDrag(e.dataTransfer?.files?.length ?? 0)
                            : s.drag.draggingItemId
                              ? s.drag
                              : draggingItemIdRef
                                ? startDragItem(draggingItemIdRef)
                                : s.drag
                          return { drag: enterDragTarget(base, star.id, 'main') }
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
                        const transferredId = (custom && custom.trim()) || (plain && plain.trim()) || null
                        handleDropOnTarget(star.id, 'main', transferredId)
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
                      <span className="rail-count">{total}</span>
                    </button>
                  )
                })}
              </nav>

              <div className="rail-aux-group">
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
                      settingsController.cancel()
                      return
                    }
                    set({ modalMode: null })
                    settingsController.open('general')
                    if (api.getSettings) {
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
                  className={`resource-dot${userMotionEnabled ? ' is-running' : ''}`}
                  aria-hidden="true"
                />
                <span id="resourceBadge" className="backend-copy resource-text">
                  {userMotionEnabled ? '轻量运行' : '动效暂停'}
                </span>
              </div>
              <div className="backend-copy version-copy">Universe Box 0.1.0</div>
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
                set({ openDrawerTarget: null })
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
                activeMain={activeMain}
                workspace={data}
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
                    showToast(`「${item.name}」位于桌面待整理区`, 'info')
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
              />

              {error && (
                <div role="alert" className="bridge-error-banner">
                  {error}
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
                externalDragActive={drag.externalDragActive}
                dragOverTargetId={drag.dragOverTargetId}
                shockwaveTick={shockwaveTick}
                onSelectMain={mainId =>
                  set(s => ({
                    openDrawerTarget:
                      s.openDrawerTarget?.type === 'main' && s.openDrawerTarget.id === mainId
                        ? null
                        : { type: 'main', id: mainId },
                  }))
                }
                onSelectSatellite={satId =>
                  set(s => ({
                    openDrawerTarget:
                      s.openDrawerTarget?.type === 'sat' && s.openDrawerTarget.id === satId
                        ? null
                        : { type: 'sat', id: satId },
                  }))
                }
                onDragEnterTarget={(targetId, kind, isExternal) =>
                  set(s => {
                    const base = isExternal
                      ? s.drag.externalDragActive
                        ? s.drag
                        : startExternalDrag(s.drag.externalFileCount)
                      : s.drag.draggingItemId
                        ? s.drag
                        : draggingItemIdRef
                          ? startDragItem(draggingItemIdRef)
                          : s.drag
                    return { drag: enterDragTarget(base, targetId, kind) }
                  })
                }
                onDragLeaveTarget={targetId =>
                  set(s => ({ drag: leaveDragTarget(s.drag, targetId) }))
                }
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
                draggingItemId={drag.draggingItemId}
                canPin={Boolean(api.setPinned)}
                canUpdateTarget={Boolean(api.updateTarget)}
                canPickExternal={Boolean(api.pickExternalItems)}
                canRemoveExternal={Boolean(api.removeExternalItem)}
                onClose={() => set({ openDrawerTarget: null })}
                onLaunchItem={launch}
                onTogglePinItem={item => togglePin('item', item.id, !item.pinned, item.name)}
                onTogglePinTarget={target =>
                  togglePin('target', target.id, !target.pinned, target.name)
                }
                onAssignItem={(itemId, targetId) => assign(itemId, targetId)}
                onRemoveExternal={removeExternal}
                onDragStartItem={beginInternalDrag}
                onDragEndItem={clearDragState}
                onCustomizePlanet={() => {
                  if (activeMain) {
                    set({ modalMode: { type: 'edit-planet', targetId: activeMain.id } })
                  }
                }}
                onCustomizeSat={satId => set({ modalMode: { type: 'edit-sat', targetId: satId } })}
                onOpenAddExternal={targetId =>
                  set({ modalMode: { type: 'add-external', defaultTargetId: targetId } })
                }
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
                        return (
                          <button
                            key={item.id}
                            type="button"
                            className="dock-pill-btn"
                            title={item.name}
                            onClick={() => launch(item)}
                          >
                            {item.iconUrl ? (
                              <img
                                src={item.iconUrl}
                                alt=""
                                draggable={false}
                                className="dock-item-img"
                              />
                            ) : (
                              <Icon size={14} className="text-sky-300 shrink-0" />
                            )}
                            <span className="truncate max-w-[110px]">{item.name}</span>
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
              filter={desktopFilter}
              fileExtQuery={fileExtQuery}
              fileExtExact={fileExtExact}
              draggingItemId={drag.draggingItemId}
              isStagingDropActive={Boolean(
                drag.draggingItemId &&
                  drag.dragOverKind === 'staging' &&
                  drag.dragOverTargetId === '__staging__',
              )}
              allTargets={targets}
              mainStars={mainStars}
              quickAssignTargetId={quickAssignTarget?.id ?? null}
              quickAssignLabel={quickAssignTarget?.name ?? '主星球'}
              hasData={Boolean(data)}
              onChangeFilter={filter => set({ desktopFilter: filter })}
              onChangeFileExt={(query, exact) => set({ fileExtQuery: query, fileExtExact: exact })}
              onRefresh={() => (data ? void session.update(api.getWorkspace) : void session.start())}
              onDragStartItem={beginInternalDrag}
              onDragEndItem={clearDragState}
              onDragEnterStaging={() => {
                const activeId = draggingItemIdRef || useStore.getState().drag.draggingItemId
                if (!activeId) return
                const draggedItem = useStore.getState().data?.items.find(i => i.id === activeId)
                // Only highlight StagingBay when dragging an assigned item back to unbind
                if (!draggedItem || draggedItem.targetId === null) return
                set(s => {
                  const base = s.drag.draggingItemId ? s.drag : startDragItem(activeId)
                  return { drag: enterDragTarget(base, '__staging__', 'staging') }
                })
              }}
              onDragLeaveStaging={() =>
                set(s => ({ drag: leaveDragTarget(s.drag, '__staging__') }))
              }
              onDropToStaging={handleDropToStaging}
              onQuickAssign={(itemId, targetId) => assign(itemId, targetId)}
              onLaunchItem={launch}
            />

            {/* Floating Toast Feedback */}
            <div
              id="bridgeToast"
              role="status"
              aria-live="polite"
              className={`bridge-toast${toast ? ' is-visible' : ''}${toast?.tone === 'error' ? ' is-error' : ''}`}
            >
              {toast?.text ?? ''}
            </div>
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

        {/* Compact Settings Panel (General: Windows Autostart + Appearance: Live Preview) */}
        <SettingsPanel
          state={settings}
          isDirty={settingsDirty}
          demo={demo}
          onSetTab={tab => settingsController.setTab(tab)}
          onUpdateDraft={patch => settingsController.updateDraft(patch)}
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
          onSaveAppearance={() => {
            void settingsController.saveDraft().then(res => {
              if (res.ok) {
                showToast('外观设置已保存，重启后自动恢复', 'info')
                settingsBtnRef.current?.focus()
              } else {
                showToast(res.message ?? '保存外观失败，已重读实际状态', 'error')
              }
            })
          }}
          onResetAppearance={() => {
            void settingsController.resetAppearance().then(res => {
              if (res.ok) {
                showToast('已恢复默认深空外观（自启与归类未变更）', 'info')
              } else {
                showToast(res.message ?? '重置外观失败，已重读实际状态', 'error')
              }
            })
          }}
          onCancel={() => {
            settingsController.cancel()
            settingsBtnRef.current?.focus()
          }}
        />
      </div>
    )
  }

  root.render(<App />)
  void session.start()
  if (api.getSettings) {
    void settingsController.load(true)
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
