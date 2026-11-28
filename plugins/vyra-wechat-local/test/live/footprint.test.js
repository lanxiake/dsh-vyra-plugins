// `lib/live/footprint.js` —— 我的足迹页的**纯逻辑**：群前缀、实体、@ 高亮、一句话。
//
// 这一页最容易做错的两件事，都在这里钉住，而且测试写在实现之前：
//
//   1. **贪心剥前缀会把真话说没**。群里正文是 `wxid_abc:\n你好` / `张三:\n…`（`wechat_core`
//      的 `_PREFIX_RE` 那两种形态），但「原文本来就是 `note: buy milk`」这种不该被剥。
//      所以规则是**只剥已知发送人的那一行**，判不出来就原样留着；剥完之后为空才算空消息。
//   2. **把不是 @ 的 `@` 也高亮**。邮箱 `a@b.com`、`@全体成员`、`@所有人` 都不是「在叫我」，
//      高亮它们会让整页的黄色标记失去意义。
//
// 还有两条与 `stats.js` 同一个纪律：日界按 **Asia/Shanghai** 算、**与进程时区无关**。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  MENTION_ALL,
  SENDER_PREFIX_MAX,
  chunkLine,
  dayNote,
  dayStartSeconds,
  emptyNote,
  footprintFromMessage,
  isMentionAll,
  mentionCount,
  normalizeContent,
  rangeLine,
  splitMentions,
  stripSenderPrefix,
  totalNote,
} from '../../lib/live/footprint.js'

// ---------------------------------------------------------------------------
// 1. 群前缀 + 实体
// ---------------------------------------------------------------------------

test('群前缀被剥掉，实体被解码：brief 里那一行', () => {
  // `张三:` + 换行 + `&amp;你好` → `&你好`。前缀与实体是两个独立的问题，一起验一次。
  // ⚠️ 发送人清单**必须给**：没有清单时「张三」只是四个汉字，分不清是发送人还是正文
  // （见文件头第 1 条，以及下面那条「没有清单时只剥 id 形态」）。
  assert.equal(normalizeContent('张三:\n&amp;你好', { names: ['张三'] }), '&你好')
  // 真实群里更常见的是 id 形态：没有清单也认得出。
  assert.equal(normalizeContent('wxid_zhangsan:\n&amp;你好'), '&你好')
})

test('前缀只剥**已知发送人**的那一行：未知的 `note:` 是原文，一个字都不能动', () => {
  // 这是「贪心剥前缀」的死亡案例：`note:` 不是微信塞的发送人前缀，它就是用户打的字。
  const names = ['张三', 'wxid_zhangsan']
  assert.equal(normalizeContent('note: buy milk', { names }), 'note: buy milk')
  // `wxid_zhangsan:` 在 names 里 → 剥掉发送人、留下正文（同行与换行两种形态都要剥）。
  assert.equal(normalizeContent('wxid_zhangsan:\n明天见', { names }), '明天见')
  assert.equal(normalizeContent('wxid_zhangsan: 明天见', { names }), '明天见')
  // 前缀是正文的一截、后面没有正文（空正文）时它仍然是前缀；这里不是「只有前缀」那一档，
  // 因为 `note:` 根本不被认成前缀。
  assert.equal(normalizeContent('note:', { names }), 'note:')
})

test('没有发送人清单时只剥**id 形态**的前缀（`wxid_…` / `@chatroom`），名字形态一律不剥', () => {
  // 单聊/群都可能带 `wxid_xxx:`；而「张三:」没有清单就分不清是全名还是正文，宁可不剥。
  // 页面**整条路径**上都没有清单（侧车 `live_footprint` 的 `byTalker` 里没有发送人），
  // 所以这里的实际规则就是「只剥 id 形态，显示名一律留」——复审 C4 的结论。
  assert.equal(normalizeContent('wxid_abc123:\n在吗'), '在吗')
  assert.equal(normalizeContent('123456@chatroom:\n开会了'), '开会了')
  assert.equal(normalizeContent('张三:\n在吗'), '张三: 在吗', '没有清单时不猜「张三」是发送人')
  // 报告曾经声称「有清单时剥显示名」——页面路径上没有人传清单，这条只是把口子留着；
  // 传了清单仍然剥（将来真把发送人带下来时不必改实现）。
  assert.equal(normalizeContent('张三:\n在吗', { names: ['张三'] }), '在吗')
  // 超长的「前缀」不是前缀（`SENDER_PREFIX_MAX` 是护栏）：真实 wxid 最长 32 位左右。
  // ⚠️ 这条用 `stripSenderPrefix` 判（它保留原文），不用 `normalizeContent` 判：后者会把换行
  // 压成空格，`'…:\n正文'`（没剥）与 `'…: 正文'`（剥了但正文为空）看起来一样，断言就空了。
  const long = `${'a'.repeat(SENDER_PREFIX_MAX + 1)}:\n正文`
  assert.equal(stripSenderPrefix(long, { names: ['a'.repeat(SENDER_PREFIX_MAX + 1)] }), null)
  // 刚好等于上限的仍算前缀：护栏不该误伤边界。
  const edge = `${'a'.repeat(SENDER_PREFIX_MAX)}:\n正文`
  assert.deepEqual(stripSenderPrefix(edge, { names: ['a'.repeat(SENDER_PREFIX_MAX)] }),
    { sender: 'a'.repeat(SENDER_PREFIX_MAX), body: '正文' })
})

