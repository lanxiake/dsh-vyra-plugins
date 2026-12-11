/**
 * 用真实高想要商品生成三套「标题 + 介绍」配套方案。
 *
 * 为什么不用模板拼字符串：原来 `plan.js` 里的介绍是写死的
 * 「【能做什么】【适合谁】【不适合谁】【交付与售后】」四段式，读起来像 SaaS 产品页。
 * 真实闲鱼卖得动的商品不是这么写的——开头就是操作指令
 * （「填微博昵称充值！」）、短句命令式（「可以直接拍！」），
 * 更像一份操作说明书，而不是价值主张陈述。
 *
 * 所以这里把真实样本交给模型，让它：
 *   1. 先总结这批商品怎么写（结构、语气、必答项）
 *   2. 再按三种不同角度各出一套标题+介绍，三套不能同质
 *
 * 模型失败时返回 null，由调用方退回原有模板（并如实标注「模板生成」），
 * 绝不用模型没给出的内容冒充。
 */

import { renderCorpus } from './corpus.js'

/** 从标题里取想要数 */
function wantOf(item) {
  if (item && typeof item.want === 'number' && Number.isFinite(item.want)) return item.want
  const m = String(item?.extra || '').match(/(\d+)\s*人想要/)
  return m ? Number(m[1]) : 0
}

function num(v) {
  const n = Number(String(v ?? '').replace(/[¥,\s]/g, ''))
  return Number.isFinite(n) ? n : null
}

const PLATFORM_WORDS = ['闲鱼', '淘宝', '拼多多', '抖音', '快手', '小红书']

/** 关键词拆词：≥3 字的作强判据，2 字词要出现在标题前段 */
function keywordTokens(keyword) {
  const kw = String(keyword || '').trim()
  if (!kw) return { strict: [], loose: [] }
  const parts = kw.split(/[、，,/\s|]+/).filter((t) => t.length >= 2)
  const strict = new Set()
  const loose = new Set()
  for (const p of parts.length ? parts : [kw]) {
    let core = p
    for (const w of PLATFORM_WORDS) core = core.split(w).join('')
    if (core.length >= 3) {
      strict.add(core)
      for (let i = 0; i + 3 <= core.length; i += 1) strict.add(core.slice(i, i + 3))
    } else if (core.length === 2) {
      loose.add(core)
    }
    if (p.length >= 3) strict.add(p)
  }
  return { strict: [...strict], loose: [...loose] }
}

/**
 * 挑出用于参考的真实样本。
 *
 * 两个维度要同时平衡：
 *   1. 想要数——卖得动的才值得学
 *   2. 文案完整度——标题只有 100 字的，学到的结构极其有限；
 *      有 600–1200 字的完整介绍（分模块、带 ✅ 清单），那才是真正的范本
 *
 * 曾经只按想要数排序，结果挑出来的 6 条全是 140 字左右的短标题，
 * 模型照着写，正文自然也短。样例里有 33 条 400 字以上的长文案没被选中，很浪费。
 */
export function pickSamples(items, keyword, topN = 6) {
  const { strict, loose } = keywordTokens(keyword)
  const list = Array.isArray(items) ? items : []
  const scored = list.map((it) => {
    const title = String(it.title || '')
    const head = title.slice(0, 15)
    const hit = strict.some((t) => title.includes(t)) || loose.some((t) => head.includes(t))
    return { item: it, want: wantOf(it), hit: hit ? 1 : 0, len: title.length }
  })
  const related = scored.filter((s) => s.hit > 0)
  const pool = related.length >= 2 ? related : scored

  // 综合分。权重是调出来的：
  //   想要数    log10(want+1) * 6   —— 9000 想要 ≈ 24 分，50 想要 ≈ 10 分
  //   内容完整  min(len,1200) / 20  —— 240 字 ≈ 12 分，600 字 ≈ 30 分
  //
  // 内容权重刻意给得比想要数高：一条 9000 想要但只有 120 字短标题的商品，
  // 学不到分模块的写法；一条 50 想要但有 600 字完整介绍的，才是真范本。
  // 想要数仍然计入（卖得动很重要），只是不再是唯一依据。
  const bodyLen = (it) => {
    const desc = String(it.description || '').trim()
    const title = String(it.title || '').trim()
    return desc.length > title.length + 40 ? desc.length : title.length
  }
  const rank = (s) => Math.log10(s.want + 1) * 6 + Math.min(bodyLen(s.item), 1200) / 20

  const picked = pool
    .sort((a, b) => rank(b) - rank(a))
    .slice(0, Math.max(1, topN))
    .map((s) => ({
      itemId: String(s.item.itemId || s.item.item_id || ''),
      title: String(s.item.title || ''),
      description: String(s.item.description || ''),
      price: num(s.item.price),
      want: s.want,
      len: bodyLen(s.item),
      hasDetail: bodyLen(s.item) > String(s.item.title || '').length + 40,
    }))
  return { picked, filtered: related.length >= 2, relatedCount: related.length, totalCount: list.length }
}

