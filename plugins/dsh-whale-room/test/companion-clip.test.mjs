import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveClip, CLIP_FALLBACK } from '../src/client/video-character.js'

/** 模拟「有哪些素材可用」。 */
const has = (...names) => (n) => names.includes(n)

test('素材存在时直接用，不走 fallback', () => {
  assert.equal(resolveClip('sit', has('sit', 'sleeping')), 'sit')
})

test('语义名和文件名不一致时走映射（sleep → sleeping）', () => {
  assert.equal(resolveClip('sleep', has('sleeping')), 'sleeping')
})

test('映射目标也不可用时退回 idle', () => {
  assert.equal(resolveClip('sleep', has('idle')), 'idle')
})

test('空名退回 idle', () => {
  assert.equal(resolveClip(null, has('idle')), 'idle')
  assert.equal(resolveClip('', has('idle')), 'idle')
  assert.equal(resolveClip(undefined, has('idle')), 'idle')
})

test('完全未知的名字退回 idle', () => {
  assert.equal(resolveClip('nonexistent-clip', has('idle')), 'idle')
})

test('★ 素材做好后不用改代码 —— 文件放进去就生效', () => {
  // 一开始只有 idle
  assert.equal(resolveClip('sit', has('idle')), 'idle')
  // 后来 sit 做好了
  assert.equal(resolveClip('sit', has('sit', 'idle')), 'sit',
    'sit 存在时应该直接用它')
})

test('fallback 表里没有链式引用', () => {
  const targets = new Set(Object.values(CLIP_FALLBACK))
  const chained = [...targets].filter((t) => t in CLIP_FALLBACK)
  assert.deepEqual(chained, [], `不该有链式引用: ${chained.join(', ')}`)
})

test('素材齐全时所有活动都能解析到自己', () => {
  // 100 个素材渲染后的完整列表（按 catalog）
  const ALL = [
    'idle', 'idle-breathe', 'idle-hum', 'idle-look-around', 'idle-sway', 'idle-fidget',
    'idle-stretch-hands', 'idle-tail-wag', 'idle-tiptoe', 'idle-cold',
    'sit', 'sit-swing', 'sit-hug-tail', 'kneel', 'lie-down', 'sleeping', 'wake-up', 'get-up',
    'daydream', 'listen-music', 'cold-breathe', 'look-out-window',
    'typing', 'reading', 'working-hum', 'done-stretch', 'error-shrug',
    'loading-wait', 'success-pose', 'fail-slump',
    'laugh', 'shy', 'surprised', 'sleepy', 'smug', 'jealous', 'sad', 'angry',
    'cry', 'confused', 'worried', 'nervous', 'embarrassed', 'grateful', 'excited',
    'proud', 'relieved', 'bored', 'scared', 'disgusted', 'stubborn', 'moved',
    'greet', 'wave-both', 'talk', 'think', 'think-hard', 'heart-hands', 'thumbs-up',
    'point', 'clap', 'bow', 'salute', 'handshake', 'high-five', 'cheer',
    'pray-wish', 'beckon', 'facepalm', 'scratch-head', 'rub-eyes',
    'count-fingers', 'tick-check', 'applause',
    'nod', 'shake-head', 'tilt-head', 'look-up', 'look-down', 'blink-slow',
    'wink', 'puff-cheeks', 'yawn', 'sneeze', 'hum-note', 'listen',
    'walk', 'walk-fast', 'walk-sneak', 'walk-back', 'walk-proud',
    'run', 'hop', 'jump', 'spin', 'turn-around', 'crawl', 'stumble', 'backpedal',
  ]
  const exists = has(...ALL)
  const activities = [
    'idle', 'idle-hum', 'idle-look-around', 'idle-fidget', 'idle-sway',
    'daydream', 'listen-music', 'sit', 'sit-hug-tail', 'sleeping', 'typing', 'reading',
  ]
  for (const a of activities) {
    assert.equal(resolveClip(a, exists), a, `${a} 应该解析到自己`)
  }
})
