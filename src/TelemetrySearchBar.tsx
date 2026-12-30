import { memo, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
  ArrowUpRight,
  Compass,
  File,
  Folder,
  Orbit as OrbitIcon,
  Palette,
  Pin,
  Search,
  Trash2,
} from 'lucide-react'
import type { DesktopItem, Target, UsageSortMode, Workspace } from './native/types'
import { getPlanetVisualType } from './bridgeTheme'
import {
  buildItemTooltip,
  resolveItemDisplayName,
  resolveItemSingleLineNote,
  type ItemMetaMap,
} from './itemMeta'
import {
  buildQuickUsageSearchHits,
  searchWorkspace,
  type MatchType,
  type WorkspaceSearchHit,
} from './pinyinSearch'
import {
  formatRelativeTimeHint,
  formatUsageCountBadge,
  formatUsageTooltipSummary,
  getItemUsageStat,
  resolveEmptySearchUsageMode,
  SEARCH_SORT_MODE_OPTIONS,
  type SearchSortMode,
  type UsageStatsMap,
} from './usageStats'

type Props = {
  inputRef: RefObject<HTMLInputElement | null>
  query?: string
  onQueryChange?: (next: string) => void
  openSignal?: number
  activeMain: Target | undefined
  workspace: Workspace | undefined
  itemMetaMap?: ItemMetaMap
  usageStatsMap?: UsageStatsMap
  globalSortMode?: UsageSortMode
  onEditPlanet: () => void
  onSelectTarget: (target: Target) => void
  onLaunchItem: (item: DesktopItem) => void
  onLocateItem: (item: DesktopItem) => void
  onRemoveExternal: (item: DesktopItem) => void
  onContextMenuItem?: (item: DesktopItem, x: number, y: number) => void
}

const MATCH_LABEL: Record<MatchType, string> = {
  name: '原名',
  pinyin: '全拼',
  initials: '首字母',
  fuzzy: '模糊',
}

