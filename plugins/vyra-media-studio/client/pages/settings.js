/**
 * 设置页：关于你、研究怎么跑、运行状态。
 *
 * 所有字段都可以不填。填了的会交给 AI，研究和写作时按你的受众、风格和红线来。
 *
 * @module dsh-vyra-media-studio/client/pages/settings
 */

import { createElement as h, useEffect, useState } from 'react'

import { get, patch as patchApi } from '../api.js'
import { Button, Card, CardTitle, Empty, Field, Glyph, Segmented, TextArea, TextInput } from '../ui/kit.js'
import { firstError, splitLines } from '../ui/studio.js'

/** 可选的搜索源，值和后端 `SEARCHABLE` 一致。 */
const SOURCES = [
  { value: 'web', label: '全网' },
  { value: 'xiaohongshu', label: '小红书' },
  { value: 'bilibili', label: 'B 站' },
  { value: 'youtube', label: 'YouTube' },
  { value: 'twitter', label: 'X' },
  { value: 'reddit', label: 'Reddit' },
  { value: 'v2ex', label: 'V2EX' },
  { value: 'github', label: 'GitHub' },
]

const TERM_OPTIONS = [
  { value: '1', label: '1 个' },
  { value: '2', label: '2 个' },
  { value: '3', label: '3 个' },
]

const AUTO_OPTIONS = [
  { value: 'off', label: '先记下' },
  { value: 'on', label: '马上研究' },
]

/**
 * 设置对象转成表单值。
 * @param {object} settings
 */
function formOf(settings) {
  return {
    who: settings.profile.who,
    audience: settings.profile.audience,
    style: settings.profile.style,
    platforms: settings.profile.platforms.join('，'),
    redLines: settings.profile.redLines.join('\n'),
    autoDefault: settings.research.autoDefault,
    maxTerms: String(settings.research.maxTerms),
    sources: settings.research.sources,
  }
}

/**
 * 设置页。
 * @param {{ toast: Function }} props
 */
