// 设置页的样式表与基础控件（迁移自 client.js，逻辑未改）。
//
// 都还是 inline style（迁移自 client.js，逻辑未改）：设置页行为保持原样，改动只限「搬位置」。
import React from 'react'
import { useState } from 'react'

const h = React.createElement

// ---------------------------------------------------------------------------
// Styles — DSH theme tokens, spacing from the Lumii channel card.
// ---------------------------------------------------------------------------

// The policy dialog is always light, independent of the app theme: it is a
// dense form and the user asked for a stable, easy-to-read surface.
const LIGHT_DIALOG = {
  colorScheme: 'light',
  '--dsw-alias-bg-layer-1': '#ffffff',
  '--dsw-alias-bg-layer-2': '#f6f7f9',
  '--dsw-alias-bg-layer-3': '#f2f4f7',
  '--dsw-alias-label-primary': '#1f2328',
  '--dsw-alias-label-secondary': '#5b6470',
  '--dsw-alias-border-l1': '#e4e7eb',
  '--dsw-alias-border-l4': '#cdd3da',
  '--dsw-alias-brand-primary': '#07c160',
  '--dsw-alias-state-error-primary': '#d1242f',
  '--dsw-alias-state-warn-primary': '#b26a00',
  '--dsw-alias-state-success-primary': '#1a7f37',
}

