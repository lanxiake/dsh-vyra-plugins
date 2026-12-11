/**
 * 从真实样本里提取可复用的「词」和「句式」，供仿写使用。
 *
 * 为什么要有这个模块：之前两版都错了。
 *   第一版：手写模板（「省掉自己满网找的时间」），像 SaaS 官网，跟闲鱼完全不搭。
 *   第二版：让模型自由发挥，结果它抄竞品名、编造「支持平板」「可以退」。
 *
 * 正确做法是用户说的：**把样本里的关键词和内容结构抽出来，照着仿写**。
 * 这样既不用自己摸索关键词（样本里反复出现的就是这个词品类的真词），
 * 也不会离题（结构是数据里有的，不是想象出来的）。
 *
 * 这里只做确定性提取，不调用模型：
 *   - 词频：哪些词在这批高想要商品的标题里反复出现
 *   - 句式：开头用什么、怎么分隔、用什么符号打头
 *   - 卖点：带 ✅❌✔️ 或【】的短句，通常就是卖家想强调的
 */

/**
 * 判断一个片段是不是「切碎残渣」。
 *
 * 滑窗会从「闲鱼自动发货」里切出「鱼自动发」「动发货软」这种无意义片段，
 * 从「非各类掌柜管家」里切出「管家」。
 *
 * 判据：**这个词必须能作为完整片段出现**（等于某个被标点/空格切开的整块），
 * 或者它是某个完整片段的前缀/后缀边界（比如「无卡卡密」从「无卡卡密，下单自动…」里切出）。
 * 纯中间的「鱼自动发」两头都不挨边界，一定是切碎的。
 */
function isFragment(term, chunks) {
  for (const chunk of chunks) {
    if (chunk === term) return false
    // 出现在开头或结尾（贴边界）也算正常词
    if (chunk.startsWith(term) || chunk.endsWith(term)) return false
  }
  return true
}

/** 中文停用词：这些不该进关键词表 */
const STOP = new Set([
  '闲鱼', '商品', '可以', '使用', '支持', '所有', '都可', '可以', '免费', '需要',
  '自己', '我们', '这个', '那个', '什么', '怎么', '就是', '现在', '这样', '一个',
  '没有', '不会', '不是', '如果', '因为', '但是', '所以', '而且', '已经', '还是',
])

/**
 * 竞品名/品牌名：绝对不能当成「关键词」喂给模型。
 * 滑窗会从「非阿奇索」里切出「阿奇索」，如果照常统计，
 * 模型就会把它当成这个品类的通用词写进文案——那是虚假宣传。
 */
const BRAND = /阿奇索|鱼小铺|掌柜管家|鱼管家|店小秘|千牛|微店|有赞|聚水潭|旺店通|管家婆|管家|掌柜|某掌柜|某管家|非某/

/**
 * 判断一个 n-gram 是不是「切碎的残渣」。
 *
 * 2–4 字滑窗会把「闲鱼自动发货」切出「鱼自动发」「动发货软」这种片段。
 * 特征：它自己不是词，只是长词的中间一段。判据是——
 * 如果它前面紧邻一个字、后面紧邻一个字，能拼回一个同样高频的长词，那它就是残渣。
 *
 * 实际实现没法回溯原文，所以用更朴素的办法：
 * 优先保留「在标题里作为独立片段出现」的（被空格、标点、符号隔开），
 * 其次才看词频——这样「自动发货」「无需挂机」这种真词会排前面。
 */
function scoreTerm(term, counts, standalone) {
  const hits = counts.get(term) || 0
  const alone = standalone.get(term) || 0
  // 独立出现一次 ≈ 普通出现 3 次；词越长分越高
  return hits + alone * 3 + term.length * 0.5
}

/** 从标题里取想要数 */
function wantOf(item) {
  if (item && typeof item.want === 'number' && Number.isFinite(item.want)) return item.want
  const m = String(item?.extra || '').match(/(\d+)\s*人想要/)
  return m ? Number(m[1]) : 0
}

