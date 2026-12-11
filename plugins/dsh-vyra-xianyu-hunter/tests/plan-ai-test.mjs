/**
 * 三套 AI 方案：钉住「照真实商品写法，不是产品宣传文案」。
 *
 * 之前的模板是写死的【能做什么】【适合谁】【不适合谁】【交付与售后】四段式，
 * 读起来像 SaaS 产品页，真实闲鱼商品根本不这么写——它们是「直接拍！
 * 24小时内发下载链接」这种操作说明书口吻。
 *
 * 测试守住三件事：
 *   1. 提示词里明确禁掉产品文案腔的词
 *   2. 提示词要求三套角度不同
 *   3. 模型输出不合规时返回 null，调用方降级
 */
import { buildPlanMessages, parsePlans, pickSamples } from '../lib/plan-ai.js'

let pass = 0
let fail = 0
const check = (label, ok, detail = '') => {
  if (ok) { pass += 1; console.log(`✓ ${label}${detail ? ' — ' + detail : ''}`) }
  else { fail += 1; console.log(`✗ ${label}${detail ? ' — ' + detail : ''}`) }
}

const samples = [
  { itemId: 'a', title: '闲鱼自动回复发货软件 闲鱼自动回复+发货神器｜1元试一个月', want: 216, price: 1 },
  { itemId: 'b', title: '闲鱼AI客服自动回复 闲鱼商家AI智能体自动回复 24h自动回复', want: 854, price: 5 },
]

/* 提示词：禁产品腔 */
const { system, user } = buildPlanMessages({ keyword: '闲鱼客服', samples, price: { entry: 4.5, main: 8.19 }, type: 'keyword' })
for (const bad of ['赋能', '闭环', '一站式', '省掉…的时间', '价值主张', '解决方案', '助力']) {
  check(`提示词禁用「${bad}」`, system.includes(bad))
}
check('提示词要求开头直接说怎么买怎么用', system.includes('开头直接说怎么买、怎么用'))
check('提示词要求短句命令式', system.includes('短句、命令式'))
check('提示词禁止「官方/永久/包更新」', system.includes('「官方」「永久」「包更新」'))
check('提示词要求三套角度不同', system.includes('角度必须不同') && system.includes('功能流') && system.includes('痛点流') && system.includes('价格流'))
check('提示词含真实样本标题', user.includes('闲鱼自动回复发货软件'))
check('提示词含定价', user.includes('4.5') && user.includes('8.19'))

/* 解析 */
const ok = parsePlans(JSON.stringify({
  角度: [
    { 名: 'A', 主题: '功能流', 标题: '闲鱼AI客服工具 电脑多开 24小时自动回', 介绍: '直接拍！马上发链接。' },
    { 名: 'B', 主题: '痛点流', 标题: '私信回不过来？挂个自动回复工具', 介绍: '半夜来消息第二天才看到？' },
    { 名: 'C', 主题: '价格流', 标题: '4.5元拿闲鱼自动回复工具', 介绍: '到手4.5，拍下直接发。' },
  ],
}))
check('解析出三套', ok && ok.length === 3, ok ? ok.map((p) => p.key).join(',') : '')
check('每套都有标题和介绍', ok.every((p) => p.title && p.desc))
check('保留主题名', ok[0].theme === '功能流')

check('代码块包裹能解析', Boolean(parsePlans('```json\n{"角度":[{"名":"A","标题":"t","介绍":"d"}]}\n```')))
check('没有 JSON 返回 null', parsePlans('模型胡说') === null)
check('标题或介绍缺失的条目被过滤', parsePlans('{"角度":[{"名":"A","标题":"t"}]}') === null)
check('空数组返回 null', parsePlans('{"角度":[]}') === null)

/* 样本筛选：2 字关键词不能全通过（「闲鱼客服」→「客服」太泛） */
const items = [
  { itemId: '1', title: '闲鱼AI客服自动回复工具', want: 854 },
  { itemId: '2', title: '[填微博昵称充值]微博VIP会员月卡 填微博昵称充值！不用联系客服', want: 9000 },
  { itemId: '3', title: '闲鱼多账号客服管理软件', want: 183 },
]
const picked = pickSamples(items, '闲鱼客服', 5)
check('2 字核心词不放过无关高热商品', !picked.picked.some((p) => p.itemId === '2'),
  picked.picked.map((p) => p.itemId).join(','))

/* 风险扫描：实测模型真的写出过这些 */
const { scanRisky } = await import('../lib/plan-ai.js')
check('抓到抄竞品名', scanRisky('不是阿奇索，不是掌柜管家，不用鱼小铺').length > 0)
check('抓到「不是X」对比句式', scanRisky('我们不是鱼小铺那种').length > 0)
check('抓到可退承诺', scanRisky('0.99 是试用价，用着不合适直接说，退你').length > 0)
check('抓到绝对化承诺', scanRisky('官方认证 永久免费').length > 0)
check('正常文案不误报', scanRisky('标价 4.5，可以直接拍。拍下后发网盘链接。虚拟商品不退不换。').length === 0,
  scanRisky('标价 4.5，可以直接拍。拍下后发网盘链接。虚拟商品不退不换。').join('|'))

/* 标题清洗：模型实测会把 ✅ 塞进标题 */
const dirty = parsePlans(JSON.stringify({
  角度: [{ 名: 'A', 标题: '闲鱼客服 ｜ 自动回复 ✅', 介绍: '正文' }],
}))
check('标题里的 ✅ 被清掉', dirty && !dirty[0].title.includes('✅'), dirty ? dirty[0].title : '')
check('标题首尾的 ｜ 被清掉', dirty && !dirty[0].title.endsWith('｜'), dirty ? JSON.stringify(dirty[0].title) : '')

/* 详情优先：有 description 的样本要被选中 */
const withDetail = [
  { itemId: 'x', title: '短标题', description: '很长很长'.repeat(60), want: 50 },
  { itemId: 'y', title: '另一个短标题', want: 2000 },
]
const pickD = pickSamples(withDetail, '短标题', 1)
check('详情样本优先于纯标题样本', pickD.picked[0].itemId === 'x', pickD.picked.map((p) => `${p.itemId}:${p.len}`).join(' '))
check('标记出是否带详情', pickD.picked[0].hasDetail === true)

console.log('\n=== 结果 ===')
console.log(fail ? `失败: ${fail} [${pass} 通过]` : `全部通过（${pass} 项）`)
process.exit(fail ? 1 : 0)
