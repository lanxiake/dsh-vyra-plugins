/**
 * Turning "run the sources every N minutes" into a task the host will accept.
 *
 * This plugin has no scheduler of its own, and that is a decision rather than a
 * gap: the host already owns scheduled work. Two timers that both believe they
 * are in charge produce the same source polled twice, or one panel switched off
 * while the other keeps going. So the plugin only ever answers "what would the
 * task look like", and the human decides whether to create it.
 *
 * Everything here is a pure function of its arguments. Nothing is stored, no
 * task is created, and calling it twice gives the same answer.
 *
 * The one hard constraint that shapes this file: the host's recurrence format
 * accepts `BYHOUR`/`BYMINUTE` on day-or-longer frequencies, but **not** on
 * `MINUTELY` or `HOURLY`. Asking for "every 30 minutes" therefore cannot be
 * expressed, and the honest answer is to say so and schedule daily rather than
 * to emit a rule the host will reject.
 *
 * @module dsh-vyra-media-studio/lib/schedule
 */

/**
 * What the scheduled task should do, worded so the agent that reads it knows the
 * goal.
 *
 * `onlyScheduled` is named explicitly because the whole point of a timer is that
 * it leaves the deliberately-manual sources alone. An instruction that just said
 * "runAll" would fetch sources the user chose not to poll, and the first time
 * that happened at 3am nobody would trust the timer again.
 */
const PROMPT = '调 media_studio_collect，action 用 runAll，onlyScheduled 传 true，只跑设了间隔的源。'
  + '跑完把每个源的 found 和 added 报给我，有 error 的说清是哪个源、什么原因。'
  + '有源连续失败两次就在回答里点出来，别让我自己去翻。'

/**
 * What the scheduled 热点 round should do.
 *
 * Worded as a brief to a person, because that is what it is: one round of
 * "find what actually happened today". The last line is the important one — a
 * model that cannot search will otherwise produce a plausible digest from
 * memory, and a fabricated digest is worse than an empty panel, because the
 * reader has no way to tell.
 *
 * The 回读 step exists for the same reason a feed of this shape needs it: rounds
 * overlap, and without it the same article is pushed every day.
 */
const FEED_PROMPT = [
  '抓一轮今天的热点，写进「今日热点」。',
  '1. 先调 media_studio_feed_read 看最近几期推过什么，同一件事的同一篇稿子别再推；有进展可以推，但摘要里要写明是进展。',
  '2. 再用 web 搜索今天值得关注的资讯，覆盖几个不同领域，别全是一个来源。',
  '3. 挑 10 到 12 条真有信息量的：具体的事件、数字或结论。标题党、纯观点、找不到出处的都去掉。',
  '4. 每条给出标题、一句话摘要（说清发生了什么，别展开议论）、来源站点、原文链接。',
  '5. 写一段不超过 120 字的综述，点出这批里最值得注意的一两个趋势。',
  '6. 调 media_studio_feed_write 写进去，summary 传那段综述，items 传这些条目，source 传 cron。',
  '搜索失败或者没找到有效内容时，什么都别写，直接告诉我为什么。不要凭记忆编。',
].join('\n')

/** The default clock time. Nine in the morning is when most people look at this. */
const DEFAULT_AT = '09:00'

/** A minute count a week or more, in minutes. */
const WEEK = 7 * 24 * 60

/** `09:00` → `{ hour: 9, minute: 0 }`, or null when it is not a real clock time. */
function parseAt(value) {
  const match = /^([01]?\d|2[0-3]):([0-5]\d)$/.exec(String(value ?? '').trim())
  if (!match) return null
  return { hour: Number(match[1]), minute: Number(match[2]) }
}

/** The calendar date in `timeZone`, as `{ year, month, day }`, without a date library. */
function dateIn(date, timeZone) {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone, year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(date)
  const pick = (type) => Number(parts.find((part) => part.type === type)?.value ?? 0)
  return { year: pick('year'), month: pick('month'), day: pick('day') }
}

/** Two digits, always. */
function pad(value) {
  return String(value).padStart(2, '0')
}

/** `09:00` reads as `09:00`; anything not on the hour keeps its minutes. */
function clockText(at) {
  return `${pad(at.hour)}:${pad(at.minute)}`
}

/**
 * Build the parameters for one scheduled collection task.
 *
 * @param {{ everyMinutes?: number, at?: string, timeZone?: string, now?: Date }} [options]
 * @returns {{ ok: true, task: object, human: string, why: string, fallback?: string }
 *   | { ok: false, errors: string[] }}
 */
