import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  File,
  Folder,
  Link2,
  Monitor,
  RefreshCw,
} from 'lucide-react'
import type { DesktopItem, Target } from './native/types'
import { filterStagingItems, isAppLikeItem, type StagingFilter } from './dragClassify'
import { getSatellitesForMain } from './workspaceModel'

type Props = {
  items: DesktopItem[]
  filter: StagingFilter
  draggingItemId: string | null
  allTargets: Target[]
  mainStars: Target[]
  quickAssignTargetId: string | null
  quickAssignLabel: string
  hasData: boolean
  canPickExternal: boolean
  onChangeFilter: (filter: StagingFilter) => void
  onRefresh: () => void
  onDragStartItem: (itemId: string) => void
  onDragEndItem: () => void
  onQuickAssign: (itemId: string, targetId: string) => void
  onLaunchItem: (item: DesktopItem) => void
  onOpenAddExternal: () => void
}

function stagingSubtitle(item: DesktopItem): string {
  if (item.missing) return '外部引用 · 已失联'
  if (item.source === 'external') return '外部快捷方式'
  if (isAppLikeItem(item)) return '桌面软件 (.lnk)'
  if (item.kind === 'folder') return '桌面文件夹'
  return item.source === 'public' ? '公共桌面文件' : '桌面文件'
}

export function StagingBay({
  items,
  filter,
  draggingItemId,
  allTargets,
  mainStars,
  quickAssignTargetId,
  quickAssignLabel,
  hasData,
  canPickExternal,
  onChangeFilter,
  onRefresh,
  onDragStartItem,
  onDragEndItem,
  onQuickAssign,
  onLaunchItem,
  onOpenAddExternal,
}: Props) {
  const allUnassigned = filterStagingItems(items, 'all')
  const filtered = filterStagingItems(items, filter)

  return (
    <aside className="staging-bay" aria-label="桌面待整理区">
      <div className="staging-header">
        <div className="staging-title-col">
          <h3 className="staging-title">
            <Monitor size={14} className="text-sky-400 shrink-0" />
            <span>桌面待整理区</span>
          </h3>
          <p className="staging-subtitle">拖到主星或卫星即可归类</p>
        </div>
        <div className="staging-header-right">
          <button
            type="button"
            className="staging-refresh-btn"
            title="刷新桌面列表"
            aria-label="刷新桌面列表"
            onClick={onRefresh}
          >
            <RefreshCw size={13} />
          </button>
          <span id="desktopCountBadge" className="staging-count-badge">
            {allUnassigned.length}
          </span>
        </div>
      </div>

      {/* Filter pills: 全部 / 软件 / 文件 */}
      <div className="staging-filters" role="tablist" aria-label="待整理区筛选">
        {(
          [
            ['all', '全部'],
            ['app', '软件'],
            ['file', '文件'],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={filter === key}
            data-desk-filter={key}
            className={`desk-filter-btn${filter === key ? ' is-active' : ''}`}
            onClick={() => onChangeFilter(key)}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Draggable Desktop Staging List */}
      <div id="desktopList" className="staging-list custom-scroll">
        {!hasData ? (
          <div className="staging-empty">
            <div>正在扫描桌面项目…</div>
          </div>
        ) : filtered.length === 0 ? (
          <div className="staging-empty">
            <CheckCircle2 size={24} className="text-teal-400 mx-auto" />
            <div>{allUnassigned.length === 0 ? '桌面待整理区已清空' : '当前筛选无匹配项目'}</div>
            <div className="staging-empty-sub">
              {allUnassigned.length === 0
                ? '随时可点击底部“回退”恢复'
                : '切换“全部”查看其余待整理项'}
            </div>
          </div>
        ) : (
          filtered.map(item => {
            const Icon =
              item.kind === 'folder'
                ? Folder
                : item.kind === 'shortcut'
                  ? ArrowUpRight
                  : File
            const isDragging = draggingItemId === item.id
            const isMissing = Boolean(item.missing)

            return (
              <div
                key={item.id}
                draggable
                data-staging-item-id={item.id}
                data-dragging={isDragging ? 'true' : 'false'}
                className={`staging-item-row${isDragging ? ' is-dragging' : ''}${isMissing ? ' is-missing' : ''}`}
                onDragStart={e => {
                  // WebView2 constraint: strictly use custom MIME & text/plain (never Files/text/uri-list)
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData('application/x-universe-item', item.id)
                  e.dataTransfer.setData('text/plain', item.id)
                  onDragStartItem(item.id)
                }}
                onDragEnd={() => onDragEndItem()}
                onDoubleClick={() => onLaunchItem(item)}
              >
                <div className="staging-item-main">
                  <div className={`staging-item-icon ${item.kind}`}>
                    {item.iconUrl ? (
                      <img src={item.iconUrl} alt="" draggable={false} />
                    ) : isMissing ? (
                      <AlertTriangle size={15} className="text-amber-300" />
                    ) : (
                      <Icon size={15} />
                    )}
                  </div>
                  <div className="staging-item-text">
                    <div className="staging-item-name truncate" title={item.name}>
                      {item.name}
                    </div>
                    <div className="staging-item-sub truncate">
                      {stagingSubtitle(item)}
                    </div>
                  </div>
                </div>

                <div className="staging-item-controls" onClick={e => e.stopPropagation()}>
                  {quickAssignTargetId && (
                    <button
                      type="button"
                      className="quick-put"
                      title={`快捷归入「${quickAssignLabel}」`}
                      onClick={() => onQuickAssign(item.id, quickAssignTargetId)}
                    >
                      归入
                    </button>
                  )}
                  <label className="staging-picker" title="选择任意星球或卫星归类">
                    <ChevronDown size={13} />
                    <select
                      aria-label={`归类 ${item.name}`}
                      value=""
                      onChange={e => {
                        if (e.target.value) onQuickAssign(item.id, e.target.value)
                      }}
                    >
                      <option value="">选择目标…</option>
                      {mainStars.map(star => (
                        <optgroup key={star.id} label={star.name}>
                          <option value={star.id}>{star.name}（主星球）</option>
                          {getSatellitesForMain(allTargets, star.id).map(sat => (
                            <option key={sat.id} value={sat.id}>
                              └ {sat.name}
                            </option>
                          ))}
                        </optgroup>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )
          })
        )}
      </div>

      {/* Footer: Add external shortcut via native picker */}
      {canPickExternal && (
        <div className="staging-footer">
          <button
            id="btnAddExternalFooter"
            type="button"
            className="staging-external-btn"
            onClick={onOpenAddExternal}
          >
            <Link2 size={14} />
            <span>拖入非桌面文件（仅建快捷方式）</span>
          </button>
        </div>
      )}
    </aside>
  )
}
