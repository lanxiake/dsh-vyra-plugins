// `lib/live/sns.js` —— 朋友圈页的纯函数：帖子归一、九宫格版式、四种「空」、诚实性文案。
//
// 这一页最容易说错的话都在这里判定，所以逐条钉：
//   1. 认不出的条目（没有 tid / 时间不是合法的 unix 秒）**不画**，也不猜；
//   2. 「未缓存」是媒体的常态，不是错误——`cached` 只认显式的 `true`；
//   3. 四种「空」互不相同，且**失败不许长成「没有朋友圈」**；整库一条都解析不出来时更不许；
//   4. 分页的列表不说「共 N 条」（`countNote`），解析失败要说「N 条无法解析」（`skippedNote`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import {
  EMPTY_COPY,
  EMPTY_REASONS,
  MEDIA_PLACEHOLDER_HINT,
  MEDIA_PLACEHOLDER_LABEL,
  PAGE_SIZE,
  POST_TYPES,
  POST_TYPE_LABELS,
  countNote,
  emptyReason,
  emptyView,
  mergePosts,
  normalizeLocation,
  normalizeMedia,
  postAge,
  skippedNote,
  snsPost,
  snsPosts,
  snsUsernames,
} from '../../lib/live/sns.js'

// 九宫格的**版式规则**住在 `media-grid.js` 里，而那个文件 import 了 `../react.js`
// （`import 'react'`，只有宿主提供）。规则本身是纯函数，所以这里把那两行源码当模块求值：
// 不把 React 拖进 node，也不在测试里抄一份同样的数字（抄一份就测不出真源码改错）。
const GRID_SOURCE = readFileSync(
  new URL('../../src/live/components/media-grid.js', import.meta.url),
  'utf8',
)
const gridRules = (() => {
  const body = GRID_SOURCE
    .slice(GRID_SOURCE.indexOf('export function gridColumns'), GRID_SOURCE.indexOf('export function PlaceholderTile'))
    .replace(/export /g, '')
  assert.ok(body.includes('gridLayout') && body.includes('gridColumns'), 'media-grid.js 里要有这两个规则函数')
  // eslint-disable-next-line no-new-func
  return new Function(`${body}\nreturn { gridColumns, gridLayout }`)()
})()
const { gridColumns, gridLayout } = gridRules

// 2026-01-15 20:00 Asia/Shanghai（用 fixed 的「现在」算相对时间，测试不随日期漂）。
const NOW = 1_768_478_400 + 60

const RAW = {
  id: '13600000000000000001',
  tid: '41',
  username: 'wxid_friend_a',
  name: '小王',
  time: 1_768_478_400,
  text: '今天天气不错',
  type: 1,
  media: [],
  likes: ['小李', '', '  '],
  comments: [
    { id: '9001', username: 'wxid_b', nickname: '小李', content: '好看！' },
    { id: '9002', username: 'wxid_c', nickname: '小周', content: '   ' },
  ],
  location: null,
}

test('snsPost：一条帖子归一（昵称、时间、赞、评论都在）', () => {
  const post = snsPost(RAW, { now: NOW })
  assert.ok(post)
  assert.equal(post.key, '41', 'key 用 tid（侧车的帖子唯一键）')
  assert.equal(post.name, '小王')
  assert.equal(post.username, 'wxid_friend_a')
  assert.equal(post.time, 1_768_478_400)
  assert.equal(post.dayLabel, '2026-01-15')
  assert.equal(post.timeLabel, '20:00')
  assert.equal(post.newness, '1 分钟前')
  assert.deepEqual(post.likes, ['小李'], '空名字丢掉，不画一个逗号')
  assert.deepEqual(post.comments.map((c) => c.nickname), ['小李'], '空正文的评论不算一条')
  assert.equal(post.comments[0].content, '好看！')
  assert.equal(post.location, null)
  assert.equal(post.typeLabel, '')
})

test('snsPost：认不出的条目返回 null，不猜', () => {
  assert.equal(snsPost(null), null)
  assert.equal(snsPost({}), null)
  assert.equal(snsPost({ ...RAW, tid: '' }), null, '没有 tid 当不了 key')
  assert.equal(snsPost({ ...RAW, username: '' }), null, '没有发布者')
  assert.equal(snsPost({ ...RAW, time: 0 }), null, '0 秒不是合法时间')
  assert.equal(snsPost({ ...RAW, time: 1_768_478_400_000 }), null, '毫秒时间戳要拒（不然排到几千年后）')
  assert.equal(snsPost({ ...RAW, time: 'abc' }), null)
  assert.deepEqual(snsPosts([RAW, null, 7]), [snsPost(RAW)].filter(Boolean), '坏条目跳过，好的留下')
})

