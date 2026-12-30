import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Copy,
  ExternalLink,
  FolderOpen,
  Link2,
  ListChecks,
  Loader2,
  PanelBottomOpen,
  Pencil,
  Pin,
  PinOff,
  RefreshCw,
  Rocket,
  RotateCcw,
  Shield,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import type { DesktopItem, Target } from './native/types'
import { resolveItemCategory } from './dragClassify'
import {
  buildItemContextMenuActions,
  computeContextMenuPosition,
  getItemMetaEntry,
  MAX_ITEM_ALIAS_LENGTH,
  MAX_ITEM_NOTE_LENGTH,
  resolveItemDisplayName,
  validateItemMetaDraft,
  type ItemContextActionId,
  type ItemMetaMap,
} from './itemMeta'
import type { TargetLaunchPlan } from './launchProfiles'
import { resolveTargetRole } from './workspaceModel'

export type ContextMenuRequest =
  | {
      kind: 'item'
      item: DesktopItem
      x: number
      y: number
    }
  | {
      kind: 'target'
      target: Target
      x: number
      y: number
    }

type ItemContextMenuProps = {
  request: ContextMenuRequest | null
  itemMetaMap: ItemMetaMap
  targetLaunchPlan?: TargetLaunchPlan | null
  targetItemCount?: number
  targetMissingExternalItems?: DesktopItem[]
  targetDrawerOpen?: boolean
  canPin?: boolean
  canUpdateTarget?: boolean
  canPickExternal?: boolean
  canLaunchGroup?: boolean
  isAnyLaunching?: boolean
  onClose: () => void
  onItemAction: (action: ItemContextActionId, item: DesktopItem) => void
  onToggleTargetDrawer?: (target: Target) => void
  onLaunchTargetGroup?: (target: Target) => void
  onOpenTargetLaunchConfig?: (targetId: string) => void
  onTogglePinTarget?: (target: Target) => void
  onOpenAddExternal?: (targetId: string) => void
  onCustomizeTarget?: (target: Target) => void
  onCleanupTargetMissing?: (items: DesktopItem[]) => void
}

function ActionIcon({ id }: { id: ItemContextActionId }) {
  switch (id) {
    case 'open':
      return <ExternalLink size={13} className="ctx-menu-icon" aria-hidden="true" />
    case 'reveal':
      return <FolderOpen size={13} className="ctx-menu-icon" aria-hidden="true" />
    case 'run-as-admin':
      return <Shield size={13} className="ctx-menu-icon" aria-hidden="true" />
    case 'copy-path':
      return <Copy size={13} className="ctx-menu-icon" aria-hidden="true" />
    case 'edit-meta':
      return <Pencil size={13} className="ctx-menu-icon" aria-hidden="true" />
    case 'relocate':
      return <RefreshCw size={13} className="ctx-menu-icon" aria-hidden="true" />
    case 'cleanup-one':
      return <Trash2 size={13} className="ctx-menu-icon" aria-hidden="true" />
  }
}

