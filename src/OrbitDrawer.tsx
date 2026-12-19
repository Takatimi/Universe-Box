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
import type { OpenDrawerTarget } from './OrbitStage'
import { getSatellitesForMain } from './workspaceModel'

type Props = {
  openDrawerTarget: OpenDrawerTarget
  activeMain: Target | undefined
  allTargets: Target[]
  mainStars: Target[]
  items: DesktopItem[]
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
  onCustomizePlanet: () => void
  onCustomizeSat: (satId: string) => void
  onOpenAddExternal: (targetId: string) => void
}

function itemSubtitle(item: DesktopItem): string {
  if (item.missing) return '外部快捷方式 · 已失联'
  if (item.source === 'external') return '外部快捷方式'
  if (item.kind === 'shortcut') return '桌面软件'
  if (item.kind === 'folder') return '桌面文件夹'
  return item.source === 'public' ? '公共桌面文件' : '桌面文件'
}

export function OrbitDrawer({
  openDrawerTarget,
  activeMain,
  allTargets,
  mainStars,
  items,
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
  onCustomizePlanet,
  onCustomizeSat,
  onOpenAddExternal,
}: Props) {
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
    : '分类快捷方式 · 支持右侧拖入'

  return (
    <div id="orbitDrawer" className="orbit-drawer" role="region" aria-label={title}>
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
            该轨道暂无项目，从右侧桌面待整理区拖拽即可放入
          </div>
        ) : (
          items.map(item => {
            const Icon =
              item.kind === 'folder'
                ? Folder
                : item.kind === 'shortcut'
                  ? ArrowUpRight
                  : File
            const isMissing = Boolean(item.missing)

            return (
              <div
                key={item.id}
                className={`drawer-item-card${isMissing ? ' is-missing' : ''}`}
                onClick={() => onLaunchItem(item)}
              >
                <div className={`drawer-item-icon ${item.kind}`}>
                  {item.iconUrl ? (
                    <img src={item.iconUrl} alt="" draggable={false} />
                  ) : isMissing ? (
                    <AlertTriangle size={16} className="text-amber-300" />
                  ) : (
                    <Icon size={16} />
                  )}
                </div>

                <div className="drawer-item-body">
                  <div className="drawer-item-name truncate" title={item.name}>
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
                  onClick={e => e.stopPropagation()}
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
