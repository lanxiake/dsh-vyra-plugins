import test from 'node:test'
import assert from 'node:assert/strict'
import { OFFICIAL_PACKS } from '../src/shared/packs.ts'
import { defaultState } from '../src/shared/state.ts'
import {
  currentSlotKey,
  decide,
  hashSeed,
  intervalSlot,
  mulberry32,
  periodOf,
  pickByMood,
  seasonOf,
} from '../src/shared/rules.ts'

const CANDIDATES = OFFICIAL_PACKS.map(p => ({ id: p.id, tags: p.tags }))
const byId = id => OFFICIAL_PACKS.find(p => p.id === id)

function makeState(overrides = {}) {
  const base = defaultState()
  return { ...base, ...overrides, auto: { ...base.auto, ...(overrides.auto ?? {}) } }
}

const at = (h, m = 0, day = 24, month = 11) => new Date(2026, month, day, h, m) // local time

test('periodOf: 06–11 morning, 11–17 day, 17–20 dusk, else night', () => {
  assert.equal(periodOf(at(5, 59)), 'night')
  assert.equal(periodOf(at(6, 0)), 'morning')
  assert.equal(periodOf(at(10, 59)), 'morning')
  assert.equal(periodOf(at(11, 0)), 'day')
  assert.equal(periodOf(at(16, 59)), 'day')
  assert.equal(periodOf(at(17, 0)), 'dusk')
  assert.equal(periodOf(at(19, 59)), 'dusk')
  assert.equal(periodOf(at(20, 0)), 'night')
  assert.equal(periodOf(at(0, 0)), 'night')
})

test('seasonOf: Mar–May spring, Jun–Aug summer, Sep–Nov autumn, else winter', () => {
  const month = m => seasonOf(new Date(2026, m, 15))
  assert.equal(month(0), 'winter')
  assert.equal(month(1), 'winter')
  assert.equal(month(2), 'spring')
  assert.equal(month(4), 'spring')
  assert.equal(month(5), 'summer')
  assert.equal(month(7), 'summer')
  assert.equal(month(8), 'autumn')
  assert.equal(month(10), 'autumn')
  assert.equal(month(11), 'winter')
})

test('intervalSlot is absolute: stable inside a slot, +1 at the next boundary', () => {
  const span = 15 * 60_000
  const base = Math.floor(1_700_000_000_000 / span) * span // aligned to a slot boundary
  const slot = intervalSlot(base, 15)
  assert.equal(intervalSlot(base + span - 1, 15), slot)
  assert.equal(intervalSlot(base + span, 15), slot + 1)
  assert.equal(intervalSlot(base + 3 * span, 15), slot + 3)
})

test('hashSeed / mulberry32: deterministic across calls', () => {
  assert.equal(hashSeed('official.ripple|morning'), hashSeed('official.ripple|morning'))
  assert.notEqual(hashSeed('a'), hashSeed('b'))
  const a = mulberry32(42)
  const b = mulberry32(42)
  for (let i = 0; i < 10; i += 1) {
    const x = a()
    assert.equal(x, b())
    assert.ok(x >= 0 && x < 1)
  }
})

test('currentSlotKey only reflects enabled triggers', () => {
  const morning = at(8)
  assert.equal(currentSlotKey(makeState({ auto: { triggers: [] } }), morning), 'none')
  assert.equal(currentSlotKey(makeState({ auto: { triggers: ['time'] } }), morning), 'tmorning')
  assert.equal(currentSlotKey(makeState({ auto: { triggers: ['time', 'season'] } }), morning), 'tmorning|swinter')
  const withMood = makeState({ auto: { triggers: ['mood', 'time'], mood: 'calm' } })
  assert.equal(currentSlotKey(withMood, morning), 'mcalm|tmorning')
  // interval slot is part of the key only when interval is enabled
  const withInterval = makeState({ auto: { triggers: ['interval'], intervalMinutes: 15 } })
  assert.match(currentSlotKey(withInterval, morning), /^i\d+$/)
})

test('decide: null when no triggers, no candidates, or the slot was already evaluated', () => {
  const now = at(8)
  assert.equal(decide(makeState({ auto: { triggers: [] } }), CANDIDATES, now), null)
  assert.equal(decide(makeState(), [], now), null)
  const s = makeState({ auto: { triggers: ['time'] } })
  assert.equal(decide({ ...s, lastSlotKey: currentSlotKey(s, now) }, CANDIDATES, now), null)
})