const S = {
  page: { padding: '8px 4px', maxWidth: '760px', display: 'flex', flexDirection: 'column', gap: '16px' },
  hint: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, #666)' },
  card: {
    display: 'flex',
    flexDirection: 'column',
    minWidth: 0,
    border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
    borderRadius: '12px',
    background: 'var(--dsw-alias-bg-layer-1, #fff)',
    overflow: 'hidden',
  },
  row: { display: 'flex', alignItems: 'center', gap: '14px', padding: '16px', minWidth: 0, flexWrap: 'wrap' },
  icon: { display: 'inline-flex', flexShrink: 0 },
  text: { display: 'flex', flexDirection: 'column', gap: '3px', flex: 1, minWidth: 0 },
  name: { fontSize: '14px', fontWeight: 500, lineHeight: '20px', color: 'var(--dsw-alias-label-primary, #1a1a1a)' },
  descRow: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap', minWidth: 0 },
  description: { fontSize: '12px', lineHeight: '16px', color: 'var(--dsw-alias-label-secondary, #666)', overflowWrap: 'anywhere' },
  capability: {
    flexShrink: 0,
    padding: '3px 8px',
    borderRadius: '999px',
    background: 'color-mix(in srgb, var(--dsw-alias-brand-primary, #4d9aff) 12%, transparent)',
    fontSize: '11px',
    lineHeight: '14px',
    color: 'var(--dsw-alias-brand-primary, #4d9aff)',
    whiteSpace: 'nowrap',
  },
  actions: { display: 'flex', alignItems: 'center', gap: '8px', flexShrink: 0 },
  error: {
    padding: '10px 16px',
    borderTop: '1px solid color-mix(in srgb, var(--dsw-alias-state-error-primary, #d1242f) 30%, transparent)',
    background: 'color-mix(in srgb, var(--dsw-alias-state-error-primary, #d1242f) 12%, transparent)',
    color: 'var(--dsw-alias-state-error-primary, #d1242f)',
    fontSize: '12px',
    lineHeight: '18px',
    overflowWrap: 'anywhere',
  },
  meta: {
    display: 'flex',
    flexWrap: 'wrap',
    gap: '12px 32px',
    margin: 0,
    padding: '12px 16px',
    borderTop: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
    background: 'var(--dsw-alias-bg-layer-3, #fff)',
  },
  metaItem: { display: 'flex', flexDirection: 'column', gap: '3px', minWidth: 0 },
  metaLabel: { fontSize: '11px', lineHeight: '14px', color: 'var(--dsw-alias-label-secondary, #666)', opacity: 0.7 },
  metaValue: { margin: 0, fontSize: '12px', fontWeight: 500, lineHeight: '16px', color: 'var(--dsw-alias-label-primary, #1a1a1a)', overflowWrap: 'anywhere' },
  children: { padding: '12px 16px 14px', display: 'flex', flexDirection: 'column', gap: '10px' },
  summary: { margin: 0, fontSize: '13px', lineHeight: '20px', color: 'var(--dsw-alias-label-secondary, #666)' },
  divider: { borderTop: '1px solid var(--dsw-alias-border-l1, #e5e5e5)', paddingTop: '10px' },
  envHead: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' },
  envTitle: { fontSize: '12px', color: 'var(--dsw-alias-label-secondary, #666)' },
  envBody: { display: 'flex', flexDirection: 'column', gap: '3px', fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, #666)', overflowWrap: 'anywhere' },
  note: { margin: 0, fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-state-warn-primary, #e8a33d)' },
  chipsLabel: { fontSize: '11px', lineHeight: '14px', color: 'var(--dsw-alias-label-secondary, #666)', opacity: 0.7 },
  chips: { display: 'flex', flexWrap: 'wrap', gap: '8px' },
  chip: {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '6px',
    padding: '4px 9px',
    borderRadius: '999px',
    border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
    background: 'var(--dsw-alias-bg-layer-3, #fff)',
    fontSize: '12px',
    lineHeight: '16px',
    color: 'var(--dsw-alias-label-secondary, #666)',
  },
  chipDot: { width: '6px', height: '6px', borderRadius: '50%', background: 'var(--dsw-alias-state-success-primary, #2f9e44)', flexShrink: 0 },
  btn: {
    padding: '6px 12px',
    borderRadius: 'var(--dsw-radius-sm, 8px)',
    border: '1px solid var(--dsw-alias-border-l4, #d0d0d0)',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    fontSize: '12px',
    lineHeight: '16px',
  },
  btnPrimary: {
    padding: '6px 12px',
    borderRadius: 'var(--dsw-radius-sm, 8px)',
    border: '1px solid var(--dsw-alias-brand-primary, #4d9aff)',
    background: 'var(--dsw-alias-brand-primary, #4d9aff)',
    // 必须跟着背景一起取「反色」，不能写死 `#fff`。
    // `--dsw-alias-brand-primary` 在**深色**主题下是 `--dsw-static-neutral-bluish-50`
    // （`#f9fafb`，近白），写死白字就是**白底白字**：深色主题下选中的页签整块读不出来。
    // `label-primary-inverted` 与它是成对的：浅色 `#fff`、深色 `#353638`。
    color: 'var(--dsw-alias-label-primary-inverted, #fff)',
    cursor: 'pointer',
    fontSize: '12px',
    lineHeight: '16px',
  },
  btnQuiet: {
    padding: '6px 10px',
    borderRadius: 'var(--dsw-radius-sm, 8px)',
    border: '1px solid transparent',
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary, #666)',
    cursor: 'pointer',
    fontSize: '12px',
    lineHeight: '16px',
  },
  /**
   * 选中的页签：**和宿主侧栏选中项同一套底与前景**，不是主按钮那套实心色。
   *
   * 为什么不用 `btnPrimary`：主按钮的底是 `--dsw-alias-brand-primary`，它在深色主题下
   * 是近白（`#f9fafb`）——四个页签里选中的那个会变成一块白砖，旁边的字反而更清楚。
   * 宿主的 `settings.section` 导航与左栏选中项用的是 `--dsw-specific-sidebar-nav-item-active`
   * （浅 `#ebeef2` / 深 `#43454a`）+ `--dsw-alias-label-primary`，两侧都读得清，
   * 外观也和宿主自己的一致。
   */
  btnTab: {
    padding: '6px 12px',
    borderRadius: 'var(--dsw-radius-md, 8px)',
    border: '1px solid transparent',
    background: 'transparent',
    color: 'var(--dsw-alias-label-secondary, #666)',
    cursor: 'pointer',
    fontSize: '12px',
    lineHeight: '16px',
  },
  btnTabActive: {
    padding: '6px 12px',
    borderRadius: 'var(--dsw-radius-md, 8px)',
    border: '1px solid transparent',
    background: 'var(--dsw-specific-sidebar-nav-item-active, #ebeef2)',
    color: 'var(--dsw-alias-label-primary, #1a1a1a)',
    fontWeight: 500,
    cursor: 'pointer',
    fontSize: '12px',
    lineHeight: '16px',
  },
  input: {
    width: '100%',
    boxSizing: 'border-box',
    padding: '6px 8px',
    borderRadius: 'var(--dsw-radius-sm, 8px)',
    border: '1px solid var(--dsw-alias-border-l4, #d0d0d0)',
    background: 'var(--dsw-alias-bg-layer-3, #fff)',
    color: 'var(--dsw-alias-label-primary, #1a1a1a)',
    fontSize: '13px',
  },
  label: { fontSize: '12px', lineHeight: '16px', color: 'var(--dsw-alias-label-secondary, #666)', marginBottom: '4px', display: 'block' },
  field: { display: 'flex', flexDirection: 'column', minWidth: 0 },
  overlay: {
    position: 'fixed',
    inset: 0,
    zIndex: 1000,
    background: 'rgba(0, 0, 0, 0.45)',
    display: 'flex',
    alignItems: 'center',
    justifyContent: 'center',
    padding: '20px',
  },
  dialog: {
    width: 'min(760px, 100%)',
    // Fixed box: switching accounts or opening the picker must not resize
    // (and visually jump) the dialog. Only the body scrolls.
    height: 'min(760px, 86vh)',
    maxHeight: '86vh',
    display: 'flex',
    flexDirection: 'column',
    borderRadius: '14px',
    border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)',
    background: 'var(--dsw-alias-bg-layer-1, #fff)',
    color: 'var(--dsw-alias-label-primary, #1a1a1a)',
    overflow: 'hidden',
    boxShadow: '0 18px 60px rgba(0,0,0,.22)',
  },
  dialogHead: { display: 'flex', alignItems: 'center', gap: '10px', padding: '14px 16px', borderBottom: '1px solid var(--dsw-alias-border-l1, #e5e5e5)' },
  dialogTitle: { fontSize: '15px', fontWeight: 600, flex: 1 },
  dialogBody: { padding: '14px 16px', overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: '12px' },
  dialogFoot: { display: 'flex', justifyContent: 'flex-end', gap: '8px', padding: '12px 16px', borderTop: '1px solid var(--dsw-alias-border-l1, #e5e5e5)' },
  tabs: { display: 'flex', gap: '6px', flexWrap: 'wrap' },
  panel: { marginTop: '10px', border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)', borderRadius: '10px', padding: '10px' },
  // The dialog body owns the scrolling; no second nested scroller here.
  list: { marginTop: '10px', paddingRight: '4px' },
  peerRow: { border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)', borderRadius: '10px', padding: '10px 12px', marginTop: '8px' },
  peerHead: { display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'wrap' },
  peerName: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary, #1a1a1a)' },
  badge: { fontSize: '11px', padding: '1px 6px', borderRadius: '999px', border: '1px solid var(--dsw-alias-border-l1, #e5e5e5)', color: 'var(--dsw-alias-label-secondary, #666)' },
  mono: { fontFamily: 'monospace', fontSize: '11px', color: 'var(--dsw-alias-label-secondary, #666)' },
  rowInputs: { display: 'flex', gap: '10px', flexWrap: 'wrap', marginTop: '10px' },
  explanation: { padding: '8px 10px', borderRadius: '10px', background: 'var(--dsw-alias-bg-layer-3, #fff)', fontSize: '12px', lineHeight: '1.7', color: 'var(--dsw-alias-label-secondary, #666)' },
}

const TONES = {
  connected: 'var(--dsw-alias-state-success-primary, #2f9e44)',
  pending: 'var(--dsw-alias-state-warn-primary, #e8a33d)',
  idle: 'var(--dsw-alias-label-secondary, #666)',
  error: 'var(--dsw-alias-state-error-primary, #d1242f)',
}

function StatusPill({ tone, label }) {
  const color = TONES[tone]
  return h('span', {
    style: {
      display: 'inline-flex',
      alignItems: 'center',
      gap: '6px',
      flexShrink: 0,
      padding: '5px 10px',
      borderRadius: '999px',
      fontSize: '12px',
      fontWeight: 500,
      lineHeight: '16px',
      whiteSpace: 'nowrap',
      color,
      background: `color-mix(in srgb, ${color} 16%, transparent)`,
      boxShadow: tone === 'connected' ? `0 0 10px color-mix(in srgb, ${color} 18%, transparent)` : 'none',
    },
  },
    h('span', {
      style: {
        width: '6px',
        height: '6px',
        borderRadius: '50%',
        background: 'currentColor',
        boxShadow: tone === 'connected' ? '0 0 6px currentColor' : 'none',
        flexShrink: 0,
      },
    }),
    label)
}

function WechatMark() {
  return h('svg', { width: 28, height: 28, viewBox: '0 0 64 64', 'aria-hidden': true },
    h('rect', { width: 64, height: 64, rx: 14, fill: '#07c160' }),
    h('path', { d: 'M18 20h28a4 4 0 0 1 4 4v14a4 4 0 0 1-4 4H32l-9 7v-7h-5a4 4 0 0 1-4-4V24a4 4 0 0 1 4-4z', fill: '#fff' }),
    h('circle', { cx: 25, cy: 31, r: 2.6, fill: '#07c160' }),
    h('circle', { cx: 32, cy: 31, r: 2.6, fill: '#07c160' }),
    h('circle', { cx: 39, cy: 31, r: 2.6, fill: '#07c160' }))
}

/** Contact avatar from the Host's cached endpoint, with a letter fallback. */
function Avatar({ account, talker, name, size = 28 }) {
  const [failed, setFailed] = useState(false)
  const letter = String(name || talker || '?').trim().slice(0, 1).toUpperCase()
  const src = `/api/wechat-local/avatar?account=${encodeURIComponent(account || '')}&talker=${encodeURIComponent(talker || '')}`
  return h('span', {
    title: name || talker,
    style: {
      width: size,
      height: size,
      borderRadius: '50%',
      overflow: 'hidden',
      flexShrink: 0,
      display: 'inline-flex',
      alignItems: 'center',
      justifyContent: 'center',
      position: 'relative',
      background: 'color-mix(in srgb, var(--dsw-alias-brand-primary, #4d9aff) 16%, transparent)',
      color: 'var(--dsw-alias-brand-primary, #4d9aff)',
      fontSize: Math.round(size * 0.42),
      fontWeight: 600,
      lineHeight: 1,
    },
  },
    // The letter shows while the image loads and stays if it fails.
    letter,
    failed || !talker
      ? null
      : h('img', {
        src,
        alt: '',
        width: size,
        height: size,
        style: { position: 'absolute', inset: 0, width: size, height: size, objectFit: 'cover', display: 'block' },
        onError: () => setFailed(true),
      }))
}

function TextInput(props) {
  return h('input', { ...props, style: { ...S.input, ...(props.style ?? {}) } })
}

function Select({ label, options, ...props }) {
  return h('label', { style: S.field },
    label === undefined ? null : h('span', { style: S.label }, label),
    h('select', { ...props, style: { ...S.input, colorScheme: 'inherit', ...(props.style ?? {}) } },
      options.map((option) => h('option', { key: option.value, value: option.value }, option.label))))
}

function Checkbox({ checked, onChange, label }) {
  return h('label', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px', fontSize: '12px', cursor: 'pointer', color: 'var(--dsw-alias-label-secondary, #666)' } },
    h('input', {
      type: 'checkbox',
      checked,
      'aria-label': label,
      onChange: (event) => onChange(event.target.checked),
    }),
    label)
}

/**
 * `primary` = 主按钮（实心品牌色）；`tab` = 选中的页签（宿主导航那套底）；
 * `quiet` = 无边框次要按钮。`tab` 与 `primary` 是两种东西，别混用（见 `S.btnTab` 的说明）。
 */
function Button({ primary, quiet, tab, ...props }) {
  const style = tab ? S.btnTabActive : primary ? S.btnPrimary : quiet ? S.btnQuiet : S.btn
  return h('button', { type: 'button', ...props, style: { ...style, ...(props.style ?? {}) } })
}

function Modal({ open, title, onClose, footer, children }) {
  if (!open) return null
  return h('div', { style: S.overlay, role: 'presentation', onMouseDown: (event) => { if (event.target === event.currentTarget) onClose() } },
    h('div', { style: { ...S.dialog, ...LIGHT_DIALOG }, role: 'dialog', 'aria-modal': true, 'aria-label': title },
      h('div', { style: S.dialogHead },
        h('span', { style: S.dialogTitle }, title),
        h(Button, { quiet: true, onClick: onClose, 'aria-label': '关闭' }, '×')),
      h('div', { style: S.dialogBody }, children),
      footer === undefined ? null : h('div', { style: S.dialogFoot }, footer)))
}

export { S, TONES, LIGHT_DIALOG, StatusPill, WechatMark, Avatar, TextInput, Select, Checkbox, Button, Modal }