/**
 * 构造「三套方案」的提示词。
 *
 * 关键的几条约束都是踩过坑写下的：
 *   - 不要写「【能做什么】【适合谁】」这种产品文案框架，真实商品不这么写
 *   - 开头直接说怎么买/怎么用，不要先讲价值
 *   - 短句、命令式，别用「省掉…的时间」这类修辞
 *   - 三套的角度必须不同：功能流 / 痛点流 / 价格流
 */
export function buildPlanMessages({ keyword, samples, price, type, corpus }) {
  const system = [
    '你是闲鱼文案写手。我要你**仿写**，不是创作。',
    '',
    '【怎么做】',
    '下面「素材」部分是我从这批高想要商品的标题里实打实提取出来的：',
    '高频词、标题结构、卖家反复强调的原句。',
    '你要用这些现成的词和结构去重组，**不要自己另创一套词**——',
    '因为那些词就是买家真正会搜索、会说出口的说法。',
    '',
    '【硬性要求】',
    '1. 标题和正文要大量复用「高频词」里列出的词，这是这个品类的通用语言。',
    '2. 标题结构照着「标题结构」里统计出来的样子组织（几条用【】开头、',
    '   几条用 ｜ 分隔、几条用 ✅ 打头，就按那个比例来）。',
    '3. 开头直接说怎么买、怎么用，不要先讲「能做什么」「适合谁」这类价值概括。',
    '4. 短句、命令式。写「可以直接拍！需要请直接拍！」而不是「为您省去沟通成本」。',
    '5. 禁用：赋能、闭环、一站式、省掉…的时间、价值主张、解决方案、助力。',
    '6. 也不要写「官方」「永久」「包更新」「保证」这类无法自证的承诺。',
    '7. 必须回答：怎么买、多久到手、给什么、能不能退。',
    '',
    '【绝对不能抄的东西——这条最容易犯】',
    '8. 样本里的品牌名、竞品名、软件名（阿奇索、鱼小铺、掌柜管家、各大模型名等）',
    '   一律不许出现在你的文案里。那是别人家的产品。',
    '9. 不要写「不是X」「不用Y」这种对比竞品的句式。',
    '10. 具体功能、平台支持、运行方式、能否退款，素材里没有的一律不许编。',
    '   但**已知的要写清楚**（价格、怎么买、哪类内容、不退），',
    '   只有真不知道的细节（版本号、具体支持哪些设备）才推给「拍前私聊问」。',
    '',
    '【三套方案角度必须不同】',
    'A 功能流：把能干什么、怎么用说清楚',
    'B 痛点流：先讲买家现在遇到的麻烦，再给自己的东西',
    'C 价格流：主打价格和到手门槛',
    '',
    '【长度和结构——这条很重要，写短了没用】',
    '真实卖得动的商品介绍中位 140 字、长的能到 600 字。',
    '不要写成一两百字的短文案，要写成**分模块的完整介绍**，结构照样本里的来：',
    '',
    '  【开头一句话说清交付什么】',
    '  ■ 模块名',
    '  · 具体功能，每条说清「做什么 + 有什么约束/可选值」',
    '  【技术/使用说明】技术栈、部署方式、要什么环境',
    '  【交付说明】给什么文件、有没有教程、要不要自己部署',
    '  【注意】退款政策、使用限制、风险提示',
    '',
    '每个 ■ 模块下面 3–6 条 · ，每条都要具体到能验证。',
    '反例（太笼统，不要写）：「支持自动发货，很方便」',
    '正例（照着写）：「发货内容四种类型：文本 / 卡密库 / 图片 / API 动态取卡」',
    '',
    '这三套方案的介绍各写 300–600 字，不要少于 300 字。',
    '',
    '【标题的硬约束】',
    '标题里**不要放 ✅ ❌ ✔️ 这类符号**，也不要放换行。它们是正文列点用的。',
    '标题只用：文字、空格、｜、（）、【】。控制在 12–30 字。',
    '',
    '只输出 JSON：',
    '{"角度":[{"名":"A","主题":"功能流","标题":"...","介绍":"..."},{"名":"B",...},{"名":"C",...}]}',
  ].join('\n')

  const body = samples
    .map((s, i) => `${i + 1}. 想要 ${s.want}｜价 ${s.price ?? '—'}｜${String(s.title).slice(0, 120)}`)
    .join('\n')

  // 样本标题里同样会带竞品名。提示词禁止是一回事，
  // 但模型看到原文照抄是另一回事——直接把原文里的品牌名打码，
  // 它就没得抄了。这比反复叮嘱有效。
  const masked = body.replace(
    /阿奇索|鱼小铺|掌柜管家|鱼管家|店小秘|千牛|微店|有赞|聚水潭|旺店通|管家婆|某掌柜|某管家/g,
    '某竞品',
  )

  const priceHint = [
    price && price.entry !== null && price.entry !== undefined ? `建议到手价 ${price.entry}` : '',
    price && price.main !== null && price.main !== undefined ? `划线价 ${price.main}` : '',
  ].filter(Boolean).join('，') || '未确定'

  const user = [
    `关键词：${keyword}`,
    `对象类型：${type || 'keyword'}`,
    `定价：${priceHint}`,
    '售后：虚拟内容，发出后不退不换（不可改写成可退）',
    '',
    '======= 素材（从真实样本提取，照着用）=======',
    renderCorpus(corpus),
    '',
    '======= 样本标题原文 =======',
    masked,
  ].join('\n')

  return { system, user }
}

