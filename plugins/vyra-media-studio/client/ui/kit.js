/**
 * The shared controls.
 *
 * Every colour and border here comes from a `--dsw-alias-*` token, so the
 * studio follows the host's light and dark themes without its own palette. The
 * class prefix is `ms-` so nothing collides with host styles.
 *
 * These replace a component library on purpose: the plugin is installed into a
 * user's profile and must not pull a UI framework in behind it.
 *
 * @module dsh-vyra-media-studio/client/ui/kit
 */

import { createElement as h, useCallback, useEffect, useId, useRef, useState } from 'react'

/** The stylesheet, rendered once by the app. */
export function Styles() {
  return h('style', null, STYLES)
}

const STYLES = `
.ms-root { display: flex; flex-direction: column; height: 100%; min-height: 0; color: var(--dsw-alias-text-primary, inherit); }
.ms-toolbar { display: flex; align-items: center; gap: 8px; padding: 10px 16px; border-bottom: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); flex-wrap: wrap; }
.ms-toolbar h1 { font-size: 15px; margin: 0; font-weight: 600; }
.ms-toolbar .ms-sub { font-size: 12px; opacity: .62; }
.ms-spacer { flex: 1; }
.ms-body { flex: 1; min-height: 0; overflow: auto; padding: 14px 16px 48px; }
.ms-page { display: flex; flex-direction: column; gap: 12px; }
.ms-card { border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); border-radius: 12px; padding: 14px; background: var(--dsw-alias-bg-base, transparent); }
.ms-card > h3 { margin: 0 0 10px; font-size: 12px; font-weight: 600; opacity: .62; display: flex; align-items: center; gap: 8px; }
.ms-grid { display: grid; gap: 12px; }
.ms-grid.two { grid-template-columns: repeat(2, minmax(0, 1fr)); }
.ms-grid.three { grid-template-columns: repeat(3, minmax(0, 1fr)); }
.ms-grid.four { grid-template-columns: repeat(4, minmax(0, 1fr)); }
@media (max-width: 900px) { .ms-grid.two, .ms-grid.three, .ms-grid.four { grid-template-columns: 1fr; } }
.ms-row { display: flex; align-items: center; gap: 8px; }
.ms-stack { display: flex; flex-direction: column; gap: 8px; }
.ms-muted { opacity: .62; font-size: 12px; }
.ms-empty { padding: 22px; text-align: center; font-size: 13px; opacity: .62; }

.ms-btn { appearance: none; cursor: pointer; border-radius: 9px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); background: var(--dsw-alias-bg-base, transparent); color: inherit; font: inherit; font-size: 13px; padding: 5px 12px; white-space: nowrap; }
.ms-btn:hover { background: var(--dsw-alias-bg-subtle, rgba(127,127,127,.08)); }
.ms-btn[disabled] { opacity: .45; cursor: not-allowed; }
.ms-btn.ms-primary { background: var(--dsw-alias-accent-primary, #0a84ff); border-color: transparent; color: #fff; }
.ms-btn.ms-danger { color: var(--dsw-alias-danger-primary, #d1242f); border-color: color-mix(in srgb, var(--dsw-alias-danger-primary, #d1242f) 35%, transparent); }
.ms-btn.ms-small { font-size: 12px; padding: 3px 9px; }
.ms-btn.ms-ghost { border-color: transparent; }

.ms-field { display: flex; flex-direction: column; gap: 4px; margin-bottom: 11px; }
.ms-field > label { font-size: 12px; opacity: .62; }
.ms-field .ms-hint { font-size: 11px; opacity: .55; }
.ms-field .ms-error { font-size: 11px; color: var(--dsw-alias-danger-primary, #d1242f); }
.ms-input, .ms-select, .ms-textarea { width: 100%; box-sizing: border-box; font: inherit; font-size: 13px; padding: 6px 9px; border-radius: 8px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); background: var(--dsw-alias-bg-base, transparent); color: inherit; }
.ms-textarea { min-height: 62px; resize: vertical; }
.ms-input.ms-invalid, .ms-select.ms-invalid, .ms-textarea.ms-invalid { border-color: var(--dsw-alias-danger-primary, #d1242f); }

.ms-seg { display: inline-flex; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); border-radius: 8px; overflow: hidden; }
.ms-seg button { appearance: none; cursor: pointer; border: 0; background: transparent; color: inherit; font: inherit; font-size: 12px; padding: 5px 11px; }
.ms-seg button[aria-pressed="true"] { background: var(--dsw-alias-accent-primary, #0a84ff); color: #fff; }
.ms-seg button[disabled] { opacity: .4; cursor: not-allowed; }

.ms-pill { display: inline-flex; align-items: center; gap: 4px; padding: 1px 8px; border-radius: 999px; font-size: 11px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); white-space: nowrap; }
.ms-pill.ms-ok { color: var(--dsw-alias-success-primary, #2ea043); }
.ms-pill.ms-warn { color: var(--dsw-alias-warning-primary, #b35900); }
.ms-pill.ms-bad { color: var(--dsw-alias-danger-primary, #d1242f); }

.ms-table { width: 100%; border-collapse: collapse; font-size: 13px; }
.ms-table th, .ms-table td { text-align: left; padding: 7px 9px; border-bottom: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); vertical-align: top; }
.ms-table th { font-size: 12px; font-weight: 600; opacity: .62; }
.ms-table tbody tr:hover td { background: var(--dsw-alias-bg-subtle, rgba(127,127,127,.06)); }
.ms-cellnum { font-variant-numeric: tabular-nums; opacity: .62; }
.ms-actions { display: flex; gap: 4px; justify-content: flex-end; flex-wrap: wrap; }

.ms-mask { position: fixed; inset: 0; background: rgba(0,0,0,.38); display: flex; align-items: center; justify-content: center; padding: 20px; z-index: 60; }
.ms-modal { width: min(680px, 100%); max-height: 86vh; display: flex; flex-direction: column; border-radius: 14px; border: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); background: var(--dsw-alias-bg-elevated, #fff); color: inherit; box-shadow: 0 20px 60px rgba(0,0,0,.3); }
.ms-modal header { padding: 12px 15px; border-bottom: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); font-size: 14px; font-weight: 600; }
.ms-modal .ms-modal-body { padding: 14px 15px; overflow: auto; }
.ms-modal footer { padding: 10px 15px; border-top: 1px solid var(--dsw-alias-border-subtle, #e6e6ec); display: flex; gap: 8px; justify-content: flex-end; flex-wrap: wrap; }

.ms-toast { position: fixed; right: 18px; bottom: 18px; padding: 9px 13px; border-radius: 9px; font-size: 13px; background: var(--dsw-alias-text-primary, #1d1d1f); color: var(--dsw-alias-bg-base, #fff); z-index: 80; max-width: 420px; }
.ms-toast.ms-bad { background: var(--dsw-alias-danger-primary, #d1242f); color: #fff; }

.ms-tabs { display: flex; gap: 4px; }
.ms-tabs button { appearance: none; cursor: pointer; border: 0; background: transparent; color: inherit; font: inherit; font-size: 13px; padding: 6px 11px; border-radius: 8px; opacity: .7; }
.ms-tabs button[aria-selected="true"] { background: var(--dsw-alias-bg-subtle, rgba(127,127,127,.1)); opacity: 1; font-weight: 600; }
`