test('decide(time): morning picks a morning-tagged pack, day picks a day-tagged pack, deterministic', () => {
  const s = makeState({ auto: { triggers: ['time'] } })
  const m1 = decide(s, CANDIDATES, at(8))
  const m2 = decide(s, CANDIDATES, at(8, 30))
  assert.ok(m1 && m2)
  assert.equal(m1.id, m2.id, 'same slot → same pick')
  assert.equal(m1.trigger, 'time')
  assert.ok(byId(m1.id).tags.time.includes('morning'), m1.id)
  assert.equal(m1.slotKey, 'tmorning')

  const d = decide(s, CANDIDATES, at(13))
  assert.ok(byId(d.id).tags.time.includes('day'), d.id)
  assert.equal(d.slotKey, 'tday')
  assert.equal(d.reason, 'time=day')
})

test('decide intersects mood ∩ time when both are enabled (and falls back to union when empty)', () => {
  // mood=festive → {cinnabar, silverrose}; morning → cinnabar only
  const s = makeState({ auto: { triggers: ['mood', 'time'], mood: 'festive' } })
  const morning = decide(s, CANDIDATES, at(8))
  assert.equal(morning.id, 'official.cinnabar')
  assert.equal(morning.trigger, 'mood')
  assert.equal(morning.reason, 'mood=festive,time=morning')

  // festive ∩ night → silverrose
  const night = decide(s, CANDIDATES, at(23))
  assert.equal(night.id, 'official.silverrose')

  // festive ∩ dusk → no pack matches both → union still yields a festive pack
  const dusk = decide(s, CANDIDATES, at(18))
  assert.ok(['official.cinnabar', 'official.silverrose'].includes(dusk.id), dusk.id)
})

test('decide prefers a different pack than the active one', () => {
  const s = makeState({ active: 'official.silverrose', auto: { triggers: ['mood'], mood: 'festive' } })
  const d = decide(s, CANDIDATES, at(12))
  assert.equal(d.id, 'official.cinnabar')
})

test('decide respects avoidRecent and keeps going when avoidance would empty the pool', () => {
  const base = makeState({ auto: { triggers: ['mood'], mood: 'festive', avoidRecent: 2 } })
  const first = decide(base, CANDIDATES, at(12))
  const withHistory = { ...base, history: [{ at: '2026-12-24T04:00:00Z', from: 'official.mist', to: first.id, trigger: 'mood', ok: true }] }
  const second = decide(withHistory, CANDIDATES, at(12))
  assert.notEqual(second.id, first.id)

  // avoidRecent larger than the pool → exclusion ignored, still returns something
  const greedy = { ...base, auto: { ...base.auto, avoidRecent: 10 }, history: [first, second].map(h => ({ at: 'x', from: 'a', to: h.id, trigger: 't', ok: true })) }
  const third = decide(greedy, CANDIDATES, at(12))
  assert.ok(['official.cinnabar', 'official.silverrose'].includes(third.id))
})

test('decide(interval): rotates per absolute slot, stable inside a slot', () => {
  const s = makeState({ auto: { triggers: ['interval'], intervalMinutes: 5, avoidRecent: 1 } })
  const t0 = at(12, 0).getTime()
  const a = decide(s, CANDIDATES, t0)
  assert.ok(a)
  assert.equal(a.trigger, 'interval')
  assert.equal(a.reason, 'interval=5m')
  assert.equal(a.slotKey, `i${intervalSlot(t0, 5)}`)
  // same slot, last slot recorded → null
  assert.equal(decide({ ...s, lastSlotKey: a.slotKey }, CANDIDATES, t0 + 60_000), null)
  // next slot, active = a.id, avoidRecent 1 → must rotate to another pack
  const b = decide({ ...s, active: a.id, lastSlotKey: a.slotKey, history: [{ at: 'x', from: 'y', to: a.id, trigger: 'interval', ok: true }] }, CANDIDATES, t0 + 5 * 60_000)
  assert.ok(b)
  assert.notEqual(b.id, a.id)
})

test('pickByMood returns a matching pack, is deterministic per salt and honours exclusions', () => {
  const calm = OFFICIAL_PACKS.filter(p => p.tags.mood.includes('calm')).map(p => p.id)
  const a = pickByMood(CANDIDATES, 'calm', '2026-12-24T08')
  const b = pickByMood(CANDIDATES, 'calm', '2026-12-24T08')
  assert.equal(a.id, b.id)
  assert.ok(calm.includes(a.id), a.id)
  const excluded = pickByMood(CANDIDATES, 'festive', 'salt', ['official.cinnabar'])
  assert.equal(excluded.id, 'official.silverrose')
  // candidates with no matching tag fall back to the whole pool instead of returning null
  const untagged = [{ id: 'x.one', tags: { mood: [], time: [], season: [] } }]
  assert.equal(pickByMood(untagged, 'calm', 's').id, 'x.one')
})