export function buildScheduleTask(options = {}) {
  const everyMinutes = Math.floor(Number(options.everyMinutes ?? 24 * 60))
  const timeZone = options.timeZone ?? 'Asia/Shanghai'

  if (!Number.isFinite(everyMinutes) || everyMinutes <= 0) {
    return {
      ok: false,
      errors: ['每个源都是只手动，没有可定时的东西。先把某个源的间隔改一改，或者直接点「跑一次」'],
    }
  }

  const asked = parseAt(options.at ?? DEFAULT_AT)
  const at = asked ?? parseAt(DEFAULT_AT)
  // A bad clock time is a correctable mistake, not a reason to refuse: fall back
  // to the default and say which one was used.
  const atNote = asked ? null : `填的时间看不懂，先按 ${DEFAULT_AT} 算`

  const weekly = everyMinutes >= WEEK

  // A fallback has to be explained, not silenced. "Every 30 minutes" turning
  // into "once a day" without a word is how a user concludes the timer is
  // broken, and "every 30 days" turning into "every Monday" is worse: it is
  // more frequent than asked for, so it looks like a different bug.
  const fallback = weekly && everyMinutes > WEEK
    ? `你填的 ${Math.round(everyMinutes / WEEK)} 周一次做不到。宿主的定时只接受每天或每周，`
      + `所以这条任务按每周一 ${clockText(at)} 跑。`
    : !weekly && everyMinutes < 24 * 60
      ? `你填的 ${everyMinutes} 分钟做不到。宿主只接受按天或以更长周期起的定时，`
        + `所以这条任务每天 ${clockText(at)} 跑一次。想更密就点「跑一次」。`
      : null

  const { year, month, day } = (() => {
    try {
      return dateIn(options.now ?? new Date(), timeZone)
    } catch {
      // An unknown time zone is an input mistake, not a crash. Everything else
      // in this file answers `{ ok: false }` for bad input, so this does too.
      return null
    }
  })()
  if (!year) return { ok: false, errors: [`时区 ${timeZone} 不认识，换成 Asia/Shanghai 这种写法`] }
  const dtstart = `DTSTART;TZID=${timeZone}:${year}${pad(month)}${pad(day)}T${clockText(at).replace(':', '')}00`
  const rule = weekly
    ? `RRULE:FREQ=WEEKLY;BYDAY=MO;BYHOUR=${at.hour};BYMINUTE=${at.minute}`
    : `RRULE:FREQ=DAILY;BYHOUR=${at.hour};BYMINUTE=${at.minute}`

  const human = `${weekly ? '每周一' : '每天'} ${clockText(at)} 跑一次设了间隔的源`

  const notes = [atNote, fallback].filter(Boolean)

  return {
    ok: true,
    task: {
      title: `${weekly ? '每周' : '每天'}跑一次内容采集源`,
      rrule: `${dtstart}\n${rule}`,
      prompt: PROMPT,
      target: 'new_once',
    },
    human,
    // Why this is a handover and not a setting: the plugin has no timer, and
    // saying so once here means the UI does not have to explain it twice.
    why: '这条任务交给宿主的自动化任务去跑。本插件不自建调度器，'
      + '否则两个地方都设了定时，谁也说不清该听谁的。建不建由你决定。',
    ...(notes.length > 0 ? { fallback: notes.join(' ') } : {}),
  }
}

/**
 * The scheduled task for 今日热点.
 *
 * Its own builder rather than a flag on the one above: the two tasks answer
 * different questions ("did the collectors run" vs "what happened today"), fail
 * for different reasons, and a user who turns one off should not lose the other.
 *
 * Fixed at daily, because that is the cadence the panel is designed around — a
 * round is "what happened today", and two rounds a day would make the same
 * event appear in both. A caller may move the clock, not the frequency.
 *
 * @param {{ at?: string, timeZone?: string, now?: Date }} [options]
 * @returns {{ ok: true, task: object, human: string, why: string, fallback?: string }
 *   | { ok: false, errors: string[] }}
 */
export function buildFeedTask(options = {}) {
  const timeZone = options.timeZone ?? 'Asia/Shanghai'
  const asked = parseAt(options.at ?? DEFAULT_AT)
  const at = asked ?? parseAt(DEFAULT_AT)
  const atNote = asked ? null : `填的时间看不懂，先按 ${DEFAULT_AT} 算`

  const { year, month, day } = (() => {
    try {
      return dateIn(options.now ?? new Date(), timeZone)
    } catch {
      return null
    }
  })()
  if (!year) return { ok: false, errors: [`时区 ${timeZone} 不认识，换成 Asia/Shanghai 这种写法`] }

  const dtstart = `DTSTART;TZID=${timeZone}:${year}${pad(month)}${pad(day)}T${clockText(at).replace(':', '')}00`
  const notes = [atNote].filter(Boolean)

  return {
    ok: true,
    task: {
      title: '每天抓一轮今日热点',
      rrule: `${dtstart}\nRRULE:FREQ=DAILY;BYHOUR=${at.hour};BYMINUTE=${at.minute}`,
      prompt: FEED_PROMPT,
      target: 'new_once',
    },
    human: `每天 ${clockText(at)} 让 Agent 抓一轮热点，写进「今日热点」`,
    why: '这一轮是 Agent 做的判断，不是抓一个榜：挑哪十条、摘要怎么写，接口给不了。'
      + '任务交给宿主的自动化任务去跑，本插件不自建调度器，否则两处都设了定时，谁也说不清该听谁的。'
      + '建不建由你决定。',
    ...(notes.length > 0 ? { fallback: notes.join(' ') } : {}),
  }
}
