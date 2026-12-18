import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowUpRight,
  Compass,
  File,
  Folder,
  Orbit as OrbitIcon,
  Pin,
  Search,
  Trash2,
  X,
} from 'lucide-react'
import type { DesktopItem, Target, Workspace } from './native/types'
import { searchWorkspace, type MatchType, type WorkspaceSearchHit } from './pinyinSearch'

type Props = {
  open: boolean
  workspace: Workspace | undefined
  onClose: () => void
  onSelectTarget: (target: Target) => void
  onLaunchItem: (item: DesktopItem) => void
  onLocateItem: (item: DesktopItem) => void
  onRemoveExternal: (item: DesktopItem) => void
}

const MATCH_LABEL: Record<MatchType, string> = {
  name: '原名',
  pinyin: '全拼',
  initials: '首字母',
  fuzzy: '模糊',
}

export function SearchPalette({
  open,
  workspace,
  onClose,
  onSelectTarget,
  onLaunchItem,
  onLocateItem,
  onRemoveExternal,
}: Props) {
  const [query, setQuery] = useState('')
  const [activeIndex, setActiveIndex] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      setActiveIndex(0)
      requestAnimationFrame(() => inputRef.current?.focus())
    }
  }, [open])

  const hits = useMemo<WorkspaceSearchHit[]>(() => {
    if (!open || !workspace) return []
    return searchWorkspace(workspace, query, 24)
  }, [open, workspace, query])

  useEffect(() => {
    setActiveIndex(0)
  }, [query])

  if (!open) return null

  function activateHit(hit: WorkspaceSearchHit) {
    if (hit.kind === 'target') {
      onSelectTarget(hit.target)
      onClose()
      return
    }
    if (hit.item.missing) {
      onLocateItem(hit.item)
      onClose()
      return
    }
    onLaunchItem(hit.item)
    onClose()
  }

  return (
    <div
      className="palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="全局离线拼音搜索"
      onClick={e => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div className="palette-card">
        <div className="palette-input-row">
          <Search size={17} />
          <input
            ref={inputRef}
            value={query}
            placeholder="搜索星球、文件或拼音首字母（如 xmzl、bg、wrsd）…"
            aria-label="全局离线拼音搜索输入"
            onChange={e => setQuery(e.target.value)}
            onKeyDown={e => {
              if (e.key === 'Escape') {
                e.preventDefault()
                onClose()
              } else if (e.key === 'ArrowDown' && hits.length > 0) {
                e.preventDefault()
                setActiveIndex(i => (i + 1) % hits.length)
              } else if (e.key === 'ArrowUp' && hits.length > 0) {
                e.preventDefault()
                setActiveIndex(i => (i - 1 + hits.length) % hits.length)
              } else if (e.key === 'Enter' && hits[activeIndex]) {
                e.preventDefault()
                activateHit(hits[activeIndex])
              }
            }}
          />
          <button
            type="button"
            className="icon-btn"
            aria-label="关闭搜索"
            title="关闭 (Esc)"
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="palette-results">
          {!query.trim() ? (
            <p className="palette-hint">
              支持中文原名、全拼、首字母缩写及模糊检索 · 上下键选择 · Enter 启动/跳转 · Esc 关闭
            </p>
          ) : hits.length === 0 ? (
            <p className="palette-hint">未找到与“{query.trim()}”匹配的星球或条目</p>
          ) : (
            hits.map((hit, idx) => {
              const isActive = idx === activeIndex
              if (hit.kind === 'target') {
                return (
                  <div
                    key={`t-${hit.target.id}`}
                    className={`palette-row${isActive ? ' active' : ''}`}
                    onMouseEnter={() => setActiveIndex(idx)}
                  >
                    <button
                      type="button"
                      className="palette-main-btn"
                      onClick={() => activateHit(hit)}
                    >
                      <span className="palette-icon target">
                        <OrbitIcon size={16} />
                      </span>
                      <span className="palette-text">
                        <strong className="truncate">
                          {hit.target.pinned && <Pin size={12} className="inline-pin" />}
                          {hit.target.name}
                        </strong>
                        <span className="palette-meta">
                          {hit.target.role === 'main' || hit.target.id === 'main' ? '主星球' : '卫星'}
                        </span>
                      </span>
                      <span className="match-tag">{MATCH_LABEL[hit.matchType]}</span>
                    </button>
                  </div>
                )
              }

              const ItemIcon =
                hit.item.kind === 'folder'
                  ? Folder
                  : hit.item.kind === 'shortcut'
                    ? ArrowUpRight
                    : File

              return (
                <div
                  key={`i-${hit.item.id}`}
                  className={`palette-row${isActive ? ' active' : ''}${hit.item.missing ? ' is-missing' : ''}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                >
                  <button
                    type="button"
                    className="palette-main-btn"
                    onClick={() => activateHit(hit)}
                  >
                    <span className={`palette-icon ${hit.item.kind}`}>
                      {hit.item.iconUrl ? (
                        <img src={hit.item.iconUrl} alt="" draggable={false} />
                      ) : (
                        <ItemIcon size={16} />
                      )}
                    </span>
                    <span className="palette-text">
                      <strong className="truncate">
                        {hit.item.pinned && <Pin size={12} className="inline-pin" />}
                        {hit.item.name}
                      </strong>
                      <span className="palette-meta">
                        {hit.targetName}
                        {hit.item.source === 'external' ? ' · 外部引用' : ''}
                        {hit.item.missing ? ' · 原件已失联' : ''}
                      </span>
                    </span>
                    <span className="match-tag">{MATCH_LABEL[hit.matchType]}</span>
                  </button>
                  <div className="palette-actions">
                    <button
                      type="button"
                      className="mini-btn"
                      title="定位到所属星球"
                      onClick={() => {
                        onLocateItem(hit.item)
                        onClose()
                      }}
                    >
                      <Compass size={14} />
                    </button>
                    {hit.item.source === 'external' && hit.item.missing && (
                      <button
                        type="button"
                        className="mini-btn danger"
                        title="移除失联外部引用"
                        onClick={() => {
                          onRemoveExternal(hit.item)
                          onClose()
                        }}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </div>
                </div>
              )
            })
          )}
        </div>
      </div>
    </div>
  )
}
