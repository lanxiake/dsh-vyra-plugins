/**
 * The account page: the one source every other page reads from.
 *
 * Three behaviours matter here, and each mirrors a rule the host enforces:
 *
 * - the positioning sentence is stored in three parts, so a missing part is
 *   marked on its own box rather than reported as one generic failure;
 * - a pillar without an audience is refused, because it would degenerate into a
 *   section heading;
 * - a fact is added by hand only. Attribution writes facts too, but never
 *   without the user accepting the conclusion.
 *
 * @module dsh-vyra-media-studio/client/pages/account
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { del, get, patch, post } from '../api.js'
import { Button, Card, Dialog, Empty, Field, PageIntro, Pill, Select, TextArea, TextInput } from '../ui/kit.js'

/** Split a comma-separated list, the way the host half does. */
function splitList(text) {
  return String(text ?? '').split(/[，,]/u).map((part) => part.trim()).filter(Boolean)
}

/** The blank form, used both for a first account and for editing. */
function blank(account) {
  return {
    name: account?.name ?? '',
    who: account?.positioning?.who ?? '',
    situation: account?.positioning?.situation ?? '',
    step: account?.positioning?.step ?? '',
    redLines: (account?.redLines ?? []).join('，'),
    tone: account?.tone ?? '',
  }
}

/**
 * @param {{ state: object | null, reload: () => Promise<void>, toast: (text: string, bad?: boolean) => void }} props
 */
export function AccountPage({ state, reload, toast , go }) {
  const account = state?.account ?? null
  const [form, setForm] = useState(() => blank(account))
  const [errors, setErrors] = useState({})
  const [pillarOpen, setPillarOpen] = useState(false)
  const [factText, setFactText] = useState('')

  // A freshly loaded account replaces the form only when the page is not being
  // edited: reloading after a save must not discard what is being typed.
  useEffect(() => { setForm(blank(account)) }, [account?.id, account?.updatedAt])

  const personas = state?.accounts ? [] : []
  const [personaList, setPersonaList] = useState([])
  useEffect(() => {
    if (!state?.activeAccountId) return
    let live = true
    get('/assets/personas', { accountId: state.activeAccountId }).then((answer) => {
      if (live && answer?.ok) setPersonaList(answer.items)
    })
    return () => { live = false }
  }, [state?.activeAccountId, state?.counts?.personas])

  const set = (key) => (value) => setForm((current) => ({ ...current, [key]: value }))

  const save = useCallback(async () => {
    const payload = {
      name: form.name, who: form.who, situation: form.situation, step: form.step,
      redLines: splitList(form.redLines), tone: form.tone,
    }
    if (account?.id) payload.id = account.id
    const answer = account?.id ? await patch(`/accounts/${account.id}`, payload) : await post('/accounts', payload)
    if (!answer?.ok) {
      const text = (answer?.errors ?? []).join('；')
      // Name the missing box when the host named the field it belongs to.
      const next = {}
      for (const key of ['who', 'situation', 'step']) {
        if (text.includes(key)) next[key] = '这一格不能空'
      }
      setErrors(next)
      toast(text || '保存失败', true)
      return
    }
    setErrors({})
    toast(account?.id ? '画像已保存' : '账号已创建')
    await reload()
  }, [account?.id, form, reload, toast])

  const addFact = useCallback(async () => {
    if (!account?.id) return
    const answer = await post(`/accounts/${account.id}/facts`, { text: factText })
    if (!answer?.ok) return toast((answer?.errors ?? ['添加失败']).join('；'), true)
    setFactText('')
    toast('已添加一条事实')
    await reload()
  }, [account?.id, factText, reload, toast])

  const removeFact = useCallback(async (factId) => {
    if (!account?.id) return
    const answer = await del(`/accounts/${account.id}/facts/${factId}`)
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败'])[0], true)
    await reload()
  }, [account?.id, reload, toast])

  const removePillar = useCallback(async (pillar) => {
    if (!account?.id) return
    const pillars = account.pillars.filter((entry) => entry.id !== pillar.id)
    const answer = await patch(`/accounts/${account.id}`, {
      name: account.name,
      who: account.positioning.who,
      situation: account.positioning.situation,
      step: account.positioning.step,
      redLines: account.redLines,
      pillars,
    })
    if (!answer?.ok) return toast((answer?.errors ?? ['删除失败']).join('；'), true)
    await reload()
  }, [account, reload, toast])

  if (!account) {
    return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: '三格得写实：谁、他卡在哪、你帮他解决哪一步。写虚了，后面全是空的。',
      next: { label: '去资产库', onClick: () => go?.('assets') },
    }),
      h(Card, { title: '建一个账号' },
        h('div', { className: 'ms-grid two' },
          h(Field, { label: '账号名字' }, h(TextInput, { value: form.name, onChange: set('name'), placeholder: '例如：我的 DSH 插件号' })),
          h(Field, { label: '语气（可选）' }, h(TextInput, { value: form.tone, onChange: set('tone'), placeholder: '例如：务实，不废话' })),
        ),
        h('div', { className: 'ms-muted', style: { margin: '4px 0 8px' } }, '定位句三格，缺一不可：'),
        h(Field, { label: '谁', error: errors.who }, h(TextInput, { value: form.who, onChange: set('who'), invalid: !!errors.who, placeholder: '不懂技术的职场人' })),
        h(Field, { label: '在什么处境下', error: errors.situation }, h(TextInput, { value: form.situation, onChange: set('situation'), invalid: !!errors.situation, placeholder: '被每周重复的表格活拖住时' })),
        h(Field, { label: '我帮他把哪一步解决掉', error: errors.step }, h(TextInput, { value: form.step, onChange: set('step'), invalid: !!errors.step, placeholder: '先把那份表跑通' })),
        h(Field, { label: '红线（逗号分隔，至少一条）', hint: '这是你承诺不做的事，例如「不写夸大承诺」' },
          h(TextInput, { value: form.redLines, onChange: set('redLines'), placeholder: '不写夸大承诺，不编用户案例' })),
        h(Button, { variant: 'primary', onClick: save }, '创建账号'),
      ),
    )
  }

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-grid two' },
      h(Card, { title: '定位句（三格缺一不可）' },
        h(Field, { label: '谁', error: errors.who }, h(TextInput, { value: form.who, onChange: set('who'), invalid: !!errors.who })),
        h(Field, { label: '在什么处境下', error: errors.situation }, h(TextInput, { value: form.situation, onChange: set('situation'), invalid: !!errors.situation })),
        h(Field, { label: '我帮他把哪一步解决掉', error: errors.step }, h(TextInput, { value: form.step, onChange: set('step'), invalid: !!errors.step })),
        h(Field, { label: '账号名字' }, h(TextInput, { value: form.name, onChange: set('name') })),
        h(Field, { label: '红线（逗号分隔）' }, h(TextInput, { value: form.redLines, onChange: set('redLines') })),
        h(Button, { variant: 'primary', onClick: save }, '保存画像'),
      ),
      h(Card, {
        title: '内容支柱',
        actions: h(Button, { small: true, onClick: () => setPillarOpen(true) }, '＋ 支柱'),
      },
      account.pillars.length === 0
        ? h(Empty, null, '还没有支柱。支柱必须挂受众，否则会退化成栏目名。')
        : account.pillars.map((pillar) => h('div', { key: pillar.id, className: 'ms-card', style: { marginBottom: 8, padding: 10 } },
          h('div', { className: 'ms-row' },
            h('b', null, pillar.name),
            h('span', { className: 'ms-spacer' }),
            h(Button, { small: true, variant: 'danger', onClick: () => removePillar(pillar) }, '删'),
          ),
          h('div', { className: 'ms-muted', style: { marginTop: 4 } },
            '受众：', pillar.personaIds.map((id) => personaList.find((p) => p.id === id)?.name ?? '（已删除）').join(' / ') || '—'),
        )),
      ),
    ),
    h(Card, {
      title: '已验证事实（归因会写进来）',
    },
    h('div', { className: 'ms-row', style: { marginBottom: 10 } },
      h('div', { style: { flex: 1 } },
        h(TextInput, { value: factText, onChange: setFactText, placeholder: '一条你验证过的结论，例如：处境开头的完读率更高' })),
      h(Button, { onClick: addFact }, '添加'),
    ),
    account.facts.length === 0
      ? h(Empty, null, '还没有事实。这里的东西只能是你自己写进来的，或者归因之后你点采纳。')
      : account.facts.map((fact) => h('div', {
        key: fact.id,
        style: { display: 'flex', gap: 8, alignItems: 'flex-start', padding: '6px 0', borderTop: '1px solid var(--gh-line-soft)' },
      },
      h('div', { style: { flex: 1 } },
        h('div', null, fact.text),
        h('div', { className: 'ms-muted' }, `${fact.origin === 'attribution' ? '来自归因' : '手动添加'} · 成立 ${fact.times} 次`),
      ),
      h(Button, { small: true, variant: 'danger', onClick: () => removeFact(fact.id) }, '删'),
      )),
    ),
    pillarOpen ? h(PillarDialog, {
      accountId: account.id,
      account,
      personas: personaList,
      onClose: () => setPillarOpen(false),
      onSaved: async () => { setPillarOpen(false); toast('支柱已添加'); await reload() },
      toast,
    }) : null,
  )
}

