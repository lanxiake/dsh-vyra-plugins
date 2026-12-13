/**
 * 发布包: the queue between finished and shipped.
 *
 * A package is one draft dressed for one platform. The page exists because the
 * last step of the loop used to be a form you filled in after the fact; here it
 * is a queue you work down.
 *
 * Three rules this page enforces by construction:
 *
 * - **Ready is earned.** A package whose checks fail shows as a draft with the
 *   reasons attached, so the queue can never hold something the platform will
 *   bounce.
 * - **Nothing auto-publishes.** There is no login anywhere in this plugin. The
 *   button copies the text out and the human pastes it; that is a deliberate
 *   boundary, not a missing feature.
 * - **Late beats unscheduled.** A queue sorted by date alone buries the overdue
 *   one under next week's, which is the opposite of useful.
 *
 * @module dsh-vyra-media-studio/client/pages/packages
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import {
  Button, Card, Dialog, Empty, Field, PageIntro, Pill, TextArea, TextInput,
} from '../ui/kit.js'

/** The platforms this page knows how to label. */
const PLATFORMS = ['小红书', '抖音', 'B站', '知乎', '公众号', '微博']

/**
 * @param {{ state: object | null, reload: Function, toast: Function, go: Function }} props
 */
export function PackagesPage({ state, reload, toast, go }) {
  const accountId = state?.activeAccountId ?? null
  const [queue, setQueue] = useState({ items: [], today: '' })
  const [drafts, setDrafts] = useState([])
  const [loading, setLoading] = useState(true)
  const [building, setBuilding] = useState(null)
  const [editing, setEditing] = useState(null)
  const [registering, setRegistering] = useState(null)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const [due, list] = await Promise.all([
      get('/packages/queue', { accountId }),
      get('/drafts', { accountId }),
    ])
    if (due?.ok) setQueue({ items: due.items ?? [], today: due.today ?? '' })
    if (list?.ok) setDrafts(list.items ?? [])
    setLoading(false)
  }, [accountId])

  useEffect(() => { load() }, [load])

  const build = useCallback(async (draftId, platform) => {
    const answer = await post('/packages', { draftId, platform })
    if (!answer?.ok) return toast((answer?.errors ?? ['没建成'])[0], true)
    toast(answer.item?.status === 'ready' ? '建好了，可以发' : '建好了，但还有几处要改')
    setBuilding(null)
    await load()
    await reload()
  }, [load, reload, toast])

  const save = useCallback(async (id, patchBody) => {
    const answer = await patch(`/packages/${id}`, patchBody)
    if (!answer?.ok) return toast((answer?.errors ?? ['没存上'])[0], true)
    await load()
    await reload()
  }, [load, reload, toast])

  const remove = useCallback(async (id) => {
    const answer = await del(`/packages/${id}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删不掉'])[0], true)
    await load()
    await reload()
  }, [load, reload, toast])

  /**
   * Copy the package out, then登记 it as published.
   *
   * The clipboard write comes first and is allowed to fail without losing the
   * record: a browser refusing the clipboard is a copy problem, not a reason to
   * throw away the fact that this piece went out. Registration then asks for the
   * URL, because 复盘 cannot open a piece it cannot find.
   */
  const copyOut = useCallback(async (pkg) => {
    const answer = await get(`/packages/${pkg.id}/copy`)
    if (!answer?.ok) return toast((answer?.errors ?? ['读不出内容'])[0], true)
    try {
      await navigator.clipboard.writeText(answer.text)
      toast('已复制，去平台粘上就能发')
    } catch {
      toast('复制没成功，浏览器不让写剪贴板。可以打开「改」手动复制正文', true)
    }
    setRegistering(pkg)
  }, [toast])

  const register = useCallback(async (pkg, url) => {
    const answer = await post(`/packages/${pkg.id}/publish`, { url })
    if (!answer?.ok) return toast((answer?.errors ?? ['登记不了'])[0], true)
    toast('登记好了，记得回头去「复盘」补数据')
    setRegistering(null)
    await load()
    await reload()
  }, [load, reload, toast])

  if (!accountId) return null

  const ready = queue.items.filter((item) => item.status === 'ready' && !item.blocked)
  const blocked = queue.items.filter((item) => item.blocked)

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '写完了的东西排在这儿，到日子复制出去发。这里不会替你发，发出去之后把链接和数补回来。',
      next: { label: '去复盘', onClick: () => go?.('review') },
    }),

    h('div', { className: 'ms-row', style: { marginBottom: 10 } },
      h(Button, { variant: 'primary', onClick: () => setBuilding({ platform: '小红书' }) }, '＋ 打一个发布包'),
      h('span', { className: 'ms-spacer' }),
      h(Pill, { tone: ready.length > 0 ? 'ok' : 'warn' }, `可以发 ${ready.length}`),
      blocked.length > 0 ? h(Pill, { tone: 'bad' }, `卡住 ${blocked.length}`) : null,
    ),

    loading
      ? h(Card, null, h(Empty, null, '载入中…'))
      : queue.items.length === 0
        ? h(Card, null, h(Empty, { icon: '▦' }, '还没有发布包。工单写到「待发」之后，来这里打一个。'))
        : h('div', { className: 'ms-stack' }, queue.items.map((pkg) => h(Card, {
          key: pkg.id,
          className: pkg.late ? 'ms-sand' : undefined,
          title: pkg.title || '（还没标题）',
          actions: h('div', { className: 'ms-row', style: { gap: 8 } },
            h(Pill, null, pkg.platform),
            pkg.late ? h(Pill, { tone: 'bad' }, '过期了') : null,
            pkg.status === 'published' ? h(Pill, { tone: 'ok' }, '已发') : null,
            pkg.blocked ? h(Pill, { tone: 'bad' }, '还发不了') : null,
          ),
        },
        h('div', { className: 'ms-muted', style: { marginBottom: 10, fontSize: 13 } },
          pkg.scheduledAt ? `排期 ${pkg.scheduledAt.slice(0, 10)}` : '还没排期'),

        // The failing checks are the actionable part; passing ones are noise.
        pkg.checks.filter((check) => !check.ok).length > 0
          ? h('div', { className: 'ms-stack', style: { gap: 6, marginBottom: 10 } },
            pkg.checks.filter((check) => !check.ok).map((check) => h('div', {
              key: check.name,
              className: 'ms-guide-rule',
            },
            h('span', { className: 'ms-guide-bullet', 'aria-hidden': 'true' }, '•'),
            h('span', null, h('b', null, check.name), check.detail ? ` ${check.detail}` : ''),
            )))
          : null,

        h('details', { style: { marginBottom: 10 } },
          h('summary', { style: { cursor: 'pointer', fontSize: 13, color: 'var(--gh-ink-2)' } }, '看正文'),
          h('div', { style: { whiteSpace: 'pre-wrap', lineHeight: 1.9, marginTop: 8 } }, pkg.body || '（正文还是空的）'),
        ),

        h('div', { className: 'ms-row', style: { gap: 8, flexWrap: 'wrap' } },
          h(Button, {
            variant: 'primary',
            onClick: () => copyOut(pkg),
            disabled: pkg.status === 'published' || pkg.blocked,
            title: pkg.blocked ? '还有检查没过，先改' : undefined,
          }, pkg.status === 'published' ? '已发' : '复制并登记已发'),
          // A blocked package that only says why is a dead end. The fix lives on
          // the draft that produced it, so the way back there is a button that
          // opens that draft, not a button that opens the board it sits on.
          pkg.blocked
            ? h(Button, { onClick: () => go?.('drafts', pkg.draftId) }, '回去改工单')
            : null,
          h(Button, { onClick: () => setEditing(pkg) }, '改'),
          h(Button, { variant: 'danger', small: true, onClick: () => remove(pkg.id) }, '删'),
        ),
        ))),

    building ? h(BuildDialog, {
      drafts,
      platform: building.platform,
      onClose: () => setBuilding(null),
      onBuild: build,
    }) : null,
    editing ? h(EditDialog, {
      pkg: editing,
      onClose: () => setEditing(null),
      onSave: async (body) => { await save(editing.id, body); setEditing(null) },
    }) : null,
    registering ? h(RegisterDialog, {
      pkg: registering,
      onClose: () => setRegistering(null),
      onRegister: (url) => register(registering, url),
    }) : null,
  )
}

/**
 * Ask for the published URL.
 *
 * A separate component so the field's state does not reset every time the queue
 * re-renders underneath it.
 */
function RegisterDialog({ pkg, onClose, onRegister }) {
  const [url, setUrl] = useState(pkg.url ?? '')
  return h(Dialog, {
    title: '登记已发',
    subtitle: '贴上发布后的链接，以后「复盘」要按它去查数据。还没发的话先关掉，别急着登记。',
    onClose,
    footer: h('div', { className: 'ms-row' },
      h(Button, { variant: 'ghost', onClick: onClose }, '还没发'),
      h(Button, { variant: 'primary', onClick: () => onRegister(url) }, '登记'),
    ),
  },
  h(Field, { label: '发布后的链接（可空）', hint: '空着也能登记，但复盘时找不到这条，得手动补。' },
    h(TextInput, { value: url, onChange: setUrl, placeholder: 'https://www.xiaohongshu.com/explore/…' })),
  )
}

/** Pick a draft and a platform; the rest is filled in from what already exists. */
function BuildDialog({ drafts, platform: initial, onClose, onBuild }) {
  const [draftId, setDraftId] = useState(drafts[0]?.id ?? '')
  const [platform, setPlatform] = useState(initial ?? '小红书')

  return h(Dialog, {
    title: '打一个发布包',
    subtitle: '标题和正文从工单里取，标签从选题的受众来。建好之后还能逐字改。',
    onClose,
    footer: h('div', { className: 'ms-row' },
      h(Button, { variant: 'ghost', onClick: onClose }, '取消'),
      h(Button, {
        variant: 'primary',
        disabled: !draftId,
        onClick: () => onBuild(draftId, platform),
      }, '生成'),
    ),
  },
  h(Field, { label: '哪张工单' },
    drafts.length === 0
      ? h(Empty, null, '还没有工单。先去「工单」那张单子上建一个。')
      : h('div', { className: 'ms-stack', style: { gap: 6 } }, drafts.map((draft) => h(Button, {
        key: draft.id,
        small: true,
        variant: draftId === draft.id ? 'primary' : undefined,
        onClick: () => setDraftId(draft.id),
      }, `${draft.title || '(没标题)'} · ${draft.status}`)))),
  h(Field, { label: '发到哪' },
    h('div', { className: 'ms-row' }, PLATFORMS.map((name) => h(Button, {
      key: name,
      small: true,
      variant: platform === name ? 'primary' : undefined,
      onClick: () => setPlatform(name),
    }, name)))),
  )
}

/** Edit the copy and the schedule. Both are per-platform, which is why they live here. */
function EditDialog({ pkg, onClose, onSave }) {
  const [title, setTitle] = useState(pkg.title ?? '')
  const [body, setBody] = useState(pkg.body ?? '')
  const [tags, setTags] = useState((pkg.tags ?? []).join('，'))
  const [scheduledAt, setScheduledAt] = useState((pkg.scheduledAt ?? '').slice(0, 10))

  return h(Dialog, {
    title: '改这个发布包',
    subtitle: '排期填了之后，它会出现在队列的上头，过期的排在更前面。',
    onClose,
    wide: true,
    footer: h('div', { className: 'ms-row' },
      h(Button, { variant: 'ghost', onClick: onClose }, '取消'),
      h(Button, {
        variant: 'primary',
        onClick: () => onSave({ title, body, tags, scheduledAt: scheduledAt ? `${scheduledAt}T00:00:00.000Z` : '' }),
      }, '保存'),
    ),
  },
  h(Field, { label: '标题' },
    h(TextInput, { value: title, onChange: setTitle })),
  h(Field, { label: '正文' },
    h(TextArea, { value: body, onChange: setBody, rows: 10 })),
  h(Field, { label: '标签', hint: '用逗号隔开，不用打 #。' },
    h(TextInput, { value: tags, onChange: setTags })),
  h(Field, { label: '哪天发' },
    h(TextInput, { value: scheduledAt, onChange: setScheduledAt, placeholder: '2026-12-10' })),
  )
}
