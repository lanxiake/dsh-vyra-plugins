// `lib/live/sns.js` —— 朋友圈页的纯函数：帖子归一、九宫格版式、四种「空」、诚实性文案。
//
// 这一页最容易说错的话都在这里判定，所以逐条钉：
//   1. 认不出的条目（没有 tid / 时间不是合法的 unix 秒）**不画**，也不猜；
//   2. 「未缓存」是媒体的常态，不是错误——`cached` 只认显式的 `true`；
//   3. 四种「空」互不相同，且**失败不许长成「没有朋友圈」**；整库一条都解析不出来时更不许；
//   4. 分页的列表不说「共 N 条」（`countNote`），解析失败要说「N 条无法解析」（`skippedNote`）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  EMPTY_COPY,
  EMPTY_REASONS,
  MEDIA_PLACEHOLDER_HINT,
  MEDIA_PLACEHOLDER_LABEL,
  PAGE_SIZE,
  POST_TYPES,
  POST_TYPE_LABELS,
  UNNAMED,
  countNote,
  emptyReason,
  emptyView,
  mergePosts,
  normalizeLocation,
  normalizeMedia,
  postAge,
  skippedNote,
  snsPage,
  snsPost,
  snsPosts,
  snsUsernames,
} from '../../lib/live/sns.js'
import { dayText, clockText } from '../../lib/live/resources.js'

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
// 只用到「一分钟前 / 六小时前」这种**相对**差，钟点本身从 `clockText` 推（见 `postAge` 那条）。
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
  assert.equal(snsPost({ ...RAW, time: 0 }), null, '0 秒不是合法时间')
  assert.equal(snsPost({ ...RAW, time: 1_768_478_400_000 }), null, '毫秒时间戳要拒（不然排到几千年后）')
  assert.equal(snsPost({ ...RAW, time: 'abc' }), null)
  assert.deepEqual(snsPosts([RAW, null, 7]), [snsPost(RAW)].filter(Boolean), '坏条目跳过，好的留下')
})

// 没有显示名（通讯录里没有他）**不是**认不出：整条丢掉等于说「这条朋友圈不存在」。
test('snsPost：没有 username 照样画，用显式的 hasName 标记，不靠比字面量', () => {
  const bare = snsPost({ ...RAW, username: '', name: '' }, { now: NOW })
  assert.ok(bare, '没有发布者也要画出来（丢一条就是「少了一条朋友圈」）')
  assert.equal(bare.username, '')
  assert.equal(bare.hasName, false, '显式字段：页面据此决定怎么称呼，不去比 `name === "未命名"`')
  assert.equal(bare.name, UNNAMED)
  assert.equal(bare.key, '41')

  const named = snsPost(RAW, { now: NOW })
  assert.equal(named.hasName, true)
  assert.equal(named.name, '小王')
  // 侧车的 `name` 只是把 username 抄了一遍：那也算「没有显示名」，但保留 username 给共用件用。
  const same = snsPost({ ...RAW, name: 'wxid_friend_a' }, { now: NOW })
  assert.equal(same.hasName, false, 'name 与 username 相同 = 没有显示名')
  assert.equal(same.username, 'wxid_friend_a', 'raw username 还在，交给 Avatar 自己回落')
})

