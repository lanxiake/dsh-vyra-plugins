/**
 * 采集设置：ParseHub 的登录态。
 *
 * This page used to be two things: a switchboard for Agent Reach channels and
 * the ParseHub cookie form. The switchboard is gone. The discovery page now
 * searches exactly the four channels that answer without a login, and the ones
 * the switchboard could add (小红书 / 知乎 / 抖音) return nothing here anyway.
 * A control that turns something on and delivers nothing is worse than no
 * control.
 *
 * The cookie form stays, and not out of inertia: it is the **only place in the
 * whole plugin** that can write a ParseHub cookie, and three routes depend on
 * one (reading a Zhihu / 小红书 / 微博 link). `ph set cookie` reads from a
 * terminal, which a page cannot give it, so this form writes the same file the
 * CLI reads. See `lib/bridge/parsehub-cookie` for why that is the correct route
 * rather than a shortcut.
 *
 * @module dsh-vyra-media-studio/client/pages/reach
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, post } from '../api.js'
import { Button, Card, Empty, PageIntro, Pill, TextArea } from '../ui/kit.js'

/**
 * @param {{ state: object | null, reload: Function, toast: Function }} props
 */
export function ReachPage({ toast }) {
  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '有些平台的正文要先登录才给。在这里填一次 Cookie，之后读链接就不用再登。',
    }),
    h(ParsehubCard, { toast }),
  )
}

/**
 * ParseHub: the parser, and the only place a login can be entered.
 *
 * @param {{ toast: Function }} props
 */
