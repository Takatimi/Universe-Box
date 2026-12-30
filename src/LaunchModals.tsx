import { memo, useEffect, useState } from 'react'
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Clock,
  File,
  Folder,
  ListChecks,
  Loader2,
  Rocket,
  RotateCcw,
  X,
} from 'lucide-react'
import type { DesktopItem, LaunchProfilesState, Target } from './native/types'
import { resolveItemCategory } from './dragClassify'
import { buildItemTooltip, resolveItemDisplayName, type ItemMetaMap } from './itemMeta'
import {
  buildLaunchConfigDraft,
  extractLaunchProfileItemIds,
  LAUNCH_DELAY_OPTIONS,
  moveLaunchDraftItem,
  toggleLaunchDraftItem,
  type LaunchConfigDraftEntry,
  type TargetLaunchPlan,
} from './launchProfiles'

type LaunchProfileModalProps = {
  target: Target | null
  items: DesktopItem[]
  itemMetaMap?: ItemMetaMap
  profiles: LaunchProfilesState
  supported: boolean
  busySaving: boolean
  demo: boolean
  error: string | null
  onClose: () => void
  onSave: (targetId: string, itemIds: string[], delayMs: number) => void
  onResetDefault: (targetId: string) => void
}

export const LaunchProfileModal = memo(function LaunchProfileModal({
  target,
  items,
  itemMetaMap,
  profiles,
  supported,
  busySaving,
  demo,
  error,
  onClose,
  onSave,
  onResetDefault,
}: LaunchProfileModalProps) {
  const [entries, setEntries] = useState<LaunchConfigDraftEntry[]>([])
  const [delayMs, setDelayMs] = useState<number>(profiles.default_delay_ms)
  const [configured, setConfigured] = useState<boolean>(false)

  const targetId = target?.id ?? null
  const profileEntry = targetId ? profiles.targets[targetId] : undefined
  const profileSignature = profileEntry
    ? `${profileEntry.delay_ms}:${profileEntry.item_ids.join(',')}`
    : `default:${profiles.default_delay_ms}`

  useEffect(() => {
    if (!targetId) return
    const draft = buildLaunchConfigDraft(targetId, items, profiles)
    setEntries(draft.entries)
    setDelayMs(draft.delayMs)
    setConfigured(draft.configured)
  }, [targetId, profileSignature, items])

  if (!target) return null

  const enabledItems = entries.filter(e => e.enabled)
  const enabledLaunchableCount = enabledItems.filter(e => !e.item.missing).length
  const enabledMissingCount = enabledItems.filter(e => Boolean(e.item.missing)).length
  const totalMissingCount = entries.filter(e => Boolean(e.item.missing)).length

  let orderCounter = 0

  return (
    <div
      id="launchConfigOverlay"
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="launchConfigTitle"
      onClick={e => {
        if (e.target === e.currentTarget && !busySaving) {
          onClose()
        }
      }}
    >
      <div className="modal-card launch-modal-card custom-scroll">
        <div className="modal-head launch-modal-head">
          <div className="launch-modal-title-group">
            <span className="settings-head-icon" aria-hidden="true">
              <ListChecks size={15} />
            </span>
            <h4 id="launchConfigTitle" className="modal-title truncate">
              场景启动配置 · {target.name}
            </h4>
            <span className={`launch-mode-chip${configured ? ' is-custom' : ''}`}>
              {configured ? '自定义清单' : '默认全部'}
            </span>
          </div>
          <button
            id="launchConfigCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭场景启动配置"
            disabled={busySaving}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="launch-config-summary">
          <span>
            已选 <strong>{enabledLaunchableCount}</strong> 项可启动
            {enabledMissingCount > 0 ? `（含 ${enabledMissingCount} 项失联将跳过）` : ''}
          </span>
          <span className="launch-config-summary-meta">
            共 {entries.length} 项{totalMissingCount > 0 ? ` · ${totalMissingCount} 项失联` : ''}
          </span>
        </div>

        {entries.length === 0 ? (
          <div className="launch-empty-box">
            该星球暂无已归类条目，请先从桌面待整理区拖入项目后再配置启动顺序。
          </div>
        ) : (
          <div
            id="launchConfigList"
            className="launch-config-list custom-scroll"
            role="list"
            aria-label={`${target.name} 启动条目列表`}
          >
            {entries.map((entry, index) => {
              const { item, enabled } = entry
              const isMissing = Boolean(item.missing)
              const rank = enabled ? ++orderCounter : null
              const category = resolveItemCategory(item)
              const Icon =
                category === 'folder'
                  ? Folder
                  : category === 'app' || category === 'other'
                    ? ArrowUpRight
                    : File

              return (
                <div
                  key={item.id}
                  role="listitem"
                  data-launch-item-id={item.id}
                  className={`launch-config-row${enabled ? ' is-enabled' : ''}${isMissing ? ' is-missing' : ''}`}
                >
                  <label className="launch-row-check">
                    <input
                      type="checkbox"
                      checked={enabled}
                      disabled={busySaving}
                      aria-label={`勾选 ${item.name} 参与一键启动`}
                      onChange={() => setEntries(prev => toggleLaunchDraftItem(prev, item.id))}
                    />
                    <span className={`launch-order-badge${rank !== null ? ' is-active' : ''}`}>
                      {rank !== null ? rank : '—'}
                    </span>
                  </label>

                  <span className="launch-row-icon" aria-hidden="true">
                    {item.iconUrl ? (
                      <img
                        src={item.iconUrl}
                        alt=""
                        width={16}
                        height={16}
                        loading="lazy"
                        decoding="async"
                        draggable={false}
                      />
                    ) : isMissing ? (
                      <AlertTriangle size={14} className="text-amber-300" />
                    ) : (
                      <Icon size={14} />
                    )}
                  </span>

                  <div className="launch-row-main">
                    <span
                      className="launch-row-name truncate"
                      title={buildItemTooltip(item, itemMetaMap)}
                    >
                      {resolveItemDisplayName(item, itemMetaMap)}
                    </span>
                    <div className="launch-item-tags">
                      {isMissing && (
                        <span className="launch-tag-missing">已失联 · 将跳过</span>
                      )}
                      {item.source === 'external' && (
                        <span className="launch-tag-ext">外部引用</span>
                      )}
                    </div>
                  </div>

                  <div className="launch-row-controls">
                    <button
                      type="button"
                      className="launch-move-btn"
                      title="上移"
                      aria-label={`上移 ${item.name}`}
                      disabled={busySaving || index === 0}
                      onClick={() => setEntries(prev => moveLaunchDraftItem(prev, item.id, -1))}
                    >
                      <ArrowUp size={13} />
                    </button>
                    <button
                      type="button"
                      className="launch-move-btn"
                      title="下移"
                      aria-label={`下移 ${item.name}`}
                      disabled={busySaving || index === entries.length - 1}
                      onClick={() => setEntries(prev => moveLaunchDraftItem(prev, item.id, 1))}
                    >
                      <ArrowDown size={13} />
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        <div className="launch-delay-section">
          <div className="launch-delay-head">
            <span className="launch-delay-label">
              <Clock size={12} aria-hidden="true" />
              <span>启动间隔</span>
            </span>
            <span className="settings-field-hint">默认 250ms，减少同时拉起卡顿</span>
          </div>
          <div className="launch-delay-group" role="group" aria-label="启动间隔选择">
            {LAUNCH_DELAY_OPTIONS.map(ms => {
              const active = delayMs === ms
              return (
                <button
                  key={ms}
                  type="button"
                  data-delay-ms={ms}
                  aria-pressed={active}
                  disabled={busySaving}
                  className={`launch-delay-btn${active ? ' is-active' : ''}`}
                  onClick={() => setDelayMs(ms)}
                >
                  {ms}ms
                  {ms === 250 && <span className="launch-delay-default-tag">默认</span>}
                </button>
              )
            })}
          </div>
        </div>

        {demo && supported && (
          <div className="settings-info-note">
            离线预览模式仅在内存中模拟场景启动配置与启动过程，不会实际拉起本地程序。
          </div>
        )}

        {!supported && (
          <div className="settings-alert is-warn" role="status">
            <AlertTriangle size={14} className="shrink-0" />
            <span>当前运行环境未接入桌面桥接，场景启动配置与保存暂不可用。</span>
          </div>
        )}

        {error && (
          <div id="launchConfigError" className="settings-alert is-error" role="alert">
            <AlertTriangle size={14} className="shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <div className="launch-modal-footer">
          <button
            id="btnResetLaunchProfile"
            type="button"
            className="settings-reset-btn"
            disabled={!supported || busySaving}
            title="清除本星自定义清单，恢复为默认启动全部未失联项"
            onClick={() => onResetDefault(target.id)}
          >
            <RotateCcw size={12} />
            <span>恢复默认（启动全部）</span>
          </button>

          <div className="launch-footer-right">
            <button
              id="btnCancelLaunchProfile"
              type="button"
              className="modal-cancel-btn"
              disabled={busySaving}
              onClick={onClose}
            >
              取消
            </button>
            <button
              id="btnSaveLaunchProfile"
              type="button"
              className="modal-submit-btn"
              disabled={!supported || busySaving}
              onClick={() => onSave(target.id, extractLaunchProfileItemIds(entries), delayMs)}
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
      </div>
    </div>
  )
})

type LaunchConfirmModalProps = {
  target: Target | null
  plan: TargetLaunchPlan | null
  itemMetaMap?: ItemMetaMap
  busyLaunching: boolean
  onClose: () => void
  onConfirm: (target: Target) => void
}

export const LaunchConfirmModal = memo(function LaunchConfirmModal({
  target,
  plan,
  itemMetaMap,
  busyLaunching,
  onClose,
  onConfirm,
}: LaunchConfirmModalProps) {
  if (!target || !plan) return null

  return (
    <div
      id="launchConfirmOverlay"
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="launchConfirmTitle"
      onClick={e => {
        if (e.target === e.currentTarget && !busyLaunching) {
          onClose()
        }
      }}
    >
      <div className="modal-card launch-confirm-card">
        <div className="modal-head launch-modal-head">
          <div className="launch-modal-title-group">
            <span className="settings-head-icon" aria-hidden="true">
              <Rocket size={15} />
            </span>
            <h4 id="launchConfirmTitle" className="modal-title">
              确认批量一键启动
            </h4>
          </div>
          <button
            id="launchConfirmCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭确认弹窗"
            disabled={busyLaunching}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <p className="modal-hint launch-confirm-desc">
          即将按序启动「<strong>{target.name}</strong>」的{' '}
          <strong>{plan.launchableCount}</strong> 个项目（超过 5 项安全确认，间隔{' '}
          {plan.delayMs}ms）：
        </p>

        <ol id="launchConfirmList" className="launch-confirm-list custom-scroll">
          {plan.launchableItems.map((item, idx) => (
            <li key={item.id} className="launch-confirm-row" title={buildItemTooltip(item, itemMetaMap)}>
              <span className="launch-order-badge is-active">{idx + 1}</span>
              <span className="truncate">{resolveItemDisplayName(item, itemMetaMap)}</span>
              {item.source === 'external' && <span className="launch-tag-ext">外部</span>}
            </li>
          ))}
        </ol>

        {plan.missingCount > 0 && (
          <div className="settings-info-note">
            另有 {plan.missingCount} 项已失联，本次将自动跳过。
          </div>
        )}

        <div className="modal-footer">
          <button
            id="btnCancelLaunchConfirm"
            type="button"
            className="modal-cancel-btn"
            disabled={busyLaunching}
            onClick={onClose}
          >
            取消
          </button>
          <button
            id="btnConfirmLaunchGroup"
            type="button"
            className="modal-submit-btn"
            disabled={busyLaunching}
            onClick={() => onConfirm(target)}
          >
            {busyLaunching ? (
              <>
                <Loader2 size={13} className="launch-spin-icon" />
                <span>启动中…</span>
              </>
            ) : (
              <>
                <Rocket size={13} />
                <span>确认启动 ({plan.launchableCount})</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
})
