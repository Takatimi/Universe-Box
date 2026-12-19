import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CornerUpRight,
  File,
  Folder,
  Link2,
  Pin,
  PinOff,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type { DesktopItem, Target } from './native/types'
import { decodeSatelliteTheme, getPlanetVisualType, getSatPalette } from './bridgeTheme'
import { INTERNAL_DRAG_MIME, resolveItemCategory } from './dragClassify'
import type { OpenDrawerTarget } from './OrbitStage'
import { getSatellitesForMain } from './workspaceModel'

type Props = {
  openDrawerTarget: OpenDrawerTarget
  activeMain: Target | undefined
  allTargets: Target[]
  mainStars: Target[]
  items: DesktopItem[]
  draggingItemId: string | null
  canPin: boolean
  canUpdateTarget: boolean
  canPickExternal: boolean
  canRemoveExternal: boolean
  onClose: () => void
  onLaunchItem: (item: DesktopItem) => void
  onTogglePinItem: (item: DesktopItem) => void
  onTogglePinTarget: (target: Target) => void
  onAssignItem: (itemId: string, targetId: string | null) => void
  onRemoveExternal: (item: DesktopItem) => void
  onDragStartItem: (itemId: string) => void
  onDragEndItem: () => void
  onCustomizePlanet: () => void
  onCustomizeSat: (satId: string) => void
  onOpenAddExternal: (targetId: string) => void
}

function itemSubtitle(item: DesktopItem): string {
  if (item.missing) {
    return item.source === 'external' ? '外部引用失联' : '快捷方式目标已失联'
  }
  if (item.source === 'external') return '外部快捷方式'
  const category = resolveItemCategory(item)
  if (category === 'app') return '桌面软件'
  if (category === 'other') return '桌面应用 (UWP)'
  if (category === 'folder') return '桌面文件夹'
  return item.source === 'public' ? '公共桌面文件' : '桌面文件'
}