export const ItemContextMenu = memo(function ItemContextMenu({
  request,
  itemMetaMap,
  targetLaunchPlan,
  targetItemCount = 0,
  targetMissingExternalItems = [],
  targetDrawerOpen = false,
  canPin = false,
  canUpdateTarget = false,
  canPickExternal = false,
  canLaunchGroup = false,
  isAnyLaunching = false,
  onClose,
  onItemAction,
  onToggleTargetDrawer,
  onLaunchTargetGroup,
  onOpenTargetLaunchConfig,
  onTogglePinTarget,
  onOpenAddExternal,
  onCustomizeTarget,
  onCleanupTargetMissing,
}: ItemContextMenuProps) {
  const menuRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ left: number; top: number }>(() => ({
    left: request?.x ?? 0,
    top: request?.y ?? 0,
  }))

  const itemActions = useMemo(
    () => (request?.kind === 'item' ? buildItemContextMenuActions(request.item) : []),
    [request],
  )

  useLayoutEffect(() => {
    if (!request) return
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280
    const vh = typeof window !== 'undefined' ? window.innerHeight : 720
    const el = menuRef.current
    const mw = el && el.offsetWidth > 0 ? el.offsetWidth : 228
    const mh = el && el.offsetHeight > 0 ? el.offsetHeight : 250
    const next = computeContextMenuPosition({
      anchorX: request.x,
      anchorY: request.y,
      menuWidth: mw,
      menuHeight: mh,
      viewportWidth: vw,
      viewportHeight: vh,
      margin: 8,
    })
    setPos({ left: next.left, top: next.top })
  }, [request, itemActions.length, targetMissingExternalItems.length])

  useEffect(() => {
    if (!request) return
    function onPointerDown(e: MouseEvent) {
      if (menuRef.current && menuRef.current.contains(e.target as Node | null)) return
      onClose()
    }
    function onScroll(e: Event) {
      if (menuRef.current && menuRef.current.contains(e.target as Node | null)) return
      onClose()
    }
    function onWindowChange() {
      onClose()
    }
    document.addEventListener('mousedown', onPointerDown, true)
    document.addEventListener('scroll', onScroll, true)
    window.addEventListener('blur', onWindowChange)
    window.addEventListener('resize', onWindowChange)
    return () => {
      document.removeEventListener('mousedown', onPointerDown, true)
      document.removeEventListener('scroll', onScroll, true)
      window.removeEventListener('blur', onWindowChange)
      window.removeEventListener('resize', onWindowChange)
    }
  }, [request, onClose])

  if (!request) return null

  function handleMenuKeyDown(e: React.KeyboardEvent<HTMLDivElement>) {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp' && e.key !== 'Home' && e.key !== 'End') {
      return
    }
    const buttons = Array.from(
      menuRef.current?.querySelectorAll<HTMLButtonElement>('button[role="menuitem"]:not(:disabled)') ??
        [],
    )
    if (buttons.length === 0) return
    e.preventDefault()
    const currentIdx = buttons.indexOf(document.activeElement as HTMLButtonElement)
    if (e.key === 'Home') {
      buttons[0]?.focus()
      return
    }
    if (e.key === 'End') {
      buttons[buttons.length - 1]?.focus()
      return
    }
    const delta = e.key === 'ArrowDown' ? 1 : -1
    const nextIdx =
      currentIdx === -1
        ? delta > 0
          ? 0
          : buttons.length - 1
        : (currentIdx + delta + buttons.length) % buttons.length
    buttons[nextIdx]?.focus()
  }

  if (request.kind === 'item') {
    const { item } = request
    const displayName = resolveItemDisplayName(item, itemMetaMap)
    const meta = getItemMetaEntry(itemMetaMap, item.id)
    const category = resolveItemCategory(item)
    const isMissing = Boolean(item.missing)

    return (
      <div
        ref={menuRef}
        id="itemContextMenu"
        role="menu"
        aria-label={`${displayName} 实用菜单`}
        data-context-kind="item"
        data-item-id={item.id}
        className="item-context-menu"
        style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
        onContextMenu={e => e.preventDefault()}
        onKeyDown={handleMenuKeyDown}
      >
        <div className="ctx-menu-header">
          <div className="ctx-menu-title truncate" title={displayName}>
            {displayName}
          </div>
          <div className="ctx-menu-sub truncate">
            {meta?.alias ? `原名：${item.name}` : null}
            {meta?.alias && (isMissing || category === 'other') ? ' · ' : null}
            {isMissing
              ? item.source === 'external'
                ? '外部引用失联'
                : '快捷方式已失联'
              : category === 'other'
                ? 'UWP 应用'
                : !meta?.alias
                  ? item.source === 'external'
                    ? '外部快捷方式'
                    : category === 'folder'
                      ? '文件夹'
                      : category === 'app'
                        ? '桌面软件'
                        : '桌面文件'
                  : null}
          </div>
        </div>

        <div className="ctx-menu-list">
          {itemActions.map(action => (
            <div key={action.id} className="ctx-menu-entry">
              {action.dividerBefore && <div className="ctx-menu-divider" role="separator" />}
              <button
                type="button"
                role="menuitem"
                data-ctx-action={action.id}
                disabled={action.disabled}
                aria-disabled={action.disabled}
                title={action.disabledReason ?? action.label}
                className={`ctx-menu-btn${
                  action.highlight === 'accent'
                    ? ' is-highlight-accent'
                    : action.highlight === 'danger'
                      ? ' is-highlight-danger'
                      : ''
                }`}
                onClick={() => {
                  if (action.disabled) return
                  onClose()
                  onItemAction(action.id, item)
                }}
              >
                <ActionIcon id={action.id} />
                <span className="ctx-menu-label truncate">{action.label}</span>
              </button>
            </div>
          ))}
        </div>
      </div>
    )
  }

  // Target node context menu (OrbitStage main star / satellite)
  const { target } = request
  const isMain = resolveTargetRole(target) === 'main'
  const launchableCount = targetLaunchPlan?.launchableCount ?? 0
  const launchDisabled = !canLaunchGroup || isAnyLaunching || !targetLaunchPlan?.canLaunch

  return (
    <div
      ref={menuRef}
      id="itemContextMenu"
      role="menu"
      aria-label={`${target.name} 轨道菜单`}
      data-context-kind="target"
      data-target-id={target.id}
      className="item-context-menu"
      style={{ left: `${pos.left}px`, top: `${pos.top}px` }}
      onContextMenu={e => e.preventDefault()}
      onKeyDown={handleMenuKeyDown}
    >
      <div className="ctx-menu-header">
        <div className="ctx-menu-title truncate" title={target.name}>
          {target.name}
        </div>
        <div className="ctx-menu-sub truncate">
          {isMain ? '主星球' : '分类卫星'} · {targetItemCount} 项
        </div>
      </div>

      <div className="ctx-menu-list">
        {onToggleTargetDrawer && (
          <button
            type="button"
            role="menuitem"
            data-ctx-action="target-toggle-drawer"
            className="ctx-menu-btn"
            onClick={() => {
              onClose()
              onToggleTargetDrawer(target)
            }}
          >
            <PanelBottomOpen size={13} className="ctx-menu-icon" aria-hidden="true" />
            <span className="ctx-menu-label">{targetDrawerOpen ? '收起内容抽屉' : '展开内容抽屉'}</span>
          </button>
        )}

        {onLaunchTargetGroup && (
          <button
            type="button"
            role="menuitem"
            data-ctx-action="target-launch-group"
            disabled={launchDisabled}
            aria-disabled={launchDisabled}
            title={
              launchDisabled
                ? (targetLaunchPlan?.disabledReason ?? '当前暂不可一键启动')
                : `一键启动「${target.name}」的 ${launchableCount} 项`
            }
            className="ctx-menu-btn"
            onClick={() => {
              if (launchDisabled) return
              onClose()
              onLaunchTargetGroup(target)
            }}
          >
            <Rocket size={13} className="ctx-menu-icon" aria-hidden="true" />
            <span className="ctx-menu-label">一键启动 ({launchableCount})</span>
          </button>
        )}

        {onOpenTargetLaunchConfig && (
          <button
            type="button"
            role="menuitem"
            data-ctx-action="target-config-launch"
            disabled={!canLaunchGroup || isAnyLaunching}
            aria-disabled={!canLaunchGroup || isAnyLaunching}
            className="ctx-menu-btn"
            onClick={() => {
              if (!canLaunchGroup || isAnyLaunching) return
              onClose()
              onOpenTargetLaunchConfig(target.id)
            }}
          >
            <ListChecks size={13} className="ctx-menu-icon" aria-hidden="true" />
            <span className="ctx-menu-label">配置场景启动</span>
          </button>
        )}

        <div className="ctx-menu-divider" role="separator" />

        {canPin && onTogglePinTarget && (
          <button
            type="button"
            role="menuitem"
            data-ctx-action="target-pin"
            className="ctx-menu-btn"
            onClick={() => {
              onClose()
              onTogglePinTarget(target)
            }}
          >
            {target.pinned ? (
              <PinOff size={13} className="ctx-menu-icon" aria-hidden="true" />
            ) : (
              <Pin size={13} className="ctx-menu-icon" aria-hidden="true" />
            )}
            <span className="ctx-menu-label">{target.pinned ? '取消置顶星球' : '置顶此星球'}</span>
          </button>
        )}

        {canPickExternal && onOpenAddExternal && (
          <button
            type="button"
            role="menuitem"
            data-ctx-action="target-add-external"
            className="ctx-menu-btn"
            onClick={() => {
              onClose()
              onOpenAddExternal(target.id)
            }}
          >
            <Link2 size={13} className="ctx-menu-icon" aria-hidden="true" />
            <span className="ctx-menu-label">挂载外部快捷方式</span>
          </button>
        )}

        {canUpdateTarget && onCustomizeTarget && (
          <button
            type="button"
            role="menuitem"
            data-ctx-action="target-customize"
            className="ctx-menu-btn"
            onClick={() => {
              onClose()
              onCustomizeTarget(target)
            }}
          >
            <SlidersHorizontal size={13} className="ctx-menu-icon" aria-hidden="true" />
            <span className="ctx-menu-label">{isMain ? '自定义星球' : '自定义卫星'}</span>
          </button>
        )}

        {targetMissingExternalItems.length > 0 && onCleanupTargetMissing && (
          <>
            <div className="ctx-menu-divider" role="separator" />
            <button
              type="button"
              role="menuitem"
              data-ctx-action="target-cleanup-missing"
              className="ctx-menu-btn is-highlight-danger"
              onClick={() => {
                onClose()
                onCleanupTargetMissing(targetMissingExternalItems)
              }}
            >
              <Trash2 size={13} className="ctx-menu-icon" aria-hidden="true" />
              <span className="ctx-menu-label">
                清理本星无效项 ({targetMissingExternalItems.length})
              </span>
            </button>
          </>
        )}
      </div>
    </div>
  )
})