test('`\\r\\n` 分隔的前缀照剥：老的群正文里是 CRLF（复审 C5）', () => {
  // `wechat_core._PREFIX_RE` 的 `\\n` 前面允许 `\\s`（含 `\\r`），所以 `wxid_abc:\\r\\n你好`
  // 是真实存在的形态。只认 `\\n` 时它既不剥前缀、又把 CRLF 压成一个空格——用户会在正文里
  // 读到「wxid_abc: 你好」，@ 那一侧也会把前缀里的 id 画成一个片段。
  assert.equal(normalizeContent('wxid_abc:\r\n你好'), '你好')
  assert.deepEqual(stripSenderPrefix('wxid_abc:\r\n你好'), { sender: 'wxid_abc', body: '你好' })
  assert.equal(normalizeContent('123456@chatroom:\r\n@小王 看下'), '@小王 看下')
  // 实体先解再剥：`&nbsp;` 不影响带 `\\r\\n` 的前缀。
  assert.equal(normalizeContent('wxid_abc:\r\n&nbsp;&amp;你好'), '&你好')
  // 页面高亮：前缀剥掉之后，前缀里的 id 不会出现在片段里。
  assert.deepEqual(splitMentions(normalizeContent('wxid_abc:\r\n@小王 看下')).map((part) => part.text),
    ['@小王', ' 看下'])
  // 只有前缀（`wxid_abc:\r\n`）也算空正文，不是一行带 `\r` 的空气泡。
  assert.equal(normalizeContent('wxid_abc:\r\n'), '[空消息]')
})

test('实体解码：`&amp;` / `&#39;` / `&lt;` / `&gt;` / `&quot;` / `&nbsp;`', () => {
  assert.equal(normalizeContent('a &amp; b'), 'a & b')
  assert.equal(normalizeContent("it&#39;s fine"), "it's fine")
  assert.equal(normalizeContent('1 &lt; 2 &gt; 0'), '1 < 2 > 0')
  assert.equal(normalizeContent('说&quot;好&quot;'), '说"好"')
  // `&nbsp;` 是空白：句中变空格、**两端**不留（否则「空消息」判定会被它骗过去）。
  assert.equal(normalizeContent('a&nbsp;&nbsp;b'), 'a  b')
  assert.equal(normalizeContent('&nbsp;你好&nbsp;'), '你好')
  // 只解一次：`&amp;lt;` 是原样的 `&lt;`，不能二次解码成 `<`。
  assert.equal(normalizeContent('&amp;lt;'), '&lt;')
  // 认不出的实体原样留着（不猜、不删）。
  assert.equal(normalizeContent('&unknown;'), '&unknown;')
})

test('空 → `[空消息]`：null / 空串 / 全空白 / 解完实体才变空 / 只剩前缀', () => {
  assert.equal(normalizeContent(null), '[空消息]')
  assert.equal(normalizeContent(undefined), '[空消息]')
  assert.equal(normalizeContent(''), '[空消息]')
  assert.equal(normalizeContent('   '), '[空消息]')
  assert.equal(normalizeContent('\n\n\t '), '[空消息]')
  assert.equal(normalizeContent('&nbsp;&nbsp;'), '[空消息]', '解完实体之后是空白')
  // 「只有前缀」：前缀是真的（在 names 里），剥完之后什么都不剩。
  assert.equal(normalizeContent('张三:\n', { names: ['张三'] }), '[空消息]')
  assert.equal(normalizeContent('wxid_abc:', { names: [] }), '[空消息]')  // 非字符串一律当空（侧车给了二进制 / 数字也不该炸出 `[object Object]`）。
  assert.equal(normalizeContent(Buffer.from('你好')), '[空消息]')
})