test('normalizeMedia：cached 只认显式的 true（没缓存是常态，不是错误）', () => {
  const media = normalizeMedia([
    { url: 'http://x/a.jpg', thumb: 'http://x/a_t.jpg', md5: 'a'.repeat(32), kind: 'image', cached: false },
    { url: 'http://x/v.mp4', thumb: 'http://x/v_t.jpg', kind: 'video', cached: 'true' },
    { url: 'http://x/b.jpg' },
    null,
  ])
  assert.equal(media.length, 3, '坏值跳过')
  assert.equal(media[0].cached, false)
  assert.equal(media[0].src, '', '没缓存就没有 src（页面画「未缓存」）')
  assert.equal(media[1].cached, false, '字符串 "true" 不算（只有侧车确认的 true 才算）')
  assert.equal(media[1].kind, 'video')
  assert.equal(media[2].md5, '')
  assert.deepEqual(media.map((m) => m.key), ['0', '1', '2'], '键在这一条帖子里唯一')
  // 升级路径：将来 judge_media 给出文件时，这里自动开始给 src。
  const cached = normalizeMedia([{ url: 'http://x/c.jpg', cached: true, src: '/api/wechat-live/sns-media?x=1' }])
  assert.equal(cached[0].cached, true)
  assert.equal(cached[0].src, '/api/wechat-live/sns-media?x=1')
  assert.equal(MEDIA_PLACEHOLDER_LABEL, '未缓存')
  assert.ok(MEDIA_PLACEHOLDER_HINT.includes('不保存在本机'))
})

test('normalizeLocation：有哪几段画哪几段；一个都没有时是 null', () => {
  assert.equal(normalizeLocation(null), null)
  assert.equal(normalizeLocation({}), null)
  const full = normalizeLocation({
    poiName: '西湖', poiAddress: '浙江省杭州市西湖区', city: '杭州', country: '中国',
    latitude: 30.2461, longitude: 120.1466,
  })
  assert.equal(full.title, '西湖')
  assert.equal(full.detail, '浙江省杭州市西湖区')
  assert.equal(full.coords, '30.2461, 120.1466')
  const city = normalizeLocation({ city: '上海' })
  assert.deepEqual(city, { title: '上海', detail: '', coords: '' }, '只有城市时 title 就是城市')
  const coords = normalizeLocation({ latitude: 0, longitude: 0 })
  assert.equal(coords, null, '(0,0) 不是「不知道」的证据——WeFlow 也只在有值时才给')
})

test('postAge：只说手上真有的时间', () => {
  assert.equal(postAge(NOW, NOW), '刚刚')
  assert.equal(postAge(NOW - 120, NOW), '2 分钟前')
  assert.equal(postAge(NOW - 6 * 3600, NOW), '今天 14:01', '超过一小时就说几点')
  assert.equal(postAge(0, NOW), '', '不合法的时间不给字')
})

test('mergePosts：「加载更多」按 key 去重', () => {
  const a = snsPost({ ...RAW, tid: '1' })
  const b = snsPost({ ...RAW, tid: '2' })
  const c = snsPost({ ...RAW, tid: '3' })
  assert.deepEqual(mergePosts([a, b], [b, c]).map((p) => p.key), ['1', '2', '3'], '重叠的那条只留一份')
  assert.deepEqual(mergePosts(null, [a]), [a])
  assert.deepEqual(mergePosts([a], null), [a])
})

test('gridColumns / gridLayout：1 / 2 / 3 / 4 / 9 的版式（只在这里算一次）', () => {
  assert.equal(gridColumns(1), 1)
  assert.equal(gridColumns(2), 2)
  assert.equal(gridColumns(3), 3)
  assert.equal(gridColumns(4), 2, '4 张是 2×2（微信的版式）')
  assert.equal(gridColumns(9), 3)
  for (const n of [5, 6, 7, 8]) assert.equal(gridColumns(n), 3, `${n} 张也是 3 列`)
  assert.deepEqual(
    [0, 1, 2, 3, 4, 9].map(gridLayout),
    ['none', '1', '2', '3', '4', 'many'],
  )
})

test('skippedNote：N 条无法解析要单独说出来', () => {
  assert.equal(skippedNote(0), '', '一条都没坏时不画')
  assert.equal(skippedNote(null), '')
  assert.match(skippedNote(3), /3 条.*无法解析/u)
  assert.match(skippedNote(3), /所以这里没有它们/u, '要说清「它们不在列表里」')
  assert.match(skippedNote(2, 'filtered'), /这次筛选到的范围里/u)
})

test('countNote：分页的列表不说「共 N 条」', () => {
  assert.equal(countNote({ shown: 0, total: 0, hasMore: false }), '')
  const more = countNote({ shown: 20, total: 57, hasMore: true })
  assert.match(more, /已显示 20 条/u)
  assert.match(more, /还有更多/u)
  assert.ok(!/57/u.test(more), `还没翻完时不能说总数（会让人以为列表少了）：${more}`)
  const end = countNote({ shown: 57, total: 57, hasMore: false })
  assert.match(end, /到底了/u)
  assert.match(end, /共 57 条/u, '翻到底了才给总数')
  assert.equal(countNote({ shown: 5, total: null, hasMore: false }), '已显示 5 条 · 到底了')
})