/**
 * 提取词频。
 *
 * 中文没有天然分词。这里用两层：
 *   1. **独立片段**（被空格、标点、｜、✅ 等隔开的整块）——这些基本就是卖家
 *      自己划的词，准确度最高，权重也最高。例如「无卡卡密，下单自动发送网盘链接」
 *      会被切成「无卡卡密」「下单自动发送网盘链接」。
 *   2. 2–4 字滑窗——补充长片段里的常见词，但只补充、不主导，
 *      否则会出现「鱼自动发」「动发货软」这种切碎的残渣。
 */
function ngramCount(texts, min = 2, max = 5) {
  const counts = new Map()   // 滑窗词频
  const standalone = new Map() // 独立片段里出现记一次（权重更高）
  const covers = new Map()   // 出现在多少条不同标题里（跨条覆盖率）
  const allChunks = []

  const bump = (map, key) => map.set(key, (map.get(key) || 0) + 1)

  for (const text of texts) {
    const s = String(text || '')
    const seen = new Set() // 同一条里同一词只记一次覆盖率
    const chunks = s.split(/[^\u4e00-\u9fa5A-Za-z0-9]+/).filter((c) => c.length >= min)
    for (const chunk of chunks) {
      allChunks.push(chunk)
      if (chunk.length <= 12 && chunk.length >= min) bump(standalone, chunk)
      for (let n = min; n <= max; n += 1) {
        for (let i = 0; i + n <= chunk.length; i += 1) {
          const g = chunk.slice(i, i + n)
          if (STOP.has(g) || BRAND.test(g)) continue
          bump(counts, g)
          if (!seen.has(g)) { seen.add(g); bump(covers, g) }
        }
      }
    }
  }
  return { counts, standalone, covers, chunks: allChunks }
}

/**
 * 找出既高频又不包含在高频里更长的那些词组。
 * 另外把「切碎残渣」压下去：如果某个词只是另一个高频长词的内部片段，
 * 且它自己很少独立出现，就丢掉它。
 */
function meaningfulTerms({ counts, standalone, covers, chunks }, minHits, total) {
  // 主判据是「跨条覆盖率」：同一个词出现在几条不同标题里。
  // 只有 1 条出现的，不管在标题里重复几次，都是那个卖家的个人写法，不是共性。
  const minCovers = 2
  const maxCovers = total

  const entries = [...counts.entries()]
    .filter(([g]) => (covers.get(g) || 0) >= minCovers)
    .filter(([g, n]) => n >= minHits && g.length >= 2 && !BRAND.test(g))
    .filter(([g]) => !isFragment(g, chunks))

  const scored = entries.map(([term]) => ({
    term,
    hits: counts.get(term) || 0,
    alone: standalone.get(term) || 0,
    covers: covers.get(term) || 0,
    score: (covers.get(term) || 0) * 10 + (standalone.get(term) || 0) * 3 + term.length,
  }))

  // 去掉「被更长的高频词包含、且覆盖率不高于它」的片段
  const kept = scored.filter((x) => {
    if (x.alone > 0) return true
    for (const other of scored) {
      if (other.term !== x.term && other.term.length > x.term.length && other.term.includes(x.term)) {
        if (other.covers >= x.covers) return false
      }
    }
    return true
  })

  return kept
    .sort((a, b) => b.score - a.score)
    .slice(0, maxCovers + 20)
    .map(({ term, hits, alone, covers }) => ({ term, hits, alone, covers }))
}

