import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  CheckSquare,
  ChevronDown,
  CornerUpLeft,
  CornerUpRight,
  Eraser,
  File,
  Folder,
  Link2,
  ListChecks,
  Loader2,
  Pin,
  PinOff,
  Rocket,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type { DesktopItem, Target, UsageSortMode } from './native/types'
import {
  canBatchUnassign,
  EMPTY_BATCH_SELECTION,
  encodeBatchDragPayload,
  getScopedSelectedIds,
  INTERNAL_DRAG_BATCH_MIME,
  resolveDragItemIds,
  type BatchSelectionState,
  type SelectionClickModifiers,
} from './batchSelection'
import { decodeSatelliteTheme, getPlanetVisualType, getSatPalette } from './bridgeTheme'
import { INTERNAL_DRAG_MIME, resolveItemCategory } from './dragClassify'
import {
  buildItemTooltip,
  getMissingExternalItems,
  resolveItemDisplayName,
  resolveItemSingleLineNote,
  type ItemMetaMap,
} from './itemMeta'
import type { TargetLaunchPlan } from './launchProfiles'
import type { OpenDrawerTarget } from './OrbitStage'
import {
  formatRelativeTimeHint,
  formatUsageCountBadge,
  formatUsageTooltipSummary,
  getItemUsageStat,
  USAGE_SORT_MODE_OPTIONS,
  type UsageStatsMap,
} from './usageStats'
import { computeVirtualWindow } from './virtualList'
import { getSatellitesForMain } from './workspaceModel'