test('正文里的换行压成空格（一屏一块，不把行撑开），前后空白去掉', () => {
  assert.equal(normalizeContent('第一行\n第二行'), '第一行 第二行')
  assert.equal(normalizeContent('  你好  '), '你好')
})

// ---------------------------------------------------------------------------
// 2. @ 高亮
// ---------------------------------------------------------------------------

test('brief 里那一行：`你好@我 在吗` 切成三段，只有中间那段是 @', () => {
  const parts = splitMentions('你好@我 在吗', { names: ['我'] })
  assert.deepEqual(parts.map((p) => p.isMention), [false, true, false])
  assert.deepEqual(parts.map((p) => p.text), ['你好', '@我', ' 在吗'])
  // 把片段拼回去必须与原文**逐字相同**（切分的唯一硬约束：绝不吞字）。
  assert.equal(parts.map((p) => p.text).join(''), '你好@我 在吗')
})

test('@ 在正文最开头 / 最末尾都算', () => {
  const head = splitMentions('@张三 你看到了吗', { names: ['张三'] })
  assert.deepEqual(head.map((p) => p.isMention), [true, false])
  assert.equal(head[0].text, '@张三')
  assert.equal(head.map((p) => p.text).join(''), '@张三 你看到了吗')

  const tail = splitMentions('今天开会 @张三', { names: ['张三'] })
  assert.deepEqual(tail.map((p) => p.isMention), [false, true])
  assert.equal(tail[1].text, '@张三')
  assert.equal(tail.map((p) => p.text).join(''), '今天开会 @张三')

  // 整条就只有一个 @：只有一段，且是 mention。
  assert.deepEqual(splitMentions('@张三', { names: ['张三'] }), [{ text: '@张三', isMention: true }])
})

test('挨着的两个 @ 各自成段（中间没有非 @ 的片段）', () => {
  const parts = splitMentions('@张三@李四 快看', { names: ['张三', '李四'] })
  assert.deepEqual(parts.map((p) => [p.text, p.isMention]), [
    ['@张三', true],
    ['@李四', true],
    [' 快看', false],
  ])
  assert.equal(parts.map((p) => p.text).join(''), '@张三@李四 快看')
})

test('**不是 @ 的 `@`**：邮箱地址不高亮，且它一个片段都不切', () => {
  for (const text of ['发我 a@b.com', '请联系 zhangsan@example.com 谢谢', 'a@b.com']) {
    const parts = splitMentions(text, { names: ['张三'] })
    assert.deepEqual(parts, [{ text, isMention: false }], `${text} 里没有 @人`)
  }
})

test('`@全体成员` / `@所有人` 不是「在叫我」：不高亮，但页面上要说出来', () => {
  for (const text of ['@全体成员 明天九点集合', '@所有人 看群公告', '收到请回复@全体成员']) {
    const parts = splitMentions(text, { names: ['全体成员', '所有人'] })
    assert.deepEqual(parts, [{ text, isMention: false }], `${text} 不该高亮`)
  }
  assert.equal(isMentionAll('@全体成员 明天九点集合'), true)
  assert.equal(isMentionAll('@所有人'), true)
  assert.equal(isMentionAll('@张三'), false)
  assert.equal(isMentionAll(''), false)
  assert.ok(MENTION_ALL.includes('全体成员') && MENTION_ALL.includes('所有人'))
})