export function OrbitDrawer({
  openDrawerTarget,
  activeMain,
  allTargets,
  mainStars,
  items,
  draggingItemId,
  canPin,
  canUpdateTarget,
  canPickExternal,
  canRemoveExternal,
  onClose,
  onLaunchItem,
  onTogglePinItem,
  onTogglePinTarget,
  onAssignItem,
  onRemoveExternal,
  onDragStartItem,
  onDragEndItem,
  onCustomizePlanet,
  onCustomizeSat,
  onOpenAddExternal,
}: Props) {
  const suppressClickUntilRef = useRef(0)
  const suppressClickItemIdRef = useRef<string | null>(null)
  const draggingCardRef = useRef(false)
  const [dragPassthrough, setDragPassthrough] = useState(false)

  useEffect(() => {
    suppressClickUntilRef.current = 0
    suppressClickItemIdRef.current = null
    draggingCardRef.current = false
  }, [openDrawerTarget?.id])

  useEffect(() => {
    if (!draggingItemId) {
      if (draggingCardRef.current) {
        draggingCardRef.current = false
        suppressClickUntilRef.current = Math.max(suppressClickUntilRef.current, Date.now() + 300)
      }
      setDragPassthrough(false)
      return
    }
    // Defer pointer-events: none by one frame so Chromium/WebView2 completes drag ghost capture
    // before letting underlying planets & satellites receive dragover/drop directly through the drawer.
    const rafId = requestAnimationFrame(() => {
      setDragPassthrough(true)
    })
    return () => cancelAnimationFrame(rafId)
  }, [draggingItemId])

  if (!openDrawerTarget || !activeMain) return null

  const isMain = openDrawerTarget.type === 'main'
  const currentTarget = isMain
    ? activeMain
    : allTargets.find(t => t.id === openDrawerTarget.id)

  if (!currentTarget) return null

  const dotColor = isMain
    ? getPlanetVisualType(activeMain.planetTheme, activeMain.id).accent
    : getSatPalette(decodeSatelliteTheme(currentTarget.planetTheme, currentTarget.id).color).hex

  const title = isMain
    ? activeMain.name.includes('主星')
      ? `${activeMain.name} · 常用区`
      : `${activeMain.name} · 主星球常用区`
    : `${activeMain.name} · 卫星「${currentTarget.name}」`
  const subtitle = isMain
    ? '点击启动 · 图钉置顶到指挥坞'
    : '分类快捷方式 · 支持拖入归类'

  return (
    <div
      id="orbitDrawer"
      data-drag-passthrough={dragPassthrough ? 'true' : 'false'}
      className={`orbit-drawer${dragPassthrough ? ' is-drag-passthrough' : ''}`}
      role="region"
      aria-label={title}
    >
      <div className="drawer-header">
        <div className="drawer-title-group">
          <span
            id="drawerDot"
            className="drawer-dot"
            style={{ backgroundColor: dotColor, boxShadow: `0 0 10px ${dotColor}` }}
          />
          <h3 id="drawerTitle" className="drawer-title truncate">
            {title}
          </h3>
          <span id="drawerSub" className="drawer-sub">
            {subtitle}
          </span>
        </div>

        <div className="drawer-header-actions">
          {canPin && (
            <button
              type="button"
              className={`drawer-action-btn${currentTarget.pinned ? ' is-pinned' : ''}`}
              title={currentTarget.pinned ? '取消置顶星球' : '置顶星球'}
              aria-label={currentTarget.pinned ? '取消置顶星球' : '置顶星球'}
              onClick={() => onTogglePinTarget(currentTarget)}
            >
              {currentTarget.pinned ? <PinOff size={13} /> : <Pin size={13} />}
              <span>{currentTarget.pinned ? '已置顶' : '置顶'}</span>
            </button>
          )}
          {canPickExternal && (
            <button
              type="button"
              className="drawer-action-btn teal"
              title="向当前轨道挂载外部文件/文件夹（不移动原件）"
              onClick={() => onOpenAddExternal(currentTarget.id)}
            >
              <Link2 size={13} />
              <span>外部快捷</span>
            </button>
          )}
          {canUpdateTarget && (
            <button
              id="btnCustomizeSat"
              type="button"
              className="drawer-action-btn"
              onClick={() =>
                isMain ? onCustomizePlanet() : onCustomizeSat(currentTarget.id)
              }
            >
              <SlidersHorizontal size={13} />
              <span>{isMain ? '自定义星球' : '自定义卫星'}</span>
            </button>
          )}
          <button
            id="btnCloseDrawer"
            type="button"
            className="drawer-close-btn"
            aria-label="收起面板"
            title="收起面板"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>
      </div>

      <div id="drawerGrid" className="drawer-grid custom-scroll">
        {items.length === 0 ? (
          <div className="drawer-empty">
            该轨道暂无项目，从桌面待整理区拖拽即可放入
          </div>
        ) : (
          items.map(item => {
            const category = resolveItemCategory(item)
            const Icon =
              category === 'folder'
                ? Folder
                : category === 'app' || category === 'other'
                  ? ArrowUpRight
                  : File
            const iconClass =
              category === 'folder'
                ? 'folder'
                : category === 'app' || category === 'other'
                  ? 'shortcut'
                  : 'file'
            const isMissing = Boolean(item.missing)
            const isDragging = draggingItemId === item.id

            return (
              <div
                key={item.id}
                draggable={true}
                data-drawer-item-id={item.id}
                data-dragging={isDragging ? 'true' : 'false'}
                title={`${item.name} — 点击启动，或按住左键拖到其他星球/卫星`}
                className={`drawer-item-card${isMissing ? ' is-missing' : ''}${isDragging ? ' is-dragging' : ''}`}
                onClick={() => {
                  if (
                    draggingCardRef.current ||
                    (suppressClickItemIdRef.current === item.id &&
                      Date.now() < suppressClickUntilRef.current)
                  ) {
                    return
                  }
                  onLaunchItem(item)
                }}
                onDragStart={e => {
                  const sourceEl = e.target as HTMLElement | null
                  if (sourceEl?.closest('.drawer-item-actions')) {
                    e.preventDefault()
                    return
                  }
                  draggingCardRef.current = true
                  suppressClickItemIdRef.current = item.id
                  suppressClickUntilRef.current = Date.now() + 450
                  e.dataTransfer.effectAllowed = 'move'
                  e.dataTransfer.setData(INTERNAL_DRAG_MIME, item.id)
                  e.dataTransfer.setData('text/plain', item.id)
                  try {
                    e.dataTransfer.setDragImage?.(e.currentTarget, 24, 20)
                  } catch {
                    // Ignore synthetic DataTransfer environments
                  }
                  onDragStartItem(item.id)
                }}
                onDragEnd={() => {
                  draggingCardRef.current = false
                  suppressClickItemIdRef.current = item.id
                  suppressClickUntilRef.current = Date.now() + 450
                  onDragEndItem()
                }}
              >
                <div className={`drawer-item-icon ${iconClass}`}>
                  {item.iconUrl ? (
                    <img src={item.iconUrl} alt="" draggable={false} />
                  ) : isMissing ? (
                    <AlertTriangle size={16} className="text-amber-300" />
                  ) : (
                    <Icon size={16} />
                  )}
                </div>

                <div className="drawer-item-body">
                  <div className="drawer-item-name truncate">
                    {item.name}
                  </div>
                  <div
                    className={`drawer-item-meta truncate${item.source === 'external' ? ' is-external' : ''}${isMissing ? ' is-missing' : ''}`}
                  >
                    {itemSubtitle(item)}
                  </div>
                </div>

                <div
                  className="drawer-item-actions"
                  draggable={false}
                  onClick={e => e.stopPropagation()}
                  onDragStart={e => {
                    e.preventDefault()
                    e.stopPropagation()
                  }}
                >
                  {canPin && (
                    <button
                      type="button"
                      className={`drawer-icon-btn${item.pinned ? ' is-pinned' : ''}`}
                      title={item.pinned ? '取消置顶' : '置顶到底部指挥坞'}
                      aria-label={item.pinned ? `取消置顶 ${item.name}` : `置顶 ${item.name}`}
                      onClick={() => onTogglePinItem(item)}
                    >
                      <Pin size={13} />
                    </button>
                  )}

                  <select
                    className="drawer-move-select"
                    aria-label={`跨星球移动 ${item.name}`}
                    title="移动到其他星球或卫星"
                    value={currentTarget.id}
                    onChange={e => onAssignItem(item.id, e.target.value || null)}
                  >
                    <option value="">待整理区</option>
                    {mainStars.map(star => (
                      <optgroup key={star.id} label={star.name}>
                        <option value={star.id}>{star.name}（主星）</option>
                        {getSatellitesForMain(allTargets, star.id).map(sat => (
                          <option key={sat.id} value={sat.id}>
                            └ {sat.name}
                          </option>
                        ))}
                      </optgroup>
                    ))}
                  </select>

                  {item.source === 'external' && canRemoveExternal ? (
                    <button
                      type="button"
                      className="drawer-icon-btn danger"
                      title="移除外部快捷方式（原文件不受影响）"
                      aria-label={`移除外部快捷方式 ${item.name}`}
                      onClick={() => onRemoveExternal(item)}
                    >
                      <Trash2 size={13} />
                    </button>
                  ) : (
                    <button
                      type="button"
                      className="drawer-icon-btn danger"
                      title="移回桌面待整理区"
                      aria-label={`移回桌面待整理区 ${item.name}`}
                      onClick={() => onAssignItem(item.id, null)}
                    >
                      <CornerUpRight size={13} />
                    </button>
                  )}
                </div>
              </div>
            )
          })
        )}
      </div>
    </div>
  )
}
