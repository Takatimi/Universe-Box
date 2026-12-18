import { useEffect, useMemo, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { create } from 'zustand'
import {
  AlertTriangle,
  ArrowUpRight,
  ChevronDown,
  File,
  FilePlus,
  Folder,
  FolderPlus,
  Inbox,
  Orbit as Logo,
  Pin,
  PinOff,
  Plus,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Trash2,
} from 'lucide-react'
import { Orbit } from './Orbit'
import { PlanetConfigPanel } from './PlanetConfigPanel'
import { SearchPalette } from './SearchPalette'
import * as mock from './mock'
import { connectHost } from './host'
import { createSession } from './session'
import type {
  DesktopItem,
  PickMode,
  PinKind,
  Target,
  TargetPatch,
  TargetRole,
  Workspace,
} from './native/types'
import { matchesPinyinQuery } from './pinyinSearch'
import {
  getActiveSystemTargets,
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

type State = {
  data?: Workspace
  activeMainId: string | null
  selected: string | null
  dragging?: string
  visible: boolean
  query: string
  paletteOpen: boolean
  configOpen: boolean
  createRole: TargetRole | null
  notice?: string
  error?: string
}

const root = createRoot(document.getElementById('root')!)
root.render(<p role="status">正在等待桌面连接…</p>)
let disconnect: (() => void) | undefined

const unsubscribe = connectHost(window, demo => {
  disconnect?.()
  if (demo) {
    disconnect = mount(mock, true)
    return
  }
  root.render(<p role="status">正在连接桌面…</p>)
  try {
    const api = adapters['./native/index.ts']
    disconnect = mount(api, false)
  } catch {
    root.render(<p role="alert">桌面适配层未就绪，请检查应用构建。</p>)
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
    if ('message' in reason && typeof (reason as { message?: unknown }).message === 'string') {
      return (reason as { message: string }).message
    }
  }
  return '操作失败，请重试'
}

function sourceLabel(source: DesktopItem['source']): string {
  if (source === 'external') return '外部引用'
  return source === 'user' ? '个人桌面' : '公共桌面'
}

function mount(api: Adapter, demo: boolean) {
  const useStore = create<State>(() => ({
    activeMainId: null,
    selected: null,
    visible: demo,
    query: '',
    paletteOpen: false,
    configOpen: false,
    createRole: null,
  }))
  const set = useStore.setState

  function select(selected: string | null) {
    const data = useStore.getState().data
    const nextMain =
      selected && data
        ? resolveMainIdForTarget(data.targets, selected) ?? useStore.getState().activeMainId
        : useStore.getState().activeMainId
    set({
      selected,
      activeMainId: nextMain,
      query: '',
      configOpen: false,
      createRole: null,
      notice: undefined,
    })
  }

  function switchMain(mainId: string) {
    set({
      activeMainId: mainId,
      selected: mainId,
      query: '',
      configOpen: false,
      createRole: null,
      notice: undefined,
    })
  }

  function fail(reason: unknown) {
    set({ error: formatError(reason), notice: undefined })
  }

  const session = createSession<Workspace>(
    api,
    api.getWorkspace,
    data => {
      const state = useStore.getState()
      const nextMainId = resolveActiveMainId(data.targets, state.activeMainId)
      const nextSelected = data.targets.some(t => t.id === state.selected) ? state.selected : null
      set({
        data,
        error: undefined,
        activeMainId: nextMainId,
        selected: nextSelected,
        configOpen: nextSelected ? state.configOpen : false,
      })
    },
    visible => set({ visible }),
    fail,
  )

  function runMutation(op: () => Promise<Workspace>, successNotice?: string) {
    set({ error: undefined, notice: undefined })
    void session.update(async () => {
      const next = await op()
      if (successNotice) set({ notice: successNotice })
      return next
    })
  }

  function assign(id: string, target: string | null) {
    set({ dragging: undefined, notice: undefined })
    runMutation(() => api.assignItem(id, target))
  }

  function launch(item: DesktopItem) {
    if (item.missing) {
      set({
        error: undefined,
        notice: `外部原件已失联：${item.name}，可点击右侧按钮移除引用`,
      })
      return
    }
    api
      .launchItem(item.id)
      .then(() =>
        set({
          error: undefined,
          notice: demo ? '模拟启动 · ' + item.name : '已请求打开 · ' + item.name,
        }),
      )
      .catch(fail)
  }

  function createNewTarget(name: string, role: TargetRole) {
    if (!api.createTarget) {
      fail(new Error('当前宿主版本暂不支持自定义星球'))
      return
    }
    const parentId = role === 'satellite' ? useStore.getState().activeMainId : null
    runMutation(
      async () => {
        const prevIds = new Set((useStore.getState().data?.targets ?? []).map(t => t.id))
        const next = await api.createTarget!(name, role, parentId)
        const created = next.targets.find(t => !prevIds.has(t.id))
        if (created) {
          if (role === 'main') {
            set({ activeMainId: created.id, selected: created.id, createRole: null })
          } else {
            set({ selected: created.id, createRole: null })
          }
        } else {
          set({ createRole: null })
        }
        return next
      },
      role === 'main' ? `已新建主星球 · ${name.trim()}` : `已新建卫星 · ${name.trim()}`,
    )
  }

  function updateExistingTarget(targetId: string, patch: TargetPatch) {
    if (!api.updateTarget) {
      fail(new Error('当前宿主版本暂不支持修改星球配置'))
      return
    }
    runMutation(() => api.updateTarget!(targetId, patch), '已保存星球配置')
  }

  function deleteExistingTarget(targetId: string, reassignToTargetId: string | null) {
    if (!api.deleteTarget) {
      fail(new Error('当前宿主版本暂不支持删除星球'))
      return
    }
    runMutation(() => api.deleteTarget!(targetId, reassignToTargetId), '已删除星球并迁移关联条目')
  }

  function reorderSiblingTargets(orderedIds: string[]) {
    if (!api.reorderTargets) {
      fail(new Error('当前宿主版本暂不支持排序'))
      return
    }
    runMutation(() => api.reorderTargets!(orderedIds), '已更新同层排序')
  }

  function togglePin(kind: PinKind, id: string, nextPinned: boolean) {
    if (!api.setPinned) {
      fail(new Error('当前宿主版本暂不支持置顶'))
      return
    }
    runMutation(
      () => api.setPinned!(kind, id, nextPinned),
      nextPinned ? '已置顶' : '已取消置顶',
    )
  }

  function pickExternal(targetId: string | null, mode: PickMode) {
    if (!api.pickExternalItems) {
      fail(new Error('当前宿主版本暂不支持添加外部引用'))
      return
    }
    runMutation(
      () => api.pickExternalItems!(targetId, mode),
      mode === 'folder' ? '已同步外部文件夹引用' : '已同步外部文件引用',
    )
  }

  function removeExternal(item: DesktopItem) {
    if (!api.removeExternalItem) {
      fail(new Error('当前宿主版本暂不支持移除外部引用'))
      return
    }
    runMutation(
      () => api.removeExternalItem!(item.id),
      `已移除外部引用 · ${item.name}（未修改磁盘原件）`,
    )
  }

  function App() {
    const {
      data,
      activeMainId,
      selected,
      dragging,
      visible,
      query,
      paletteOpen,
      configOpen,
      createRole,
      notice,
      error,
    } = useStore()

    const [draftName, setDraftName] = useState('')

    useEffect(() => {
      function onKeyDown(e: KeyboardEvent) {
        if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
          e.preventDefault()
          set(s => ({ paletteOpen: !s.paletteOpen }))
          return
        }
        if (e.key === 'Escape' && useStore.getState().paletteOpen) {
          e.preventDefault()
          set({ paletteOpen: false })
          return
        }
        if (
          e.key === '/' &&
          !e.ctrlKey &&
          !e.metaKey &&
          !e.altKey &&
          !useStore.getState().paletteOpen
        ) {
          const tag = (e.target as HTMLElement | null)?.tagName
          if (tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
            e.preventDefault()
            set({ paletteOpen: true })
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
    const activeSystemTargets = useMemo(
      () => getActiveSystemTargets(targets, resolvedMainId),
      [targets, resolvedMainId],
    )

    const counts = useMemo(() => {
      const map = new Map<string | null, number>()
      for (const { targetId } of items) map.set(targetId, (map.get(targetId) ?? 0) + 1)
      return map
    }, [items])

    const selectedTarget = useMemo(
      () => targets.find(t => t.id === selected) ?? null,
      [targets, selected],
    )

    const selectedSiblings = useMemo(() => {
      if (!selectedTarget) return []
      if (resolveTargetRole(selectedTarget) === 'main') return mainStars
      const parent = resolveMainIdForTarget(targets, selectedTarget.id)
      return parent ? getSatellitesForMain(targets, parent) : []
    }, [selectedTarget, mainStars, targets])

    const rows = useMemo(() => {
      const scoped = items.filter(
        i => i.targetId === selected && matchesPinyinQuery(i.name, query, i.pinyinKeys),
      )
      return sortItems(scoped)
    }, [items, selected, query])

    const canDeleteSelected = Boolean(
      selectedTarget &&
        (resolveTargetRole(selectedTarget) === 'satellite' || mainStars.length > 1),
    )

    return (
      <main>
        <section className="sky">
          <header className="sky-header">
            <div className="brand">
              <Logo size={24} color="#71e6ff" />
              <span className="brand-title">Universe Box</span>
              {demo && <small>演示模式</small>}
            </div>

            <nav className="star-switcher" aria-label="主星球切换">
              {mainStars.map(star => (
                <button
                  key={star.id}
                  type="button"
                  className={`star-pill${star.id === resolvedMainId ? ' active' : ''}`}
                  aria-pressed={star.id === resolvedMainId}
                  onClick={() => switchMain(star.id)}
                  title={`切换到主星球：${star.name}`}
                >
                  {star.pinned && <span className="pill-pin">★</span>}
                  <span className="truncate">{star.name}</span>
                </button>
              ))}
              {api.createTarget && (
                <button
                  type="button"
                  className="star-pill add-pill"
                  title="新建主星球"
                  aria-label="新建主星球"
                  onClick={() => {
                    setDraftName('')
                    set({ createRole: 'main', configOpen: false })
                  }}
                >
                  <Plus size={14} />
                </button>
              )}
            </nav>

            <button
              type="button"
              className="palette-trigger"
              title="全局离线拼音搜索 (Ctrl+K 或 /)"
              aria-label="全局离线拼音搜索"
              onClick={() => set({ paletteOpen: true })}
            >
              <Search size={15} />
              <span className="trigger-text">拼音搜索</span>
              <kbd>Ctrl+K</kbd>
            </button>
          </header>

          <div className="stage">
            <Orbit
              targets={activeSystemTargets}
              counts={counts}
              selected={selected}
              visible={visible}
              select={select}
              dragging={!!dragging}
              drop={target => dragging && assign(dragging, target)}
            />
          </div>
          <footer>拖到星球归类　·　点击星球查看内容　·　Ctrl+K / 拼音快搜</footer>
        </section>

        <aside>
          <div className="aside-top">
            <button
              type="button"
              title="返回待整理"
              aria-label="返回待整理"
              onClick={() => select(null)}
            >
              <Inbox size={20} />
            </button>
            <h1 className="truncate">{selectedTarget?.name ?? '待整理'}</h1>
            <small>{counts.get(selected) ?? 0}</small>

            <div className="aside-actions">
              {selectedTarget && api.setPinned && (
                <button
                  type="button"
                  title={selectedTarget.pinned ? '取消置顶星球' : '置顶星球'}
                  aria-label={selectedTarget.pinned ? '取消置顶星球' : '置顶星球'}
                  className={selectedTarget.pinned ? 'active-pin' : ''}
                  onClick={() =>
                    togglePin('target', selectedTarget.id, !selectedTarget.pinned)
                  }
                >
                  {selectedTarget.pinned ? <PinOff size={16} /> : <Pin size={16} />}
                </button>
              )}
              {selectedTarget && api.updateTarget && (
                <button
                  type="button"
                  title="配置星球外观与轨道"
                  aria-label="配置星球外观与轨道"
                  aria-expanded={configOpen}
                  onClick={() => set(s => ({ configOpen: !s.configOpen, createRole: null }))}
                >
                  <SlidersHorizontal size={16} />
                </button>
              )}
              {api.createTarget && (
                <button
                  type="button"
                  title="在当前主星球下新建卫星"
                  aria-label="新建卫星"
                  onClick={() => {
                    setDraftName('')
                    set({ createRole: 'satellite', configOpen: false })
                  }}
                >
                  <Plus size={17} />
                </button>
              )}
              <button
                type="button"
                title="刷新"
                aria-label="刷新"
                onClick={() => (data ? session.update(api.getWorkspace) : session.start())}
              >
                <RefreshCw size={16} />
              </button>
            </div>
          </div>

          {createRole && (
            <form
              className="inline-create"
              onSubmit={e => {
                e.preventDefault()
                if (!draftName.trim()) return
                createNewTarget(draftName, createRole)
                setDraftName('')
              }}
            >
              <input
                autoFocus
                maxLength={24}
                value={draftName}
                placeholder={
                  createRole === 'main' ? '输入新主星球名称（1-24字）' : '输入新卫星名称（1-24字）'
                }
                aria-label={createRole === 'main' ? '新主星球名称' : '新卫星名称'}
                onChange={e => setDraftName(e.target.value)}
              />
              <button type="submit" className="primary-btn">
                创建
              </button>
              <button
                type="button"
                className="mini-btn"
                onClick={() => set({ createRole: null })}
              >
                取消
              </button>
            </form>
          )}

          {configOpen && selectedTarget && (
            <PlanetConfigPanel
              target={selectedTarget}
              allTargets={targets}
              mainStars={mainStars}
              siblings={selectedSiblings}
              canDelete={canDeleteSelected}
              onClose={() => set({ configOpen: false })}
              onUpdate={updateExistingTarget}
              onReorder={reorderSiblingTargets}
              onDelete={deleteExistingTarget}
            />
          )}

          <div className="aside-toolbar">
            <label className="search flex items-center gap-2">
              <Search size={15} />
              <input
                placeholder="筛选当前列表（支持拼音/首字母）"
                aria-label="搜索当前列表"
                value={query}
                onChange={e => set({ query: e.target.value })}
              />
            </label>
            {api.pickExternalItems && (
              <div className="external-actions">
                <button
                  type="button"
                  className="mini-btn"
                  title="挂载外部文件到当前位置（不移动原件）"
                  onClick={() => pickExternal(selected, 'file')}
                >
                  <FilePlus size={14} /> 外部文件
                </button>
                <button
                  type="button"
                  className="mini-btn"
                  title="挂载外部文件夹到当前位置（不移动原件）"
                  onClick={() => pickExternal(selected, 'folder')}
                >
                  <FolderPlus size={14} /> 外部目录
                </button>
              </div>
            )}
          </div>

          {error && <p role="alert">{error}</p>}

          <ul>
            {rows.map(item => {
              const Icon =
                item.kind === 'folder' ? Folder : item.kind === 'shortcut' ? ArrowUpRight : File
              const icon: string | null = item.iconUrl
              const isMissing = Boolean(item.missing)

              return (
                <li
                  key={item.id}
                  draggable={!isMissing}
                  className={`item-row flex items-center${isMissing ? ' item-missing' : ''}`}
                  onDragStart={e => {
                    if (isMissing) return
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData('application/x-universe-item', item.id)
                    set({ dragging: item.id })
                  }}
                  onDragEnd={() => set({ dragging: undefined })}
                >
                  <button
                    type="button"
                    className="launch flex items-center gap-3 min-w-0 grow"
                    title={isMissing ? `${item.name}（外部原件已失联）` : item.name}
                    onClick={() => launch(item)}
                  >
                    <span className={'icon ' + item.kind}>
                      {icon ? (
                        <img src={icon} alt="" draggable={false} />
                      ) : isMissing ? (
                        <AlertTriangle size={18} />
                      ) : (
                        <Icon size={19} />
                      )}
                    </span>
                    <span className="truncate text-left">
                      <span className="item-title-line">
                        {item.pinned && <Pin size={12} className="inline-pin" />}
                        <span className="truncate">{item.name}</span>
                      </span>
                      <span className="source">
                        {sourceLabel(item.source)}
                        {isMissing && <span className="missing-badge">已失联</span>}
                      </span>
                    </span>
                  </button>

                  {isMissing && item.source === 'external' && api.removeExternalItem ? (
                    <button
                      type="button"
                      className="mini-btn danger shrink-0"
                      title="仅移除失联外部引用，不修改磁盘原件"
                      onClick={() => removeExternal(item)}
                    >
                      <Trash2 size={13} /> 移除
                    </button>
                  ) : (
                    <div className="row-controls">
                      {api.setPinned && (
                        <button
                          type="button"
                          className={`row-icon-btn${item.pinned ? ' active-pin' : ''}`}
                          title={item.pinned ? '取消置顶' : '置顶条目'}
                          aria-label={item.pinned ? `取消置顶 ${item.name}` : `置顶 ${item.name}`}
                          onClick={() => togglePin('item', item.id, !item.pinned)}
                        >
                          {item.pinned ? <PinOff size={14} /> : <Pin size={14} />}
                        </button>
                      )}
                      {item.source === 'external' && api.removeExternalItem && (
                        <button
                          type="button"
                          className="row-icon-btn danger-hover"
                          title="移除外部引用（不删除磁盘原件）"
                          aria-label={`移除外部引用 ${item.name}`}
                          onClick={() => removeExternal(item)}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                      <label className="picker">
                        <ChevronDown size={15} />
                        <select
                          aria-label={'归类 ' + item.name}
                          value={selected ?? ''}
                          onChange={e => assign(item.id, e.target.value || null)}
                        >
                          <option value="">待整理</option>
                          {mainStars.map(star => (
                            <optgroup key={star.id} label={star.name}>
                              <option value={star.id}>{star.name}（主星球）</option>
                              {getSatellitesForMain(targets, star.id).map(sat => (
                                <option key={sat.id} value={sat.id}>
                                  └ {sat.name}
                                </option>
                              ))}
                            </optgroup>
                          ))}
                        </select>
                      </label>
                    </div>
                  )}
                </li>
              )
            })}
            {!rows.length && (
              <li className="empty">
                {!data
                  ? error
                    ? '请刷新重试'
                    : '正在读取桌面…'
                  : query
                    ? '没有匹配的条目'
                    : selected
                      ? '星球暂无条目'
                      : '已全部整理'}
              </li>
            )}
          </ul>

          <footer role="status" className="truncate">
            {notice || '点击条目打开　·　支持置顶与外部引用挂载'}
          </footer>
        </aside>

        <SearchPalette
          open={paletteOpen}
          workspace={data}
          onClose={() => set({ paletteOpen: false })}
          onSelectTarget={target => select(target.id)}
          onLaunchItem={item => launch(item)}
          onLocateItem={item => select(item.targetId)}
          onRemoveExternal={item => removeExternal(item)}
        />
      </main>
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
    session.stop()
    window.removeEventListener('pagehide', session.stop)
    window.removeEventListener('pageshow', restore)
  }
}
