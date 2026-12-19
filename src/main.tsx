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
  Sparkles,
  Undo2,
} from 'lucide-react'
import { BridgeModal, type BridgeModalMode } from './BridgeModal'
import {
  encodeSatelliteTheme,
  getPlanetVisualType,
  type PlanetVisualTypeId,
  type SatColorId,
  type SatEmblemTypeId,
} from './bridgeTheme'
import {
  cancelOrEndDrag,
  enterDragTarget,
  executeDropClassify,
  INITIAL_DRAG_STATE,
  isOrbitMotionActive,
  leaveDragTarget,
  planAutoOrganize,
  popRollbackBatch,
  pushRollbackBatch,
  startDragItem,
  type DragClassifyState,
  type RollbackBatch,
  type StagingFilter,
} from './dragClassify'
import { connectHost } from './host'
import * as mock from './mock'
import type {
  DesktopItem,
  PickMode,
  PinKind,
  Target,
  TargetPatch,
  TargetRole,
  Workspace,
} from './native/types'
import { OrbitDrawer } from './OrbitDrawer'
import { OrbitStage, type OpenDrawerTarget } from './OrbitStage'
import { createSession } from './session'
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
  userMotionEnabled: boolean
  windowVisible: boolean
  isMaximized: boolean
  drag: DragClassifyState
  modalMode: BridgeModalMode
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
    if (code === 'DUPLICATE_ITEM') return '所选外部项目已存在，未重复添加'
    if (code === 'UNSUPPORTED_FILE') return '不支持该文件类型或路径（仅限本地常规文件/文件夹）'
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

  const useStore = create<State>(() => ({
    activeMainId: null,
    openDrawerTarget: null,
    desktopFilter: 'all',
    userMotionEnabled: true,
    windowVisible: demo,
    isMaximized: !demo,
    drag: INITIAL_DRAG_STATE,
    modalMode: null,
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
    const msg = formatError(reason)
    set({ error: msg })
    showToast(msg, 'error')
  }

  const session = createSession<Workspace>(
    api,
    api.getWorkspace,
    data => {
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
    const itemId = transferredId || state.drag.draggingItemId
    // Always clear drag & highlight immediately so motion resumes & no stale highlight remains
    set({ drag: cancelOrEndDrag() })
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

  function launch(item: DesktopItem) {
    if (item.missing) {
      showToast(`外部原件已失联：${item.name}，可点击移除按钮清理引用`, 'error')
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
      userMotionEnabled,
      windowVisible,
      isMaximized,
      drag,
      modalMode,
      rollbackStack,
      shockwaveTick,
      toast,
      error,
    } = useStore()

    const bridgeWrapRef = useRef<HTMLElement>(null)
    const canvasRef = useRef<HTMLCanvasElement>(null)
    const searchInputRef = useRef<HTMLInputElement>(null)
    const [reducedMotion, setReducedMotion] = useState(false)

    // Watch prefers-reduced-motion
    useEffect(() => {
      if (typeof window.matchMedia !== 'function') return
      const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
      setReducedMotion(mq.matches)
      const onChange = () => setReducedMotion(mq.matches)
      mq.addEventListener('change', onChange)
      return () => mq.removeEventListener('change', onChange)
    }, [])

    // Sync body class for maximized mode
    useEffect(() => {
      document.body.classList.toggle('is-maximized-body', isMaximized)
      return () => document.body.classList.remove('is-maximized-body')
    }, [isMaximized])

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
          if (st.drag.draggingItemId) {
            e.preventDefault()
            // Strict requirement: cancelling drag NEVER calls assignItem(itemId, null)
            set({ drag: cancelOrEndDrag() })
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
      reducedMotion,
    })

    // Quick-put destination: open drawer target if any, else active main planet
    const quickAssignTarget = useMemo(() => {
      if (openDrawerTarget) {
        return targets.find(t => t.id === openDrawerTarget.id) ?? activeMain
      }
      return activeMain
    }, [openDrawerTarget, targets, activeMain])

    return (
      <div
        id="win11Frame"
        className={`win11-frame${isMaximized ? ' is-maximized' : ''}${!motionActive ? ' motion-paused' : ''}${drag.draggingItemId ? ' is-dragging-item' : ''}`}
      >
        {/* Top 34px Win11 Dark Frosted Titlebar */}
        <header className="win11-titlebar">
          <div className="titlebar-brand">
            <span className="titlebar-app-icon" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none">
                <defs>
                  <linearGradient id="ubLogoGrad" x1="3" y1="3" x2="21" y2="21" gradientUnits="userSpaceOnUse">
                    <stop offset="0%" stopColor="#38bdf8" />
                    <stop offset="55%" stopColor="#a855f7" />
                    <stop offset="100%" stopColor="#2dd4bf" />
                  </linearGradient>
                </defs>
                <rect width="24" height="24" rx="6" fill="#0b1530" />
                <ellipse
                  cx="12"
                  cy="12"
                  rx="8.5"
                  ry="4"
                  transform="rotate(-24 12 12)"
                  stroke="url(#ubLogoGrad)"
                  strokeWidth="1.4"
                />
                <circle cx="12" cy="12" r="4.2" fill="url(#ubLogoGrad)" />
                <circle cx="18.2" cy="9.1" r="1.4" fill="#f5d08a" />
              </svg>
            </span>
            <span className="titlebar-title">宇宙盒 - Universe Box</span>
            {demo && <span className="titlebar-demo-badge">离线预览</span>}
          </div>

          <div className="titlebar-controls">
            <button
              id="winMinBtn"
              type="button"
              className="win11-btn"
              title="最小化（后台自动暂停环绕动效）"
              aria-label="最小化"
              onClick={() => {
                set({ userMotionEnabled: false })
                showToast('已切换省电静音模式（桌面端最小化时将自动暂停环绕）', 'info')
              }}
            >
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
                <path d="M1 5.5H10" stroke="currentColor" strokeWidth="1.1" />
              </svg>
            </button>
            <button
              id="winMaxBtn"
              type="button"
              className="win11-btn"
              title={isMaximized ? '还原窗口大小' : '最大化'}
              aria-label={isMaximized ? '还原窗口大小' : '最大化'}
              onClick={() => set(s => ({ isMaximized: !s.isMaximized }))}
            >
              <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden="true">
                <rect x="1" y="1" width="8" height="8" rx="1" stroke="currentColor" strokeWidth="1.1" />
              </svg>
            </button>
            <button
              id="winCloseBtn"
              type="button"
              className="win11-btn close-btn"
              title="关闭到系统托盘"
              aria-label="关闭到托盘"
              onClick={() =>
                showToast('桌面客户端关闭将隐藏至系统托盘（极低内存常驻）', 'info')
              }
            >
              <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden="true">
                <path
                  d="M1.5 1.5L9.5 9.5M9.5 1.5L1.5 9.5"
                  stroke="currentColor"
                  strokeWidth="1.15"
                />
              </svg>
            </button>
          </div>
        </header>

        {/* Main Workspace Body */}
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
                  return (
                    <button
                      key={star.id}
                      type="button"
                      className={`rail-item${active ? ' active' : ''}`}
                      aria-pressed={active}
                      onClick={() =>
                        set({
                          activeMainId: star.id,
                          openDrawerTarget: null,
                        })
                      }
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
              <div className="resource-pill">
                <span
                  className={`resource-dot${userMotionEnabled ? ' is-running' : ''}`}
                  aria-hidden="true"
                />
                <span id="resourceBadge" className="backend-copy resource-text">
                  {userMotionEnabled ? '轻量 · 42 MB' : '极省电 · 0% CPU'}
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
                    showToast(`「${item.name}」位于右侧桌面待整理区`, 'info')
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
                draggingItemId={drag.draggingItemId}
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
                onDragEnterTarget={(targetId, kind) =>
                  set(s => ({ drag: enterDragTarget(s.drag, targetId, kind) }))
                }
                onDragLeaveTarget={targetId =>
                  set(s => ({ drag: leaveDragTarget(s.drag, targetId) }))
                }
                onDropOnTarget={handleDropOnTarget}
              />

              {/* Main Planet / Satellite Content Drawer */}
              <OrbitDrawer
                openDrawerTarget={openDrawerTarget}
                activeMain={activeMain}
                allTargets={targets}
                mainStars={mainStars}
                items={drawerItems}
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
              draggingItemId={drag.draggingItemId}
              allTargets={targets}
              mainStars={mainStars}
              quickAssignTargetId={quickAssignTarget?.id ?? null}
              quickAssignLabel={quickAssignTarget?.name ?? '主星球'}
              hasData={Boolean(data)}
              canPickExternal={Boolean(api.pickExternalItems)}
              onChangeFilter={filter => set({ desktopFilter: filter })}
              onRefresh={() => (data ? void session.update(api.getWorkspace) : void session.start())}
              onDragStartItem={itemId => set({ drag: startDragItem(itemId) })}
              onDragEndItem={() => set({ drag: cancelOrEndDrag() })}
              onQuickAssign={(itemId, targetId) => assign(itemId, targetId)}
              onLaunchItem={launch}
              onOpenAddExternal={() =>
                set({
                  modalMode: {
                    type: 'add-external',
                    defaultTargetId: openDrawerTarget?.id ?? activeMain?.id ?? null,
                  },
                })
              }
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
      </div>
    )
  }

  root.render(<App />)
  void session.start()
  window.addEventListener('pagehide', session.stop)
  function restore(event: PageTransitionEvent) {
    if (event.persisted) void session.start()
  }
  window.addEventListener('pageshow', restore)
  return () => {
    if (toastTimer) clearTimeout(toastTimer)
    session.stop()
    window.removeEventListener('pagehide', session.stop)
    window.removeEventListener('pageshow', restore)
  }
}
