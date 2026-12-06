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
import { Button, Card, Empty, Pill } from '../ui/kit.js'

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
 * @param {{ state: object | null, reload: Function, toast: Function, onOpenReview: Function }} props
 */
export function CalendarPage({ state, reload, toast, onOpenReview }) {
  const accountId = state?.activeAccountId ?? null
  const [startDay, setStartDay] = useState(() => mondayOf(new Date()))
  const [week, setWeek] = useState(null)
  const [loading, setLoading] = useState(true)

  const load = useCallback(async () => {
    if (!accountId) return
    setLoading(true)
    const answer = await get('/publishes/week', { accountId, startDay })
    if (answer?.ok) setWeek(answer)
    else if (answer?.errors) toast(answer.errors[0], true)
    setLoading(false)
  }, [accountId, startDay, toast])

  useEffect(() => { load() }, [load])

  const schedule = useCallback(async (draftId, day) => {
    const answer = await post('/publishes/schedule', { accountId, draftId, day })
    if (!answer?.ok) return toast((answer?.errors ?? ['排期失败'])[0], true)
    toast(`已排到 ${day}`)
    await load()
    await reload()
  }, [accountId, load, reload, toast])

  if (!accountId) return null

  return h('div', { className: 'ms-page' },
    h('div', { className: 'ms-row', style: { marginBottom: 10 } },
      h(Button, { small: true, onClick: () => setStartDay(shiftDay(startDay, -7)) }, '← 上周'),
      h('b', null, `${startDay} ~ ${shiftDay(startDay, 6)}`),
      h(Button, { small: true, onClick: () => setStartDay(shiftDay(startDay, 7)) }, '下周 →'),
      h(Button, { small: true, onClick: () => setStartDay(mondayOf(new Date())) }, '本周'),
      h('span', { className: 'ms-spacer' }),
      week ? h('span', { className: 'ms-muted' }, `待排 ${week.ready.length} 条`) : null,
    ),
    loading || !week
      ? h(Card, null, h(Empty, null, '载入中…'))
      : h('div', { style: { display: 'grid', gridTemplateColumns: 'repeat(7, minmax(0, 1fr))', gap: 8 } },
        week.days.map((day, index) => {
          const rows = week.byDay[day] ?? []
          const isToday = day === key(new Date())
          return h('div', {
            key: day,
            style: {
              border: `1px solid ${isToday ? 'var(--dsw-alias-accent-primary, #0a84ff)' : 'var(--dsw-alias-border-subtle, #e6e6ec)'}`,
              borderRadius: 10,
              padding: 8,
              minHeight: 120,
            },
          },
          h('div', { className: 'ms-muted', style: { fontSize: 11, marginBottom: 6, display: 'flex', justifyContent: 'space-between' } },
            h('span', null, `周${DAY_NAMES[index]}`),
            h('span', null, day.slice(5)),
          ),
          rows.length === 0
            ? h('div', { className: 'ms-muted', style: { fontSize: 11 } }, '—')
            : rows.map((row) => h('div', {
              key: row.id,
              onClick: () => onOpenReview?.(row.id),
              style: {
                background: row.publishedAt ? 'var(--dsw-alias-bg-subtle, rgba(127,127,127,.12))' : 'var(--dsw-alias-bg-base, transparent)',
                border: '1px solid var(--dsw-alias-border-subtle, #e6e6ec)',
                borderRadius: 7,
                padding: 5,
                marginBottom: 4,
                fontSize: 11,
                cursor: 'pointer',
              },
            },
            h('div', null, row.publishedAt ? '✓ ' : '', (row.draftTitle ?? '（草稿）').slice(0, 14)),
            row.funnel ? h('div', { className: 'ms-muted' }, `点击 ${(row.funnel.ctr * 100).toFixed(1)}%`) : null,
            )),
          )
        }),
      ),
    week && week.ready.length > 0
      ? h(Card, { title: `待排（${week.ready.length}）— 点一条挑日期` },
        h('div', { className: 'ms-stack' }, week.ready.map((draft) => h('div', { key: draft.id, className: 'ms-row' },
          h('span', { style: { flex: 1 } }, draft.title),
          week.days.slice(0, 7).map((day, index) => h(Button, {
            key: day,
            small: true,
            onClick: () => schedule(draft.id, day),
          }, `周${DAY_NAMES[index]}`)),
        ))),
      )
      : null,
  )
}