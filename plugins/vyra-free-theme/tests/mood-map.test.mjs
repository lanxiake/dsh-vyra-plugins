/**
 * Mood ↔ wallpaper mapping: care / auto mood pick a matching clip, prefer the
 * downloaded video of the same scene, and tag user uploads from filename or colour.
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { BUILTIN_WALLPAPERS } from '../src/shared/wallpapers.ts'
import { CARE_MAP, pickCare } from '../src/shared/care.ts'
import {
  inferTagsFromFilename,
  moodsForCare,
  moodsFromPalette,
  pickWallpaperForCare,
  pickWallpaperForMoods,
  resolveBootClipId,
  sceneKey,
  withInferredTags,
} from '../src/shared/mood-map.ts'
import { defaultState } from '../src/shared/state.ts'
import { applyCare } from '../src/host/care.ts'
import { addUserWallpaper, applyPackById, commitAuto, patchState, readState, writeState } from '../src/host/store.ts'
import { mkTmpDir } from './helpers.mjs'

const pool = [...BUILTIN_WALLPAPERS]

test('sceneKey: still and video of the same scene share one key', () => {
  assert.equal(sceneKey('wp.rain-window'), 'rain-window')
  assert.equal(sceneKey('wp.rain-window-video'), 'rain-window')
  assert.equal(sceneKey('market.rain-window-video'), 'rain-window')
  assert.equal(sceneKey('upload.abc123'), 'upload.abc123')
})

test('pickWallpaperForCare: sad prefers the bundled rain-window video over the still', () => {
  const sad = CARE_MAP.find(c => c.emotion === 'sad')
  const picked = pickWallpaperForCare(sad, pool)
  assert.equal(picked?.id, 'wp.rain-window-video')
  assert.equal(picked?.kind, 'video')
})

test('pickWallpaperForMoods: calm prefers a tagged video when one is available', () => {
  const withVideo = [
    ...pool,
    {
      id: 'market.sakura-stream-video',
      name: '樱溪春晓 · 动态',
      kind: 'video',
      source: 'market',
      version: '1.0.0',
      file: 'wallpaper.mp4',
      tags: { mood: ['warm', 'calm'], time: ['morning', 'day'], season: ['spring'] },
    },
  ]
  const picked = pickWallpaperForMoods(withVideo, ['calm'], { preferVideo: true, preferredId: 'wp.sakura-stream' })
  assert.equal(picked?.id, 'market.sakura-stream-video')
})

test('pickWallpaperForMoods: a tagged user upload can win when official stills miss the mood', () => {
  const upload = {
    id: 'upload.sea1',
    name: '我的海边',
    kind: 'image',
    source: 'user',
    version: '1.0.0',
    file: 'upload.sea1.jpg',
    tags: { mood: ['festive'], time: [], season: [] },
  }
  const picked = pickWallpaperForMoods([upload], ['festive'], { preferVideo: true })
  assert.equal(picked?.id, 'upload.sea1')
})

test('inferTagsFromFilename: 海边 maps to warm/energetic so uploads join mood matching', () => {
  const tags = inferTagsFromFilename('我的海边.jpg')
  assert.ok(tags.mood.includes('warm') || tags.mood.includes('energetic'))
})

test('moodsFromPalette: warm hue maps to warm, dark cool maps to melancholy', () => {
  assert.ok(moodsFromPalette({ hue: 45, chroma: 0.12, lightness: 0.55 }).includes('warm'))
  assert.ok(moodsFromPalette({ hue: 240, chroma: 0.08, lightness: 0.22 }).includes('melancholy'))
})

test('moodsForCare: each care emotion expands to at least one theme mood', () => {
  for (const entry of CARE_MAP) {
    assert.ok(moodsForCare(entry.emotion).length > 0, entry.emotion)
  }
})

test('applyCare: sad lands on rain-window video; tired stays on autumn glasshouse still', () => {
  const dir = mkTmpDir()
  writeState(dir, defaultState())
  applyCare(dir, pickCare('伤心'))
  assert.equal(readState(dir).wallpaperId, 'wp.rain-window-video')
  applyCare(dir, pickCare('累'))
  assert.equal(readState(dir).wallpaperId, 'wp.autumn-glasshouse')
})

test('applyPackById mood:calm switches theme and a calm-tagged wallpaper together', () => {
  const dir = mkTmpDir()
  writeState(dir, defaultState())
  patchState(dir, { wallpaperId: 'wp.seaside-train' })
  const applied = applyPackById(dir, 'mood:calm', { seed: 'mood-map' })
  const st = readState(dir)
  const wp = pool.find(w => w.id === st.wallpaperId)
  assert.ok(applied.to)
  assert.ok(wp, `mood switch must pin a wallpaper, got ${st.wallpaperId}`)
  assert.ok(wp.tags.mood.includes('calm'), `${wp.id} tags ${wp.tags.mood.join(',')} should include calm`)
})

test('addUserWallpaper: filename 海边 infers mood tags instead of leaving them empty', () => {
  const dir = mkTmpDir()
  writeState(dir, defaultState())
  const jpeg = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xd9]), Buffer.alloc(32, 1)])
  const { wallpaper } = addUserWallpaper(dir, { name: '我的海边.jpg', data: jpeg, apply: false })
  assert.ok(wallpaper.tags.mood.length > 0, JSON.stringify(wallpaper.tags))
})

test('resolveBootClipId: image boot ids migrate to a local video clip', () => {
  assert.equal(resolveBootClipId('wp.whale-girl', pool), 'wp.rain-window-video')
  assert.equal(resolveBootClipId('wp.rain-window', pool), 'wp.rain-window-video')
  assert.equal(resolveBootClipId('wp.rain-window-video', pool), 'wp.rain-window-video')
})

test('default boot animation is the bundled video, not a still image', () => {
  assert.equal(defaultState().bootAnimation.id, 'wp.rain-window-video')
})

test('pickWallpaperForMoods: an unmatched video must not beat a mood-matched still', () => {
  const picked = pickWallpaperForMoods(pool, ['focus'], { preferVideo: true })
  assert.ok(picked, 'focus should pick a wallpaper')
  assert.ok(picked.tags.mood.includes('focus'), `${picked.id} tags ${picked.tags.mood.join(',')} should include focus`)
})

test('withInferredTags: untitled uploads without mood still join mapping via filename', () => {
  const filled = withInferredTags({
    id: 'upload.rain1',
    name: '窗边下雨',
    kind: 'image',
    source: 'user',
    version: '1.0.0',
    file: 'upload.rain1.jpg',
    tags: { mood: [], time: [], season: [] },
  })
  assert.ok(filled.tags.mood.includes('melancholy') || filled.tags.mood.includes('calm'))
})

test('commitAuto time: rematches a pinned wallpaper to the active pack moods', () => {
  const dir = mkTmpDir()
  writeState(dir, defaultState())
  patchState(dir, { wallpaperId: 'wp.seaside-train', auto: { mood: null } })
  const next = commitAuto(dir, { from: 'official.ripple', to: 'official.lavender', slotKey: 'tnight', trigger: 'time', reason: 'time=night', now: Date.parse('2026-12-28T21:00:00') })
  const wp = pool.find(w => w.id === next.wallpaperId)
  assert.ok(wp, `auto time should rematch wallpaper, got ${next.wallpaperId}`)
  assert.notEqual(next.wallpaperId, 'wp.seaside-train')
  assert.ok(wp.tags.mood.includes('calm') || wp.tags.mood.includes('melancholy'), `${wp.id} tags ${wp.tags.mood.join(',')}`)
})

test('commitAuto: repeated rotations vary the wallpaper among matching scenes', () => {
  const dir = mkTmpDir()
  writeState(dir, defaultState())
  patchState(dir, { wallpaperId: 'wp.star-whale', auto: { mood: 'calm', triggers: ['mood', 'time', 'season', 'interval'] } })
  const seen = new Set()
  let previous = sceneKey('wp.star-whale')
  const start = Date.parse('2026-12-29T11:00:00')
  for (let i = 0; i < 8; i += 1) {
    const next = commitAuto(dir, { from: 'official.ripple', to: 'official.lavender', slotKey: `mcalm|tday|swinter|i${i}`, trigger: 'mood', reason: 'mood=calm,time=day,season=winter', now: start + i * 60_000 })
    const wp = pool.find(w => w.id === next.wallpaperId)
    assert.ok(wp?.tags.mood.includes('calm'), `${next.wallpaperId} should match calm`)
    assert.notEqual(sceneKey(wp.id), previous, 'auto rotation should move to another scene')
    previous = sceneKey(wp.id)
    seen.add(previous)
  }
  assert.ok(seen.size >= 3, `expected several scenes, got ${[...seen].join(',')}`)
})

test('commitAuto: a duplicate tick for the same slot is ignored', () => {
  const dir = mkTmpDir()
  writeState(dir, defaultState())
  const input = { from: 'official.ripple', to: 'official.amber', slotKey: 'tday', trigger: 'time', reason: 'time=day', now: Date.parse('2026-12-29T12:00:00') }
  const first = commitAuto(dir, input)
  const second = commitAuto(dir, input)
  assert.equal(second.history.length, first.history.length)
  assert.equal(second.wallpaperId, first.wallpaperId)
})