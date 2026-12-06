/**
 * The morning page: what to do now, and what is going stale.
 *
 * It reads the same rows every other page reads, so it cannot disagree with
 * them. Its one opinion is that an account which has not published in a week is
 * worth saying out loud — that is the failure this product exists to catch.
 *
 * @module dsh-vyra-media-studio/client/pages/today
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get } from '../api.js'
import { Button, Card, Empty, Pill } from '../ui/kit.js'

/** The six steps, in the order the workflow runs. */
const STEPS = [
  { id: 'discover', label: '发现', hint: '线索未拆', page: 'discover' },
  { id: 'teardown', label: '拆解', hint: '五层未满', page: 'teardown' },
  { id: 'idea', label: '选题', hint: '待写', page: 'ideas' },
  { id: 'draft', label: '交稿', hint: '在写', page: 'drafts' },
  { id: 'publish', label: '发布', hint: '待发', page: 'calendar' },
  { id: 'attribution', label: '归因', hint: '缺数据', page: 'review' },
]

/**
 * @param {{ state: object | null, reload: Function, toast: Function, go: Function }} props
 */
export function TodayPage({ state, reload, toast, go }) {
  const accountId = state?.activeAccountId ?? null
  const [summary, setSummary] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const answer = await get('/today', { accountId })
    if (answer?.ok) setSummary(answer)
    else if (answer?.errors) toast(answer.errors[0], true)
    setLoading(false)
  }, [accountId, toast])

  useEffect(() => { load() }, [load])

  if (!accountId) return null
  if (loading || !summary) return h('div', { className: 'ms-page' }, h(Card, null, h(Empty, null, '载入中…')))

  return h('div', { className: 'ms-page' },
    summary.stale
      ? h(Card, null,
        h('div', { className: 'ms-row' },
          h(Pill, { tone: 'warn' }, '该动手了'),
          h('span', null, summary.staleDays === null
            ? '这个账号还一条都没发过。'
            : `已经 ${summary.staleDays} 天没发内容了。`),
        ))
      : null,

    h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(6, minmax(0, 1fr))', gap: 8 } },
      STEPS.map((step) => h('div', {
        key: step.id,
        onClick: () => go(step.page),
        style: {
          border: '1px solid var(--dsw-alias-border-subtle, #e6e6ec)',
          borderRadius: 10,
          padding: 10,
          cursor: 'pointer',
          background: summary.steps[step.id] > 0 ? 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.07))' : 'transparent',
        },
      },
      h('div', { style: { fontSize: 11, opacity: 0.6 } }, step.label),
      h('div', { style: { fontSize: 22, fontWeight: 650 } }, String(summary.steps[step.id] ?? 0)),
      h('div', { className: 'ms-muted', style: { fontSize: 11 } }, step.hint),
      ))),

    h('div', { className: 'ms-grid two' },
      h(Card, { title: '今天该写' },
        summary.write
          ? h('div', null,
            h('div', { style: { fontSize: 20, fontWeight: 650 } }, `#${summary.write.no}`),
            h('div', { className: 'ms-muted', style: { margin: '4px 0 8px' } }, summary.write.problem),
            h(Button, { small: true, onClick: () => go('ideas') }, '去选题池'),
          )
          : h(Empty, null, '没有待写选题。去发现或取材。')),
      h(Card, { title: '该去抄数' },
        summary.owedReadings.length === 0
          ? h(Empty, null, '数据都齐了。')
          : h('div', { className: 'ms-stack' }, summary.owedReadings.map((row) => h('div', {
            key: row.id,
            className: 'ms-row',
          },
          h('span', { style: { flex: 1 } }, '有一条发布还缺 24 小时数据'),
          h(Button, { small: true, onClick: () => go('review') }, '去补'),
          )))),
    ),

    h(Card, { title: '归因教给我的' },
      summary.facts.length === 0
        ? h(Empty, null, '还没有归因结论。系统不会自己往画像里塞事实。')
        : h('div', { className: 'ms-stack' }, summary.facts.map((fact) => h('div', {
          key: fact.id,
          style: { borderLeft: '2px solid var(--dsw-alias-accent-primary, #0a84ff)', paddingLeft: 10 },
        },
        h('div', null, fact.text),
        h('div', { className: 'ms-muted', style: { fontSize: 11 } }, `${fact.origin === 'attribution' ? '来自归因' : '手动添加'} · 成立 ${fact.times} 次`),
        )))),
  )
}