/** A labelled field that renders its own error line. */
export function Field({ label, hint, error, children }) {
  return h('div', { className: 'ms-field' },
    label ? h('label', null, label) : null,
    children,
    error ? h('div', { className: 'ms-error' }, error) : null,
    hint && !error ? h('div', { className: 'ms-hint' }, hint) : null,
  )
}

/** A text input bound to a value. */
export function TextInput({ value, onChange, placeholder, invalid, ...rest }) {
  return h('input', {
    className: `ms-input${invalid ? ' ms-invalid' : ''}`,
    type: 'text',
    value: value ?? '',
    placeholder,
    onChange: (event) => onChange?.(event.target.value),
    ...rest,
  })
}

/** A multi-line input bound to a value. */
export function TextArea({ value, onChange, placeholder, rows }) {
  return h('textarea', {
    className: 'ms-textarea',
    value: value ?? '',
    placeholder,
    rows,
    onChange: (event) => onChange?.(event.target.value),
  })
}

/** A select over `options` of `{ value, label }`. */
export function Select({ value, onChange, options, placeholder }) {
  return h('select', {
    className: 'ms-select',
    value: value ?? '',
    onChange: (event) => onChange?.(event.target.value),
  },
  placeholder !== undefined ? h('option', { value: '' }, placeholder) : null,
  options.map((option) => h('option', { key: option.value, value: option.value }, option.label)),
  )
}

