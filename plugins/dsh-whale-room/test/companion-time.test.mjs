import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DAY_TIME, ALL, dayTimeOf, matchesDayTime, dayTimeName, lightForHour, isSleepyHour } from '../src/client/companion/time.js'

test('四个时段的边界正确', () => {
  assert.equal(dayTimeOf(0), DAY_TIME.MIDNIGHT)
  assert.equal(dayTimeOf(5), DAY_TIME.MIDNIGHT)
  assert.equal(dayTimeOf(6), DAY_TIME.MORNING, '6 点是早晨的起点')
  assert.equal(dayTimeOf(11), DAY_TIME.MORNING)
  assert.equal(dayTimeOf(12), DAY_TIME.AFTERNOON, '12 点是午后')
  assert.equal(dayTimeOf(17), DAY_TIME.AFTERNOON)
  assert.equal(dayTimeOf(18), DAY_TIME.NIGHT, '18 点是傍晚')
  assert.equal(dayTimeOf(22), DAY_TIME.NIGHT)
  assert.equal(dayTimeOf(23), DAY_TIME.MIDNIGHT, '23 点是深夜')
})

test('深夜横跨午夜：23 点和 2 点都是 MIDNIGHT', () => {
  assert.equal(dayTimeOf(23), dayTimeOf(2))
})

test('ALL 是四个时段的并集（对应 VPet 的默认值 15）', () => {
  assert.equal(ALL, 15)
  assert.equal(ALL, DAY_TIME.MORNING | DAY_TIME.AFTERNOON | DAY_TIME.NIGHT | DAY_TIME.MIDNIGHT)
})

test('matchesDayTime：未标注 = 全时段', () => {
  assert.equal(matchesDayTime(undefined, 3), true)
  assert.equal(matchesDayTime(null, 15), true)
})

test('matchesDayTime：位掩码判断', () => {
  const morningOnly = DAY_TIME.MORNING
  assert.equal(matchesDayTime(morningOnly, 9), true)
  assert.equal(matchesDayTime(morningOnly, 15), false)
})

test('matchesDayTime：多时段', () => {
  const morningAndNight = DAY_TIME.MORNING | DAY_TIME.NIGHT
  assert.equal(matchesDayTime(morningAndNight, 9), true)
  assert.equal(matchesDayTime(morningAndNight, 20), true)
  assert.equal(matchesDayTime(morningAndNight, 15), false)
})

test('dayTimeName 可读', () => {
  assert.equal(dayTimeName(ALL), 'all')
  assert.equal(dayTimeName(DAY_TIME.MORNING), 'morning')
  assert.equal(dayTimeName(DAY_TIME.MORNING | DAY_TIME.NIGHT), 'morning|night')
})

test('负数和超过 24 的小时被归一化', () => {
  assert.equal(dayTimeOf(-1), dayTimeOf(23))
  assert.equal(dayTimeOf(25), dayTimeOf(1))
})

test('灯光：深夜最暗最暖，午后最亮', () => {
  const midnight = lightForHour(2)
  const afternoon = lightForHour(14)
  assert.ok(midnight.intensity < afternoon.intensity)
  assert.equal(afternoon.intensity, 1.0)
})

test('isSleepyHour：只有深夜算困', () => {
  assert.equal(isSleepyHour(2), true)
  assert.equal(isSleepyHour(23), true)
  assert.equal(isSleepyHour(14), false)
  assert.equal(isSleepyHour(9), false)
})