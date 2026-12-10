/**
 * Where the outside world is configured.
 *
 * Every lead in this workspace came from somewhere: a search someone ran, a
 * link someone pasted. The plugin does not scrape anything itself — it hands
 * that job to Agent Reach, a separate program with per-platform tooling. This
 * page is the honest face of that arrangement:
 *
 * - what is installed, and what each channel can actually do;
 * - which channels are switched on, with a switch that really toggles them;
 * - **why** a channel that looks available is still not usable, in the words
 *   the tool itself used.
 *
 * That last point is the reason the page exists. A failed `add` reports through
 * a hint like "CloakBrowser could not be installed and no system Chrome was
 * found" — a sentence with a next step inside it. Collapsing that into "失败"
 * would take away the only useful part.
 *
 * @module dsh-vyra-media-studio/client/pages/reach
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Card, Dot, Empty, PageIntro, Pill } from '../ui/kit.js'

/** What each standing means, in the words a reader needs. */
const LEVEL = {
  default: { label: '默认开启', tone: 'ok' },
  experimental: { label: '实验性', tone: 'warn' },
  optional: { label: '需要手动开启', tone: undefined },
}

/** How a login state reads. */
const LOGIN = {
  true: { label: '已登录', tone: 'ok' },
  false: { label: '需要登录', tone: 'warn' },
  null: { label: '登录状态未知', tone: undefined },
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function }} props
 */
export function ReachPage({ toast }) {
  const [catalog, setCatalog] = useState(null)
  const [loading, setLoading] = useState(true)
  const [busy, setBusy] = useState(null)
  const [problem, setProblem] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    const answer = await get('/reach/channels')
    if (answer?.ok) {
      setCatalog(answer)
      setProblem(null)
    } else {
      setProblem((answer?.errors ?? ['读不到渠道状态'])[0])
    }
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  /**
   * Flip one channel.
   *
   * `add` can take minutes on a slow line, so the row shows exactly what it is
   * doing rather than a generic spinner; the button is disabled across the whole
   * page so two installs cannot fight over the same tools.
   */
  const toggle = useCallback(async (channel, enabled) => {
    setBusy(channel)
    setProblem(null)
    const answer = await post(`/reach/channels/${channel}`, { enabled })
    setBusy(null)
    if (answer?.ok) {
      toast(enabled ? `${channel} 已启用` : `${channel} 已停用`)
      await load()
    } else {
      // The tool's own hint is the message: it names the blocker and the fix.
      setProblem(`${channel}：${(answer?.errors ?? ['没成功'])[0]}`)
      await load()
    }
  }, [load, toast])

  if (loading) return h('div', { className: 'ms-page' }, h(Empty, null, '正在问 Agent Reach…'))

  if (!catalog?.installed) {
    return h('div', { className: 'ms-page' },
      h(PageIntro, {
        purpose: '自动搜索和抓取要装一个小工具。没装也能用：线索、拆解、选题都能手动粘贴正文。',
      }),
      h(Card, { title: '还没装 Agent Reach' },
        h('div', { className: 'ms-muted', style: { lineHeight: 1.8, marginBottom: 12 } },
          '装上之后，发现页可以直接搜关键词、读链接正文。装不装都不影响已有的内容。'),
        h(Empty, { icon: '⌁' }, catalog?.hint ?? '没检测到 agent-reach 命令'),
      ),
    )
  }

  const channels = catalog.channels ?? []
  const on = channels.filter((entry) => entry.enabled)
  const off = channels.filter((entry) => !entry.enabled)

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '外面那些平台能不能搜、要不要登录，都在这上面。开关是真的在装和卸，不是存个偏好。',
      extra: h(Button, { small: true, onClick: load, disabled: busy !== null }, '重新读一遍'),
    }),

    problem
      ? h('div', {
        className: 'ms-card ms-bad',
        style: { padding: '12px 16px', marginBottom: 16, fontSize: 13, lineHeight: 1.7 },
      }, problem)
      : null,

    h(Card, { title: `已开启 ${on.length} 个` },
      on.length === 0
        ? h(Empty, null, '一个都没开。')
        : h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
          on.map((entry) => h(ChannelRow, {
            key: entry.name,
            entry,
            busy: busy === entry.name,
            disabled: busy !== null,
            onToggle: () => toggle(entry.name, false),
          }))),
    ),

    off.length > 0
      ? h(Card, { title: `可以再打开 ${off.length} 个`, style: { marginTop: 16 } },
        h('div', { className: 'ms-muted', style: { fontSize: 13, lineHeight: 1.7, marginBottom: 10 } },
          '打开会下载那个平台要用的工具，可能要几分钟。要登录的平台，开完还得登录一次。'),
        h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
          off.map((entry) => h(ChannelRow, {
            key: entry.name,
            entry,
            busy: busy === entry.name,
            disabled: busy !== null,
            onToggle: () => toggle(entry.name, true),
          }))))
      : null,

    h('div', { className: 'ms-muted', style: { fontSize: 12.5, lineHeight: 1.8, marginTop: 18 } },
      '开关调用的是 Agent Reach 自己的 add / remove，装的东西在 ~/.agent-reach。',
      h('br'),
      '需要登录的平台用的是它自己的浏览器，不会读你 Chrome 的密码库；它也从不要你输密码。'),
  )
}

/**
 * One channel: name, what it can do, and the switch.
 *
 * @param {{ entry: object, busy: boolean, disabled: boolean, onToggle: () => void }} props
 */
function ChannelRow({ entry, busy, disabled, onToggle }) {
  const level = LEVEL[entry.level] ?? LEVEL.default
  const login = entry.login ? LOGIN[String(entry.login.loggedIn)] ?? LOGIN.null : null

  return h('div', {
    style: {
      display: 'flex',
      alignItems: 'flex-start',
      gap: 12,
      padding: '11px 4px',
      borderBottom: '1px solid var(--gh-line-soft)',
    },
  },
  h('div', { style: { flex: 1, minWidth: 0 } },
    h('div', { style: { display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' } },
      h('span', { style: { fontSize: 14, fontWeight: 600 } }, entry.name),
      h(Pill, { tone: level.tone }, level.label),
      entry.login && entry.enabled ? h(Pill, { tone: login.tone }, login.label) : null,
    ),
    entry.description
      ? h('div', { className: 'ms-muted', style: { fontSize: 12.5, marginTop: 4, lineHeight: 1.65 } },
        entry.description)
      : null,
    entry.actions.length > 0
      ? h('div', { className: 'ms-muted', style: { fontSize: 11.5, marginTop: 4, color: 'var(--gh-ink-3)' } },
        `能做：${entry.actions.join(' / ')}`)
      : null,
  ),
  h('div', { style: { flex: '0 0 auto', paddingTop: 2 } },
    busy
      ? h('span', { className: 'ms-muted', style: { fontSize: 12.5 } },
        entry.enabled ? '正在卸载…' : '正在安装…')
      : h(Button, {
        small: true,
        variant: entry.enabled ? undefined : 'primary',
        disabled,
        onClick: onToggle,
      }, entry.enabled ? '停用' : '启用')),
  )
}