test('snsPage：「页面这一层丢掉的」必须计数，不能悄悄消失', () => {
  // 侧车说 total 3，三条都拿到了，但其中两条认不出（没有 tid / 时间写到毫秒）。
  const page = snsPage([RAW, { ...RAW, tid: '' }, { ...RAW, tid: '42', time: 1_768_478_400_000 }], { now: NOW })
  assert.deepEqual(page.posts.map((post) => post.key), ['41'], '能画的还是那一条')
  assert.equal(page.dropped, 2, '丢掉的两条要报出来（调用方并进 skipped）')
  assert.equal(snsPage([RAW, null]).posts.length, 1)
  assert.equal(snsPage([RAW, null]).dropped, 1, 'null 也是「拿到一条、画不出来」')
  assert.deepEqual(snsPage(null), { posts: [], dropped: 0 })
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
  // 升级路径：`judge_media` 升级后回 `{cached: True, src: …}`——**字段名就是 `src`**
  // （`vyra_sns.py` 的文档、这里、`media-grid.js` 的 `MediaTile` 三处同一个词）。
  const cached = normalizeMedia([{ url: 'http://x/c.jpg', cached: true, src: '/api/wechat-live/sns-media?x=1' }])
  assert.equal(cached[0].cached, true)
  assert.equal(cached[0].src, '/api/wechat-live/sns-media?x=1')
  // 名不对（曾经写成 `file`）：`cached: true` 却没有地址 → 照样是「未缓存」。
  // 这就是为什么字段名必须三处一致——不一致不会报错，只会让每一块砖永远画「未缓存」。
  const wrongName = normalizeMedia([{ url: 'http://x/d.jpg', cached: true, file: 'C:/x/d.jpg' }])
  assert.equal(wrongName[0].src, '', '页面只认 src')
  const grid = readFileSync(new URL('../../src/live/components/media-grid.js', import.meta.url), 'utf8')
  assert.match(grid, /const src = item\?\.src/u, 'MediaTile 与这里读的是同一个字段名')
  assert.ok(!/item\??\.file\b/u.test(grid), 'MediaTile 不认 `file`（字段名只有一个）')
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
  // 「超过一小时就说几点」——**期望值从同一个格式函数推出来**，不写死 `14:01`：
  // 钟点是 `stats.js` 的 `TIME_ZONE`（Asia/Shanghai）算的，写死就成了「测试自己另抄一份时区」，
  // 换掉那一个常量或者换台机器跑，红的会是测试而不是代码。下面那条 `TIME_ZONE` 用例才管时区。
  const sixHoursAgo = NOW - 6 * 3600
  assert.equal(postAge(sixHoursAgo, NOW), `今天 ${clockText(sixHoursAgo)}`, '超过一小时就说几点')
  assert.equal(dayText(sixHoursAgo), dayText(NOW), '前置：6 小时前还是同一天（否则「今天」不成立）')
  assert.equal(postAge(0, NOW), '', '不合法的时间不给字')
})