test('emptyReason：四种「空」分开，失败不许长成「没有朋友圈」', () => {
  const fail = (code, extra = {}) => ({ code, ...extra })
  assert.equal(emptyReason({ status: 'loading', account: 'wxid_me' }), 'loading')
  assert.equal(emptyReason({ status: 'idle', account: 'wxid_me' }), 'loading')
  assert.equal(emptyReason({ status: 'idle', account: null }), 'no-account')
  assert.equal(emptyReason({ status: 'error', account: 'wxid_me', error: fail('env_not_ready') }), 'env')
  assert.equal(emptyReason({ status: 'error', account: 'wxid_me', error: fail('db_error') }), 'db')
  assert.equal(emptyReason({
    status: 'error', account: 'wxid_me', error: fail('tool_error', { error_code: 'db_error' }),
  }), 'db', '真正挂在 error_code 上的码优先于 tool_error')
  assert.equal(emptyReason({ status: 'error', account: 'wxid_me', error: fail('timeout') }), 'error')
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 3 }), 'ready')
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 0 }), 'no-posts')
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 0, filtered: true }), 'no-match')
  assert.equal(
    emptyReason({ status: 'ready', account: 'wxid_me', count: 0, skipped: 12 }),
    'error',
    '整库一条都解析不出来时**不许**说「没有朋友圈」',
  )
  assert.deepEqual([...EMPTY_REASONS], ['env', 'db', 'no-posts', 'error'])
  // 四种说法互不相同，而且「没有朋友圈」那句话只在 `no-posts` 里。
  const titles = EMPTY_REASONS.map((reason) => EMPTY_COPY[reason].title)
  assert.equal(new Set(titles).size, titles.length, `四种空态的标题必须不同：${titles.join(' | ')}`)
})

test('emptyView：每种空态的画法与原文', () => {
  const env = emptyView({
    status: 'error', account: 'wxid_me',
    error: { code: 'env_not_ready', message: '环境前置检查未通过：微信未运行' },
  })
  assert.equal(env.reason, 'env')
  assert.match(env.title, /微信没运行/u)
  assert.match(env.detail, /环境前置检查未通过/u, '原始原因要带上')

  const db = emptyView({
    status: 'error', account: 'wxid_me',
    error: { code: 'db_error', message: '读取朋友圈数据库失败：OperationalError: unable to open' },
  })
  assert.equal(db.reason, 'db')
  assert.match(db.hint, /打开一次朋友圈/u, '要说下一步做什么')
  assert.notEqual(db.title, env.title, '两种失败的说法必须不同')

  const none = emptyView({ status: 'ready', account: 'wxid_me', count: 0 })
  assert.equal(none.reason, 'no-posts')
  assert.match(none.title, /没有朋友圈/u)
  assert.equal(none.detail, '', '真没有的时候没有原文要露')

  const invalid = emptyView({
    status: 'error', account: 'wxid_me',
    error: { code: 'timeout', message: '侧车 15 秒没有回应' },
  })
  assert.equal(invalid.reason, 'error')
  assert.match(invalid.detail, /侧车 15 秒没有回应/u)

  const allBad = emptyView({ status: 'ready', account: 'wxid_me', count: 0, skipped: 9 })
  assert.equal(allBad.reason, 'error')
  assert.ok(!/没有朋友圈/u.test(allBad.title), '读不懂不等于没有')
  assert.match(allBad.detail, /9 条/u)

  // 失败时**绝不**说「没有朋友圈」——这一页的诚实性底线。
  for (const view of [env, db, invalid, allBad]) {
    assert.ok(!/^没有朋友圈$/u.test(view.title), `失败不许伪装成「没有朋友圈」：${view.title}`)
  }
})

test('snsUsernames：认不出的行丢掉，名字回落到「未命名」', () => {
  const rows = [
    { username: 'wxid_a', name: '小王', posts: 12 },
    { username: 'wxid_b', name: 'wxid_b', posts: 0 },
    { username: '', name: '没有 id' },
    null,
  ]
  assert.deepEqual(snsUsernames(rows), [
    { username: 'wxid_a', name: '小王', posts: 12 },
    { username: 'wxid_b', name: '未命名', posts: 0 },
  ])
})

test('常量：类型标签与分页大小', () => {
  assert.equal(POST_TYPES.video, 15)
  assert.equal(POST_TYPE_LABELS[15], '视频')
  assert.equal(POST_TYPE_LABELS[7], '分享')
  assert.equal(PAGE_SIZE, 20)
})
