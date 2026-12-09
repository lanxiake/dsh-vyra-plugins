/**
 * The morning page: what to do now, and what is going stale.
 *
 * It reads the same rows every other page reads, so it cannot disagree with
 * them. Its one opinion is that an account which has not published in a week is
 * worth saying out loud — that is the failure this product exists to catch.
 *
 * The page is the studio's answer to "I opened the panel and I don't know what
 * to do", so it leads with a picture of the whole loop rather than a list: the
 * funnel shows where work is piling up, and the bottleneck is called out in
 * words underneath it.
 *
 * @module dsh-vyra-media-studio/client/pages/today
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get } from '../api.js'
import { Bar, Button, Card, Dot, Empty, Pill, Stat } from '../ui/kit.js'

/**
 * The loop's steps, in the order the work runs.
 *
 * Two more than before, because the loop gained two joins: 研究 sits between
 * 拆解 and 选题 (a question with findings is what makes a topic worth writing),
 * and 发布包 sits between 交稿 and 发布 (a package is the thing you actually
 * ship). The page would be lying about the shape of the work without them.
 */
const STEPS = [
  { id: 'discover', label: '发现', hint: '线索未拆', page: 'discover', glyph: '⌕' },
  { id: 'teardown', label: '拆解', hint: '五层未满', page: 'teardown', glyph: '❖' },
  { id: 'research', label: '研究', hint: '问题没答完', page: 'research', glyph: '◎' },
  { id: 'idea', label: '选题', hint: '待写', page: 'ideas', glyph: '✦' },
  { id: 'draft', label: '交稿', hint: '在写', page: 'drafts', glyph: '✎' },
  { id: 'package', label: '发布包', hint: '还没排期', page: 'packages', glyph: '▦' },
  { id: 'publish', label: '发布', hint: '待发', page: 'calendar', glyph: '▤' },
  { id: 'attribution', label: '归因', hint: '缺数据', page: 'review', glyph: '◔' },
]

/**
 * Which step to point at.
 *
 * The rule is: the earliest step holding work wins. A backlog at 拆解 is more
 * urgent than one at 归因, because the later steps cannot start without it — so
 * naming the furthest-behind step is more useful than naming the biggest one.
 *
 * @param {Record<string, number>} steps
 * @returns {{ step: object, count: number } | null}
 */