test('postAge / dayText / clockText 用的是同一个固定时区，换进程 TZ 也一致', () => {
  // 这一页的「哪天 / 几点」必须与资源页、聊天页同一套口径（`lib/live/sns.js` 文件头）。
  // 它写的是 `Asia/Shanghai`（`stats.js` 的 `TIME_ZONE`），所以**不受进程 TZ 影响**：
  // 同一秒在两台机器上算出同一个钟点。这条曾经只靠「跑测试的那台机器恰好是上海时区」成立。
  const probe = fileURLToPath(new URL('./time-range-probe.mjs', import.meta.url))
  const readDay = (tz) => {
    const res = spawnSync(process.execPath, [probe], { encoding: 'utf8', env: { ...process.env, TZ: tz } })
    assert.equal(res.status, 0, `${tz} 下探针失败：${res.stdout}${res.stderr}`)
    const last = JSON.parse(res.stdout.trim().split('\n').at(-1))
    assert.ok(last.today, '探针要给出「今天」的两个边界')
    return last.today
  }
  const shanghai = readDay('Asia/Shanghai')
  assert.deepEqual(readDay('UTC'), shanghai, '进程 TZ=UTC 时算出来的「哪天」也要和上海一样')
  assert.deepEqual(readDay('America/New_York'), shanghai, '纽约时区同理')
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
    // 跟 WeFlow 的 `grid-N` 同名：7 张以上是 `9`（那边没有 `many` 这一档）。
    ['none', '1', '2', '3', '4', '9'],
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
  // **失败先于「没有账号」**：账号取不到的时候同样可能已经拿到了一个真实的失败。
  // 先判 `no-account` 的话，「微信没运行」「库打不开」就永远到不了人眼前。
  assert.equal(emptyReason({ status: 'error', account: null, error: fail('env_not_ready') }), 'env',
    '没有账号 + 真实的失败：说失败，不说「还没有可以看的微信账号」')
  assert.equal(emptyReason({ status: 'error', account: null, error: fail('db_error') }), 'db')
  assert.equal(emptyReason({ status: 'error', account: null, error: fail('timeout') }), 'error')
  assert.equal(emptyReason({ status: 'error', account: 'x', error: fail('env_not_ready') }), 'env',
    '有账号 + 失败：照样说失败')
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 3 }), 'ready')
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 0 }), 'no-posts')
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 0, filtered: true }), 'no-match')
  assert.equal(
    emptyReason({ status: 'ready', account: 'wxid_me', count: 0, skipped: 12 }),
    'error',
    '整库一条都解析不出来时**不许**说「没有朋友圈」',
  )
  assert.equal(
    emptyReason({ status: 'ready', account: 'wxid_me', count: 0, total: 3 }),
    'error',
    '侧车说有 3 条、能画 0 条：那是读不懂，不是「没有朋友圈」（哪怕 skipped 没数到）',
  )
  assert.equal(emptyReason({ status: 'ready', account: 'wxid_me', count: 0, total: 0 }), 'no-posts')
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

  // 侧车说有 3 条、能画 0 条、又没带 `skipped`：仍然是「读不懂」，要把那个 3 说出来。
  const swallowed = emptyView({ status: 'ready', account: 'wxid_me', count: 0, total: 3, skipped: 2 })
  assert.equal(swallowed.reason, 'error')
  assert.ok(!/没有朋友圈/u.test(swallowed.title), '丢了一条不等于一条都没有')
  assert.match(swallowed.detail, /2 条/u, '页面自己丢的也与侧车的加在一起说')

  // 没有账号 + 一个真实的失败：**不许**说成「还没有可以看的微信账号」。
  const noAccount = emptyView({
    status: 'error', account: null,
    error: { code: 'env_not_ready', message: '环境前置检查未通过：微信未运行' },
  })
  assert.equal(noAccount.reason, 'env')
  assert.match(noAccount.title, /微信没运行/u)
  assert.ok(!/还没有可以看的微信账号/u.test(noAccount.title), '失败不许伪装成「没有账号」')

  // 失败时**绝不**说「没有朋友圈」——这一页的诚实性底线。
  for (const view of [env, db, invalid, allBad, noAccount]) {
    assert.ok(!/^没有朋友圈$/u.test(view.title), `失败不许伪装成「没有朋友圈」：${view.title}`)
  }
})

test('snsUsernames：认不出的行丢掉，名字回落到「未命名」（文案只有一份）', () => {
  const rows = [
    { username: 'wxid_a', name: '小王', posts: 12 },
    { username: 'wxid_b', name: 'wxid_b', posts: 0 },
    { username: '', name: '没有 id' },
    null,
  ]
  assert.deepEqual(snsUsernames(rows), [
    { username: 'wxid_a', name: '小王', posts: 12 },
    { username: 'wxid_b', name: UNNAMED, posts: 0 },
  ])
})

test('常量：类型标签与分页大小', () => {
  assert.equal(POST_TYPES.video, 15)
  assert.equal(POST_TYPE_LABELS[15], '视频')
  assert.equal(POST_TYPE_LABELS[7], '分享')
  // 一页 60 条（用户第 3 条：这个号有 235 条朋友圈，一页 20 条时
  // 打开只看到 20 条，更早的都压在后面，用户以为"没刷新到"）。
  // 断言的是"够看到最近一段时间"，不是那个具体数字——以后调大不该红，
  // 调小到 20 那一档才该红。
  assert.ok(PAGE_SIZE >= 40, `一页至少 40 条（现在是 ${PAGE_SIZE}）；20 条连一周的量都不够`)
})
