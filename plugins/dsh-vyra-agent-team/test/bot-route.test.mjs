/**
 * M4 · @ 派发与零回声（`lib/bot/route.js`）的测试。
 *
 * ## 要钉住的东西
 *
 * 1. **点名优先**：@ 了谁就归谁，按出现顺序、去重。
 * 2. ★ **不认识的名字整体报错**，不静默丢、也不"只投认识的那几个"
 *    （MVP 计划 T4.1：静默丢会让用户以为发出去了，实际没人收到）。
 * 3. **没点名时的回落顺序**：当前 → 默认 → 空（不猜）。
 * 4. **名字是精确匹配**，不折叠大小写（与 `store.botByName`、附录 D.1 同一条口径）。
 * 5. **`mentions.js` 的六个边界照旧生效**：邮箱、行内代码、中文标点。
 * 6. ★ **零回声**：Bot 发言里的 `@Name` 不产生派发。
 *
 * 这里的用例都是**真跑** `parseMentions` / `resolveAudience`（不是手搓 mentions 数组），
 * 因为"解析器与路由的接缝"正是最容易写错的地方 —— 比如大小写折叠的方向。
 */
import assert from 'node:assert/strict'
import { describe, test } from 'node:test'

import { UNKNOWN_MENTION, VIA, echoSuppressed, routeMessage, shouldRoute } from '../lib/bot/route.js'
import { parseMentions, resolveAudience } from '../lib/mentions.js'

const TIMEOUT_MS = 5000

/** 一个最小但真实形状的名册：Bob 是默认，Carol 只是普通 Bot。 */
const BOTS = [
  { id: 'b_00000001', name: 'Bob', isDefault: true, teamIds: ['t_00000001'] },
  { id: 'b_00000002', name: 'Carol', isDefault: false, teamIds: ['t_00000001'] },
  { id: 'b_00000003', name: 'Dave', isDefault: false, teamIds: ['t_00000001'] },
]

const NAMES = BOTS.map((bot) => bot.name)
const idsOf = (result) => result.bots.map((bot) => bot.id)

/**
 * 走真实链路：文本 → mentions.js → routeMessage。
 *
 * ⚠️ 给 `routeMessage` 的名单 = 解析器结果 ∪ 文本里宽松匹配到的 `@名字`。
 * 原因见下面两节"解析器拒掉的拼写"：`parseMentions` 对名册外的名字直接不回报，
 * 对大小写不符的名字**回报成名册的拼写**（"@BOB" → "Bob"，于是精确匹配反而成功）。
 * 要让"用户写了 X 但路由不认识 X"这条路径真实可达，必须再看一眼原文 ——
 * 这也正是接入时补 `unknown-mention` 该做的事。
 *
 * @param {string} text
 * @param {{ currentBotId?: string|null }} [options]
 */
function routeText(text, { currentBotId = null } = {}) {
  const mentions = mentionsOf(text)
  return routeMessage({ text, bots: BOTS, mentions, currentBotId })
}

/**
 * 文本 → 交给 `routeMessage` 的提及名单（模拟"接入时该给什么"）。
 * @param {string} text
 * @returns {string[]}
 */
function mentionsOf(text) {
  return [...new Set([...extraMentionLike(text), ...parseMentions(text, NAMES)])]
}

/**
 * 文本里像 `@名字` 的裸名（**只为测试造输入**，不是生产解析器）。
 * 用宽松的样子抓出来交给 `routeMessage`，好让"名册外 / 拼写不符"的名字能进去。
 * @param {string} text
 * @returns {string[]}
 */