export const TelemetrySearchBar = memo(function TelemetrySearchBar({
  inputRef,
  query: controlledQuery,
  onQueryChange,
  openSignal = 0,
  activeMain,
  workspace,
  itemMetaMap,
  usageStatsMap,
  globalSortMode = 'default',
  onEditPlanet,
  onSelectTarget,
  onLaunchItem,
  onLocateItem,
  onRemoveExternal,
  onContextMenuItem,
}: Props) {
  const [internalQuery, setInternalQuery] = useState('')
  const query = controlledQuery !== undefined ? controlledQuery : internalQuery
  const setQuery = (next: string) => {
    if (onQueryChange) {
      onQueryChange(next)
    } else {
      setInternalQuery(next)
    }
  }
  const [dropdownOpen, setDropdownOpen] = useState(false)
  const [activeIndex, setActiveIndex] = useState(0)
  const [searchSortMode, setSearchSortMode] = useState<SearchSortMode>('relevance')
  const wrapRef = useRef<HTMLDivElement>(null)
  const prevQueryRef = useRef(query)

  const planetType = useMemo(
    () => getPlanetVisualType(activeMain?.planetTheme, activeMain?.id),
    [activeMain?.planetTheme, activeMain?.id],
  )

  const emptyUsageMode = resolveEmptySearchUsageMode(searchSortMode, globalSortMode)

  const quickUsageHits = useMemo<WorkspaceSearchHit[]>(() => {
    if (!workspace || query.trim().length > 0) return []
    return buildQuickUsageSearchHits(workspace, usageStatsMap, emptyUsageMode, 12)
  }, [workspace, query, usageStatsMap, emptyUsageMode])

  const searchResult = useMemo<{ hits: WorkspaceSearchHit[]; elapsedMs: string }>(() => {
    if (!workspace || !query.trim()) {
      return { hits: [], elapsedMs: '0.2' }
    }
    const t0 = performance.now()
    const hits = searchWorkspace(workspace, query, 24, itemMetaMap, {
      usageStatsMap,
      sortMode: searchSortMode,
    })
    const elapsedMs = Math.max(0.2, performance.now() - t0).toFixed(1)
    return { hits, elapsedMs }
  }, [workspace, query, itemMetaMap, usageStatsMap, searchSortMode])

  const isEmptyQuery = query.trim().length === 0
  const displayedHits = isEmptyQuery ? quickUsageHits : searchResult.hits

  useEffect(() => {
    setActiveIndex(0)
    const hadQuery = prevQueryRef.current.length > 0
    prevQueryRef.current = query
    if (!query && hadQuery) {
      setDropdownOpen(false)
    }
  }, [query])

  useEffect(() => {
    setActiveIndex(0)
  }, [searchSortMode])

  useEffect(() => {
    if (openSignal > 0 && (query.trim().length > 0 || quickUsageHits.length > 0)) {
      setDropdownOpen(true)
    }
  }, [openSignal, query, quickUsageHits.length])

  useEffect(() => {
    if (!dropdownOpen) return
    function handleOutsideClick(e: MouseEvent) {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setDropdownOpen(false)
      }
    }
    document.addEventListener('click', handleOutsideClick)
    return () => document.removeEventListener('click', handleOutsideClick)
  }, [dropdownOpen])

  function activateHit(hit: WorkspaceSearchHit) {
    if (hit.kind === 'target') {
      onSelectTarget(hit.target)
    } else if (hit.item.missing) {
      onLocateItem(hit.item)
    } else {
      onLaunchItem(hit.item)
    }
    setQuery('')
    setDropdownOpen(false)
  }

  const showDropdown = dropdownOpen && (!isEmptyQuery || quickUsageHits.length > 0)

  return (
    <div ref={wrapRef} className="telemetry-bar-wrap">
      <div className="top-telemetry-pill">
        <div className="telemetry-planet-group">
          <span
            className="telemetry-dot"
            style={{
              backgroundColor: planetType.accent,
              boxShadow: `0 0 10px ${planetType.accent}`,
            }}
          />
          <span id="telemetryPlanetName" className="telemetry-planet-name truncate">
            {activeMain?.name ?? '主星球'}
          </span>
          <button
            id="btnEditPlanet"
            type="button"
            className="telemetry-palette-btn"
            title="切换当前星球外观类型（7种）与星球设置"
            aria-label="自定义当前星球外观与设置"
            onClick={onEditPlanet}
          >
            <Palette size={14} />
          </button>
        </div>

        <div className="laser-bridge-line" aria-hidden="true" />

        <div className="telemetry-search-box">
          <Search size={14} className="telemetry-search-icon" aria-hidden="true" />
          <input
            ref={inputRef}
            id="searchInput"
            type="text"
            autoComplete="off"
            value={query}
            placeholder="极速搜索 App / 文件 / 拼音首字母…"
            aria-label="极速离线拼音搜索"
            className="telemetry-search-input"
            onFocus={() => {
              if (query.trim() || quickUsageHits.length > 0) setDropdownOpen(true)
            }}
            onChange={e => {
              setQuery(e.target.value)
              setDropdownOpen(true)
            }}
            onKeyDown={e => {
              if (e.key === 'Escape' && dropdownOpen && isEmptyQuery) {
                e.preventDefault()
                e.stopPropagation()
                e.nativeEvent.stopImmediatePropagation()
                setDropdownOpen(false)
                inputRef.current?.blur()
              } else if (e.key === 'ArrowDown' && displayedHits.length > 0) {
                e.preventDefault()
                setDropdownOpen(true)
                setActiveIndex(i => (i + 1) % displayedHits.length)
              } else if (e.key === 'ArrowUp' && displayedHits.length > 0) {
                e.preventDefault()
                setDropdownOpen(true)
                setActiveIndex(i => (i - 1 + displayedHits.length) % displayedHits.length)
              } else if (e.key === 'Enter' && displayedHits[activeIndex]) {
                e.preventDefault()
                activateHit(displayedHits[activeIndex])
              }
            }}
          />
          <kbd className="telemetry-kbd">Ctrl K</kbd>
        </div>
      </div>

      {showDropdown && (
        <div id="searchDropdown" className="search-dropdown" role="listbox" aria-label="拼音搜索结果">
          <div id="searchMeta" className="search-meta">
            <span className="search-meta-summary truncate">
              {isEmptyQuery
                ? `${emptyUsageMode === 'recent' ? '最近打开' : '最常使用'}快捷直达 (${displayedHits.length} 项)`
                : `匹配 ${displayedHits.length} 项（纯离线拼音）`}
            </span>
            <div className="search-meta-right">
              <div
                id="searchSortControl"
                className="search-sort-group"
                role="group"
                aria-label="搜索结果排序"
              >
                {SEARCH_SORT_MODE_OPTIONS.map(opt => {
                  const active = searchSortMode === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      data-search-sort={opt.id}
                      aria-pressed={active}
                      title={opt.title}
                      className={`search-sort-btn${active ? ' is-active' : ''}`}
                      onMouseDown={e => e.preventDefault()}
                      onClick={() => setSearchSortMode(opt.id)}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
              {!isEmptyQuery && <span className="search-ms">{searchResult.elapsedMs} ms</span>}
            </div>
          </div>
          <div id="searchResults" className="search-results custom-scroll">
            {displayedHits.length === 0 ? (
              <div className="search-empty">未找到与“{query.trim()}”匹配的星球或文件</div>
            ) : (
              displayedHits.map((hit, idx) => {
                const isActive = idx === activeIndex
                if (hit.kind === 'target') {
                  return (
                    <div
                      key={`t-${hit.target.id}`}
                      className={`search-hit-row${isActive ? ' is-active' : ''}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                    >
                      <button
                        type="button"
                        className="search-hit-main"
                        onClick={() => activateHit(hit)}
                      >
                        <span className="search-hit-icon target">
                          <OrbitIcon size={15} />
                        </span>
                        <span className="search-hit-info">
                          <span className="search-hit-title">
                            {hit.target.pinned && <Pin size={11} className="inline-pin" />}
                            <span className="truncate">{hit.target.name}</span>
                          </span>
                          <span className="search-hit-loc">
                            {hit.target.role === 'main' || hit.target.id === 'main'
                              ? '主星球'
                              : '分类卫星'}
                          </span>
                        </span>
                        <span className="search-match-tag">{MATCH_LABEL[hit.matchType]}</span>
                        <span className="search-action-pill">切换</span>
                      </button>
                    </div>
                  )
                }

                const Icon =
                  hit.item.kind === 'folder'
                    ? Folder
                    : hit.item.kind === 'shortcut'
                      ? ArrowUpRight
                      : File
                const displayName = resolveItemDisplayName(hit.item, itemMetaMap)
                const singleLineNote = resolveItemSingleLineNote(hit.item, itemMetaMap)
                const isAliased = displayName !== hit.item.name
                const usageStat = getItemUsageStat(usageStatsMap, hit.item.id)
                const usageCountBadge = formatUsageCountBadge(usageStat)
                const usageRelTime = usageStat
                  ? formatRelativeTimeHint(usageStat.last_opened_at)
                  : null
                const usageSummary = formatUsageTooltipSummary(usageStat)
                const matchLabel = isEmptyQuery
                  ? emptyUsageMode === 'recent'
                    ? (usageRelTime ?? '最近')
                    : (usageCountBadge ?? '常用')
                  : hit.matchedBy === 'alias'
                    ? '别名'
                    : hit.matchedBy === 'note'
                      ? '备注'
                      : MATCH_LABEL[hit.matchType]
                const hitTooltip = buildItemTooltip(
                  hit.item,
                  itemMetaMap,
                  usageSummary
                    ? `${usageSummary} · 点击启动，右键打开实用菜单`
                    : '点击启动，右键打开实用菜单',
                )

                return (
                  <div
                    key={`i-${hit.item.id}`}
                    className={`search-hit-row${isActive ? ' is-active' : ''}${hit.item.missing ? ' is-missing' : ''}`}
                    title={hitTooltip}
                    onMouseEnter={() => setActiveIndex(idx)}
                    onContextMenu={e => {
                      if (!onContextMenuItem) return
                      e.preventDefault()
                      e.stopPropagation()
                      onContextMenuItem(hit.item, e.clientX, e.clientY)
                    }}
                  >
                    <button
                      type="button"
                      className="search-hit-main"
                      onClick={() => activateHit(hit)}
                    >
                      <span className={`search-hit-icon ${hit.item.kind}`}>
                        {hit.item.iconUrl ? (
                          <img
                            src={hit.item.iconUrl}
                            alt=""
                            width={18}
                            height={18}
                            loading="lazy"
                            decoding="async"
                            draggable={false}
                          />
                        ) : (
                          <Icon size={15} />
                        )}
                      </span>
                      <span className="search-hit-info">
                        <span className="search-hit-title">
                          {hit.item.pinned && <Pin size={11} className="inline-pin" />}
                          <span className="truncate">{displayName}</span>
                        </span>
                        <span className="search-hit-loc truncate">
                          {hit.targetName}
                          {isAliased ? ` · 原名：${hit.item.name}` : ''}
                          {singleLineNote ? ` · ${singleLineNote}` : ''}
                          {usageRelTime && (searchSortMode === 'recent' || isEmptyQuery)
                            ? ` · ${usageRelTime}`
                            : ''}
                          {hit.item.source === 'external' ? ' · 外部快捷方式' : ''}
                          {hit.item.missing
                            ? hit.item.source === 'external'
                              ? ' · 外部引用失联'
                              : ' · 快捷方式目标已失联'
                            : ''}
                        </span>
                      </span>
                      {usageCountBadge && !(isEmptyQuery && emptyUsageMode === 'most_used') && (
                        <span
                          className="usage-count-badge"
                          data-usage-badge="true"
                          title={usageSummary ?? undefined}
                        >
                          {usageCountBadge}
                        </span>
                      )}
                      <span className="search-match-tag">{matchLabel}</span>
                      <span className="search-action-pill">
                        {hit.item.missing ? '定位' : '启动'}
                      </span>
                    </button>
                    <div className="search-hit-extras">
                      <button
                        type="button"
                        className="search-mini-btn"
                        title="定位到所属轨道"
                        aria-label={`定位 ${hit.item.name}`}
                        onClick={() => {
                          onLocateItem(hit.item)
                          setQuery('')
                          setDropdownOpen(false)
                        }}
                      >
                        <Compass size={13} />
                      </button>
                      {hit.item.source === 'external' && hit.item.missing && (
                        <button
                          type="button"
                          className="search-mini-btn danger"
                          title="移除失联外部快捷方式"
                          aria-label={`移除失联外部快捷方式 ${hit.item.name}`}
                          onClick={() => {
                            onRemoveExternal(hit.item)
                            setQuery('')
                            setDropdownOpen(false)
                          }}
                        >
                          <Trash2 size={13} />
                        </button>
                      )}
                    </div>
                  </div>
                )
              })
            )}
          </div>
        </div>
      )}
    </div>
  )
})
