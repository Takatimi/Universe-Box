import { memo, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  File,
  Filter,
  Folder,
  Monitor,
  RefreshCw,
  X,
} from 'lucide-react'
import type { DesktopItem, Target } from './native/types'
import {
  ALL_FILE_EXTENSIONS,
  collectFileExtensionOptions,
  filterStagingItems,
  INTERNAL_DRAG_MIME,
  isExternalFileTransfer,
  isInternalItemTransfer,
  resolveCompatibleDropEffect,
  resolveItemCategory,
  resolveItemExtension,
  type StagingFilter,
} from './dragClassify'
import { computeVirtualWindow } from './virtualList'
import { getSatellitesForMain } from './workspaceModel'

type Props = {
  items: DesktopItem[]
  filter: StagingFilter
  fileExtQuery: string
  fileExtExact: boolean
  draggingItemId: string | null
  isStagingDropActive: boolean
  allTargets: Target[]
  mainStars: Target[]
  quickAssignTargetId: string | null
  quickAssignLabel: string
  hasData: boolean
  onChangeFilter: (filter: StagingFilter) => void
  onChangeFileExt: (query: string, exact: boolean) => void
  onRefresh: () => void
  onDragStartItem: (itemId: string) => void
  onDragEndItem: () => void
  onDragEnterStaging: () => void
  onDragLeaveStaging: () => void
  onDropToStaging: (transferredId: string | null) => void
  onQuickAssign: (itemId: string, targetId: string) => void
  onLaunchItem: (item: DesktopItem) => void
}

function stagingSubtitle(item: DesktopItem): string {
  if (item.missing) {
    return item.source === 'external' ? '外部引用失联' : '快捷方式目标已失联'
  }
  if (item.source === 'external') return '外部快捷方式'
  const category = resolveItemCategory(item)
  if (category === 'app') {
    return item.kind === 'shortcut' ? '桌面软件 (.lnk → .exe)' : '桌面软件 (.exe)'
  }
  if (category === 'other') {
    return '桌面应用 (UWP)'
  }
  if (category === 'folder') {
    return item.kind === 'shortcut' ? '文件夹快捷方式' : '桌面文件夹'
  }
  const ext = resolveItemExtension(item)
  const prefix = item.source === 'public' ? '公共桌面文件' : '桌面文件'
  return ext ? `${prefix} (${ext})` : prefix
}

const STAGING_VIRTUAL_THRESHOLD = 80
const STAGING_ROW_HEIGHT_PX = 62