function ParsehubCard({ toast }) {
  const [data, setData] = useState(null)
  const [loading, setLoading] = useState(true)
  const [editing, setEditing] = useState(null)
  const [value, setValue] = useState('')
  const [busy, setBusy] = useState(false)
  const [scan, setScan] = useState(null)

  const load = useCallback(async () => {
    setLoading(true)
    const answer = await get('/parsehub/platforms')
    if (answer?.ok) setData(answer)
    setLoading(false)
  }, [])

  useEffect(() => { load() }, [load])

  /**
   * Start a scan and watch it.
   *
   * The window it opens is real, and the person has to act in it, so this polls
   * rather than awaits: a request held open for three minutes reads as a frozen
   * page. Cleanup on unmount stops the timer, and the host closes the browser if
   * the scan is cancelled.
   */
  const startScan = useCallback(async (platform) => {
    setScan({ state: 'starting', platform })
    const started = await post('/parsehub/login', { platform })
    if (!started?.ok) {
      setScan(null)
      return toast((started?.errors ?? ['起不来扫码'])[0], true)
    }
    setScan({ state: started.state, platform })
  }, [toast])

  // One timer for the whole page: it exists while a scan is in flight.
  useEffect(() => {
    if (!scan || scan.state === 'done' || scan.state === 'saved' || scan.state === 'error') return undefined
    let alive = true
    const tick = async () => {
      const answer = await get('/parsehub/login')
      if (!alive) return
      if (answer?.state === 'saved') {
        setScan({ state: 'saved', platform: answer.platform, name: answer.name })
        toast(`${answer.name} 登录好了`)
        await load()
        setTimeout(() => { if (alive) setScan(null) }, 2500)
        return
      }
      if (answer?.state === 'error') {
        setScan({ state: 'error', platform: scan.platform, message: answer.message })
        return
      }
      if (answer?.state === 'waiting' || answer?.state === 'starting') {
        setScan((current) => ({ ...current, state: answer.state, name: answer.name }))
      }
    }
    const timer = setInterval(tick, 2000)
    return () => { alive = false; clearInterval(timer) }
  }, [load, scan?.state, toast])

  const cancelScan = useCallback(async () => {
    await del('/parsehub/login')
    setScan(null)
  }, [])

  const save = useCallback(async () => {
    if (!editing) return
    if (String(value).trim() === '') return toast('Cookie 是空的', true)
    setBusy(true)
    const answer = await post('/parsehub/cookie', { platform: editing, cookie: value })
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    toast(`已保存 ${editing} 的 Cookie`)
    setEditing(null)
    setValue('')
    await load()
  }, [editing, load, toast, value])

  const forget = useCallback(async (platform) => {
    setBusy(true)
    const answer = await del(`/parsehub/cookie/${platform}`)
    setBusy(false)
    if (!answer?.ok) return toast((answer?.errors ?? ['清除失败'])[0], true)
    toast(`已清除 ${platform} 的 Cookie`)
    await load()
  }, [load, toast])

  if (loading) {
    return h(Card, { title: 'ParseHub（读链接、下载图片视频）' }, h(Empty, null, '正在读…'))
  }

  if (!data?.installed) {
    return h(Card, { title: 'ParseHub（读链接、下载图片视频）' },
      h('div', { className: 'ms-muted', style: { lineHeight: 1.8 } },
        '没装 ParseHub。它是「读链接」的那一半：抖音、知乎、小红书这些平台搜不了，但把链接粘进来，正文、封面、视频都能取回来。'))
  }

  const withCookie = new Set(data.withCookie ?? [])
  const platforms = data.platforms ?? []
  const signedIn = platforms.filter((platform) => withCookie.has(platform.id)).length
  // Only the platforms the worker knows how to sign into get the button; the
  // rest keep the paste form, because a scan button that opens a page it cannot
  // verify is worse than no button.
  const canScan = new Set(data.scanPlatforms ?? [])
  const scanning = scan && scan.state !== 'saved' && scan.state !== 'error'

  return h(Card, {
    title: `ParseHub · 支持 ${platforms.length} 个平台`,
    actions: h(Button, { small: true, onClick: load, disabled: busy }, '重新读一遍'),
  },
  h('div', { className: 'ms-muted', style: { fontSize: 13, lineHeight: 1.7, marginBottom: 12 } },
    signedIn === 0
      ? '还没有填过登录态。需要登录的平台，点「扫码登录」，扫完就自动存好。'
      : `已经有 ${signedIn} 个平台填了登录态。`),

  scanning
    ? h('div', {
      style: {
        padding: '10px 14px', marginBottom: 12, borderRadius: 'var(--gh-radius-input)',
        background: 'var(--gh-sky-soft)', fontSize: 13, lineHeight: 1.7,
      },
    },
    h('div', { style: { fontWeight: 600, marginBottom: 4 } },
      scan.state === 'starting' ? '正在打开浏览器…' : `请在刚打开的窗口里扫码登录 ${scan.name ?? ''}`),
    h('div', { className: 'ms-muted', style: { fontSize: 12 } },
      '扫完不用点任何东西，这边会自动接着往下走。窗口关掉就等于放弃。'),
    h('div', { style: { marginTop: 8 } },
      h(Button, { small: true, onClick: cancelScan }, '取消')))
    : null,

  scan?.state === 'error'
    ? h('div', {
      style: {
        padding: '10px 14px', marginBottom: 12, borderRadius: 'var(--gh-radius-input)',
        background: 'var(--gh-sand-soft)', color: 'var(--gh-warn)', fontSize: 13, lineHeight: 1.7,
      },
    },
    `${scan.message}`, h('div', { style: { marginTop: 8 } },
      h(Button, { small: true, onClick: () => setScan(null) }, '知道了')))
    : null,

  editing
    ? h('div', {
      style: {
        padding: 12, marginBottom: 12, borderRadius: 'var(--gh-radius-input)',
        background: 'var(--gh-wash)',
      },
    },
    h('div', { style: { fontSize: 13, fontWeight: 600, marginBottom: 6 } },
      `填写 ${editing} 的 Cookie`),
    h('div', { className: 'ms-muted', style: { fontSize: 12, lineHeight: 1.7, marginBottom: 8 } },
      '在浏览器登录该平台后，打开开发者工具 → Application/应用 → Cookies，把整段 Cookie 粘到这里。只存在本机，不会上传。'),
    h(TextArea, {
      value,
      onChange: setValue,
      rows: 4,
      placeholder: 'key=value; key2=value2',
    }),
    h('div', { className: 'ms-row', style: { marginTop: 8 } },
      h(Button, { variant: 'primary', onClick: save, disabled: busy }, busy ? '保存中…' : '保存'),
      h(Button, { onClick: () => { setEditing(null); setValue('') } }, '取消'),
    ))
    : null,

  h('div', { style: { display: 'flex', flexDirection: 'column', gap: 2 } },
    platforms.map((platform) => h('div', {
      key: platform.id,
      style: {
        display: 'flex', alignItems: 'center', gap: 10,
        padding: '9px 4px', borderBottom: '1px solid var(--gh-line-soft)',
      },
    },
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: 8 } },
        h('span', { style: { fontSize: 13.5, fontWeight: 600 } }, platform.name),
        withCookie.has(platform.id) ? h(Pill, { tone: 'ok' }, '已登录') : null,
      ),
      h('div', { className: 'ms-muted', style: { fontSize: 11.5, marginTop: 2 } }, platform.kinds),
    ),
    withCookie.has(platform.id)
      ? h(Button, { small: true, disabled: busy, onClick: () => forget(platform.id) }, '清除')
      : h('div', { style: { display: 'flex', gap: 6 } },
        canScan.has(platform.id)
          ? h(Button, {
            small: true,
            variant: 'primary',
            disabled: Boolean(scanning) || busy,
            onClick: () => startScan(platform.id),
          }, '扫码登录')
          : null,
        h(Button, {
          small: true,
          disabled: busy,
          onClick: () => { setEditing(platform.id); setValue('') },
        }, '填 Cookie')),
    )),
  ),

  h('div', { className: 'ms-muted', style: { fontSize: 11.5, marginTop: 12, lineHeight: 1.7 } },
    `配置文件：${data.cookieDirectory ?? '(未知)'}`,
    h('br'),
    'Cookie 只写进这一个文件，权限 600。插件不会把它显示出来、也不会写进日志。'),
  )
}
