// 资源页的面板内确认框。
import { h, useEffect } from '../../react.js'

/** 批量操作前的确认框；Esc 与点遮罩都等于取消。 */
export function ConfirmDialog({ title, message, confirmLabel, onConfirm, onCancel }) {
  useEffect(() => {
    /** Esc 取消。 */
    const onKeyDown = (event) => {
      if (event.key === 'Escape') onCancel()
    }
    document.addEventListener('keydown', onKeyDown)
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onCancel])

  return h('div', {
    className: 'wl-res-dialog-mask',
    onClick: (event) => {
      if (event.target === event.currentTarget) onCancel()
    },
  },
    h('div', { className: 'wl-res-dialog', role: 'alertdialog', 'aria-modal': 'true', 'aria-label': title },
      h('header', { className: 'wl-res-dialog-head' }, title),
      h('p', { className: 'wl-res-dialog-body' }, message),
      h('footer', { className: 'wl-res-dialog-actions' },
        h('button', { type: 'button', className: 'wl-res-btn', 'data-action': 'cancel-confirm', onClick: onCancel }, '取消'),
        h('button', { type: 'button', className: 'wl-res-btn wl-res-danger', 'data-action': 'confirm', onClick: onConfirm }, confirmLabel))))
}