type ItemMetaModalProps = {
  item: DesktopItem | null
  itemMetaMap: ItemMetaMap
  supported: boolean
  busySaving: boolean
  demo: boolean
  error: string | null
  onClose: () => void
  onSave: (itemId: string, alias: string, note: string) => void
  onClearMeta: (itemId: string) => void
}

export const ItemMetaModal = memo(function ItemMetaModal({
  item,
  itemMetaMap,
  supported,
  busySaving,
  demo,
  error,
  onClose,
  onSave,
  onClearMeta,
}: ItemMetaModalProps) {
  const existing = item ? getItemMetaEntry(itemMetaMap, item.id) : null
  const [alias, setAlias] = useState('')
  const [note, setNote] = useState('')
  const [localError, setLocalError] = useState<string | null>(null)
  const aliasInputRef = useRef<HTMLInputElement>(null)

  const itemId = item?.id ?? null
  const existingSig = `${existing?.alias ?? ''}\u0000${existing?.note ?? ''}`

  useEffect(() => {
    if (!itemId) return
    setAlias(existing?.alias ?? '')
    setNote(existing?.note ?? '')
    setLocalError(null)
    requestAnimationFrame(() => {
      aliasInputRef.current?.focus()
      aliasInputRef.current?.select()
    })
  }, [itemId, existingSig])

  if (!item) return null

  const aliasLen = alias.trim().length
  const noteLen = note.trim().length
  const validation = validateItemMetaDraft(alias, note)
  const activeError = localError ?? (!validation.ok ? validation.message : error)
  const hasAnythingToClear = Boolean(existing?.alias || existing?.note || alias.trim() || note.trim())

  function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!item || !supported || busySaving) return
    const check = validateItemMetaDraft(alias, note)
    if (!check.ok) {
      setLocalError(check.message)
      return
    }
    setLocalError(null)
    onSave(item.id, check.alias, check.note)
  }

  return (
    <div
      id="itemMetaOverlay"
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="itemMetaTitle"
      onClick={e => {
        if (e.target === e.currentTarget && !busySaving) {
          onClose()
        }
      }}
    >
      <div className="modal-card item-meta-modal-card">
        <div className="modal-head launch-modal-head">
          <div className="launch-modal-title-group">
            <span className="settings-head-icon" aria-hidden="true">
              <Pencil size={14} />
            </span>
            <h4 id="itemMetaTitle" className="modal-title truncate">
              编辑别名与备注
            </h4>
          </div>
          <button
            id="itemMetaCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭别名编辑弹窗"
            disabled={busySaving}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="item-meta-orig-box">
          <span className="item-meta-orig-label">原始名称</span>
          <span id="itemMetaOriginalName" className="item-meta-orig-value truncate" title={item.name}>
            {item.name}
          </span>
        </div>

        <form className="modal-form" onSubmit={handleSubmit}>
          <div className="item-meta-field">
            <div className="item-meta-label-row">
              <label htmlFor="itemMetaAliasInput" className="modal-label">
                自定义显示别名
              </label>
              <span
                className={`item-meta-counter${aliasLen > MAX_ITEM_ALIAS_LENGTH ? ' is-over' : ''}`}
              >
                {aliasLen} / {MAX_ITEM_ALIAS_LENGTH}
              </span>
            </div>
            <div className="item-meta-input-wrap">
              <input
                ref={aliasInputRef}
                id="itemMetaAliasInput"
                type="text"
                maxLength={MAX_ITEM_ALIAS_LENGTH}
                disabled={busySaving || !supported}
                value={alias}
                placeholder="留空则显示原名，支持拼音搜索"
                className="modal-input item-meta-alias-input"
                onChange={e => {
                  setAlias(e.target.value)
                  setLocalError(null)
                }}
              />
              {alias.length > 0 && !busySaving && supported && (
                <button
                  type="button"
                  className="item-meta-inline-clear"
                  title="清空别名输入框"
                  aria-label="清空别名输入框"
                  onClick={() => {
                    setAlias('')
                    setLocalError(null)
                    aliasInputRef.current?.focus()
                  }}
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>

          <div className="item-meta-field">
            <div className="item-meta-label-row">
              <label htmlFor="itemMetaNoteInput" className="modal-label">
                备注
              </label>
              <span
                className={`item-meta-counter${noteLen > MAX_ITEM_NOTE_LENGTH ? ' is-over' : ''}`}
              >
                {noteLen} / {MAX_ITEM_NOTE_LENGTH}
              </span>
            </div>
            <textarea
              id="itemMetaNoteInput"
              rows={3}
              maxLength={MAX_ITEM_NOTE_LENGTH}
              disabled={busySaving || !supported}
              value={note}
              placeholder="可选：补充用途、项目线索或关键词（Ctrl+K 搜索可命中）"
              className="modal-input item-meta-textarea custom-scroll"
              onChange={e => {
                setNote(e.target.value)
                setLocalError(null)
              }}
            />
          </div>

          {demo && supported && (
            <div className="settings-info-note">
              离线预览模式仅在内存中模拟保存别名与备注，刷新后恢复默认。
            </div>
          )}

          {!supported && (
            <div className="settings-alert is-warn" role="status">
              <AlertTriangle size={14} className="shrink-0" />
              <span>当前运行环境未接入桌面桥接，暂不支持保存别名与备注。</span>
            </div>
          )}

          {activeError && (
            <div id="itemMetaError" className="settings-alert is-error" role="alert">
              <AlertTriangle size={14} className="shrink-0" />
              <span>{activeError}</span>
            </div>
          )}

          <div className="launch-modal-footer">
            <button
              id="btnResetItemMeta"
              type="button"
              className="settings-reset-btn"
              disabled={!supported || busySaving || !hasAnythingToClear}
              title="一键清空自定义别名与备注并恢复原名"
              onClick={() => onClearMeta(item.id)}
            >
              <RotateCcw size={12} />
              <span>清空恢复原名</span>
            </button>

            <div className="launch-footer-right">
              <button
                id="btnCancelItemMeta"
                type="button"
                className="modal-cancel-btn"
                disabled={busySaving}
                onClick={onClose}
              >
                取消
              </button>
              <button
                id="btnSaveItemMeta"
                type="submit"
                className="modal-submit-btn"
                disabled={!supported || busySaving || !validation.ok}
              >
                {busySaving ? (
                  <>
                    <Loader2 size={13} className="launch-spin-icon" />
                    <span>保存中…</span>
                  </>
                ) : (
                  <span>保存</span>
                )}
              </button>
            </div>
          </div>
        </form>
      </div>
    </div>
  )
})