export function SettingsPage({ toast }) {
  const [form, setForm] = useState(null)
  const [status, setStatus] = useState(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let alive = true
    get('/settings').then((answer) => {
      if (!alive) return
      if (answer?.ok) setForm(formOf(answer.settings))
      else toast(firstError(answer, '设置没读出来，刷新一下再试'), true)
    })
    get('/settings/status').then((answer) => {
      if (alive && answer?.ok) setStatus(answer)
    })
    return () => { alive = false }
  }, [toast])

  if (!form) return h('div', { className: 'ms-page' }, h(Empty, null, '载入中…'))

  /** 生成某个字段的 onChange。 */
  const set = (key) => (value) => setForm({ ...form, [key]: value })

  /** 勾选或取消一个搜索源。 */
  const toggleSource = (value) => setForm({
    ...form,
    sources: form.sources.includes(value) ? form.sources.filter((source) => source !== value) : [...form.sources, value],
  })

  /** 保存全部设置。 */
  const save = async () => {
    setSaving(true)
    const answer = await patchApi('/settings', {
      profile: {
        who: form.who,
        audience: form.audience,
        style: form.style,
        platforms: form.platforms,
        redLines: splitLines(form.redLines),
      },
      research: { autoDefault: form.autoDefault, maxTerms: Number(form.maxTerms), sources: form.sources },
    })
    setSaving(false)
    if (!answer?.ok) {
      toast(firstError(answer, '设置没存上，再试一次'), true)
      return
    }
    setForm(formOf(answer.settings))
    toast('设置存好了，下次研究和写作就会用上')
  }

  return h('div', { className: 'ms-page' },
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'spark', size: 16 }), tone: 'lilac' }, '关于你（都可以不填）'),
      tone: 'lilac',
    },
      h('div', { className: 'ms-grid two', style: { gap: 12 } },
        h(Field, { label: '我是谁', hint: '比如：做了 5 年产品的独立开发者' }, h(TextInput, { value: form.who, onChange: set('who') })),
        h(Field, { label: '写给谁', hint: '比如：刚开始做副业的上班族' }, h(TextInput, { value: form.audience, onChange: set('audience') })),
        h(Field, { label: '风格偏好', hint: '比如：口语化，多举例，不说教' }, h(TextInput, { value: form.style, onChange: set('style') })),
        h(Field, { label: '常发平台', hint: '用逗号隔开' }, h(TextInput, { value: form.platforms, onChange: set('platforms') })),
        h(Field, { label: '红线', hint: '一行一条，AI 写作时会避开' }, h(TextArea, { value: form.redLines, onChange: set('redLines'), rows: 3 })),
      ),
    ),
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'search', size: 16 }), tone: 'mint' }, '研究怎么跑'),
      tone: 'mint',
    },
      h('div', { className: 'ms-stack', style: { gap: 14 } },
        h(Field, { label: '记灵感时默认', hint: '灵感页的「立即研究」开关会记住你上次的选择，这里只管第一次' },
          h(Segmented, {
            value: form.autoDefault ? 'on' : 'off',
            options: AUTO_OPTIONS,
            onChange: (value) => setForm({ ...form, autoDefault: value === 'on' }),
          })),
        h(Field, { label: '每次拆几个搜索词', hint: '越多越全，也越慢' },
          h(Segmented, { value: form.maxTerms, options: TERM_OPTIONS, onChange: set('maxTerms') })),
        h(Field, { label: '去哪里搜', hint: '平台搜索按平台自己的标签匹配，拿不准就只选全网' },
          h('div', { className: 'ms-chips' }, SOURCES.map((source) => h('button', {
            key: source.value,
            type: 'button',
            className: 'ms-chip',
            'aria-pressed': form.sources.includes(source.value),
            onClick: () => toggleSource(source.value),
          }, source.label)))),
      ),
    ),
    h('div', { className: 'ms-row', style: { margin: '12px 0' } },
      h(Button, { variant: 'primary', onClick: save, disabled: saving }, saving ? '保存中…' : '保存设置')),
    h(Card, {
      title: h(CardTitle, { icon: h(Glyph, { name: 'check', size: 16 }), tone: 'sky' }, '运行状态'),
    },
      status
        ? h('div', { className: 'ms-stack', style: { gap: 10 } },
          h(StatusLine, {
            ok: status.reach.installed,
            label: '联网搜索（Agent Reach）',
            detail: status.reach.installed
              ? `可以用${status.reach.channels?.length ? `，能搜：${status.reach.channels.join('、')}` : ''}`
              : status.reach.hint || '没检测到 Agent Reach，研究时会跳过联网搜索，只用你的旧作品和手动链接',
          }),
          h(StatusLine, {
            ok: status.desk.installed,
            label: '自媒体工作台',
            detail: status.desk.installed ? `可以用，工作台里有 ${status.desk.items} 条内容` : status.desk.reason,
          }),
          h(StatusLine, {
            ok: true,
            label: 'AI 模型',
            detail: '研究和写作用的是 DSH 当前的默认模型，要换就去 DSH 的模型设置里切',
          }),
        )
        : h('div', { className: 'ms-muted' }, '正在检查…')),
  )
}

/**
 * 运行状态的一张小卡：图标、名称和说明。
 * @param {{ ok: boolean, label: string, detail: string }} props
 */
function StatusLine({ ok, label, detail }) {
  return h('div', { className: `ms-statusline${ok ? '' : ' ms-tone-sand'}` },
    h('span', { className: `ms-mini-icon ms-ic-${ok ? 'mint' : 'sand'}`, 'aria-hidden': 'true' },
      h(Glyph, { name: ok ? 'check' : 'ban', size: 16 })),
    h('div', { style: { minWidth: 0 } },
      h('div', { style: { fontWeight: 600 } }, label),
      h('div', { className: 'ms-muted' }, detail)),
  )
}