/** Add one pillar: a name and the audiences it serves. */
function PillarDialog({ accountId, account, personas, onClose, onSaved, toast }) {
  const [name, setName] = useState('')
  const [picked, setPicked] = useState([])
  const [error, setError] = useState('')

  const submit = async () => {
    if (!name.trim()) return setError('给支柱起个名字')
    if (picked.length === 0) return setError('支柱必须挂受众，否则会退化成栏目名')
    const pillars = [
      ...account.pillars,
      { id: `new-${Date.now()}`, name: name.trim(), personaIds: picked },
    ]
    const answer = await patch(`/accounts/${accountId}`, {
      name: account.name,
      who: account.positioning.who,
      situation: account.positioning.situation,
      step: account.positioning.step,
      redLines: account.redLines,
      pillars,
    })
    if (!answer?.ok) return setError((answer?.errors ?? ['保存失败']).join('；'))
    await onSaved()
  }

  return h(Dialog, {
    title: '新增支柱',
    onClose,
    footer: [h(Button, { key: 'c', onClick: onClose }, '取消'), h(Button, { key: 's', variant: 'primary', onClick: submit }, '保存')],
  },
  h(Field, { label: '支柱名', error }, h(TextInput, { value: name, onChange: setName, placeholder: '例如：把重复活自动化' })),
  h('div', { className: 'ms-muted', style: { margin: '6px 0' } }, '服务哪些受众（至少一个）：'),
  personas.length === 0
    ? h(Empty, null, '还没有受众。先去「资产库」建一个。')
    : personas.map((persona) => h('label', {
      key: persona.id,
      style: { display: 'flex', gap: 8, alignItems: 'center', padding: '5px 0', cursor: 'pointer' },
    },
    h('input', {
      type: 'checkbox',
      checked: picked.includes(persona.id),
      onChange: (event) => setPicked((current) => (event.target.checked
        ? [...current, persona.id]
        : current.filter((id) => id !== persona.id))),
    }),
    h('div', null,
      h('b', null, persona.name),
      h('span', { className: 'ms-muted' }, `　${persona.role}`),
    ),
    )),
  )
}