type MissingCleanupModalProps = {
  items: DesktopItem[] | null
  allTargets: Target[]
  itemMetaMap: ItemMetaMap
  busyCleanup: boolean
  onClose: () => void
  onConfirm: (itemIds: string[]) => void
}

export const MissingCleanupModal = memo(function MissingCleanupModal({
  items,
  allTargets,
  itemMetaMap,
  busyCleanup,
  onClose,
  onConfirm,
}: MissingCleanupModalProps) {
  const targetNameById = useMemo(
    () => new Map(allTargets.map(t => [t.id, t.name])),
    [allTargets],
  )

  if (!items || items.length === 0) return null

  const isSingle = items.length === 1

  return (
    <div
      id="missingCleanupOverlay"
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="missingCleanupTitle"
      onClick={e => {
        if (e.target === e.currentTarget && !busyCleanup) {
          onClose()
        }
      }}
    >
      <div className="modal-card missing-cleanup-card">
        <div className="modal-head launch-modal-head">
          <div className="launch-modal-title-group">
            <span className="missing-cleanup-head-icon" aria-hidden="true">
              <Trash2 size={14} />
            </span>
            <h4 id="missingCleanupTitle" className="modal-title">
              {isSingle ? '确认清理无效项' : `确认批量清理无效项 (${items.length})`}
            </h4>
          </div>
          <button
            id="missingCleanupCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭失联清理确认弹窗"
            disabled={busyCleanup}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="settings-alert is-warn" role="note">
          <AlertTriangle size={14} className="shrink-0" />
          <span>
            仅移除 Universe Box 软件内的失效外部引用，<strong>不会删除电脑中的任何文件</strong>。
          </span>
        </div>

        <p className="modal-hint missing-cleanup-desc">
          以下 {items.length} 个失联外部引用项将被移除：
        </p>

        <ul id="missingCleanupList" className="launch-confirm-list custom-scroll">
          {items.map(item => {
            const displayName = resolveItemDisplayName(item, itemMetaMap)
            const targetLabel = item.targetId
              ? (targetNameById.get(item.targetId) ?? '未知轨道')
              : '桌面待整理区'
            return (
              <li key={item.id} className="launch-confirm-row missing-cleanup-row">
                <AlertTriangle size={13} className="text-amber-300 shrink-0" aria-hidden="true" />
                <div className="missing-cleanup-item-info">
                  <span className="truncate missing-cleanup-item-name" title={item.name}>
                    {displayName}
                  </span>
                  {displayName !== item.name && (
                    <span className="truncate missing-cleanup-item-orig">原名：{item.name}</span>
                  )}
                </div>
                <span className="launch-tag-missing">{targetLabel}</span>
              </li>
            )
          })}
        </ul>

        <div className="modal-footer">
          <button
            id="btnCancelMissingCleanup"
            type="button"
            className="modal-cancel-btn"
            disabled={busyCleanup}
            onClick={onClose}
          >
            取消
          </button>
          <button
            id="btnConfirmMissingCleanup"
            type="button"
            className="modal-danger-btn"
            disabled={busyCleanup}
            onClick={() => onConfirm(items.map(i => i.id))}
          >
            {busyCleanup ? (
              <>
                <Loader2 size={13} className="launch-spin-icon" />
                <span>清理中…</span>
              </>
            ) : (
              <>
                <Trash2 size={13} />
                <span>确认清理 ({items.length})</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
})