test('「叫全员」是**前缀**判定：`@全体成员们` / `@所有人吗` 只算全员，不算点人（复审 C2/C6）', () => {
  // 真实群里最常见的两个变体：名字那一段会多长出几个字。整串相等的写法会把它们**同时**
  // 算成「点人」与「叫全员」，页面于是同时说「你 @ 了 N 次人」和「另有 N 条 @ 了全员」。
  for (const text of [
    '@全体成员们 开会',
    '@所有人吗',
    '@所有人@全体成员',
    '@全体成员们',
    '@所有人呢？',
  ]) {
    assert.deepEqual(splitMentions(text, { names: ['全体成员'] }), [{ text, isMention: false }],
      `${text} 应当只算「叫全员」，一个黄块都不该有`)
    assert.equal(isMentionAll(text), true, `${text} 应当算「叫全员」`)
  }
  // 同一条消息里「叫全员」与「点人」同时出现：各归各的（@小王 是高亮，@全体成员 不是）。
  const mixed = splitMentions('收到@全体成员，@小王')
  assert.deepEqual(mixed.filter((part) => part.isMention).map((part) => part.text), ['@小王'])
  assert.equal(isMentionAll('收到@全体成员，@小王'), true)
  // **名字里含**这四个字、但不是以它开头：那不是叫全员（「@我们全体成员都到齐了」是在点
  // 一个叫「我们全体成员…」的人，子串匹配会把它误判成叫全员，整条消息就不高亮了）。
  for (const text of ['@我们全体成员都到齐了', '@我们所有人吗']) {
    assert.equal(isMentionAll(text), false, `${text} 不是在叫全员（名字不是以「全体成员」开头）`)
    assert.equal(mentionCount(splitMentions(text)), 1, `${text} 是点具体的人`)
  }
  // 反过来：只跟了这几个字的一部分，就不算全员（`@全体` / `@所有` 都不是那两种写法）。
  for (const text of ['@全体 开会', '@所有 看下', '@全体同胞']) {
    assert.equal(isMentionAll(text), false, `${text} 不是在叫全员`)
    assert.equal(mentionCount(splitMentions(text)), 1, `${text} 是点具体的人`)
  }
  // 两侧同一条判据：「高亮里一个都没有」与「isMentionAll 为真」必须同时成立。
  const row = footprintFromMessage({
    talker: 'room@chatroom', name: '项目群', time: Date.UTC(2026, 10, 28, 12) / 1000, type: 'text',
    text: '@全体成员们 开会', fromMe: true,
  })
  assert.equal(row.mentions, 0)
  assert.equal(row.atAll, true)
})

test('没有 @ 时只有一段；空文本不画片段', () => {
  assert.deepEqual(splitMentions('今天天气不错'), [{ text: '今天天气不错', isMention: false }])
  assert.deepEqual(splitMentions(''), [])
  assert.deepEqual(splitMentions(null), [])
  assert.deepEqual(splitMentions('   '), [{ text: '   ', isMention: false }])
})

test('中文里以「@」开头的非人名片段不算：`@` 后面什么都没有 / 是标点', () => {
  for (const text of ['价格 @ 100', '用力@', '邮箱 见 @ ']) {
    assert.deepEqual(splitMentions(text, { names: ['张三'] }).map((p) => p.isMention), [false],
      `${text} 里的 @ 后面不是名字，不该高亮`)
  }
  // 同一个名字出现两次都高亮。
  const parts = splitMentions('@张三 和 @张三', { names: ['张三'] })
  assert.deepEqual(parts.filter((p) => p.isMention).map((p) => p.text), ['@张三', '@张三'])
  assert.equal(mentionCount(parts), 2)
})

// ---------------------------------------------------------------------------
// 3. 页面要的那几句话（纯函数，不拼在组件里）
// ---------------------------------------------------------------------------

test('totalNote：不完整时说「这一批」，绝不报一个假总数', () => {
  assert.match(totalNote({ total: 12, totalExact: true, counted: 12 }), /12 条/)
  assert.doesNotMatch(totalNote({ total: null, totalExact: false, counted: 30 }), /一共 30 条/u)
  assert.match(totalNote({ total: null, totalExact: false, counted: 30 }), /30 条/u)
  assert.match(totalNote({ total: null, totalExact: false, counted: 30 }), /没扫全/u)
})

test('emptyNote / dayNote / rangeLine：四种「空」各有各的说法', () => {
  assert.match(emptyNote({ total: 0, totalExact: true, talkers: 0, skipped: 0 }), /一个字都没发/u)
  // 有「读不懂的正文」时不能说「一个字都没发」：那几句不计入，用户可能发过。
  assert.doesNotMatch(emptyNote({ total: 0, totalExact: true, skipped: 3 }), /一个字都没发/u)
  assert.match(emptyNote({ total: 0, totalExact: true, skipped: 3 }), /3 条/u)
  assert.match(emptyNote({ total: null, totalExact: false, counted: 5 }), /没扫全/u)
  assert.match(dayNote({ day: '2026-11-28', count: 12, byTalker: [] }), /2026-11-28/)
  assert.match(rangeLine('7d', { startDay: '2026-11-22', endDay: '2026-11-28' }), /近 7 天/u)
  assert.match(rangeLine('7d', { startDay: '2026-11-22', endDay: '2026-11-28' }), /11月22日/u)
})