/**
 * A segmented control: a small set of exclusive choices shown at once.
 * @param {{ value: string, options: Array<{value: string, label: string}>, onChange: Function, disabledBelow?: number }} props
 */
export function Segmented({ value, options, onChange, disabledBelow }) {
  return h('div', { className: 'ms-seg' }, options.map((option, index) => h('button', {
    key: option.value,
    type: 'button',
    'aria-pressed': option.value === value,
    disabled: disabledBelow !== undefined && index > disabledBelow,
    onClick: () => onChange?.(option.value),
  }, option.label)))
}

/** A button. */
export function Button({ children, onClick, variant, small, disabled, type = 'button' }) {
  const classes = ['ms-btn']
  if (variant) classes.push(`ms-${variant}`)
  if (small) classes.push('ms-small')
  return h('button', { type, className: classes.join(' '), onClick, disabled }, children)
}

/** A status pill. */
export function Pill({ children, tone }) {
  return h('span', { className: `ms-pill${tone ? ` ms-${tone}` : ''}` }, children)
}

/** A card with a heading and optional trailing content. */
export function Card({ title, actions, children }) {
  return h('section', { className: 'ms-card' },
    title || actions ? h('h3', null, title, actions ? h('span', { className: 'ms-spacer' }) : null, actions) : null,
    children,
  )
}

/** An empty-state line. */
export function Empty({ children }) {
  return h('div', { className: 'ms-empty' }, children)
}

/**
 * A modal dialog.
 *
 * Escape closes it and the first field takes focus, which is what a keyboard
 * user expects from a form that appeared over the page.
 */
export function Dialog({ title, children, onClose, footer }) {
  const bodyRef = useRef(null)

  useEffect(() => {
    const onKeyDown = (event) => { if (event.key === 'Escape') onClose?.() }
    document.addEventListener('keydown', onKeyDown)
    const first = bodyRef.current?.querySelector('input, textarea, select')
    if (first instanceof HTMLElement) first.focus()
    return () => document.removeEventListener('keydown', onKeyDown)
  }, [onClose])

  return h('div', { className: 'ms-mask', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose?.() } },
    h('div', { className: 'ms-modal', role: 'dialog', 'aria-modal': true },
      h('header', null, title),
      h('div', { className: 'ms-modal-body', ref: bodyRef }, children),
      footer ? h('footer', null, footer) : null,
    ),
  )
}

/** A toast shown for a moment. */
export function useToast() {
  const [message, setMessage] = useState(null)
  const timer = useRef(null)
  const show = useCallback((text, bad = false) => {
    setMessage({ text, bad })
    if (timer.current) clearTimeout(timer.current)
    timer.current = setTimeout(() => setMessage(null), 2600)
  }, [])
  useEffect(() => () => { if (timer.current) clearTimeout(timer.current) }, [])
  const node = message
    ? h('div', { className: `ms-toast${message.bad ? ' ms-bad' : ''}`, role: 'status' }, message.text)
    : null
  return { show, node }
}

/** A stable id for a form field, so a label can point at it. */
export function useFieldId(prefix) {
  const id = useId()
  return `${prefix}-${id}`
}