/** 提取句式特征 */
function shapeOf(titles) {
  const n = titles.length || 1
  const has = (re) => titles.filter((t) => re.test(String(t))).length

  return {
    // 开头是否用方括号标卖点
    bracketHead: has(/^[【\[]/),
    // 用｜或 | 分隔
    pipe: has(/｜|\|/),
    // 用空格并列多个功能词
    spaceJoin: has(/\S\s+\S/),
    // 用 ✅❌✔️❗ 等符号打头列点
    emojiBullet: has(/[✅✔️❌❗⭐🔥💡]/),
    // 用 · ■ ◆ 等符号分节
    dotBullet: has(/[■◆·•●]/),
    // 用【】做小标题
    bracketInline: has(/【[^】]{2,12}】/),
    // 各自出现条数
    total: n,
  }
}

/**
 * 抽取「功能段」：■ 模块名 下面挂的 · 条目，或 ✅ 打头的条目。
 *
 * 为什么要有这个：真实卖得动的商品介绍不是一堆形容词，是
 *   ■ 自动发货模块
 *   · 买家付款后即时触发自动发货，卡密直接发到聊天窗口
 *   · 发货内容四种类型：文本 / 卡密库 / 图片 / API 动态取卡
 * 这种**分模块 + 可验证条目**。只给模型「无卡卡密」这种词是写不出 600 字的，
 * 得把样本里实际的功能描述也给它，它才有东西可仿。
 */
function featuresOf(titles) {
  const out = []
  for (const raw of titles) {
    const t = String(raw || '')
    // 按 ■ 或【xx】切段
    const sections = t.split(/(?=[■【])/)
    for (const sec of sections) {
      const m = sec.match(/^■\s*([^\n·•✅✔️]{2,16})/)
        || sec.match(/^【([^】]{2,12})】/)
      const head = m ? m[1].trim() : ''

      // · 或 - 开头的条目（减号要跟中文，避免把箭头/范围减号吃掉）
      const bullets = sec
        .split(/[·•]\s*|-\s*(?=[\u4e00-\u9fa5])/)
        .slice(1)
        .map((b) => b.split(/\n/)[0].trim())
        .filter((b) => b.length >= 8 && b.length <= 90)
        .map((b) => b.replace(/^[✅✔️❌❗]\s*/, '').trim())

      // ✅ 打头的短条
      const marks = (sec.match(/[✅✔️]\s*([^✅✔️❌❗⭐\n]{6,60})/g) || [])
        .map((x) => x.replace(/^[✅✔️]\s*/, '').trim())
        .filter((x) => x.length >= 6)

      const all = [...bullets, ...marks]
      if (all.length) out.push({ head, bullets: all })
    }
  }
  return out
}
/** 真实文案的长度分布，用来告诉模型该写多长 */
function lensOf(titles) {
  const lens = titles.map((t) => String(t || '').length).filter((n) => n > 0).sort((a, b) => a - b)
  if (!lens.length) return null
  return {
    min: lens[0],
    median: lens[Math.floor(lens.length / 2)],
    max: lens[lens.length - 1],
    n: lens.length,
  }
}

/** 抽取卖家强调的短句（符号打头或【】包裹的） */
function highlightsOf(titles) {
  const out = []
  for (const t of titles) {
    const s = String(t || '')
    // ✅xxx  / ❌xxx  / ✔️xxx  / ❗xxx
    const marked = s.match(/[✅✔️❌❗⭐]\s*([^\s✅✔️❌❗⭐]{4,30})/g) || []
    for (const m of marked) {
      const clean = m.replace(/^[✅✔️❌❗⭐]\s*/, '').trim()
      if (clean.length >= 4) out.push({ kind: 'mark', text: clean })
    }
    // 【xxx】xxx
    const heads = s.match(/【[^】]{2,12}】\s*([^【]{0,20})/g) || []
    for (const m of heads) out.push({ kind: 'bracket', text: m.trim().slice(0, 30) })
  }
  // 去重 + 按出现次数排序
  const count = new Map()
  for (const h of out) count.set(h.text, (count.get(h.text) || 0) + 1)
  return [...count.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([text, hits]) => ({ text, hits }))
}

/**
 * 主入口：从样本提取仿写素材。
 * @param {Array} samples 已筛好的同类高想要商品
 */
export function extractCorpus(samples) {
  const list = Array.isArray(samples) ? samples : []
  // 优先用详情页抓回来的 description（300-1000 字，分模块的完整文案）；
  // 没有就退回搜索结果里的标题摘要（通常 100-150 字）。
  // 早期的样本全是标题摘要，模型照着写正文自然也短，所以详情很关键。
  const texts = list
    .map((s) => {
      const desc = String(s.description || '').trim()
      const title = String(s.title || '').trim()
      // 描述明显更长才用；否则可能就是标题的重复
      return desc.length > title.length + 40 ? desc : title
    })
    .filter(Boolean)

  if (!texts.length) {
    return { terms: [], shape: null, features: [], highlights: [], titles: [], lens: null, count: 0 }
  }

  const counts = ngramCount(texts, 2, 4)
  // 至少出现在 2 条文案里才算共性；只有 1 条的那是单个卖家的个人用词
  const minHits = Math.max(2, Math.ceil(texts.length * 0.15))
  const terms = meaningfulTerms(counts, minHits, texts.length).slice(0, 20)

  return {
    terms: terms.map((t) => ({ ...t, term: BRAND.test(t.term) ? '' : t.term })).filter((t) => t.term),
    shape: shapeOf(texts),
    // 功能段：模型靠这个写出「■ 模块 + · 条目」的正文
    features: featuresOf(texts).filter((f) => !BRAND.test(f.bullets.join(''))),
    // 卖点里如果带竞品名，整条丢掉——那种句子对写文案只有负面作用
    highlights: highlightsOf(texts).filter((h) => !BRAND.test(h.text)),
    // 样本原文也要洗：把竞品名替换掉，否则模型会照着抄
    titles: texts.slice(0, 4).map((t) => t.slice(0, 900).replace(new RegExp(BRAND.source, 'g'), '某竞品')),
    // 真实文案的长度分布——让模型知道该写多长
    lens: lensOf(texts),
    count: texts.length,
    // 有几条用上了详情页的完整描述
    fromDetail: list.filter((s) => String(s.description || '').length > String(s.title || '').length + 40).length,
  }
}

/**
 * 把提取结果转成给模型看的「素材清单」文本。
 * 关键是让模型**照着这些词和结构写**，而不是自己想词。
 */
export function renderCorpus(corpus) {
  const c = corpus || {}
  const lines = []

  if (c.terms && c.terms.length) {
    lines.push(
      '【这批商品反复使用的词——写的时候优先用这些，别自己想新词】',
      c.terms.map((t) => `${t.term}(${t.hits}次)`).join('  '),
    )
  }

  if (c.shape) {
    const s = c.shape
    const parts = []
    if (s.bracketHead) parts.push(`${s.bracketHead}/${s.total} 条用【】开头标卖点`)
    if (s.pipe) parts.push(`${s.pipe}/${s.total} 条用 ｜ 分隔`)
    if (s.spaceJoin) parts.push(`${s.spaceJoin}/${s.total} 条用空格并列功能词`)
    if (s.emojiBullet) parts.push(`${s.emojiBullet}/${s.total} 条用 ✅❌ 打头列点`)
    if (s.dotBullet) parts.push(`${s.dotBullet}/${s.total} 条用 · ■ 等符号分节`)
    if (s.bracketInline) parts.push(`${s.bracketInline}/${s.total} 条用【】做小标题`)
    if (parts.length) lines.push('【这批商品的标题结构——照着这个组织】', parts.join('\n'))
  }

  if (c.highlights && c.highlights.length) {
    lines.push(
      '【卖家反复强调的卖点原句——可以参考它们的说法】',
      c.highlights.map((h) => `${h.text}(${h.hits}次)`).join('\n'),
    )
  }

  if (c.features && c.features.length) {
    const block = c.features
      .slice(0, 6)
      .map((f) => {
        const head = f.head ? `■ ${f.head}` : '■ （无模块名）'
        return [head, ...f.bullets.slice(0, 6).map((b) => `  · ${b}`)].join('\n')
      })
      .join('\n\n')
    lines.push(
      '【样本里的功能段原文——正文就照这个「■ 模块 + · 条目」的格式写，',
      ' 条目的说法可以直接借用，但别抄品牌名】',
      block,
    )
  }

  if (c.lens) {
    lines.push(
      '【真实文案长度】',
      `最短 ${c.lens.min} 字，中位 ${c.lens.median} 字，最长 ${c.lens.max} 字（共 ${c.lens.n} 条样本` +
        `${c.fromDetail ? `，其中 ${c.fromDetail} 条来自商品详情页的完整描述` : ''}）`,
      `你的正文应当接近这个长度——样本最长写到 ${c.lens.max} 字，不要写成 200 字就收尾。`,
    )
  }

  if (c.titles && c.titles.length) {
    lines.push(
      '【完整范文原文——这是最重要的参考，照着它们的结构和说法仿写】',
      c.titles.map((t, i) => `--- 范文 ${i + 1} ---\n${t}`).join('\n\n'),
    )
  }

  return lines.join('\n\n')
}