/**
 * 清洗标题：模型经常把 ✅ 之类的正文符号塞进标题，或者带换行。
 * 提示词约束是一回事，代码兜底是另一回事——标题脏了下游建草稿也会脏。
 */
function cleanTitle(raw) {
  return String(raw || '')
    .replace(/[✅✔️❌❗⭐🔥💡■·•●]/g, ' ')
    .replace(/[\r\n]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^[｜|\s]+|[｜|\s]+$/g, '')
}

/** 校验并规整模型输出 */
export function parsePlans(raw) {
  const text = String(raw || '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try {
    obj = JSON.parse(text.slice(start, end + 1).replace(/```json|```/g, '').trim())
  } catch {
    return null
  }
  const list = Array.isArray(obj.角度 || obj.plans) ? (obj.角度 || obj.plans) : []
  const out = list
    .map((p) => ({
      key: String(p.名 || p.key || '').trim() || 'A',
      theme: String(p.主题 || p.theme || '').trim(),
      title: cleanTitle(p.标题 || p.title),
      desc: String(p.介绍 || p.desc || '').trim(),
    }))
    .filter((p) => p.title && p.desc)
  return out.length ? out : null
}

/**
 * 扫描模型输出里不该出现的东西。
 *
 * 提示词已经明令禁止，但模型照样会犯——实测它就写出过
 * 「不是阿奇索，不是掌柜管家，不用鱼小铺」（抄样本里的竞品名）、
 * 「0.99 是试用价，用着不合适退你」（跟卖家自己的「虚拟商品不退」直接矛盾）。
 * 所以这里再过一道代码检查，把问题**指出来**而不是悄悄改：
 * 卖家需要知道这份文案哪里有雷，自己决定删还是留。
 */
const RISKY = [
  { label: '抄了竞品名/品牌名', re: /阿奇索|鱼小铺|掌柜管家|鱼管家|店小秘|千牛/ },
  { label: '对比竞品（「不是X」「不用Y」）', re: /不是[阿鱼掌店千][^，。！\n]{1,8}|不用[阿鱼掌店千][^，。！\n]{1,8}/ },
  { label: '承诺可退（与卖家政策可能冲突）', re: /退你|包退|不满意退|用着不合适.{0,6}退/ },
  { label: '绝对化承诺', re: /官方认证|永久免费|永不失效|百分百|保证|绝对/ },
]

export function scanRisky(text) {
  const s = String(text || '')
  return RISKY.filter((r) => r.re.test(s)).map((r) => r.label)
}