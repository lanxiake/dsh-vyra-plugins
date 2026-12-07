/**
 * The week: what goes out on which day, and what is still waiting for one.
 *
 * A schedule is a promise to yourself, so the page makes the empty days as
 * visible as the filled ones — a week with one slot used and six blanks says
 * more than a list of one item.
 *
 * @module dsh-vyra-media-studio/client/pages/calendar
 */

import { createElement as h, useCallback, useEffect, useState } from 'react'

import { get, post } from '../api.js'
import { Button, Card, Empty, PageIntro, Pill, Segmented } from '../ui/kit.js'

const DAY_NAMES = ['一', '二', '三', '四', '五', '六', '日']

/** The Monday of the week containing `date`, as `YYYY-MM-DD`. */
export function mondayOf(date) {
  const value = new Date(date)
  const weekday = (value.getDay() + 6) % 7
  value.setDate(value.getDate() - weekday)
  return key(value)
}

/** A local-time `YYYY-MM-DD`, which is what a schedule means. */
export function key(date) {
  const value = new Date(date)
  return `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, '0')}-${String(value.getDate()).padStart(2, '0')}`
}

/** Add days to a `YYYY-MM-DD` key. */
export function shiftDay(day, delta) {
  const value = new Date(`${day}T00:00:00`)
  value.setDate(value.getDate() + delta)
  return key(value)
}

/**
 * How many blank cells to leave before the first day, so 周一 always sits under
 * 周一. Monday-first, matching `mondayOf`.
 * @param {string} day - `YYYY-MM-DD`
 */
export function weekdayOf(day) {
  const value = new Date(`${day}T00:00:00`)
  return (value.getDay() + 6) % 7
}

/**
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenReview: Function }} props
 */