type Props = {
  openDrawerTarget: OpenDrawerTarget
  activeMain: Target | undefined
  allTargets: Target[]
  mainStars: Target[]
  items: DesktopItem[]
  itemMetaMap?: ItemMetaMap
  sortMode?: UsageSortMode
  usageStatsMap?: UsageStatsMap
  hasUsageStats?: boolean
  busyClearingUsage?: boolean
  draggingItemId: string | null
  draggingItemIds?: readonly string[]
  batchSelection?: BatchSelectionState
  multiSelectMode?: boolean
  busyBatchAssign?: boolean
  canPin: boolean
  canUpdateTarget: boolean
  canPickExternal: boolean
  canRemoveExternal: boolean
  launchPlan: TargetLaunchPlan | null
  canLaunchGroup: boolean
  isLaunchingThisTarget: boolean
  isAnyLaunching: boolean
  onClose: () => void
  onChangeSortMode?: (mode: UsageSortMode) => void
  onRequestClearUsage?: () => void
  onToggleMultiSelectMode?: () => void
  onItemSelectionClick?: (
    itemId: string,
    orderedVisibleIds: readonly string[],
    modifiers: SelectionClickModifiers,
  ) => void
  onSelectAllVisible?: (orderedVisibleIds: readonly string[]) => void
  onClearSelection?: () => void
  onReconcileSelection?: (orderedVisibleIds: readonly string[]) => void
  onBatchAssign?: (itemIds: readonly string[], targetId: string | null) => void
  onLaunchItem: (item: DesktopItem) => void
  onContextMenuItem?: (item: DesktopItem, x: number, y: number) => void
  onOpenMissingCleanup?: (items: DesktopItem[]) => void
  onLaunchGroup: (target: Target) => void
  onOpenLaunchConfig: (targetId: string) => void
  onTogglePinItem: (item: DesktopItem) => void
  onTogglePinTarget: (target: Target) => void
  onAssignItem: (itemId: string, targetId: string | null) => void
  onRemoveExternal: (item: DesktopItem) => void
  onDragStartItem: (itemId: string, batchItemIds?: readonly string[]) => void
  onDragEndItem: () => void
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

const DRAWER_VIRTUAL_THRESHOLD = 80
const DRAWER_ROW_HEIGHT_PX = 64
const DRAWER_ROW_GAP_PX = 8

function createBatchDragGhost(count: number): HTMLElement {
  const ghost = document.createElement('div')
  ghost.className = 'batch-drag-ghost'
  ghost.textContent = `移动 ${count} 项`
  document.body.appendChild(ghost)
  return ghost
}

export const OrbitDrawer = memo(function OrbitDrawer({
  openDrawerTarget,
  activeMain,
  allTargets,
  mainStars,
  items,
  itemMetaMap,
  sortMode = 'default',
  usageStatsMap,
  hasUsageStats = false,
  busyClearingUsage = false,
  draggingItemId,
  draggingItemIds,
  batchSelection = EMPTY_BATCH_SELECTION,
  multiSelectMode = false,
  busyBatchAssign = false,
  canPin,
  canUpdateTarget,
  canPickExternal,
  canRemoveExternal,
  launchPlan,
  canLaunchGroup,
  isLaunchingThisTarget,
  isAnyLaunching,
  onClose,
  onChangeSortMode,
  onRequestClearUsage,
  onToggleMultiSelectMode,
  onItemSelectionClick,
  onSelectAllVisible,
  onClearSelection,
  onReconcileSelection,
  onBatchAssign,
  onLaunchItem,
  onContextMenuItem,
  onOpenMissingCleanup,
  onLaunchGroup,
  onOpenLaunchConfig,
  onTogglePinItem,
  onTogglePinTarget,
  onAssignItem,
  onRemoveExternal,
  onDragStartItem,
  onDragEndItem,
  onCustomizeSat,
  onOpenAddExternal,
}: Props) {
  const suppressClickUntilRef = useRef(0)
  const suppressClickItemIdRef = useRef<string | null>(null)
  const draggingCardRef = useRef(false)
  const gridRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)
  const [dragPassthrough, setDragPassthrough] = useState(false)
  const [activeMoveItemId, setActiveMoveItemId] = useState<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [gridMetrics, setGridMetrics] = useState({
    h: 204,
    cols: 3,
    rowHeight: DRAWER_ROW_HEIGHT_PX,
    rowGap: DRAWER_ROW_GAP_PX,
  })

  const satellitesByMain = useMemo(() => {
    const map = new Map<string, Target[]>()
    for (const star of mainStars) {
      map.set(star.id, getSatellitesForMain(allTargets, star.id))
    }
    return map
  }, [allTargets, mainStars])

  useEffect(() => {
    suppressClickUntilRef.current = 0
    suppressClickItemIdRef.current = null
    draggingCardRef.current = false
    setActiveMoveItemId(null)
    setScrollTop(0)
    if (gridRef.current) gridRef.current.scrollTop = 0
  }, [openDrawerTarget?.id, sortMode])

  const hasItems = items.length > 0
  const isVirtualized = items.length > DRAWER_VIRTUAL_THRESHOLD
  const drawerMissingExternalItems = useMemo(() => getMissingExternalItems(items), [items])
  const itemIds = useMemo(() => items.map(item => item.id), [items])
  const selectedIds = useMemo(
    () => getScopedSelectedIds(batchSelection, 'drawer'),
    [batchSelection],
  )
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds])
  const draggingIdSet = useMemo(() => {
    if (draggingItemIds && draggingItemIds.length > 0) return new Set(draggingItemIds)
    return draggingItemId ? new Set([draggingItemId]) : new Set<string>()
  }, [draggingItemIds, draggingItemId])
  const allVisibleSelected = itemIds.length > 0 && selectedIds.length === itemIds.length
  const canUnassignSelected = useMemo(
    () => canBatchUnassign(selectedIds, items, 'drawer'),
    [selectedIds, items],
  )

  useEffect(() => {
    if (!openDrawerTarget) return
    onReconcileSelection?.(itemIds)
  }, [openDrawerTarget?.id, itemIds, onReconcileSelection])

  useEffect(() => {
    const el = gridRef.current
    if (!el || !openDrawerTarget) return
    const updateMetrics = () => {
      const w = el.clientWidth
      const h = el.clientHeight || 204
      const style = typeof getComputedStyle === 'function' ? getComputedStyle(el) : null
      const templateCols = style?.gridTemplateColumns?.trim() ?? ''
      const computedCols =
        templateCols && templateCols !== 'none'
          ? templateCols.split(/\s+/).filter(Boolean).length
          : 0
      const cols = computedCols > 0 ? computedCols : w <= 340 ? 1 : w <= 520 ? 2 : 3
      const parsedGap = style ? parseFloat(style.rowGap || style.gap || '') : NaN
      const rowGap = Number.isFinite(parsedGap) && parsedGap >= 0 ? parsedGap : DRAWER_ROW_GAP_PX
      const sampleCard = el.querySelector<HTMLElement>('[data-drawer-item-id]')
      const scaleY =
        el.offsetHeight > 0 ? el.getBoundingClientRect().height / el.offsetHeight : 1
      const sampleH = sampleCard
        ? sampleCard.getBoundingClientRect().height / (scaleY > 0.1 ? scaleY : 1)
        : 0
      const rowHeight = sampleH > 16 ? sampleH + rowGap : DRAWER_ROW_HEIGHT_PX
      setGridMetrics(prev =>
        prev.cols === cols &&
        Math.abs(prev.h - h) < 1 &&
        Math.abs(prev.rowHeight - rowHeight) < 0.25 &&
        Math.abs(prev.rowGap - rowGap) < 0.25
          ? prev
          : { h, cols, rowHeight, rowGap },
      )
    }
    updateMetrics()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateMetrics)
      ro.observe(el)
      return () => {
        ro.disconnect()
        if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current)
      }
    }
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current)
    }
  }, [openDrawerTarget?.id, hasItems])

  useEffect(() => {
    if (!isVirtualized) {
      if (scrollRafRef.current !== null) {
        cancelAnimationFrame(scrollRafRef.current)
        scrollRafRef.current = null
      }
      return
    }
    const el = gridRef.current
    if (el) {
      setScrollTop(prev => (Math.abs(prev - el.scrollTop) < 0.5 ? prev : el.scrollTop))
    }
  }, [isVirtualized])

  const virtualWin = useMemo(
    () =>
      computeVirtualWindow({
        totalCount: items.length,
        scrollTop,
        viewportHeight: gridMetrics.h,
        rowHeight: gridMetrics.rowHeight,
        rowGap: gridMetrics.rowGap,
        columns: gridMetrics.cols,
        overscanRows: 4,
        threshold: DRAWER_VIRTUAL_THRESHOLD,
      }),
    [items.length, scrollTop, gridMetrics.h, gridMetrics.cols, gridMetrics.rowHeight, gridMetrics.rowGap],
  )

  const visibleItems = useMemo(
    () => (virtualWin.virtualized ? items.slice(virtualWin.startIndex, virtualWin.endIndex) : items),
    [items, virtualWin.virtualized, virtualWin.startIndex, virtualWin.endIndex],
  )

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

  const launchableCount = launchPlan?.launchableCount ?? 0
  const launchDisabled = !canLaunchGroup || isAnyLaunching || !launchPlan?.canLaunch
  const launchTitle = isAnyLaunching
    ? '正在执行一键启动，请稍候…'
    : !canLaunchGroup
      ? '当前运行环境暂不支持星球一键启动'
      : launchPlan?.canLaunch
        ? `按序一键启动「${currentTarget.name}」的 ${launchableCount} 项（间隔 ${launchPlan.delayMs}ms）`
        : (launchPlan?.disabledReason ?? '该星球暂无可启动项')

  return (
    <div
      id="orbitDrawer"
      data-drag-passthrough={dragPassthrough ? 'true' : 'false'}
      className={`orbit-drawer${dragPassthrough ? ' is-drag-passthrough' : ''}`}
      role="region"
      aria-label={title}
    >
      <div className="drawer-header">
        {/* Title row: planet title/subtitle on left, close × pinned strictly on far right */}
        <div className="drawer-title-row">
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

        {/* Two balanced action rows with safe wrapping & zero horizontal overflow */}
        <div className="drawer-header-actions">
          {/* Action Row 1: Sort, usage clear, missing cleanup, multi-select toggle */}
          <div className="drawer-action-row is-row-1" data-drawer-action-row="1">
            <div className="drawer-action-row-group">
              {onChangeSortMode && (
                <div className="drawer-sort-cluster">
                  <div
                    id="drawerSortControl"
                    className="usage-sort-group is-drawer"
                    role="group"
                    aria-label="星球抽屉排序方式"
                  >
                    {USAGE_SORT_MODE_OPTIONS.map(opt => {
                      const active = sortMode === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          data-drawer-sort={opt.id}
                          aria-pressed={active}
                          title={opt.title}
                          className={`usage-sort-btn${active ? ' is-active' : ''}`}
                          onClick={() => onChangeSortMode(opt.id)}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                  {onRequestClearUsage && (
                    <button
                      id="btnClearUsageStatsDrawer"
                      type="button"
                      className="usage-clear-btn is-drawer"
                      disabled={!hasUsageStats || busyClearingUsage}
                      title={
                        hasUsageStats
                          ? '清空本地使用频次与最近打开记录（不删除任何文件）'
                          : '暂无使用统计可清空'
                      }
                      aria-label="清空使用统计"
                      onClick={onRequestClearUsage}
                    >
                      <Eraser size={11} aria-hidden="true" />
                      <span>清空统计</span>
                    </button>
                  )}
                </div>
              )}
              {drawerMissingExternalItems.length > 0 && onOpenMissingCleanup && (
                <button
                  type="button"
                  className="drawer-action-btn missing-cleanup-pill"
                  title={`清理本星 ${drawerMissingExternalItems.length} 项失效外部引用（不删除电脑文件）`}
                  onClick={() => onOpenMissingCleanup(drawerMissingExternalItems)}
                >
                  <Trash2 size={13} />
                  <span>清理无效项 ({drawerMissingExternalItems.length})</span>
                </button>
              )}
            </div>
            {onToggleMultiSelectMode && (
              <button
                id="btnDrawerMultiSelect"
                type="button"
                aria-pressed={multiSelectMode || selectedIds.length > 0}
                className={`drawer-action-btn batch-drawer-toggle${multiSelectMode || selectedIds.length > 0 ? ' is-active' : ''}`}
                title="切换多选模式（也可按住 Ctrl/Shift 点击条目）"
                onClick={onToggleMultiSelectMode}
              >
                <CheckSquare size={12} aria-hidden="true" />
                <span>多选</span>
              </button>
            )}
          </div>

          {/* Action Row 2: Scene launch & common target actions */}
          <div className="drawer-action-row is-row-2" data-drawer-action-row="2">
            <button
              id="btnDrawerLaunchGroup"
              type="button"
              className={`drawer-action-btn launch-primary${isLaunchingThisTarget ? ' is-busy' : ''}`}
              disabled={launchDisabled}
              aria-busy={isLaunchingThisTarget}
              title={launchTitle}
              onClick={() => onLaunchGroup(currentTarget)}
            >
              {isLaunchingThisTarget ? (
                <Loader2 size={13} className="launch-spin-icon" />
              ) : (
                <Rocket size={13} />
              )}
              <span>
                {isLaunchingThisTarget ? '启动中…' : `一键启动 (${launchableCount})`}
              </span>
            </button>
            <button
              id="btnDrawerConfigLaunch"
              type="button"
              className={`drawer-action-btn${launchPlan?.configured ? ' is-configured' : ''}`}
              disabled={!canLaunchGroup || isAnyLaunching}
              title={
                !canLaunchGroup
                  ? '当前运行环境暂不支持配置启动清单'
                  : launchPlan?.configured
                    ? '配置本星一键启动清单、顺序与间隔（已自定义）'
                    : '配置本星一键启动清单、顺序与间隔（默认启动全部未失联项）'
              }
              onClick={() => onOpenLaunchConfig(currentTarget.id)}
            >
              <ListChecks size={13} />
              <span>配置启动</span>
              {launchPlan?.configured && (
                <span className="launch-configured-dot" aria-hidden="true" />
              )}
            </button>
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
            {!isMain && canUpdateTarget && (
              <button
                id="btnCustomizeSat"
                type="button"
                className="drawer-action-btn"
                onClick={() => onCustomizeSat(currentTarget.id)}
              >
                <SlidersHorizontal size={13} />
                <span>自定义卫星</span>
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Compact Batch Action Bar (appears ONLY when selectedCount > 0; 0px at rest) */}
      {selectedIds.length > 0 && (
        <div
          id="drawerBatchBar"
          className="batch-action-bar is-drawer"
          role="region"
          aria-label="星球抽屉批量操作栏"
        >
          <span className="batch-selected-count" data-batch-count={selectedIds.length}>
            已选 {selectedIds.length} 项
          </span>
          <button
            id="btnDrawerSelectAll"
            type="button"
            className="batch-bar-btn"
            disabled={busyBatchAssign || allVisibleSelected}
            onClick={() => onSelectAllVisible?.(itemIds)}
          >
            全选当前列表
          </button>
          <label
            className={`batch-assign-picker${busyBatchAssign ? ' is-disabled' : ''}`}
            title="将所选条目批量移动至目标主星或卫星"
          >
            <span>归类到星球</span>
            <ChevronDown size={11} aria-hidden="true" />
            <select
              id="drawerBatchAssignSelect"
              aria-label="批量归类到星球"
              disabled={busyBatchAssign}
              value=""
              onChange={e => {
                const targetId = e.target.value
                if (targetId) {
                  onBatchAssign?.(selectedIds, targetId)
                }
              }}
            >
              <option value="">选择目标星球…</option>
              {mainStars.map(star => (
                <optgroup key={star.id} label={star.name}>
                  <option value={star.id}>{star.name}（主星球）</option>
                  {(satellitesByMain.get(star.id) ?? []).map(sat => (
                    <option key={sat.id} value={sat.id}>
                      └ {sat.name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <button
            id="btnDrawerBatchUnassign"
            type="button"
            className="batch-bar-btn is-warn"
            disabled={busyBatchAssign || !canUnassignSelected}
            title="将所选条目批量取消归类并移回右侧桌面待整理区"
            onClick={() => onBatchAssign?.(selectedIds, null)}
          >
            <CornerUpLeft size={11} aria-hidden="true" />
            <span>批量取消归类</span>
          </button>
          <button
            id="btnDrawerClearSelection"
            type="button"
            className="batch-bar-btn is-ghost"
            disabled={busyBatchAssign}
            onClick={() => onClearSelection?.()}
          >
            取消选择
          </button>
        </div>
      )}

      <div
        id="drawerGrid"
        ref={gridRef}
        className="drawer-grid custom-scroll"
        onScroll={() => {
          if (items.length <= DRAWER_VIRTUAL_THRESHOLD) return
          if (scrollRafRef.current !== null) return
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null
            const el = gridRef.current
            if (el) setScrollTop(el.scrollTop)
          })
        }}
      >
        {items.length === 0 ? (
          <div className="drawer-empty">
            该轨道暂无项目，从桌面待整理区拖拽即可放入
          </div>
        ) : (
          (() => {
            const renderedCards = visibleItems.map(item => {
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
              const isDragging = draggingIdSet.has(item.id)
              const isSelected = selectedIdSet.has(item.id)
              const moveExpanded = activeMoveItemId === item.id
              const displayName = resolveItemDisplayName(item, itemMetaMap)
              const singleLineNote = resolveItemSingleLineNote(item, itemMetaMap)
              const usageStat = getItemUsageStat(usageStatsMap, item.id)
              const showUsageHint = sortMode !== 'default' && usageStat !== null
              const usageCountBadge = showUsageHint ? formatUsageCountBadge(usageStat) : null
              const usageRelTime =
                showUsageHint && usageStat ? formatRelativeTimeHint(usageStat.last_opened_at) : null
              const usageSummary = formatUsageTooltipSummary(usageStat)
              const baseMeta = itemSubtitle(item)
              const metaWithNote = singleLineNote ? `${baseMeta} · ${singleLineNote}` : baseMeta
              const metaLine =
                sortMode === 'recent' && usageRelTime
                  ? `${usageRelTime} · ${metaWithNote}`
                  : metaWithNote
              const tooltipHint = usageSummary
                ? `${usageSummary} · 点击启动，Ctrl/Shift 多选，拖动归类或移回待整理区，右键菜单`
                : '点击启动，Ctrl/Shift 多选，拖动归类或移回待整理区，右键打开实用菜单'
              const cardTooltip = buildItemTooltip(item, itemMetaMap, tooltipHint)

              return (
                <div
                  key={item.id}
                  draggable={true}
                  data-drawer-item-id={item.id}
                  data-selected={isSelected ? 'true' : 'false'}
                  data-dragging={isDragging ? 'true' : 'false'}
                  title={cardTooltip}
                  className={`drawer-item-card${isSelected ? ' is-selected' : ''}${isMissing ? ' is-missing' : ''}${isDragging ? ' is-dragging' : ''}${multiSelectMode || selectedIds.length > 0 ? ' is-select-mode' : ''}`}
                  onContextMenu={e => {
                    if (!onContextMenuItem) return
                    e.preventDefault()
                    e.stopPropagation()
                    onContextMenuItem(item, e.clientX, e.clientY)
                  }}
                  onClick={e => {
                    if (
                      draggingCardRef.current ||
                      (suppressClickItemIdRef.current === item.id &&
                        Date.now() < suppressClickUntilRef.current)
                    ) {
                      return
                    }
                    if (
                      onItemSelectionClick &&
                      (e.ctrlKey || e.metaKey || e.shiftKey || multiSelectMode)
                    ) {
                      e.preventDefault()
                      onItemSelectionClick(item.id, itemIds, {
                        ctrlKey: e.ctrlKey,
                        metaKey: e.metaKey,
                        shiftKey: e.shiftKey,
                        toggleMode: multiSelectMode,
                      })
                      return
                    }
                    onLaunchItem(item)
                  }}
                  onDragStart={e => {
                    const sourceEl = e.target as HTMLElement | null
                    if (sourceEl?.closest('.drawer-item-actions, .item-select-checkbox')) {
                      e.preventDefault()
                      return
                    }
                    const dragIds = resolveDragItemIds(item.id, batchSelection, 'drawer', itemIds)
                    draggingCardRef.current = true
                    suppressClickItemIdRef.current = item.id
                    suppressClickUntilRef.current = Date.now() + 450
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData(INTERNAL_DRAG_MIME, item.id)
                    e.dataTransfer.setData('text/plain', item.id)
                    if (dragIds.length > 1) {
                      e.dataTransfer.setData(
                        INTERNAL_DRAG_BATCH_MIME,
                        encodeBatchDragPayload(dragIds),
                      )
                      try {
                        const ghost = createBatchDragGhost(dragIds.length)
                        e.dataTransfer.setDragImage?.(ghost, 20, 18)
                        requestAnimationFrame(() => ghost.remove())
                      } catch {
                        // Ignore synthetic DataTransfer environments
                      }
                    } else {
                      try {
                        e.dataTransfer.setDragImage?.(e.currentTarget, 24, 20)
                      } catch {
                        // Ignore synthetic DataTransfer environments
                      }
                    }
                    onDragStartItem(item.id, dragIds)
                  }}
                  onDragEnd={() => {
                    draggingCardRef.current = false
                    suppressClickItemIdRef.current = item.id
                    suppressClickUntilRef.current = Date.now() + 450
                    onDragEndItem()
                  }}
                >
                  <div className="drawer-item-icon-wrap">
                    <div className={`drawer-item-icon ${iconClass}`}>
                      {item.iconUrl ? (
                        <img
                          src={item.iconUrl}
                          alt=""
                          width={20}
                          height={20}
                          loading="lazy"
                          decoding="async"
                          draggable={false}
                        />
                      ) : isMissing ? (
                        <AlertTriangle size={16} className="text-amber-300" />
                      ) : (
                        <Icon size={16} />
                      )}
                    </div>
                    {onItemSelectionClick && (
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isSelected}
                        aria-label={`选择 ${displayName}`}
                        title={isSelected ? '取消选择（Shift+点击可范围连选）' : '勾选多选（Shift+点击可范围连选）'}
                        draggable={false}
                        className={`item-select-checkbox is-drawer-overlay${isSelected ? ' is-checked' : ''}`}
                        onClick={e => {
                          e.stopPropagation()
                          onItemSelectionClick(item.id, itemIds, {
                            toggleMode: true,
                            shiftKey: e.shiftKey,
                            ctrlKey: e.ctrlKey,
                            metaKey: e.metaKey,
                          })
                        }}
                        onDragStart={e => {
                          e.preventDefault()
                          e.stopPropagation()
                        }}
                      >
                        {isSelected && <Check size={11} strokeWidth={3} aria-hidden="true" />}
                      </button>
                    )}
                  </div>

                  <div className="drawer-item-body">
                    <div className="drawer-item-name truncate">
                      {displayName}
                    </div>
                    <div
                      className={`drawer-item-meta truncate${item.source === 'external' ? ' is-external' : ''}${isMissing ? ' is-missing' : ''}`}
                    >
                      {metaLine}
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
                    {usageCountBadge && (
                      <span
                        className="usage-count-badge"
                        data-usage-badge="true"
                        title={usageSummary ?? undefined}
                      >
                        {usageCountBadge}
                      </span>
                    )}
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
                      onMouseEnter={() => setActiveMoveItemId(item.id)}
                      onPointerDown={() => setActiveMoveItemId(item.id)}
                      onFocus={() => setActiveMoveItemId(item.id)}
                      onBlur={() => setActiveMoveItemId(prev => (prev === item.id ? null : prev))}
                      onChange={e => onAssignItem(item.id, e.target.value || null)}
                    >
                      <option value="">待整理区</option>
                      {moveExpanded ? (
                        mainStars.map(star => (
                          <optgroup key={star.id} label={star.name}>
                            <option value={star.id}>{star.name}（主星）</option>
                            {(satellitesByMain.get(star.id) ?? []).map(sat => (
                              <option key={sat.id} value={sat.id}>
                                └ {sat.name}
                              </option>
                            ))}
                          </optgroup>
                        ))
                      ) : (
                        <option value={currentTarget.id}>{currentTarget.name}</option>
                      )}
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
            if (!virtualWin.virtualized) return renderedCards
            return (
              <div
                className="drawer-virtual-runway"
                style={{ height: `${virtualWin.totalHeightPx}px` }}
              >
                <div
                  className="drawer-virtual-window"
                  style={{ top: `${virtualWin.offsetY}px` }}
                >
                  {renderedCards}
                </div>
              </div>
            )
          })()
        )}
      </div>
    </div>
  )
})
