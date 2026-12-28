import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { detectCareFromMessage, looksLikeEmotionalMessage, pickCare } from '../src/shared/care.ts'
import { defaultState, normalizeState } from '../src/shared/state.ts'
import { readState, writeState, patchState } from '../src/host/store.ts'
import { applyCare, extractMessageText, isUserAuthoredMessage, maybeAutoCare } from '../src/host/care.ts'
import { apply } from '../src/index.ts'

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), 'vyra-care-'))
  writeState(dir, defaultState())
  return dir
}

function userEvent(text, kind = 'user') {
  return {
    type: 'user/message',
    surfaceOp: 'append',
    data: { content: [{ type: 'text', text }], source: { kind }, role: 'user' },
  }
}

test('detectCareFromMessage: recognizes natural emotional phrases from the user chat', () => {
  assert.equal(detectCareFromMessage('今天好累')?.emotion, 'tired')
  assert.equal(detectCareFromMessage('有点伤心')?.emotion, 'sad')
  assert.equal(detectCareFromMessage('换个阳光一点的')?.emotion, 'happy')
  assert.equal(detectCareFromMessage('换个阳关一点的')?.emotion, 'happy')
  assert.equal(detectCareFromMessage('我一点都不开心')?.emotion, 'sad')
  assert.equal(detectCareFromMessage('压力好大，明天截止')?.emotion, 'anxious')
  assert.equal(detectCareFromMessage('气死我了')?.emotion, 'angry')
  assert.equal(detectCareFromMessage('面试过了，好开心哈哈哈')?.emotion, 'happy')
  assert.equal(detectCareFromMessage('早安，新的一天')?.emotion, 'morning')
})

test('detectCareFromMessage: ignores technical/meta/long messages and ordinary sentences', () => {
  assert.equal(detectCareFromMessage('你怎么不给我换主题呢'), null)
  assert.equal(detectCareFromMessage('积累经验很重要'), null)
  assert.equal(detectCareFromMessage('困难总是有的'), null)
  assert.equal(detectCareFromMessage('修复主题切换累加的问题'), null)
  assert.equal(detectCareFromMessage('今天修一个崩溃 bug'), null)
  assert.equal(detectCareFromMessage('请查看 https://example.com/好累'), null)
  assert.equal(detectCareFromMessage('```js\n// 好累\n```'), null)
  assert.equal(detectCareFromMessage('这是一段非常长的工作任务说明，'.repeat(10) + '好累'), null)
  assert.equal(looksLikeEmotionalMessage('今天好累'), true)
  assert.equal(looksLikeEmotionalMessage('a'), false)
})

test('pickCare: explicit CLI phrases still resolve to the same mappings', () => {
  assert.equal(pickCare('今天被批评了，好难过')?.emotion, 'sad')
  assert.equal(pickCare('好累')?.emotion, 'tired')
  assert.equal(pickCare('sad')?.emotion, 'sad')
  assert.equal(pickCare('有点伤心')?.emotion, 'sad')
})

test('normalizeState: moodCareEnabled defaults on, preserves explicit false, ignores junk', () => {
  assert.equal(defaultState().moodCareEnabled, true)
  assert.equal(normalizeState({ schemaVersion: 3 }).moodCareEnabled, true)
  assert.equal(normalizeState({ schemaVersion: 3, moodCareEnabled: false }).moodCareEnabled, false)
  assert.equal(normalizeState({ schemaVersion: 3, moodCareEnabled: 'no' }).moodCareEnabled, true)
})

test('extractMessageText / isUserAuthoredMessage: only real user messages qualify', () => {
  assert.equal(extractMessageText('你好'), '你好')
  assert.equal(extractMessageText([{ type: 'text', text: '今天' }, { type: 'image' }, { type: 'text', text: '好累' }]), '今天好累')
  assert.equal(extractMessageText(42), '')
  assert.equal(isUserAuthoredMessage(userEvent('今天好累')), true)
  assert.equal(isUserAuthoredMessage(userEvent('今天好累', 'runtime-context')), false)
  assert.equal(isUserAuthoredMessage(userEvent('今天好累', 'skill-catalog')), false)
  assert.equal(isUserAuthoredMessage({ ...userEvent('今天好累'), surfaceOp: 'replace' }), false)
  assert.equal(isUserAuthoredMessage({ type: 'assistant/message', data: {} }), false)
})