export function CalendarPage({ state, reload, toast, onOpenReview }) {
  const accountId = state?.activeAccountId ?? null
  // A month, not a week: a week tells you what is next, a month tells you your
  // cadence, and cadence is the thing that actually decays.
  const [span, setSpan] = useState(30)
  const [startDay, setStartDay] = useState(() => shiftDay(mondayOf(new Date()), 0))
  const [window, setWindow] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const answer = await get('/publishes/week', { accountId, startDay, days: span })
    if (answer?.ok) setWindow(answer)
    else if (answer?.errors) toast(answer.errors[0], true)
    setLoading(false)
  }, [accountId, startDay, span, toast])

  useEffect(() => { load() }, [load])

  const schedule = useCallback(async (draftId, day) => {
    const answer = await post('/publishes/schedule', { accountId, draftId, day })
    if (!answer?.ok) return toast((answer?.errors ?? ['排期失败'])[0], true)
    toast(`已排到 ${day}`)
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  if (!accountId) return null

  const today = key(new Date())
  const step = span
  const published = window
    ? window.days.reduce((sum, day) => sum + (window.byDay[day] ?? []).filter((row) => row.publishedAt).length, 0)
    : 0
  const scheduled = window
    ? window.days.reduce((sum, day) => sum + (window.byDay[day] ?? []).length, 0)
    : 0

  return h('div', { className: 'ms-page' },
    h(PageIntro, {
      purpose: span === 30
        ? '一个月的排期一眼看完：哪几天空着、哪几天挤在一起，节奏问题会自己显出来。点任意一条可以进复盘。'
        : '一周的近距离视图，用来微调接下来几天。',
      next: { label: '回今日', onClick: () => go?.('today') },
    }),

    h(Card, {
      title: `${startDay} 起 ${span} 天`,
      actions: h('div', { className: 'ms-row', style: { gap: 8 } },
        h(Segmented, {
          value: String(span),
          options: [
            { value: '7', label: '一周' },
            { value: '30', label: '一个月' },
          ],
          onChange: (next) => setSpan(Number(next)),
        }),
      ),
    },
    h('div', { className: 'ms-row', style: { marginBottom: 16, gap: 8 } },
      h(Button, { small: true, onClick: () => setStartDay(shiftDay(startDay, -step)) }, '← 往前'),
      h(Button, { small: true, onClick: () => setStartDay(mondayOf(new Date())) }, '回到本周'),
      h(Button, { small: true, onClick: () => setStartDay(shiftDay(startDay, step)) }, '往后 →'),
      h('span', { className: 'ms-spacer' }),
      h(Pill, null, `已发 ${published}`),
      h(Pill, null, `已排 ${scheduled}`),
      window && window.ready.length > 0
        ? h(Pill, { tone: 'warn' }, `待排 ${window.ready.length}`)
        : null,
    ),

    loading || !window
      ? h(Empty, null, '载入中…')
      : h('div', {
        // A real calendar: seven weekday columns, with the first row padded by
        // the blank days before the start date, so 周一 is always under 周一.
        style: {
          display: 'grid',
          gridTemplateColumns: 'repeat(7, minmax(0, 1fr))',
          gap: 8,
          minWidth: 0,
        },
      },
      DAY_NAMES.map((name) => h('div', {
        key: `head-${name}`,
        className: 'ms-muted',
        style: {
          fontFamily: 'var(--gh-font)', fontSize: 18, letterSpacing: '.1em',
          color: 'var(--gh-ink-3)', textAlign: 'center', paddingBottom: 4,
        },
      }, name)),
      Array.from({ length: weekdayOf(startDay) }, (_, index) => h('div', { key: `pad-${index}` })),
      window.days.map((day) => {
        const rows = window.byDay[day] ?? []
        const isToday = day === today
        const isPast = day < today
        return h('div', {
          key: day,
          style: {
            minHeight: 92,
            minWidth: 0,
            padding: '6px 7px',
            borderRadius: 'var(--gh-radius-input)',
            // Leftovers from an earlier design language (`--ms-*`) resolved to
            // nothing, so "today" had no highlight at all. Everything here now
            // speaks the current role layer.
            border: isToday ? '2px solid var(--gh-bad)' : '1px solid var(--gh-line)',
            background: isToday
              ? 'color-mix(in srgb, var(--gh-bad) 12%, var(--gh-surface))'
              : (isPast ? 'var(--gh-brown-06)' : 'var(--gh-surface)'),
          },
        },
        h('div', {
          style: {
            display: 'flex', justifyContent: 'space-between', alignItems: 'baseline',
            marginBottom: 4, minWidth: 0,
          },
        },
        h('span', {
          style: {
            fontFamily: 'var(--gh-font)', fontSize: 18, lineHeight: 1.2,
            color: isToday ? 'var(--gh-bad)' : 'inherit',
            fontWeight: isToday ? 700 : 400,
          },
        }, day.slice(8)),
        rows.length > 0
          ? h('span', { className: 'ms-muted', style: { fontSize: 12 } }, String(rows.length))
          : null,
        ),
        rows.length === 0
          ? null
          : rows.map((row) => h('div', {
            key: row.id,
            onClick: () => onOpenReview?.(row.id),
            title: row.draftTitle ?? '',
            style: {
              padding: '3px 5px',
              marginBottom: 3,
              fontSize: 12,
              lineHeight: 1.35,
              cursor: 'pointer',
              borderRadius: 2,
              border: '1px solid ' + (row.publishedAt ? 'var(--gh-ok)' : 'var(--gh-line)'),
              color: row.publishedAt ? 'var(--gh-ok)' : 'inherit',
              background: row.publishedAt ? 'color-mix(in srgb, var(--gh-ok) 8%, transparent)' : 'transparent',
              overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
            },
          }, (row.publishedAt ? '✓ ' : '') + (row.draftTitle ?? '（草稿）')))
        )
      }),
      ),
    ),

    window && window.ready.length > 0
      ? h(Card, {
        title: `待排（${window.ready.length}）`,
        actions: h('span', { className: 'ms-muted' }, '点日期即排'),
      },
      h('div', { className: 'ms-stack' }, window.ready.map((draft) => h('div', {
        key: draft.id,
        style: { minWidth: 0 },
      },
      h('div', { className: 'ms-truncate', style: { fontWeight: 700, marginBottom: 6 } }, draft.title),
      h('div', { className: 'ms-row', style: { gap: 4 } },
        // Only days from today on: scheduling into the past is never what anyone
        // means, and the server would accept it.
        window.days.filter((day) => day >= today).slice(0, 14).map((day) => h(Button, {
          key: day,
          small: true,
          onClick: () => schedule(draft.id, day),
        }, day.slice(5))),
      ),
      ))))
      : null,
  )
}