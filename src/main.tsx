import { createRoot } from 'react-dom/client'
import { create } from 'zustand'
import { ArrowUpRight, ChevronDown, File, Folder, Inbox, Orbit as Logo, RefreshCw, Search } from 'lucide-react'
import { Orbit } from './Orbit'
import * as mock from './mock'
import { connectHost } from './host'
import { createSession } from './session'
import './style.css'

type Sample = Awaited<ReturnType<typeof mock.getWorkspace>>
type Workspace = {
  targets: Sample['targets']
  items: (Omit<Sample['items'][number], 'iconUrl'> & { iconUrl: string | null })[]
}
type Adapter = {
  getWorkspace(): Promise<Workspace>
  assignItem(id: string, target: string | null): Promise<Workspace>
  launchItem(id: string): Promise<unknown>
  onDesktopChanged(callback: () => void): Promise<() => void>
  onWindowVisibilityChanged(callback: (visible: boolean) => void): Promise<() => void>
}

const adapters = import.meta.glob<Adapter>('./native/index.ts', { eager: true })
type State = {
  data?: Workspace
  selected: string | null
  dragging?: string
  visible: boolean
  query: string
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

function mount(api: Adapter, demo: boolean) {
  const useStore = create<State>(() => ({ selected: null, visible: demo, query: '' }))
  const set = useStore.setState

  function select(selected: string | null) {
    set({ selected, query: '', notice: undefined })
  }

  function fail(reason: unknown) {
    const message = reason && typeof reason === 'object' && 'message' in reason
      ? String(reason.message) : '操作失败，请重试'
    set({ error: message, notice: undefined })
  }

  const session = createSession<Workspace>(api, api.getWorkspace, data => {
    const current = useStore.getState().selected
    set({ data, error: undefined, selected: data.targets.some(t => t.id === current) ? current : null })
  }, visible => set({ visible }), fail)
  function assign(id: string, target: string | null) {
    set({ dragging: undefined, notice: undefined })
    session.update(() => api.assignItem(id, target))
  }

  function App() {
    const { data, selected, dragging, visible, query, notice, error } = useStore()
    const items = data?.items ?? []
    const targets = data?.targets ?? []
    const counts = new Map<string | null, number>()
    for (const { targetId } of items) counts.set(targetId, (counts.get(targetId) ?? 0) + 1)
    const rows = items.filter(i => i.targetId === selected && i.name.toLowerCase().includes(query.trim().toLowerCase()))
    return <main>
      <section className="sky">
        <header className="flex items-center gap-3"><Logo size={26} color="#71e6ff"/>Universe Box
          {demo && <small>演示模式</small>}
        </header>
        <div className="stage">
          <Orbit {...{ targets, counts, selected, visible, select }} dragging={!!dragging}
            drop={target => dragging && assign(dragging, target)} />
        </div>
        <footer>拖到星球归类　·　点击星球查看内容</footer>
      </section>
      <aside>
        <div className="flex items-center gap-3">
          <button title="返回待整理" aria-label="返回待整理" onClick={() => select(null)}><Inbox size={21}/></button>
          <h1 className="truncate">{targets.find(t => t.id === selected)?.name ?? '待整理'}</h1>
          <small>{counts.get(selected) ?? 0}</small>
          <button title="刷新" aria-label="刷新" className="ml-auto" onClick={() => data ? session.update(api.getWorkspace) : session.start()}><RefreshCw size={17}/></button>
        </div>
        <label className="search flex items-center gap-3">
          <Search size={16}/><input placeholder="搜索当前列表" aria-label="搜索当前列表" value={query}
            onChange={e => set({ query: e.target.value })}/>
        </label>
        {error && <p role="alert">{error}</p>}
        <ul>
          {rows.map(item => {
            const Icon = item.kind === 'folder' ? Folder : item.kind === 'shortcut' ? ArrowUpRight : File
            const icon: string | null = item.iconUrl
            return <li key={item.id} draggable className="flex items-center"
              onDragStart={e => {
                e.dataTransfer.effectAllowed = 'move'
                e.dataTransfer.setData('application/x-universe-item', item.id)
                set({ dragging: item.id })
              }}
              onDragEnd={() => set({ dragging: undefined })}>
              <button className="launch flex items-center gap-3 min-w-0 grow" title={item.name}
                onClick={() => api.launchItem(item.id).then(() => set({
                  error: undefined, notice: demo ? '模拟启动 · ' + item.name : '已请求打开 · ' + item.name,
                })).catch(fail)}>
                <span className={'icon ' + item.kind}>
                  {icon ? <img src={icon} alt="" draggable={false}/> : <Icon size={20}/>}
                </span>
                <span className="truncate text-left">{item.name}
                  <span className="source">{item.source === 'user' ? '个人桌面' : '公共桌面'}</span>
                </span>
              </button>
              <label className="picker"><ChevronDown size={16}/>
                <select aria-label={'归类 ' + item.name} value={selected ?? ''}
                  onChange={e => assign(item.id, e.target.value || null)}>
                  <option value="">待整理</option>
                  {targets.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                </select>
              </label>
            </li>
          })}
          {!rows.length && <li className="empty">{!data ? error ? '请刷新重试' : '正在读取桌面…' : query ? '没有匹配的条目' : selected ? '星球暂无条目' : '已全部整理'}</li>}
        </ul>
        <footer role="status" className="truncate">{notice || '点击条目打开　·　下拉选择归属'}</footer>
      </aside>
    </main>
  }

  root.render(<App/>)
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
