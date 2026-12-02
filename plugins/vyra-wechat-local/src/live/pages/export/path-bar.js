// 导出页顶部的「导出路径 + 目录结构」工具栏。
//
// 用户 2026-12-02 给的截图里有这一条：
//
//     导出路径 [C:\Users\...\Downloads] 📁   目录结构 [A(类型分目录)][B(文本根目录+媒体按会话)][C(按会话分目录)]
//
// 我们的页面原本**没有**它（路径只有一行只读文字、目录结构选择器不存在），
// 所以我上一轮按截图调 CSS 只能把布局挤歪（已回退）。这一轮补齐结构。
//
// ## 两条交互纪律
//
// 1. **只在「保存」时写盘**。用户敲路径的过程中每一帧都发请求既浪费又会让
//    "半截路径"落盘（比如 `C:\Us` 这种中间状态）。
// 2. **路径错误当场说**。Host 对不合法的路径抛 `bad_args`，这里把原话显示出来，
//    不吞、也不假装保存成功。
import { h, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'

/** 三种目录结构在 Host 端定义（`export-settings.js` 的 `LAYOUTS`），这里只做兜底。 */
const FALLBACK_LAYOUTS = [
  { id: 'type', label: 'A（类型分目录）' },
  { id: 'session', label: 'B（文本根目录 + 媒体按会话）' },
  { id: 'by-session', label: 'C（按会话分目录）' },
]

/**
 * 导出路径 + 目录结构。
 *
 * @param {{
 *   settings: { root: string, layout: string, rootSource: string, layouts?: Array<{id,label,hint}> } | null,
 *   saving: boolean,
 *   error: string | null,
 *   saved: boolean,
 *   onSave: (next: { root?: string, layout?: string }) => void,
 *   onReveal: () => void,
 * }} props
 */
export function ExportPathBar({ settings, saving, error, saved, onSave, onReveal }) {
  // 输入框自己维护一份草稿：`settings.root` 变了要同步过来（比如保存成功后
  // Host 把归一化的路径写回来了，或者换了账号重新读了一次）。
  const [draft, setDraft] = useState(settings?.root ?? '')
  useEffect(() => {
    setDraft(settings?.root ?? '')
  }, [settings?.root])

  const layouts = Array.isArray(settings?.layouts) && settings.layouts.length > 0
    ? settings.layouts
    : FALLBACK_LAYOUTS
  const dirty = typeof settings?.root === 'string' && draft.trim() !== settings.root
  const currentLayout = settings?.layout ?? 'type'

  return h('div', { className: 'wl-xp-pathbar' },
    h('span', { className: 'wl-xp-pathbar-label' }, '导出路径'),
    h('input', {
      className: 'wl-xp-pathbar-input',
      type: 'text',
      value: draft,
      spellcheck: 'false',
      placeholder: '例如 C:\\\\Users\\\\你\\\\Downloads',
      'aria-label': '导出路径',
      onInput: (event) => setDraft(event.target.value),
      // 回车 = 保存（用户敲完路径最自然的动作）。没改动就不发请求。
      onKeyDown: (event) => {
        if (event.key === 'Enter' && dirty && !saving) onSave?.({ root: draft.trim() })
      },
    }),
    // 「打开目录」只在调用方给了 `onReveal` 时才画——不给就不留一个点了没反应的按钮。
    typeof onReveal === 'function'
      ? h('button', {
        type: 'button',
        className: 'wl-xp-pathbar-open',
        title: '打开当前导出目录',
        'aria-label': '打开当前导出目录',
        onClick: () => onReveal(),
      }, '📁')
      : null,
    // 有改动才给「保存」——避免一个永远可按、按了什么也不发生的按钮。
    dirty
      ? h('button', {
        type: 'button',
        className: 'wl-xp-pathbar-save',
        disabled: saving === true,
        onClick: () => onSave?.({ root: draft.trim() }),
      }, saving ? '保存中…' : '保存')
      : null,
    // 保存成功 / 失败各说一句，位置固定在路径栏右侧，不跳。
    saved && !dirty ? h('span', { className: 'wl-xp-pathbar-note', 'data-tone': 'ok' }, '已保存') : null,
    error ? h('span', { className: 'wl-xp-pathbar-note', 'data-tone': 'error' }, error) : null,

    h('span', { className: 'wl-xp-pathbar-label' }, '目录结构'),
    h('div', { className: 'wl-xp-layouts', role: 'group', 'aria-label': '目录结构' },
      ...layouts.map((item) => h('button', {
        key: item.id,
        type: 'button',
        className: 'wl-chip',
        'data-layout': item.id,
        title: item.hint ?? item.label,
        'aria-pressed': item.id === currentLayout ? 'true' : 'false',
        disabled: saving === true,
        onClick: () => {
          if (item.id === currentLayout) return
          onSave?.({ layout: item.id })
        },
      }, item.label))),
    // 默认路径要说一句"这不是你设的"——否则用户以为曾经设过。
    settings && settings.rootSource === 'default'
      ? h('span', { className: 'wl-xp-pathbar-note', 'data-tone': 'muted' }, '默认位置')
      : null)
}