function bottleneckOf(steps) {
  for (const step of STEPS) {
    const count = steps?.[step.id] ?? 0
    if (count > 0) return { step, count }
  }
  return null
}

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
  if (loading || !summary) {
    return h('div', { className: 'ms-page' }, h(Card, null, h(Empty, null, '载入中…')))
  }

  const steps = summary.steps ?? {}
  const total = STEPS.reduce((sum, step) => sum + (steps[step.id] ?? 0), 0)
  const bottleneck = bottleneckOf(steps)

  const staleBanner = summary.stale
    ? h('div', {
      className: 'ms-card',
      style: {
        display: 'flex', alignItems: 'center', gap: 12, padding: '13px 16px',
        borderColor: 'color-mix(in srgb, var(--gh-warn) 40%, transparent)',
        background: 'color-mix(in srgb, var(--gh-warn) 7%, transparent)',
      },
    },
    h(Dot, { tone: 'warn' }),
    h('div', { style: { flex: 1, minWidth: 0 } },
      h('div', { style: { fontSize: 13, fontWeight: 600 } }, '有一条该发了'),
      h('div', { className: 'ms-muted' }, summary.staleDays === null
        ? '这号还一条都没发过。'
        : `已经 ${summary.staleDays} 天没发东西了。`),
    ),
    h(Button, { variant: 'primary', onClick: () => go('ideas') }, '去选题'),
    )
    : null

  // Six columns of 148px plus gaps is wider than the panel on a laptop, and a
  // grid inside a flex column stretches its parent instead of wrapping — so the
  // grid declares `min-width: 0` on itself and lets auto-fit do the wrapping.
  const funnel = h('div', {
    style: {
      display: 'grid',
      /* `auto-fit` with a pixel minimum is the trap here: when the panel is
         narrower than six minimums, the track list refuses to shrink and the
         grid stretches its parent instead. `min(100%, 136px)` inside `minmax`
         lets the minimum itself collapse, which is what makes the row wrap on a
         narrow panel instead of overflowing. */
      gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 136px), 1fr))',
      gap: 10,
      minWidth: 0,
      width: '100%',
      /* A grid item defaults to `min-width: auto`, so a long unbroken label
         inside a card can push its column wider than the track. */
      justifyItems: 'stretch',
    },
  }, STEPS.map((step, index) => {
    const count = steps[step.id] ?? 0
    const isBottleneck = bottleneck?.step.id === step.id
    const ratio = count / Math.max(1, total)
    return h('button', {
      key: step.id,
      type: 'button',
      onClick: () => go(step.page),
      title: `${step.label}：${count} 条未完成`,
      style: {
        // These cards sit on the page surface, so they take their colours from
        // the same role tokens the kit uses. Hard-coded light values here is how
        // the panel ended up with cream cards on a black page: a page-level
        // literal silently opts out of the theme.
        // `transparent` first, then the themed value: if the themed declaration
        // is ever invalid the button shows an outline instead of the browser's
        // white default — the failure mode that made these cards glow on dark.
        appearance: 'none',
        backgroundColor: 'transparent',
        backgroundImage: 'none',
        cursor: 'pointer',
        textAlign: 'left',
        font: 'inherit',
        color: 'var(--gh-ink)',
        border: '1px solid ' + (isBottleneck ? 'var(--gh-warn)' : 'var(--gh-line)'),
        background: isBottleneck
          ? 'color-mix(in srgb, var(--gh-warn) 14%, var(--gh-surface))'
          : 'var(--gh-surface)',
        borderRadius: 'var(--gh-radius-card)',
        padding: '20px 20px 18px',
        minWidth: 0,
        boxShadow: isBottleneck ? 'var(--gh-shadow-hover)' : 'var(--gh-shadow)',
        // Flat on purpose. A tilt here made the row look misaligned rather than
        // hand-placed; movement is reserved for hover, and it is a small float —
        // never a sideways slide, which reads as the layout twitching.
        transform: 'none',
        transition: 'transform 420ms cubic-bezier(.4,0,.2,1), box-shadow 420ms cubic-bezier(.4,0,.2,1)',
        display: 'flex',
        flexDirection: 'column',
        gap: 8,
      },
    },
    // The step ordinal is deliberately absent. It used to sit beside the label
    // and the count, so a step reading 1 item rendered as "发现11" and could be
    // read as eleven — and the ordinal told the user nothing the order of the
    // row does not already say.
    h('div', { className: 'ms-row', style: { gap: 6, minWidth: 0 } },
      h('span', { style: { color: 'var(--gh-ink-3)', fontSize: 13, flex: '0 0 auto' } }, step.glyph),
      h('span', { className: 'ms-truncate', style: { fontSize: 13, fontWeight: 600, color: 'var(--gh-ink-2)' } }, step.label),
    ),
    h('div', {
      style: {
        fontSize: 26, fontWeight: 680, lineHeight: 1.05, letterSpacing: '-.02em',
        fontVariantNumeric: 'tabular-nums',
        color: isBottleneck ? 'var(--gh-warn)' : (count === 0 ? 'var(--gh-ink-3)' : 'var(--gh-ink)'),
      },
    }, String(count)),
    h(Bar, { value: ratio, tone: isBottleneck ? 'warn' : count === 0 ? undefined : 'ok' }),
    h('div', { style: { fontSize: 11, color: 'var(--gh-ink-3)' } }, step.hint),
    )
  }))

  const writeCard = h(Card, { title: '今天该写' },
    summary.write
      ? h('div', { className: 'ms-stack' },
        h('div', {
          style: {
            borderLeft: '3px solid var(--gh-accent)',
            paddingLeft: 12,
          },
        },
        h('div', { style: { fontSize: 15, fontWeight: 620, marginBottom: 3 } },
          `#${summary.write.no} ${summary.write.title ?? ''}`.trim()),
        h('div', { className: 'ms-muted' }, summary.write.problem),
        ),
        h('div', null, h(Button, { variant: 'primary', onClick: () => go('ideas') }, '去选题池')),
      )
      : h(Empty, { icon: '✦' }, '选题池是空的。去「发现」记几条线索，或者去资产库翻个角度。'))

  const owedCard = h(Card, {
    title: '该去抄数',
    actions: summary.owedReadings.length > 0
      ? h(Pill, { tone: 'warn' }, `${summary.owedReadings.length} 条欠着`)
      : null,
  },
  summary.owedReadings.length === 0
    ? h(Empty, { icon: '◔' }, '数都齐了。')
    : h('div', { className: 'ms-stack' }, summary.owedReadings.map((row) => h('div', {
      key: row.id,
      className: 'ms-row',
      style: {
        padding: '9px 11px', borderRadius: 10,
        background: 'var(--gh-sky-soft)',
      },
    },
    h(Dot, { tone: 'warn' }),
    h('span', { className: 'ms-truncate', style: { flex: 1 } }, '有一条发布还缺 24 小时数据'),
    h(Button, { small: true, onClick: () => go('review') }, '去补'),
    ))))

  const factsBody = summary.facts.length === 0
    ? h(Empty, { icon: '◔' }, '还没有结论。这里的东西只能是你自己写的，或者归因之后你点了采纳。')
    : h('ul', { className: 'ms-timeline' }, summary.facts.map((fact) => h('li', { key: fact.id },
      h('span', {
        className: 'ms-tlmark',
        style: {
          background: 'color-mix(in srgb, var(--gh-accent) 12%, transparent)',
          color: 'var(--gh-accent)',
        },
      }, String(fact.times)),
      h('div', { className: 'ms-tlmain' },
        h('div', { style: { fontSize: 13, lineHeight: 1.5 } }, fact.text),
        h('div', { className: 'ms-muted', style: { marginTop: 3 } },
          `${fact.origin === 'attribution' ? '来自归因' : '手动添加'} · 成立 ${fact.times} 次`),
      ),
    )))

  return h('div', { className: 'ms-page' },
    staleBanner,
    h(Card, {
      title: '现在堵在哪',
      actions: bottleneck
        ? h(Pill, { tone: 'warn' }, `堵在「${bottleneck.step.label}」`)
        : h(Pill, { tone: 'ok' }, '没有积压'),
    },
    h('div', { className: 'ms-grid three', style: { marginBottom: 16 } },
      h(Stat, { label: '在制品', value: String(total), foot: '六步里还没走完的' }),
      h(Stat, {
        label: '最该动手的一步',
        value: bottleneck ? bottleneck.step.label : '—',
        foot: bottleneck ? `${bottleneck.count} 条卡在这儿` : '这一轮跑完了',
        tone: bottleneck ? 'warn' : undefined,
      }),
      h(Stat, {
        label: '今天要写',
        value: summary.write ? `#${summary.write.no}` : '—',
        foot: summary.write ? '选题池里优先级最高的那条' : '选题池是空的',
        tone: summary.write ? 'accent' : undefined,
      }),
    ),
    funnel,
    ),
    h('div', { className: 'ms-grid two', style: { marginTop: 18 } }, writeCard, owedCard),
    h(Card, {
      title: '归因教给我的',
      actions: summary.facts.length > 0
        ? h('span', { className: 'ms-muted' }, `${summary.facts.length} 条`)
        : null,
    }, factsBody),
  )
}
