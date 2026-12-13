/**
 * 写法规律提取：核心约束是「必须基于真实数据」。
 *
 * 曾经的错误做法是用手写正则匹配标题句式，结果在工具类商品上一条都匹配不到
 * （它们用 ｜ 分隔、[跪了] 前缀，跟充值类的【无需验证码】完全不同）。
 * 现在改成把原始标题交给模型总结，这里钉住三件事：
 *   1. 挑样本必须按想要数排序，且优先同关键词的
 *   2. 提示词里必须出现真实标题原文——模型不能凭空总结
 *   3. 模型输出不合规时返回 null，让调用方降级，不假装成功
 */
import { pickSamples, buildPatternMessages, parsePatterns, wantOf } from '../lib/writing-patterns.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

/* wantOf 容错 */
check('want 直接给数字', wantOf({ want: 42 }) === 42)
check('want 从 extra 解析', wantOf({ extra: '累计降价80%|216人想要|百分百好评' }) === 216)
check('want 缺失返回 0', wantOf({}) === 0)

/* 挑样本：按想要排序 + 优先同关键词 */
const items = [
  { itemId: 'a', title: '闲鱼自动回复 发货神器', want: 50, price: 1 },
  { itemId: 'b', title: '微博VIP会员月卡', extra: '9000人想要', price: 10 },
  { itemId: 'c', title: '闲鱼自动回复系统源码', want: 30, price: 2 },
  { itemId: 'd', title: '完全无关的商品', want: 1, price: 3 },
]
const picked = pickSamples(items, '闲鱼自动回复', 5)
check('过滤掉无关高热商品', !picked.picked.some((p) => p.itemId === 'b'), picked.picked.map((p) => p.itemId).join(','))
check('同关键词内按想要排序', picked.picked[0].itemId === 'a' && picked.picked[1].itemId === 'c',
  picked.picked.map((p) => `${p.itemId}:${p.want}`).join(' '))
check('不把不同关键词的商品算作同类', !picked.picked.some((p) => p.itemId === 'd'))
check('标记为已过滤', picked.filtered === true)
check('统计同关键词条数', picked.relatedCount === 2 && picked.totalCount === 4, `${picked.relatedCount}/${picked.totalCount}`)

/* 提示词必须含真实标题 */
const { system, user } = buildPatternMessages('闲鱼自动回复', picked.picked)
check('提示词含真实标题原文', user.includes('闲鱼自动回复 发货神器'))
check('提示词含想要数', user.includes('想要 50'))
check('提示词禁止编造', system.includes('不要引入你自己'))
check('提示词要求数字依据', system.includes('几条里几条'))
check('提示词要求输出 JSON', system.includes('只输出 JSON'))

/* 解析容错 */
const good = parsePatterns('{"规律":[{"点":"用｜分隔","依据":"5条里4条","例子":"神器｜1元试用"}],"标题骨架":"[功能]｜[承诺]","高频词":["神器"],"不建议":["永不退款"]}')
check('解析正常输出', good && good.rules.length === 1 && good.skeleton === '[功能]｜[承诺]')
check('解析出高频词与不建议', good.words.length === 1 && good.avoid.length === 1)

check('代码块包裹也能解析', Boolean(parsePatterns('```json\n{"规律":[{"点":"x"}]}\n```')))
check('没 JSON 返回 null', parsePatterns('模型胡说八道') === null)
check('规律为空返回 null', parsePatterns('{"规律":[]}') === null)
check('坏 JSON 返回 null', parsePatterns('{"规律":[}') === null)

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