export const StagingBay = memo(function StagingBay({
  items,
  filter,
  fileExtQuery,
  fileExtExact,
  draggingItemId,
  isStagingDropActive,
  allTargets,
  mainStars,
  quickAssignTargetId,
  quickAssignLabel,
  hasData,
  onChangeFilter,
  onChangeFileExt,
  onRefresh,
  onDragStartItem,
  onDragEndItem,
  onDragEnterStaging,
  onDragLeaveStaging,
  onDropToStaging,
  onQuickAssign,
  onLaunchItem,
}: Props) {
  const [extMenuOpen, setExtMenuOpen] = useState(false)
  const [extActiveIdx, setExtActiveIdx] = useState(0)
  const [activePickerItemId, setActivePickerItemId] = useState<string | null>(null)
  const [scrollTop, setScrollTop] = useState(0)
  const [listViewportH, setListViewportH] = useState(520)
  const extComboRef = useRef<HTMLDivElement>(null)
  const extInputRef = useRef<HTMLInputElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const scrollRafRef = useRef<number | null>(null)

  const satellitesByMain = useMemo(() => {
    const map = new Map<string, Target[]>()
    for (const star of mainStars) {
      map.set(star.id, getSatellitesForMain(allTargets, star.id))
    }
    return map
  }, [allTargets, mainStars])

  const allUnassigned = useMemo(() => filterStagingItems(items, 'all'), [items])
  const filtered = useMemo(
    () =>
      filterStagingItems(items, filter, filter === 'file' ? fileExtQuery : undefined, {
        exactExtension: filter === 'file' ? fileExtExact : false,
      }),
    [items, filter, fileExtQuery, fileExtExact],
  )
  const extensionOptions = useMemo(() => collectFileExtensionOptions(items), [items])

  const visibleExtOptions = useMemo(() => {
    const raw = fileExtQuery.trim().toLowerCase()
    if (!raw || raw === ALL_FILE_EXTENSIONS || raw === '*') {
      return extensionOptions
    }
    const clean = raw.replace(/^\.+/, '')
    return extensionOptions.filter(opt => {
      if (opt.isAll) return true
      const cleanOpt = opt.ext.replace(/^\.+/, '').toLowerCase()
      return cleanOpt.includes(clean)
    })
  }, [extensionOptions, fileExtQuery])

  useEffect(() => {
    if (filter !== 'file') {
      setExtMenuOpen(false)
    }
  }, [filter])

  useEffect(() => {
    setScrollTop(0)
    if (listRef.current) {
      listRef.current.scrollTop = 0
    }
  }, [filter, fileExtQuery, fileExtExact])

  useEffect(() => {
    const el = listRef.current
    if (!el) return
    const updateH = () => {
      const h = el.clientHeight
      if (h > 0) setListViewportH(prev => (Math.abs(prev - h) < 2 ? prev : h))
    }
    updateH()
    if (typeof ResizeObserver !== 'undefined') {
      const ro = new ResizeObserver(updateH)
      ro.observe(el)
      return () => {
        ro.disconnect()
        if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current)
      }
    }
    return () => {
      if (scrollRafRef.current !== null) cancelAnimationFrame(scrollRafRef.current)
    }
  }, [])

  const virtualWin = useMemo(
    () =>
      computeVirtualWindow({
        totalCount: filtered.length,
        scrollTop,
        viewportHeight: listViewportH,
        rowHeight: STAGING_ROW_HEIGHT_PX,
        overscanRows: 5,
        threshold: STAGING_VIRTUAL_THRESHOLD,
      }),
    [filtered.length, scrollTop, listViewportH],
  )

  const visibleItems = useMemo(
    () => (virtualWin.virtualized ? filtered.slice(virtualWin.startIndex, virtualWin.endIndex) : filtered),
    [filtered, virtualWin.virtualized, virtualWin.startIndex, virtualWin.endIndex],
  )

  useEffect(() => {
    if (!extMenuOpen) return
    function onDocPointerDown(e: MouseEvent) {
      if (!extComboRef.current?.contains(e.target as Node | null)) {
        setExtMenuOpen(false)
      }
    }
    document.addEventListener('mousedown', onDocPointerDown)
    return () => document.removeEventListener('mousedown', onDocPointerDown)
  }, [extMenuOpen])

  const isCustomExtActive =
    fileExtQuery.trim() !== '' && fileExtQuery.trim() !== ALL_FILE_EXTENSIONS

  function selectExtensionOption(ext: string) {
    onChangeFileExt(ext, ext !== ALL_FILE_EXTENSIONS)
    setExtMenuOpen(false)
  }

  return (
    <aside
      id="stagingBay"
      data-drop-target="staging"
      data-drop-active={isStagingDropActive ? 'true' : 'false'}
      className={`staging-bay${isStagingDropActive ? ' drop-active' : ''}`}
      aria-label="桌面待整理区"
      onDragEnter={e => {
        // Strictly reject external OS files on StagingBay (only main stars & satellites accept external drop)
        if (isExternalFileTransfer(e.dataTransfer)) return
        if (!isInternalItemTransfer(e.dataTransfer, draggingItemId)) return
        const effect = resolveCompatibleDropEffect(e.dataTransfer?.effectAllowed, 'internal')
        e.preventDefault()
        e.stopPropagation()
        if (e.dataTransfer) e.dataTransfer.dropEffect = effect
        onDragEnterStaging()
      }}
      onDragOver={e => {
        if (isExternalFileTransfer(e.dataTransfer)) {
          e.preventDefault()
          if (e.dataTransfer) e.dataTransfer.dropEffect = 'none'
          return
        }
        if (!isInternalItemTransfer(e.dataTransfer, draggingItemId)) return
        const effect = resolveCompatibleDropEffect(e.dataTransfer?.effectAllowed, 'internal')
        e.preventDefault()
        e.stopPropagation()
        if (e.dataTransfer) e.dataTransfer.dropEffect = effect
        onDragEnterStaging()
      }}
      onDragLeave={e => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
        onDragLeaveStaging()
      }}
      onDrop={e => {
        if (isExternalFileTransfer(e.dataTransfer)) {
          // Do NOT create external reference in StagingBay; let window blank handler cancel cleanly
          return
        }
        if (!isInternalItemTransfer(e.dataTransfer, draggingItemId)) return
        e.preventDefault()
        e.stopPropagation()
        const custom = e.dataTransfer?.getData(INTERNAL_DRAG_MIME)
        const plain = e.dataTransfer?.getData('text/plain')
        const transferredId = (custom && custom.trim()) || (plain && plain.trim()) || null
        onDropToStaging(transferredId)
      }}
    >
      <div className="staging-header">
        <div className="staging-title-col">
          <h3 className="staging-title">
            <Monitor size={14} className="text-sky-400 shrink-0" />
            <span>桌面待整理区</span>
          </h3>
          <p className="staging-subtitle">
            {isStagingDropActive
              ? '松手移回桌面待整理区'
              : '按住图标或名称直接拖到星球'}
          </p>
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

      {/* Filter pills: 全部 / 软件 / 文件 / 文件夹 */}
      <div className="staging-filters" role="tablist" aria-label="待整理区四分类筛选">
        {(
          [
            ['all', '全部'],
            ['app', '软件'],
            ['file', '文件'],
            ['folder', '文件夹'],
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

      {/* File extension dropdown + arbitrary case-insensitive search (visible when "文件" tab is active) */}
      {filter === 'file' && (
        <div className="staging-ext-bar" ref={extComboRef}>
          <div className="staging-ext-combo">
            <Filter size={12} className="staging-ext-icon" aria-hidden="true" />
            <input
              id="fileExtSearchInput"
              ref={extInputRef}
              type="text"
              role="combobox"
              aria-label="按文件扩展名筛选（支持输入任意后缀，忽略大小写）"
              aria-expanded={extMenuOpen}
              aria-controls="fileExtListbox"
              aria-autocomplete="list"
              className="staging-ext-input"
              value={fileExtQuery}
              placeholder=".* 全文件，或输入 txt / pdf / doc"
              onFocus={() => {
                setExtMenuOpen(true)
                setExtActiveIdx(0)
              }}
              onChange={e => {
                onChangeFileExt(e.target.value, false)
                setExtMenuOpen(true)
                setExtActiveIdx(0)
              }}
              onKeyDown={e => {
                if (e.key === 'ArrowDown') {
                  e.preventDefault()
                  setExtMenuOpen(true)
                  setExtActiveIdx(idx =>
                    visibleExtOptions.length > 0 ? (idx + 1) % visibleExtOptions.length : 0,
                  )
                } else if (e.key === 'ArrowUp') {
                  e.preventDefault()
                  setExtMenuOpen(true)
                  setExtActiveIdx(idx =>
                    visibleExtOptions.length > 0
                      ? (idx - 1 + visibleExtOptions.length) % visibleExtOptions.length
                      : 0,
                  )
                } else if (e.key === 'Enter' && extMenuOpen && visibleExtOptions[extActiveIdx]) {
                  e.preventDefault()
                  selectExtensionOption(visibleExtOptions[extActiveIdx].ext)
                } else if (e.key === 'Escape') {
                  e.stopPropagation()
                  setExtMenuOpen(false)
                }
              }}
            />
            {isCustomExtActive && (
              <button
                id="btnClearExtFilter"
                type="button"
                className="staging-ext-clear-btn"
                title="恢复 .* 全文件"
                aria-label="清空扩展名筛选并恢复全文件"
                onClick={() => {
                  onChangeFileExt(ALL_FILE_EXTENSIONS, false)
                  setExtMenuOpen(false)
                }}
              >
                <X size={12} />
              </button>
            )}
            <button
              id="btnToggleExtDropdown"
              type="button"
              className={`staging-ext-toggle-btn${extMenuOpen ? ' is-open' : ''}`}
              title="展开扩展名下拉列表"
              aria-label="展开扩展名下拉列表"
              aria-expanded={extMenuOpen}
              onClick={() => {
                setExtMenuOpen(prev => !prev)
                setExtActiveIdx(0)
              }}
            >
              <ChevronDown size={13} />
            </button>
          </div>

          {extMenuOpen && (
            <div
              id="fileExtListbox"
              role="listbox"
              aria-label="文件扩展名选项"
              className="staging-ext-dropdown custom-scroll"
            >
              {visibleExtOptions.map((opt, idx) => {
                const selected =
                  (opt.isAll && (!isCustomExtActive || fileExtQuery.trim() === ALL_FILE_EXTENSIONS)) ||
                  (!opt.isAll &&
                    fileExtQuery.trim().toLowerCase() === opt.ext.toLowerCase())
                return (
                  <button
                    key={opt.ext}
                    type="button"
                    role="option"
                    aria-selected={selected}
                    data-ext-option={opt.ext}
                    className={`staging-ext-option${selected ? ' is-selected' : ''}${idx === extActiveIdx ? ' is-highlighted' : ''}`}
                    onMouseEnter={() => setExtActiveIdx(idx)}
                    onMouseDown={e => {
                      e.preventDefault()
                      selectExtensionOption(opt.ext)
                    }}
                  >
                    <span className="staging-ext-opt-label">
                      <span className="staging-ext-opt-code">{opt.ext}</span>
                      {opt.isAll && <span className="staging-ext-opt-hint">全文件</span>}
                    </span>
                    <span className="staging-ext-opt-count">{opt.count}</span>
                  </button>
                )
              })}
              {isCustomExtActive &&
                !visibleExtOptions.some(
                  opt => !opt.isAll && opt.ext.toLowerCase() === fileExtQuery.trim().toLowerCase(),
                ) && (
                  <div className="staging-ext-custom-hint">
                    已按「{fileExtQuery.trim()}」忽略大小写实时筛选（命中 {filtered.length} 项）
                  </div>
                )}
            </div>
          )}
        </div>
      )}

      {/* Draggable Desktop Staging List */}
      <div
        id="desktopList"
        ref={listRef}
        className="staging-list custom-scroll"
        onScroll={e => {
          if (filtered.length <= STAGING_VIRTUAL_THRESHOLD) return
          const nextTop = e.currentTarget.scrollTop
          if (scrollRafRef.current !== null) return
          scrollRafRef.current = requestAnimationFrame(() => {
            scrollRafRef.current = null
            setScrollTop(nextTop)
          })
        }}
      >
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
                : filter === 'file' && isCustomExtActive
                  ? '清空扩展名或选择 .* 查看全部文件'
                  : '切换“全部”查看其余待整理项'}
            </div>
          </div>
        ) : (
          <>
            {virtualWin.topSpacerPx > 0 && (
              <div
                className="staging-virtual-spacer"
                style={{ height: `${virtualWin.topSpacerPx}px` }}
                aria-hidden="true"
              />
            )}
            {visibleItems.map(item => {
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
              const isDragging = draggingItemId === item.id
              const isMissing = Boolean(item.missing)
              const pickerExpanded = activePickerItemId === item.id

              return (
                <div
                  key={item.id}
                  draggable={true}
                  data-staging-item-id={item.id}
                  data-item-category={category}
                  data-dragging={isDragging ? 'true' : 'false'}
                  title={`${item.name} — 按住左键拖到主星或卫星归类，双击启动`}
                  className={`staging-item-row${isDragging ? ' is-dragging' : ''}${isMissing ? ' is-missing' : ''}`}
                  onDragStart={e => {
                    const sourceEl = e.target as HTMLElement | null
                    if (sourceEl?.closest('.staging-item-controls')) {
                      e.preventDefault()
                      return
                    }
                    // WebView2 constraint: strictly use custom MIME & text/plain (never Files/text/uri-list)
                    e.dataTransfer.effectAllowed = 'move'
                    e.dataTransfer.setData(INTERNAL_DRAG_MIME, item.id)
                    e.dataTransfer.setData('text/plain', item.id)
                    try {
                      e.dataTransfer.setDragImage?.(e.currentTarget, 24, 20)
                    } catch {
                      // Ignore synthetic DataTransfer environments without setDragImage
                    }
                    onDragStartItem(item.id)
                  }}
                  onDragEnd={() => onDragEndItem()}
                  onDoubleClick={() => onLaunchItem(item)}
                >
                  <div className="staging-item-main">
                    <div className={`staging-item-icon ${iconClass}`}>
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
                        <AlertTriangle size={15} className="text-amber-300" />
                      ) : (
                        <Icon size={15} />
                      )}
                    </div>
                    <div className="staging-item-text">
                      <div className="staging-item-name truncate">{item.name}</div>
                      <div className="staging-item-sub truncate">{stagingSubtitle(item)}</div>
                    </div>
                  </div>

                  <div
                    className="staging-item-controls"
                    draggable={false}
                    onClick={e => e.stopPropagation()}
                    onDragStart={e => {
                      e.preventDefault()
                      e.stopPropagation()
                    }}
                  >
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
                    <label
                      className="staging-picker"
                      title="选择任意星球或卫星归类"
                      onMouseEnter={() => setActivePickerItemId(item.id)}
                      onPointerDown={() => setActivePickerItemId(item.id)}
                    >
                      <ChevronDown size={13} />
                      <select
                        aria-label={`归类 ${item.name}`}
                        value=""
                        onFocus={() => setActivePickerItemId(item.id)}
                        onBlur={() => setActivePickerItemId(prev => (prev === item.id ? null : prev))}
                        onChange={e => {
                          if (e.target.value) onQuickAssign(item.id, e.target.value)
                        }}
                      >
                        <option value="">选择目标…</option>
                        {pickerExpanded &&
                          mainStars.map(star => (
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
                  </div>
                </div>
              )
            })}
            {virtualWin.bottomSpacerPx > 0 && (
              <div
                className="staging-virtual-spacer"
                style={{ height: `${virtualWin.bottomSpacerPx}px` }}
                aria-hidden="true"
              />
            )}
          </>
        )}
      </div>
    </aside>
  )
})
