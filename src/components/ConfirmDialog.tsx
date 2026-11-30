/**
 * A blocking confirm prompt for a destructive/secondary action (deactivate,
 * cancel, delete) — replaces a scattered mix of inline "are you sure"
 * buttons with one consistent dialog.
 */
export default function ConfirmDialog({
  title,
  message,
  confirmLabel = 'Confirm',
  danger = false,
  busy = false,
  onConfirm,
  onCancel,
}: {
  title: string
  message?: string
  confirmLabel?: string
  danger?: boolean
  busy?: boolean
  onConfirm: () => void
  onCancel: () => void
}) {
  return (
    <>
      <div className="overlay-backdrop" onClick={onCancel} />
      <div className="dialog-panel" role="alertdialog" aria-modal="true" aria-labelledby="confirm-dialog-title">
        <h3 id="confirm-dialog-title" className="section-title mb-2">
          {title}
        </h3>
        {message && <p className="text-muted mb-4 text-sm">{message}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onCancel} disabled={busy} className="btn-secondary btn-sm">
            Cancel
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={busy}
            className={danger ? 'btn-danger btn-sm' : 'btn-primary btn-sm'}
          >
            {busy ? '…' : confirmLabel}
          </button>
        </div>
      </div>
    </>
  )
}
