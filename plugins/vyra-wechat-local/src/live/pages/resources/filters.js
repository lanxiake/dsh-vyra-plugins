// 资源浏览页筛选卡片里的控件：分档、联系人、时间档与起止日期。
import { h } from '../../react.js'
import { MEDIA_TAB_LABELS, RESOURCE_PRESETS, RESOURCE_TABS } from '../../../../lib/live/resources.js'
import { ResIcon } from './icons.js'

/** 图片 / 视频 / 全部分档。 */
export function KindTabs({ active, onPick }) {
  return h('div', { className: 'wl-res-kinds', role: 'group', 'aria-label': '只看哪一类' },
    RESOURCE_TABS.map((tab) => h('button', {
      key: tab,
      type: 'button',
      className: 'wl-res-kind-tab',
      'data-kind': tab,
      'aria-pressed': tab === active ? 'true' : 'false',
      onClick: () => onPick(tab),
    }, MEDIA_TAB_LABELS[tab])))
}

/** 联系人筛选。会话清单读不到时如实说明并给重试。 */
export function ContactFilter({ status, rows, value, error, onPick, onRetry }) {
  if (status === 'error') {
    return h('span', { className: 'wl-res-filter-note', 'data-filter': 'talkers', role: 'status' },
      `读不到联系人，只能看全部：${String(error?.message ?? error ?? '')}`.slice(0, 160),
      h('button', { type: 'button', className: 'wl-link', 'data-action': 'retry-talkers', onClick: onRetry }, '重试'))
  }
  const list = Array.isArray(rows) ? rows : []
  const current = typeof value === 'string' ? value : ''
  const options = list.slice(0, 600)
  // 当前选中的会话必须留在选项里，否则下拉框会显示成「全部联系人」。
  if (current && !options.some((row) => row.talker === current)) options.push({ talker: current, name: current })
  return h('label', { className: 'wl-res-field', 'data-field': 'contact' },
    h(ResIcon, { name: 'user', size: 14 }),
    h('select', {
      className: 'wl-res-input',
      'data-filter': 'talkers',
      'aria-label': '只看哪个联系人',
      disabled: status !== 'ready' && options.length === 0,
      value: current,
      onChange: (event) => onPick(event.target.value),
    },
    h('option', { value: '' }, '全部联系人'),
    options.map((row) => h('option', { key: row.talker, value: row.talker }, String(row.name || row.talker)))))
}

/** 一个带日历图标的日期框。 */
export function DateField({ label, value, onChange }) {
  return h('label', { className: 'wl-res-field', 'data-field': 'date' },
    h(ResIcon, { name: 'Calendar', size: 14 }),
    h('input', {
      className: 'wl-res-input',
      type: 'date',
      'aria-label': label,
      value,
      onChange: (event) => onChange(event.target.value),
    }))
}

/**
 * 时间筛选：一排时间档、始终可见的起止日期和「重置为今天」。
 * 改动日期且两头都合法时由页面直接生效；不合法时 `custom.error` 显示在旁边。
 */
export function RangeFilter({ preset, custom, onPreset, onCustom }) {
  const start = custom?.start ?? ''
  const end = custom?.end ?? ''
  const active = custom?.active ? 'custom' : preset
  return h('div', { className: 'wl-res-dates' },
    h('div', { className: 'wl-res-presets', role: 'group', 'aria-label': '时间范围' },
      RESOURCE_PRESETS.map(({ key, label }) => h('button', {
        key,
        type: 'button',
        className: 'wl-res-preset',
        'data-preset': key,
        'aria-pressed': key === active ? 'true' : 'false',
        onClick: () => onPreset(key),
      }, label))),
    h(DateField, { label: '开始日期', value: start, onChange: (next) => onCustom({ start: next, end }) }),
    h('span', { className: 'wl-res-sep' }, '至'),
    h(DateField, { label: '结束日期', value: end, onChange: (next) => onCustom({ start, end: next }) }),
    h('button', {
      type: 'button',
      className: 'wl-res-btn',
      'data-action': 'reset-today',
      onClick: () => onPreset('today'),
    }, '重置为今天'),
    custom?.error ? h('span', { className: 'wl-res-error', role: 'status' }, custom.error) : null)
}