test('applyCare: switches theme + wallpaper and records a care:<emotion> history entry', () => {
  const dir = tempDir()
  try {
    const sad = applyCare(dir, pickCare('伤心'), { now: Date.parse('2026-12-25T10:00:00Z') })
    let st = readState(dir)
    assert.equal(sad.mapping.emotion, 'sad')
    assert.equal(st.active, 'official.ripple')
    assert.equal(st.wallpaperId, 'wp.rain-window-video')
    assert.equal(st.wallpaperEnabled, true)
    assert.equal(st.history.at(-1).trigger, 'care:sad')
    assert.equal(st.lockUntil, Date.parse('2026-12-25T10:00:00Z') + 90 * 60_000)

    // wallpaper-only care: theme ripple stays, wallpaper changes to wp.ink-bamboo, history still gains an entry
    const lenBefore = st.history.length
    applyCare(dir, pickCare('焦虑'), { now: Date.parse('2026-12-25T10:01:00Z') })
    st = readState(dir)
    assert.equal(st.active, 'official.ripple')
    assert.equal(st.wallpaperId, 'wp.ink-bamboo')
    assert.equal(st.history.length, lenBefore + 1)
    assert.equal(st.history.at(-1).trigger, 'care:anxious')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('applyCare: preserveDisabledWallpaper keeps the wallpaper layer off but updates the pinned id', () => {
  const dir = tempDir()
  try {
    patchState(dir, { wallpaperEnabled: false })
    applyCare(dir, pickCare('累'), { preserveDisabledWallpaper: true, now: Date.parse('2026-12-25T10:00:00Z') })
    const st = readState(dir)
    assert.equal(st.active, 'official.amber')
    assert.equal(st.wallpaperId, 'wp.autumn-glasshouse')
    assert.equal(st.wallpaperEnabled, false)
    assert.equal(st.history.at(-1).trigger, 'care:tired')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('applyCare: wallpaperTakeover=false is preserved even when the care rule switches the wallpaper', () => {
  const dir = tempDir()
  try {
    patchState(dir, { wallpaperTakeover: false })
    applyCare(dir, pickCare('累'), { preserveDisabledWallpaper: true, now: Date.parse('2026-12-25T10:00:00Z') })
    const st = readState(dir)
    assert.equal(st.active, 'official.amber')
    assert.equal(st.wallpaperId, 'wp.autumn-glasshouse')
    assert.equal(st.wallpaperTakeover, false)
    assert.equal(st.history.at(-1).trigger, 'care:tired')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('maybeAutoCare: reacts to a real user message, honors cooldown, ignores system/other messages', () => {
  const dir = tempDir()
  try {
    const t0 = Date.parse('2026-12-25T10:52:00Z')
    const first = maybeAutoCare(dir, userEvent('今天好累'), t0)
    assert.equal(first?.mapping.emotion, 'tired')
    let st = readState(dir)
    assert.equal(st.active, 'official.amber')
    assert.equal(st.wallpaperId, 'wp.autumn-glasshouse')
    assert.equal(st.history.at(-1).trigger, 'care:tired')

    // same emotion inside 30 min → skipped
    assert.equal(maybeAutoCare(dir, userEvent('今天好累'), t0 + 5 * 60_000), null)
    // different emotion one minute later → triggers (matches the user's two-message scenario)
    const second = maybeAutoCare(dir, userEvent('有点伤心'), t0 + 60_000)
    assert.equal(second?.mapping.emotion, 'sad')
    st = readState(dir)
    assert.equal(st.active, 'official.ripple')
    assert.equal(st.wallpaperId, 'wp.rain-window-video')
    assert.equal(st.history.at(-1).trigger, 'care:sad')

    // runtime-context / skill catalog injections are ignored
    assert.equal(maybeAutoCare(dir, userEvent('今天好累', 'runtime-context'), t0 + 120_000), null)
    assert.equal(maybeAutoCare(dir, userEvent('今天好累', 'skill-catalog'), t0 + 120_000), null)
    // non-emotional message ignored
    assert.equal(maybeAutoCare(dir, userEvent('你怎么不给我换主题呢'), t0 + 120_000), null)
    // "换个阳光一点的" switches to happy
    const third = maybeAutoCare(dir, userEvent('换个阳关一点的'), t0 + 180_000)
    assert.equal(third?.mapping.emotion, 'happy')
    assert.equal(readState(dir).active, 'official.cinnabar')
    assert.equal(readState(dir).wallpaperId, 'wp.seaside-train')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('maybeAutoCare: can be disabled; 官方原版 is treated as opt-out', () => {
  const dir = tempDir()
  try {
    const t0 = Date.parse('2026-12-25T10:52:00Z')
    patchState(dir, { moodCareEnabled: false })
    assert.equal(maybeAutoCare(dir, userEvent('有点伤心'), t0), null)
    assert.equal(readState(dir).active, 'official.ripple')

    patchState(dir, { moodCareEnabled: true })
    patchState(dir, { wallpaperId: null })
    writeState(dir, { ...readState(dir), active: 'official.native', wallpaperId: 'wp.rain-window-video' })
    assert.equal(maybeAutoCare(dir, userEvent('有点伤心'), t0), null)
    assert.equal(readState(dir).active, 'official.native')
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

test('apply(ctx): registers session/event and auto-switches on a real user message', () => {
  const dir = mkdtempSync(join(tmpdir(), 'vyra-apply-'))
  const prevHome = process.env.DSH_HOME
  const prevData = process.env.VFT_DATA_DIR
  process.env.DSH_HOME = dir
  process.env.VFT_DATA_DIR = join(dir, 'data')
  try {
    writeState(join(dir, 'data'), defaultState())
    let handler = null
    const injected = []
    const ctx = {
      on(event, fn) { if (event === 'session/event') handler = fn; return () => {} },
      inject(names, fn) { injected.push(names) },
    }
    apply(ctx)
    assert.equal(typeof handler, 'function')
    assert.deepEqual(injected[0], ['webServer'])

    handler(null, userEvent('有点伤心'))
    const st = readState(join(dir, 'data'))
    assert.equal(st.active, 'official.ripple')
    assert.equal(st.wallpaperId, 'wp.rain-window-video')
    assert.equal(st.history.at(-1).trigger, 'care:sad')

    // non-user events must not throw or change state
    const before = JSON.stringify(readState(join(dir, 'data')))
    handler(null, { type: 'user/message', data: { content: '今天好累', source: { kind: 'runtime-context' } } })
    handler(null, { type: 'turn/start', data: {} })
    assert.equal(JSON.stringify(readState(join(dir, 'data'))), before)
  } finally {
    if (prevHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = prevHome
    if (prevData === undefined) delete process.env.VFT_DATA_DIR
    else process.env.VFT_DATA_DIR = prevData
    rmSync(dir, { recursive: true, force: true })
  }
})