function extraMentionLike(text) {
  return [...String(text).matchAll(/@([^\s，。、,.:：；;!！?？@`]+)/gu)].map((match) => match[1])
}

describe('routeMessage：@ 了人 → 归它', () => {
  test('@Bob → Bob，via=mention', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Bob 帮我看下这个 bug')
    assert.equal(result.ok, true)
    assert.equal(result.via, VIA.MENTION)
    assert.deepEqual(idsOf(result), ['b_00000001'])
    assert.deepEqual(result.bots, [BOTS[0]], '★ 返回的是**原来那条 Bot 记录**，不是重造的')
  })

  test('@Bob @Carol → 两个，按出现顺序', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Bob @Carol 你们俩一起看')
    assert.equal(result.ok, true)
    assert.deepEqual(idsOf(result), ['b_00000001', 'b_00000002'])
  })

  test('顺序跟着原文，不跟着名册', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Carol 先说，然后 @Bob 说')
    assert.deepEqual(idsOf(result), ['b_00000002', 'b_00000001'])
  })

  test('同一个名字 @ 两次 → 去重，只投一次', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Bob 你看 @Bob 还有这里')
    assert.deepEqual(idsOf(result), ['b_00000001'])
  })

  test('点名优先于"当前"与"默认"', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Dave 你来', { currentBotId: 'b_00000001' })
    assert.equal(result.via, VIA.MENTION)
    assert.deepEqual(idsOf(result), ['b_00000003'], '★ 有当前也有默认时，@ 了谁还是归谁')
  })
})

describe('routeMessage：★ 不认识的名字必须报错，不能静默丢', () => {
  test('@没这个人 → ok:false + code + unknown（MVP T4.1 的验收）', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@没这个人 你来看下')
    assert.equal(result.ok, false)
    assert.equal(result.code, UNKNOWN_MENTION)
    assert.deepEqual(result.unknown, ['没这个人'])
    assert.equal(result.bots, undefined, '★ 失败结果里不夹带"部分目标"，否则调用方会误投')
  })

  test('★ @Bob @没这人 → 整体报错，不能只投给 Bob', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Bob @没这人 一起看')
    assert.equal(result.ok, false, '★ 挑认识的那几个投出去，与静默丢是同一种伤害')
    assert.equal(result.code, UNKNOWN_MENTION)
    assert.deepEqual(result.unknown, ['没这人'])
  })

  test('★ 一个都不认识 → 全部列进 unknown，按出现顺序去重', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@张三 @李四 @张三 都来看')
    assert.equal(result.ok, false)
    assert.deepEqual(result.unknown, ['张三', '李四'])
  })

  test('★ 大小写不折叠：连解析器也给不出 Bob → unknown-mention', { timeout: TIMEOUT_MS }, () => {
    const result = routeMessage({
      text: '@bob 你看下',
      bots: BOTS,
      // 名单里没有 "bob" 这一项，解析器就不会把它回报成 Bob
      mentions: [...new Set([...extraMentionLike('@bob 你看下'), ...parseMentions('@bob 你看下', ['bob'])])],
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, UNKNOWN_MENTION)
    assert.deepEqual(result.unknown, ['bob'], '★ 报出的是用户写的拼写，他才好改')
  })

  test('★ @BOB 同样不认识（不折叠是双向的）', { timeout: TIMEOUT_MS }, () => {
    const result = routeMessage({
      text: '@BOB 你看下',
      bots: BOTS,
      mentions: [...new Set([...extraMentionLike('@BOB 你看下'), ...parseMentions('@BOB 你看下', ['BOB'])])],
    })
    assert.equal(result.ok, false)
    assert.deepEqual(result.unknown, ['BOB'])
  })

  test('★ 解析器偏爱名册：@BOB 会被它回报成 "Bob"，精确匹配反而成功', { timeout: TIMEOUT_MS }, () => {
    // 这不是 bug，是 mentions.js 既有的行为（大小写不敏感 + 回报名册写法）。
    // 钉住它，是为了让"大小写不折叠"这条职责清楚落在 routeMessage 身上：
    // 只有当用户写的拼写**一路活着传下来**时，精确匹配才有机会判它不认。
    assert.deepEqual(parseMentions('@BOB 你看下', NAMES), ['Bob'])
    const viaParserOnly = routeMessage({
      text: '@BOB 你看下',
      bots: BOTS,
      mentions: parseMentions('@BOB 你看下', NAMES),
    })
    assert.equal(viaParserOnly.ok, true)
    assert.deepEqual(viaParserOnly.bots.map((bot) => bot.id), ['b_00000001'],
      '★ 接缝真相：只喂解析器结果时，大小写走的是"解析器说了算"，不是"路由精确"')
  })

  test('★ 报错分支不看"当前/默认"：有默认 Bot 也照样报错', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@没这人 看下', { currentBotId: 'b_00000003' })
    assert.equal(result.ok, false,
      '★ 名册里没有这个人 → 不能让当前/默认 Bot 顶替。用户以为 @ 到了，其实是别人接的')
  })
})

describe('★ unknown-mention 的可达性（接入时最容易漏的一环）', () => {
  test('★ 名册外的名字交进去 → 报错，不静默丢', { timeout: TIMEOUT_MS }, () => {
    const result = routeMessage({
      text: '@张三 你看下',
      bots: BOTS,
      mentions: ['张三'],
      currentBotId: null,
    })
    assert.equal(result.ok, false)
    assert.equal(result.code, UNKNOWN_MENTION)
    assert.deepEqual(result.unknown, ['张三'])
  })

  test('★ 但 mentions.js 只回报名册里有的名字 —— 先看这个前提', { timeout: TIMEOUT_MS }, () => {
    assert.deepEqual(parseMentions('@张三 你看下', NAMES), [],
      '名册外的名字被解析器吞掉。所以"@没这个人"报错的前提是：解析器拿到了"可能被提到的名字"')
    assert.deepEqual(parseMentions('@张三 你看下', [...NAMES, '张三']), ['张三'],
      '把名字交给解析器，它就能把原文的小写原样回报 —— 下面那个用例才是真实可走的路径')
  })

  test('★ 接入现状的缺口：只喂 Bot 名 → @没这人 会被当成"没 @ 谁"（默认 Bot 接了）', { timeout: TIMEOUT_MS }, () => {
    const naive = routeMessage({
      text: '@张三 你看下',
      bots: BOTS,
      mentions: parseMentions('@张三 你看下', NAMES), // 只给 Bot 名（README 式的接法）
      currentBotId: null,
    })
    // 这条用例**故意断言当前的坏结果**：它钉住"不能只喂 Bot 名"，见上方 JSDoc 与接入说明。
    assert.equal(naive.ok, true)
    assert.equal(naive.via, VIA.DEFAULT)
  })
})

describe('routeMessage：没 @ 时的回落', () => {
  test('无 @ + 有 currentBotId → 当前', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('帮我看下这个 bug', { currentBotId: 'b_00000002' })
    assert.equal(result.ok, true)
    assert.equal(result.via, VIA.CURRENT)
    assert.deepEqual(idsOf(result), ['b_00000002'])
  })

  test('无 @ + 无当前 + 有默认 → 默认', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('帮我看下这个 bug')
    assert.equal(result.ok, true)
    assert.equal(result.via, VIA.DEFAULT)
    assert.deepEqual(idsOf(result), ['b_00000001'])
  })

  test('无 @ + 当前不认识 → 掉到默认（不是报错，也不是空）', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('帮我看下', { currentBotId: 'b_不存在' })
    assert.equal(result.ok, true)
    assert.equal(result.via, VIA.DEFAULT)
    assert.deepEqual(idsOf(result), ['b_00000001'])
  })

  test('★ 无 @ + 什么都没有 → ok:true + bots:[]（不猜）', { timeout: TIMEOUT_MS }, () => {
    const roster = [
      { id: 'b_1', name: 'A', isDefault: false },
      { id: 'b_2', name: 'B', isDefault: false },
    ]
    const result = routeMessage({ text: '大家好', bots: roster, mentions: [], currentBotId: null })
    assert.equal(result.ok, true)
    assert.deepEqual(result.bots, [], '★ 没有默认 Bot 时不许挑第一个：用户无从预测谁回话')
    assert.equal(result.via, VIA.NONE)
  })

  test('一个 Bot 都没有 → 空，不抛', { timeout: TIMEOUT_MS }, () => {
    const result = routeMessage({ text: '你好', bots: [], mentions: [] })
    assert.equal(result.ok, true)
    assert.deepEqual(result.bots, [])
  })

  test('参数缺省 / 传 null 也不抛（调用方拿半套上下文时）', { timeout: TIMEOUT_MS }, () => {
    assert.deepEqual(routeMessage(), { ok: true, bots: [], via: VIA.NONE })
    assert.deepEqual(routeMessage({ text: null, bots: null, mentions: null }), { ok: true, bots: [], via: VIA.NONE })
  })
})

describe('mentions.js 的边界：解析器判定与我一致，且被正确复用', () => {
  test('★ 邮箱 a@b.com 里的 @ 不算提及 → 没点人，走回落', { timeout: TIMEOUT_MS }, () => {
    const text = '给 a@b.com 发一封'
    assert.deepEqual(parseMentions(text, NAMES), [], '前置：mentions.js 不把邮箱当提及')
    // 零回声/边界用例一律**只喂解析器结果**：`parseMentions` 是边界的唯一判官。
    const result = routeMessage({ text, bots: BOTS, mentions: parseMentions(text, NAMES), currentBotId: null })
    assert.equal(result.ok, true)
    assert.equal(result.via, VIA.DEFAULT, '★ 邮箱不该把人叫出来，也不该报 unknown')
    assert.deepEqual(idsOf(result), ['b_00000001'])
  })

  test('★ 邮箱里带 Bot 名（bob@example.com）也不该点名 Bob', { timeout: TIMEOUT_MS }, () => {
    const text = '抄送 Bob@example.com'
    const result = routeMessage({ text, bots: BOTS, mentions: parseMentions(text, NAMES), currentBotId: null })
    assert.equal(result.ok, true)
    assert.notEqual(result.via, VIA.MENTION)
  })

  test('★ 行内代码 `@Bob` 里的不算提及', { timeout: TIMEOUT_MS }, () => {
    const text = '写法是 `@Bob`'
    assert.deepEqual(parseMentions(text, NAMES), [])
    const result = routeMessage({ text, bots: BOTS, mentions: parseMentions(text, NAMES), currentBotId: null })
    assert.notEqual(result.via, VIA.MENTION, '★ 引用一段代码不该把人叫出来')
  })

  test('★ 围栏代码块里的 @Bob 同样不算', { timeout: TIMEOUT_MS }, () => {
    const text = '```\n@Bob\n```'
    const result = routeMessage({ text, bots: BOTS, mentions: parseMentions(text, NAMES), currentBotId: null })
    assert.notEqual(result.via, VIA.MENTION)
  })

  test('★ 但 routeMessage 自己不做边界：它拿到什么就认什么（边界只在解析器一处）', { timeout: TIMEOUT_MS }, () => {
    // 钉住职责分工：边界判断**只有一处**（mentions.js）。routeMessage 若自己再猜一遍，
    // 两处迟早写出不一致的答案 —— 那正是"用户看到的 @ 和实际派发的不一样"的来源。
    const result = routeMessage({ text: '写法是 `@Bob`', bots: BOTS, mentions: ['Bob'] })
    assert.equal(result.via, VIA.MENTION,
      '★ 这不代表漏了边界：调用方只该把解析器的结果交进来（见 route.js 接入说明）')
  })

  test('★ 中文标点：@Bob，帮我 → 认出 Bob（不被标点吞掉）', { timeout: TIMEOUT_MS }, () => {
    const result = routeText('@Bob，帮我改下接口')
    assert.equal(result.ok, true)
    assert.equal(result.via, VIA.MENTION)
    assert.deepEqual(idsOf(result), ['b_00000001'])
  })

  test('★ 拼错的近邻名（@Bob2）：解析器不认，但用户确实 @ 了人 → 应当报 unknown', { timeout: TIMEOUT_MS }, () => {
    const text = '@Bob2 你看下'
    const mentions = [...new Set([...parseMentions(text, NAMES), ...extraMentionLike(text)])]
    const result = routeMessage({ text, bots: BOTS, mentions })
    assert.equal(result.ok, false, '★ @Bob2 不能静默落到默认 Bot 身上 —— 那就是静默丢')
    assert.deepEqual(result.unknown, ['Bob2'])
  })

  test('对照：只喂解析器结果时，@Bob2 会被当"没 @ 谁"（这就是那个缺口）', { timeout: TIMEOUT_MS }, () => {
    const text = '@Bob2 你看下'
    const naive = routeMessage({ text, bots: BOTS, mentions: parseMentions(text, NAMES) })
    assert.equal(naive.ok, true)
    assert.equal(naive.via, VIA.DEFAULT, '解析器把它当成"没有提及"，于是默默归了默认 Bot')
  })

  test('★ 兜底 regex 不做代码/邮箱边界 —— 所以它只能是兜底，不能当主判据', { timeout: TIMEOUT_MS }, () => {
    // 记下代价：如果不管三七二十一都拿 loose 结果去补，代码里的 `@Bob` 会被误报 unknown。
    assert.deepEqual(extraMentionLike('写法是 `@Bob`'), ['Bob'], '它看不见行内代码边界')
    assert.deepEqual(extraMentionLike('给 a@b.com 发'), ['b'], '它也看不见邮箱边界（会抓出 "b"）')
    // 因此接入时应**只在解析器说"没人被 @、且有 currentBotId 或默认 Bot 可回落"时才**用它兜底。
    assert.deepEqual(parseMentions('写法是 `@Bob`', NAMES), [], '主判据（解析器）是对的')
  })

  test('resolveAudience 的 agents 可以直接当 mentions 用（接入路径是一条）', { timeout: TIMEOUT_MS }, () => {
    const text = '@Carol @Bob 一起看'
    const audience = resolveAudience(text, NAMES)
    assert.equal(audience.everyone, false)
    const result = routeMessage({ text, bots: BOTS, mentions: audience.agents, currentBotId: null })
    assert.deepEqual(idsOf(result), ['b_00000002', 'b_00000001'])
  })
})

describe('★ 零回声：Bot 发言里的 @ 不产生派发', () => {
  test('Bot 发言 → shouldRoute=false', { timeout: TIMEOUT_MS }, () => {
    assert.equal(shouldRoute({ fromBotId: 'b_00000002', text: '@Carol 你接着做' }), false)
  })

  test('★ Bot 发言里 @ 了别人 → 明写成"不派发"，解析器本身照旧认得出来', { timeout: TIMEOUT_MS }, () => {
    const text = '@Carol 你接着做 @Bob'
    // 解析器层面当然认得出这两个名字（正文里确实写了）——
    const mentions = parseMentions(text, NAMES)
    assert.deepEqual(mentions, ['Carol', 'Bob'])
    // 但零回声先拦：这句话不进 routeMessage，所以不产生任何派发目标。
    const shouldDispatch = shouldRoute({ fromBotId: 'b_00000001', text })
    assert.equal(shouldDispatch, false)
    const dispatched = shouldDispatch
      ? routeMessage({ text, bots: BOTS, mentions, currentBotId: null })
      : null
    assert.equal(dispatched, null, '★ Bot 的话不会被派给任何人 —— 否则两个 Bot 互 @ 就是死循环')
  })

  test('用户发言 → shouldRoute=true', { timeout: TIMEOUT_MS }, () => {
    assert.equal(shouldRoute({ fromBotId: null, text: '@Bob 你看下' }), true)
    assert.equal(shouldRoute({ fromBotId: '', text: '@Bob 你看下' }), true)
    assert.equal(shouldRoute({ text: '@Bob 你看下' }), true, '缺省 = 用户')
    assert.equal(shouldRoute(), true)
  })

  test('echoSuppressed 与 shouldRoute 互补，并说清原因', { timeout: TIMEOUT_MS }, () => {
    assert.deepEqual(echoSuppressed({ fromBotId: 'b_00000001' }), { suppressed: true, reason: 'bot-echo' })
    assert.deepEqual(echoSuppressed({ fromBotId: null }), { suppressed: false, reason: null })
    assert.deepEqual(echoSuppressed({}), { suppressed: false, reason: null })
    for (const fromBotId of [undefined, null, '', 'b_1']) {
      assert.equal(echoSuppressed({ fromBotId }).suppressed, !shouldRoute({ fromBotId }),
        `fromBotId=${JSON.stringify(fromBotId)} 时两支判据必须一致`)
    }
  })

  test('★ 只含空白的 fromBotId 不算 Bot（免得把用户的话当回声吞掉）', { timeout: TIMEOUT_MS }, () => {
    assert.equal(shouldRoute({ fromBotId: '   ' }), true,
      '★ 认不出出处时宁可当用户：漏派一次只是慢，吞掉用户的话是彻底没人收到且无报错')
  })
})
