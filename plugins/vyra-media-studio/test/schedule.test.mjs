/**
 * The scheduled-task parameters.
 *
 * This is the only place in the plugin where a wrong answer is invisible: a bad
 * rrule is not rejected here, it is rejected by the host after the user has
 * already agreed to create the task. So the cases below are the host's real
 * limits, not invented ones:
 *
 * - minute and hour frequencies cannot carry `BYHOUR`/`BYMINUTE`, so they must
 *   fall back to daily **and say so**;
 * - a clock time that is not a clock time must not reach the rrule;
 * - every-minute-zero is not an error to swallow, it means there is nothing to
 *   schedule and the caller should be told.
 *
 * @module dsh-vyra-media-studio/test/schedule
 */

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { buildScheduleTask } from '../lib/schedule.js'

/** A fixed moment, so the generated DTSTART is reproducible. */
const NOW = new Date('2026-12-09T01:30:00.000Z')

describe('schedule · what the host will accept', () => {
  it('turns a daily interval into a DAILY rule at the chosen clock time', () => {
    const answer = buildScheduleTask({ everyMinutes: 1440, at: '09:00', now: NOW })
    assert.equal(answer.ok, true)
    assert.match(answer.task.rrule, /RRULE:FREQ=DAILY;BYHOUR=9;BYMINUTE=0/)
    assert.equal(answer.fallback, undefined)
  })

  it('turns a week into a WEEKLY rule on Monday', () => {
    const answer = buildScheduleTask({ everyMinutes: 10080, at: '07:30', now: NOW })
    assert.equal(answer.ok, true)
    assert.match(answer.task.rrule, /RRULE:FREQ=WEEKLY;BYDAY=MO/)
    assert.match(answer.task.rrule, /BYHOUR=7;BYMINUTE=30/)
    assert.match(answer.human, /每周一/)
  })

  it('falls back to daily for an hour interval and explains why', () => {
    const answer = buildScheduleTask({ everyMinutes: 60, now: NOW })
    assert.equal(answer.ok, true)
    // The host rejects BYHOUR on HOURLY, so this must not be an hourly rule.
    assert.doesNotMatch(answer.task.rrule, /FREQ=HOURLY/)
    assert.match(answer.task.rrule, /FREQ=DAILY/)
    assert.ok(answer.fallback, 'a rounded-down frequency has to be announced')
    assert.match(answer.fallback, /60 分钟/)
  })

  it('falls back to daily for a half-hour interval too', () => {
    const answer = buildScheduleTask({ everyMinutes: 30, now: NOW })
    assert.match(answer.task.rrule, /FREQ=DAILY/)
    assert.ok(answer.fallback)
  })

  it('never emits MINUTELY or HOURLY, which is the trap this exists to avoid', () => {
    for (const everyMinutes of [15, 30, 60, 180, 720, 1440, 10080, 43200]) {
      const answer = buildScheduleTask({ everyMinutes, now: NOW })
      assert.equal(answer.ok, true, `${everyMinutes} should produce a task`)
      assert.doesNotMatch(answer.task.rrule, /FREQ=(MINUTELY|HOURLY)/, `${everyMinutes} must not be sub-daily`)
    }
  })

  it('refuses when every source is manual, because there is nothing to schedule', () => {
    const answer = buildScheduleTask({ everyMinutes: 0, now: NOW })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /手动/)
  })

  it('keeps a clock time that is not on the hour', () => {
    const answer = buildScheduleTask({ everyMinutes: 1440, at: '21:45', now: NOW })
    assert.match(answer.task.rrule, /BYHOUR=21;BYMINUTE=45/)
  })

  it('replaces an unreadable clock time with the default and says which one it used', () => {
    const answer = buildScheduleTask({ everyMinutes: 1440, at: '下午三点', now: NOW })
    assert.equal(answer.ok, true)
    assert.match(answer.task.rrule, /BYHOUR=9;BYMINUTE=0/)
    assert.match(answer.fallback, /09:00/)
  })

  it('starts the rule on the local calendar date, not the UTC one', () => {
    // 01:30 UTC on the 9th is 09:30 in Shanghai, still the 9th there.
    const morning = buildScheduleTask({ everyMinutes: 1440, now: NOW })
    assert.match(morning.task.rrule, /DTSTART;TZID=Asia\/Shanghai:20261209T090000/)
    // 20:00 UTC on the 9th is already the 10th in Shanghai; a rule that said the
    // 9th would be one day behind for anyone reading it locally.
    const evening = buildScheduleTask({ everyMinutes: 1440, now: new Date('2026-12-09T20:00:00.000Z') })
    assert.match(evening.task.rrule, /DTSTART;TZID=Asia\/Shanghai:20261210T090000/)
  })

  it('carries the four fields a scheduled task needs, and names the tool to call', () => {
    const { task } = buildScheduleTask({ everyMinutes: 1440, now: NOW })
    assert.equal(typeof task.title, 'string')
    assert.equal(typeof task.rrule, 'string')
    assert.equal(typeof task.prompt, 'string')
    assert.equal(task.target, 'new_once')
    assert.match(task.prompt, /media_studio_collect/)
    assert.match(task.prompt, /runAll/)
  })

  it('says why it is a handover rather than creating anything', () => {
    const answer = buildScheduleTask({ everyMinutes: 1440, now: NOW })
    assert.match(answer.why, /不自建调度器/)
    // Nothing that looks like a created task may come back from a pure function.
    assert.equal(answer.task.id, undefined)
    assert.equal(answer.created, undefined)
  })
})
