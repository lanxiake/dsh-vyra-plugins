// 「PC微信」设置页里的 **Live 设置** 这一页签：只管**控制**，不管页面内容。
//
// ## 这一页为什么这么短
//
// 原则一句话：**设置页只留控制，页面属于 Live 侧栏。** 11 页（用户画像、聊天、AI Agent、
// 朋友圈、通讯录、资源浏览、聊天分析、年度报告、我的足迹、导出、数据库备份）都是「用」的
// 地方，全在微信 Live 的顶/底两栏里。设置页重复它们，就是两套真相。
//
// 所以这里只有两个开关，加上一个「再进去看看」的入口：
//
//   - `sidebar`：是否在左侧菜单显示「微信 Live」。关掉之后侧栏里没有那一行，但 `main`
//     面板照旧（`main` 的登记与侧栏那一行是**两个座位**，见 `src/live/index.js`）。
//   - `notify`：是否启用系统通知（它到底管什么，见 `src/live/notify.js` 文件头——那里是权威）。
//
// ## 落盘
//
// 只走 `lib/live/ui-state.js`（读 `live-ui.json`，合并写）。设置页走的是 `/api/wechat-local/rpc`
// 那条通道（`src/settings/rpc.js`），Live 面板走 `/api/wechat-live/rpc`——两条路写**同一份
// 文件**，所以写入规则必须在 Host 侧只有一份，这里只调 op，不自己拼 JSON。
import React from 'react'
import { useCallback, useEffect, useState } from 'react'
import { NOTIFY_NOTE, SIDEBAR_NOTE } from '../live/notify.js'
import { openLive } from '../live/open-live.js'
import { call } from './rpc.js'
import { Button, S } from './ui.js'

const h = React.createElement

/** 两个开关的文案。键与 `lib/live/ui-state.js` 的 `LIVE_SWITCHES` 一一对应。 */
const SWITCH_COPY = {
  sidebar: { name: '在左侧菜单显示「微信 Live」', note: SIDEBAR_NOTE },
  notify: { name: '启用系统通知', note: NOTIFY_NOTE },
}

/**
 * 一个开关：整块可点，`role="switch"`（宿主自己的开关也是这个角色）。
 *
 * `data-switch` 是测试与页面自己认的那一格；`aria-checked` 是给读屏的。
 */
function SwitchRow({ name, checked, busy, onToggle }) {
  const copy = SWITCH_COPY[name]
  return h('div', { style: S.row },
    h('div', { style: S.text },
      h('div', { style: S.name }, copy.name),
      h('div', { style: S.descRow },
        h('span', { style: S.description }, checked ? copy.note.on : copy.note.off))),
    h('button', {
      type: 'button',
      role: 'switch',
      'aria-checked': checked ? 'true' : 'false',
      'aria-label': copy.name,
      'data-switch': name,
      disabled: busy,
      onClick: () => { void onToggle(name, !checked) },
      title: '改完立刻生效，没有「保存」按钮。',
      style: {
        position: 'relative',
        flexShrink: 0,
        width: '40px',
        height: '22px',
        padding: 0,
        borderRadius: '999px',
        border: '1px solid var(--dsw-alias-border-l4)',
        background: checked ? 'var(--dsw-alias-brand-primary)' : 'var(--dsw-alias-bg-layer-3)',
        cursor: busy ? 'progress' : 'pointer',
        transition: 'background 120ms ease',
      },
    },
      h('span', {
        'aria-hidden': true,
        style: {
          position: 'absolute',
          top: '2px',
          left: checked ? '20px' : '2px',
          width: '16px',
          height: '16px',
          borderRadius: '50%',
          background: 'var(--dsw-alias-switch-thumb, var(--dsw-alias-bg-layer-1))',
          transition: 'left 120ms ease',
        },
      })))
}

/** 一行提示：成功是普通说明，失败是红色块。 */
function Note({ tone, text }) {
  if (!text) return null
  return h('div', { style: tone === 'error' ? S.error : { ...S.hint, padding: '0 16px 12px' } }, text)
}

/** `live` 页签的主体。 */
function LiveSettingsView() {
  // `null` = 还没读到。读到之前开关是灰的：**不拿缺省值冒充用户的设置**。
  const [state, setState] = useState(null)
  const [busy, setBusy] = useState('')
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [file, setFile] = useState('')
  // 「怎么过去的」那一行：关掉侧栏之后，面板本身还在——这句得能点。
  const [linkError, setLinkError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const answer = await call('live.settings')
      setState(answer ?? null)
      setFile(String(answer?.file ?? ''))
    } catch (err) {
      setError(`读不到 Live 设置：${String(err?.message ?? err)}`)
    }
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const toggle = async (name, next) => {
    setBusy(name)
    setError('')
    setNotice('')
    try {
      const answer = await call('live.settings.save', { [name]: next })
      setState(answer ?? null)
      setFile(String(answer?.file ?? ''))
      setNotice(next === false && name === 'sidebar'
        ? '已关掉：侧栏里不再显示「微信 Live」。面板本身还在，下面那个按钮照样能进去。'
        : '已保存。')
    } catch (err) {
      setError(`没保存上：${String(err?.message ?? err)}`)
    } finally {
      setBusy('')
    }
  }

  /**
   * 「打开微信 Live」。
   *
   * 这是本页**唯一**去 Live 的入口：11 页都住在那里，设置页不画它们。宿主没给 `layout` 时
   * `openLive` 回 `false`——如实说「还没接上」，不假装打开了。
   */
  const enter = async () => {
    setLinkError('')
    try {
      const opened = await openLive('profile')
      if (!opened) {
        setLinkError('这个版本的宿主还没接上「打开面板」：请从左侧菜单的「微信 Live」进去（把上面的开关打开就能看到那一行）。')
      }
    } catch (err) {
      setLinkError(`没能打开：${String(err?.message ?? err)}`)
    }
  }

  return h(React.Fragment, null,
    h('section', { style: S.card },
      h('div', { style: S.row },
        h('div', { style: S.text },
          h('div', { style: S.name }, 'Live 设置'),
          h('div', { style: S.descRow },
            h('span', {
              style: S.capability,
              title: '11 个页面在微信 Live 里；这一页只管开关。',
            }, '只管开关')))),
      error ? h(Note, { tone: 'error', text: error }) : null,
      notice ? h(Note, { text: notice }) : null,
      state === null && !error
        ? h('div', { style: { ...S.hint, padding: '0 16px 12px' } }, '正在读…')
        : null,
      ...(state === null ? [] : ['sidebar', 'notify'].map((name) => h(SwitchRow, {
        key: name,
        name,
        checked: state[name] === true,
        busy: busy !== '',
        onToggle: toggle,
      }))),
      h('div', { style: { ...S.divider, margin: '0 16px', paddingBottom: '12px' } },
        h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
          h(Button, {
            quiet: true,
            'data-open-live': 'panel',
            onClick: () => { void enter() },
            title: '侧栏那一行关掉之后，从它进面板',
          }, '打开微信 Live'),
          h('span', { style: S.hint },
            '11 个页面（用户画像、聊天、AI Agent、朋友圈、通讯录、资源浏览、聊天分析、年度报告、我的足迹、导出、数据库备份）都在面板里。')),
        linkError ? h('p', { style: S.note }, linkError) : null),
      h('p', { style: { ...S.chipsLabel, padding: '0 16px 12px', margin: 0 }, title: file },
        file ? '存在 ~/.dsh/wechat-local/live-ui.json（与「上次看的是哪一页」同一份）。' : '正在读…')))
}

export { LiveSettingsView, SWITCH_COPY }