test('footprintFromMessage：一条消息 → 一行；`atAll` 与 @ 的条数一起给出', () => {
  // 2026-11-28 20:00 上海 = 12:00Z（与 `stats.test.js` 的 `shanghai()` 同一个写法）。
  const evening = Date.UTC(2026, 10, 28, 12, 0, 0) / 1000
  const row = footprintFromMessage({
    talker: 'room@chatroom',
    name: '项目群',
    time: evening,
    type: 'text',
    text: '张三:\n@我 看下 &amp; 这个',
    fromMe: true,
  }, { names: ['张三', '我'] })
  assert.equal(row.text, '@我 看下 & 这个', '群前缀剥掉、实体解开')
  assert.equal(row.mentions, 1)
  assert.equal(row.atAll, false)
  assert.equal(row.day, '2026-11-28')
  assert.equal(row.hour, 20)
  assert.equal(row.name, '项目群')

  const all = footprintFromMessage({
    talker: 'room@chatroom', name: '项目群', time: evening, type: 'text',
    text: '@全体成员 明天见', fromMe: true,
  }, { names: [] })
  assert.equal(all.atAll, true)
  assert.equal(all.mentions, 0)
})

// ---------------------------------------------------------------------------
// 4. 时区：日界按上海算，**与进程 TZ 无关**（与 stats.test.js 同一条纪律）
// ---------------------------------------------------------------------------

test('时区与进程无关：TZ 改成 UTC / America/New_York / Asia/Shanghai 结论一致', () => {
  // 2026-01-01 00:00:00 上海 = UTC 2025-12-31 16:00:00；前一秒属于 2025-12-31。
  const midnight = Date.UTC(2025, 11, 31, 16, 0, 0) / 1000
  const lastSecond = midnight - 1
  const original = process.env.TZ
  const results = []
  try {
    for (const tz of ['UTC', 'America/New_York', 'Asia/Shanghai']) {
      process.env.TZ = tz
      results.push(JSON.stringify({
        start: dayStartSeconds(midnight),
        // 同一天的两端必须落进同一个 86400 秒的格子。
        span: midnight - dayStartSeconds(midnight),
        lastSpan: lastSecond - dayStartSeconds(lastSecond),
      }))
    }
  } finally {
    if (original === undefined) delete process.env.TZ
    else process.env.TZ = original
  }
  assert.equal(results[1], results[0], 'America/New_York 与 UTC 必须得出同一结果')
  assert.equal(results[2], results[0], 'Asia/Shanghai 与 UTC 必须得出同一结果')

  const parsed = JSON.parse(results[0])
  assert.equal(parsed.start, midnight, '上海 00:00:00 就是那一天的起点')
  assert.equal(parsed.span, 0)
  assert.equal(parsed.lastSpan, 86399, '23:59:59 是同一天的最后一秒')
  // 「近 7 天」的起点：往前数 6 个整数日，同一个 TZ 三种取值下必须一样（纯日历，不碰本地时区）。
  const sevenDays = Date.UTC(2025, 11, 26, 16, 0, 0) / 1000
  assert.equal(dayStartSeconds(sevenDays), sevenDays)

  const row = footprintFromMessage({
    talker: 'wxid_a', name: '小王', time: lastSecond, type: 'text', text: '跨年前一秒', fromMe: true,
  }, { names: [] })
  assert.equal(row.day, '2025-12-31')
  assert.equal(row.hour, 23)
})

test('dayStartSeconds 拒绝坏输入（不悄悄落到 1970）', () => {
  for (const value of [null, undefined, NaN, '1767225600', -1, 1e13]) {
    assert.throws(() => dayStartSeconds(value), TypeError, `dayStartSeconds(${String(value)})`)
  }
})

test('chunkLine：一条长消息按长度切块，切出来的拼回去是原文', () => {
  const text = '一'.repeat(120)
  const chunks = chunkLine(text, 50)
  assert.deepEqual(chunks.map((c) => c.length), [50, 50, 20])
  assert.equal(chunks.join(''), text)
  assert.deepEqual(chunkLine('短', 50), ['短'])
  assert.deepEqual(chunkLine('', 50), [])
})
