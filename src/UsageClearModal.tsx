import { memo } from 'react'
import { AlertTriangle, BarChart3, Loader2, Trash2, X } from 'lucide-react'

type UsageClearModalProps = {
  open: boolean
  trackedCount: number
  busyClearing: boolean
  demo: boolean
  onClose: () => void
  onConfirm: () => void
}

export const UsageClearModal = memo(function UsageClearModal({
  open,
  trackedCount,
  busyClearing,
  demo,
  onClose,
  onConfirm,
}: UsageClearModalProps) {
  if (!open) return null

  return (
    <div
      id="usageClearOverlay"
      className="modal-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="usageClearTitle"
      onClick={e => {
        if (e.target === e.currentTarget && !busyClearing) {
          onClose()
        }
      }}
    >
      <div className="modal-card usage-clear-card">
        <div className="modal-head launch-modal-head">
          <div className="launch-modal-title-group">
            <span className="missing-cleanup-head-icon" aria-hidden="true">
              <BarChart3 size={14} />
            </span>
            <h4 id="usageClearTitle" className="modal-title">
              确认清空使用统计
            </h4>
          </div>
          <button
            id="usageClearCloseBtn"
            type="button"
            className="modal-close-btn"
            aria-label="关闭清空使用统计弹窗"
            disabled={busyClearing}
            onClick={onClose}
          >
            <X size={16} />
          </button>
        </div>

        <div className="settings-alert is-warn" role="note">
          <AlertTriangle size={14} className="shrink-0" />
          <span>
            仅清空 Universe Box 本地记录的打开次数与最近打开时间，
            <strong>不会删除任何桌面文件、星球归类或别名备注</strong>。
          </span>
        </div>

        <p className="modal-hint usage-clear-desc">
          {trackedCount > 0
            ? `当前共有 ${trackedCount} 个条目包含本地使用记录，清空后「最常用」与「最近」排序将恢复为空记录状态。`
            : '当前暂无本地使用记录。'}
        </p>

        {demo && (
          <div className="settings-info-note">
            离线预览模式仅清空当前内存中的模拟使用统计。
          </div>
        )}

        <div className="modal-footer">
          <button
            id="btnCancelUsageClear"
            type="button"
            className="modal-cancel-btn"
            disabled={busyClearing}
            onClick={onClose}
          >
            取消
          </button>
          <button
            id="btnConfirmUsageClear"
            type="button"
            className="modal-danger-btn"
            disabled={busyClearing}
            onClick={onConfirm}
          >
            {busyClearing ? (
              <>
                <Loader2 size={13} className="launch-spin-icon" />
                <span>清空中…</span>
              </>
            ) : (
              <>
                <Trash2 size={13} />
                <span>确认清空统计</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  )
})
