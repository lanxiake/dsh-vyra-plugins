// 本文件是纯函数，禁止 IO：不读文件、不写文件、不发网络、不 import 其它 lib。
// 责任：把「市场报告 + 手里的包」变成一份可交接的商品方案（标题/定价/正文/素材/合规/草稿）。
//
// 三条硬规则：
// 1. 定价只由价格分位驱动，不写死任何价格（不存在「永远 1.99」这种常量）。
// 2. 平台红线词一个都不能留在标题与正文里；许可不清的包必须给警告。
// 3. 图片没到位就老实标 awaiting_assets，宁可不让交接，也不让买家看到占位图。

/** 闲鱼红线词：出现即违规/高风险，标题与正文都要扫 */
export const RED_WORDS = Object.freeze(['破解', '无水印', '爬虫', '批量搬运', '多开矩阵', '自动私聊'])

/** 可商用许可白名单（契约固定）；其余许可（GPL/AGPL/未标明/自定义）都按「必须先确认」处理 */
const LICENSE_WHITELIST = Object.freeze(['MIT', 'Apache', 'Apache-2.0', 'BSD'])

/** 图片数量上下限（闲鱼商品图 1–9 张） */
const IMAGE_MIN = 1
const IMAGE_MAX = 9

/** 标题字数区间（含标点，按字符数算，不按字节） */
const TITLE_MIN = 12
const TITLE_MAX = 30

/** 素材槽位（顺序即 images 数组的下标顺序：images[0] 对应 main） */
const MEDIA_SLOTS = Object.freeze([
  { slot: 'main', title: '主图（首图）', note: '干净背景，露出核心界面或成品缩略；买家在列表页只看得到这一张。' },
  { slot: 'cover', title: '封面图', note: '详情页顶部横图，把对象名写大，配一张真实效果，别用拼图。' },
  { slot: 'flow', title: '使用流程图', note: '3–5 步截图，箭头标清顺序，每步一句话说明，别让人猜。' },
  { slot: 'list', title: '交付清单图', note: '逐项列出拿到什么（文件/教程/更新说明），减少「就这？」式售后。' },
  { slot: 'doc', title: '图文教程截图', note: '关键步骤截图并标红要点，一张图解决一个卡点。' },
])

const isNum = (value) => typeof value === 'number' && Number.isFinite(value)

function round2(value) {
  if (!isNum(value)) return null
  return Number(value.toFixed(2))
}

/** 字数：按字符（码点）数，中文一个字算 1，emoji 也只算 1 */
function charLength(text) {
  return [...String(text ?? '')].length
}

/** 价格展示：缺数据显示「—」，不显示 0 或 NaN */
function fmtPrice(value) {
  if (!isNum(value)) return '—'
  const rounded = Math.round(value * 100) / 100
  return Number.isInteger(rounded) ? String(rounded) : rounded.toFixed(2)
}

/** 许可是否在白名单内：MIT / Apache / Apache-2.0 / BSD，允许 bsd-3-clause 这类变体 */
function isPermissiveLicense(license) {
  if (typeof license !== 'string') return false
  const text = license.trim().toLowerCase()
  if (!text) return false
  return LICENSE_WHITELIST.some((item) => text === item.toLowerCase() || text.startsWith(item.toLowerCase()))
}

/** 素材包列表；inventory 可能是数组、{packages}、或 keyword → packages[] 的映射表 */
function toPackages(inventory) {
  if (!inventory) return []
  const keep = (pkg) => pkg && typeof pkg === 'object'
  if (Array.isArray(inventory)) return inventory.filter(keep)
  if (Array.isArray(inventory.packages)) return inventory.packages.filter(keep)
  return Object.values(inventory).flatMap((value) => (Array.isArray(value) ? value.filter(keep) : []))
}

/**
 * 分位定价（P25 / P50 / P75 → 引流价 entry + 主推价 main）。
 *
 * 公式（本文件定义，契约正文未给出 A.1③ 的原文，见交付说明里的歧义记录）：
 * - 正常：main = P25 + (P50 − P25) × 0.65，落在 P25–P50 之间、偏中位一侧，
 *   比市场多数卖家便宜但不至于把自己砸进低价区；entry = P25 × 0.9（再往下探一档做搜索入口），
 *   但永远 < main（价格带极窄时按 main × 0.85 收口）。
 * - 异常（P25 > P50 或 P75 < P50，即分位倒挂）：分位不可信，main 直接取 P50（稳健），
 *   entry 取 min(P25, main) × 0.8，并置 anomaly=true 交给人确认。
 * - 缺 P50：无法定价，entry/main 都是 null，reason 说明缺什么（绝不拍脑袋给价）。
 * 全部结果保留 2 位小数，不做「x.9」加工——硬套心理价会偏离分位，闲鱼虚拟品价格带很宽。
 */
export function computePrice(p25, p50, p75) {
  // 引流价不得低于 0.99：低于一元在闲鱼会被当成刷单/钓鱼，反而不转化
  const FLOOR = 0.99;
  const lo = isNum(p25) && p25 > 0 ? p25 : null
  const mid = isNum(p50) && p50 > 0 ? p50 : null
  const hi = isNum(p75) && p75 > 0 ? p75 : null

  if (!mid) {
    return {
      entry: null,
      main: null,
      anomaly: false,
      reason: '缺少价格中位数样本，无法按分位定价；先补采一到两天有价格的数据再出价。',
    }
  }

  const anomaly = (lo !== null && lo > mid) || (hi !== null && hi < mid)

  if (anomaly) {
    const main = round2(mid)
    const base = lo !== null ? Math.min(lo, mid) : mid
    const entry = round2(Math.max(FLOOR, Math.min(base * 0.8, main * 0.85)))
    return {
      entry,
      main,
      anomaly: true,
      reason:
        `价格分位倒挂（P25=${fmtPrice(lo)} / P50=${fmtPrice(mid)} / P75=${fmtPrice(hi)}），分位不可信：` +
        `主推价按中位 ${fmtPrice(main)} 稳住，引流价 ${fmtPrice(entry)}；交付前请人工确认是否有极端挂价污染样本。`,
    }
  }

  const anchored = lo !== null && lo < mid
  const main = anchored ? round2(lo + (mid - lo) * 0.65) : round2(mid * 0.95)
  const entryRaw = lo !== null ? lo * 0.9 : main * 0.85
  let entry = round2(Math.max(FLOOR, Math.min(entryRaw, main * 0.85)))
  if (entry === null || entry >= main) entry = round2(Math.max(FLOOR, main * 0.8))

  const parts = []
  if (anchored) {
    parts.push(
      `主推价 ${fmtPrice(main)}：取 P25 ${fmtPrice(lo)} 到中位 ${fmtPrice(mid)} 之间的 65% 位置，低于市场多数挂价但不进低价泥潭。`,
    )
  } else if (lo === null) {
    parts.push(`主推价 ${fmtPrice(main)}：没有 P25，按中位 ${fmtPrice(mid)} 打 95 折保守估，样本回来请复核。`)
  } else {
    parts.push(`主推价 ${fmtPrice(main)}：P25(${fmtPrice(lo)}) 与中位(${fmtPrice(mid)}) 重合，按中位打 95 折。`)
  }
  if (lo !== null) {
    parts.push(`引流价 ${fmtPrice(entry)}：在 P25 基础上再降 10% 做搜索入口，只当钩子不主推。`)
  } else {
    parts.push(`引流价 ${fmtPrice(entry)}：按主推价的 85 折做搜索入口，只当钩子不主推。`)
  }
  if (hi !== null) parts.push(`P75 ${fmtPrice(hi)} 是上限参考，说明你还留有跟价空间，不跟涨。`)
  return { entry, main, anomaly: false, reason: parts.join('') }
}

/** 标题数组里可用的部分：去空白、去重、去红线词（红线标题不能交付，直接剔除） */
function sanitizeGivenTitles(titles) {
  if (!Array.isArray(titles)) return []
  const seen = new Set()
  const out = []
  for (const raw of titles) {
    if (typeof raw !== 'string') continue
    const text = raw.replace(/\s+/g, ' ').trim()
    if (!text || seen.has(text)) continue
    if (RED_WORDS.some((word) => text.includes(word))) continue
    seen.add(text)
    out.push(text)
  }
  return out
}

/** 把标题凑到 [min,max] 字数区间：先不截主语换短后缀，实在放不下才截短主语（至少留 4 字） */
function composeTitle(name, variants) {
  const base = [...String(name || '这个资源').trim()].slice(0, TITLE_MAX).join('')

  // 第一轮：主语不动，靠换更短的后缀挤进区间——这样对象名永远完整
  for (const suffix of variants) {
    const title = base + suffix
    const len = charLength(title)
    if (len >= TITLE_MIN && len <= TITLE_MAX) return title
  }

  // 第二轮：连最短后缀都放不下，才截主语；仍从长后缀试起，尽量多留信息
  for (const suffix of variants) {
    const room = TITLE_MAX - charLength(suffix)
    if (room < 4) continue
    const candidate = [...base].slice(0, room).join('') + suffix
    if (charLength(candidate) >= TITLE_MIN) return candidate
  }

  // 兜底：用最短后缀 + 截断/补齐，保证一定落在区间内
  const shortest = variants[variants.length - 1] || ''
  let title = [...base].slice(0, Math.max(4, TITLE_MAX - charLength(shortest))).join('') + shortest
  const filler = ['，交付前已验证', '，可直接使用', '，附说明']
  for (const extra of filler) {
    if (charLength(title) >= TITLE_MIN) break
    title += extra
  }
  if (charLength(title) > TITLE_MAX) title = [...title].slice(0, TITLE_MAX).join('')
  return title
}

/**
 * 标题候选（至少 3 个）。判据：
 * - 用对象名做主语，后面接「拿到什么」而不是形容词
 * - 第二个带「本地自用」（压「会不会被转卖/封号」的顾虑），第三个带「源码+图文教程」（差异化交付）
 * - 全部由模板重组，必然不含红线词；字数夹在 12–30
 * - 调用方给了 titles 就优先用（已含红线词的会被剔除），不够 3 个再用模板补
 */
function buildTitles({ provided, name }) {
  const generated = [
    composeTitle(name, ['｜全套整理好，开箱即用，附安装说明', '｜整理好直接用', '｜整理版']),
    composeTitle(name, [' 本地自用版，亲测可用再交付，附图文步骤', ' 本地自用版，亲测可用', ' 本地自用']),
    composeTitle(name, [' 源码+图文教程，一步一步装好，交付前已验', ' 源码+图文教程', ' 源码+教程']),
  ]

  const out = []
  const seen = new Set()
  for (const title of [...sanitizeGivenTitles(provided), ...generated]) {
    if (!title || seen.has(title)) continue
    seen.add(title)
    out.push(title)
    if (out.length >= 3) break
  }
  return out
}

/** 逐段生成正文；每段 2–4 条，用「1. 2. 3.」列点 */
function buildDesc({ name, type, keyword, latest, price }) {
  const subjectName = name || keyword || '这份资源'
  const kindText = type === 'seller' ? '这个号里的在售资源' : type === 'item' ? '这一件商品' : subjectName

  const what = [
    `拿到 ${subjectName} 的全套可用文件，按说明直接能用，省掉自己满网找、试错的时间。`,
    '步骤、参数、注意事项都写在图文说明里，照着做就行，不需要你是老手。',
  ]
  if (isNum(price?.main)) {
    what.push(`现价 ${fmtPrice(price.main)}，比同类挂价更靠近市面中位偏下，别拿它跟几十块的拼凑包比。`)
  } else if (latest && !isNum(latest.priceMedian)) {
    what.push('目前样本里没有可靠的价格中位，价格按到手内容单独确认。')
  }

  const who = [
    '想自己用、愿意花十分钟照着步骤做一遍的人。',
    `需要${kindText}但不想花几天去比价、找源、试错的人。`,
  ]
  if (type === 'keyword') who.push('做虚拟商品的小卖家，想先小成本验证这个方向能不能出货。')

  // 这一段是降售后用的，必须写，而且要先说清楚「别买」
  const notWho = [
    '想拿去二次打包、批量转卖或挂到别的平台的人，别拍——内容不是给你分销的。',
    '期待「一次购买、永久包更新」的人：交付的是当前版本，后续更新不承诺。',
    '需要发票、合同、官方售后的人：这是个人闲置转卖，开不了票。',
    '指望买完就能躺赚、不用动手的人：教程要你自己跟着做。',
  ]

  const after = [
    '拍下后发网盘链接（或直发文件），链接失效随时找我补，不用重复付费。',
    '装不上、跑不通，把截图发我，我按步骤带你走一遍；能复现的问题我负责到能用为止。',
    '虚拟内容一经发出不退不换，拍前先问清楚，介意勿拍。',
  ]

  const section = (title, items) =>
    [title, ...items.slice(0, 4).map((line, index) => `${index + 1}. ${line}`)].join('\n')

  return [
    section('【能做什么】', what),
    section('【适合谁】', who),
    section('【不适合谁】', notWho),
    section('【交付与售后】', after),
  ].join('\n\n')
}

/** 素材清单：5 个槽位，顺序即 images 下标顺序 */
function buildMedia() {
  return MEDIA_SLOTS.map((item) => ({ slot: item.slot, title: item.title, note: item.note }))
}

/** 占位符判定：空、纯空白、或形如 <主图> / <cover.png> 的尖括号占位都算没到位 */
function isPlaceholderImage(value) {
  if (typeof value !== 'string') return true
  const text = value.trim()
  if (!text) return true
  return /^<[^<>]*>$/.test(text) || text.includes('<') || text.includes('>')
}

/** 红线扫描：标题 + 正文（另外把对象名/关键词原文也算上——那才是真正的风险来源） */
function scanRedline(texts) {
  const hits = []
  const blob = texts.filter((text) => typeof text === 'string' && text).join('\n')
  for (const word of RED_WORDS) {
    if (blob.includes(word) && !hits.includes(word)) hits.push(word)
  }
  return hits
}

/** 许可校验：一个白名单许可都没有就报警告；一个包都没登记也要提示（来源不明同样危险） */
function checkLicense(packages) {
  if (!packages.length) {
    return '还没登记这份资源的来源与许可（inventory 为空），交接前先确认能不能商用，别把来路不明的包直接卖。'
  }
  if (!packages.some((pkg) => isPermissiveLicense(pkg?.license))) {
    const listed = packages
      .map((pkg) => (typeof pkg?.license === 'string' && pkg.license.trim()) || '未标明')
      .join('、')
    return `手里的包没有可商用许可（现有：${listed}；只认 ${LICENSE_WHITELIST.join(' / ')}），交接前先换源或确认授权。`
  }
  return null
}

/** 证据：只放有数的指标，缺的整条不出现（UI 上不显示 0 或 —） */
function buildEvidence(report) {
  const latest = report?.latest || null
  const rows = []
  const push = (metric, value, label) => {
    if (!isNum(value)) return
    rows.push({ metric, value, label })
  }
  push('supply', latest?.supply, '搜索匹配数')
  push('priceMin', latest?.priceMin, '最低价')
  push('priceP25', latest?.priceP25, '价格 P25')
  push('priceMedian', latest?.priceMedian, '价格中位')
  push('priceP75', latest?.priceP75, '价格 P75')
  push('priceMax', latest?.priceMax, '最高价')
  push('wantDensity', latest?.wantDensity, '想要密度（每条样本）')
  push('wantTotal', latest?.wantTotal, '想要数合计')
  push('sampled', latest?.sampled, '样本条数')
  push('score', report?.opportunity?.score, '机会分')
  return rows
}

/**
 * 生成整份方案（契约 1 · Plan）。
 *
 * status 判据：
 * - 没有 report.latest（一个数都没有）→ drafting：先采数据，别急着定价
 * - 有数但图片为空/含占位符 → awaiting_assets：交接按钮必须禁用
 * - 有数且图片齐 → ready（handed_off 由调用方在真正交接后推进，纯函数不自己宣称已交接）
 */
export function buildPlan({ subject, report, inventory, titles, images } = {}) {
  const latest = report?.latest || null
  const type = subject?.type || (String(subject?.id || '').startsWith('seller-') ? 'seller' : 'keyword')
  const keyword = String(subject?.params?.keyword || subject?.name || '')
  const packages = toPackages(inventory)

  const price = computePrice(latest?.priceP25, latest?.priceMedian, latest?.priceP75)

  // 生成文案用的名字：先把红线词从主语里摘掉，标题与正文才可能合规
  const rawName = String(subject?.name || keyword || '').trim()
  const stripped = RED_WORDS.reduce((text, word) => text.split(word).join(''), rawName)
  const safeName = [...stripped.trim()].length >= 2 ? stripped.trim() : '这份资源'

  const titleList = buildTitles({ provided: titles, name: safeName })
  const desc = buildDesc({ name: safeName, type, keyword, latest, price })
  const media = buildMedia()

  const mediaDone = Array.isArray(images)
    ? images.map((path) => !isPlaceholderImage(path))
    : []
  const missingAssets = media.filter((_, index) => !mediaDone[index]).map((item) => item.title)

  const redlineHits = scanRedline([...titleList, desc, rawName, keyword])
  const licenseWarning = checkLicense(packages)

  const status = !latest ? 'drafting' : missingAssets.length ? 'awaiting_assets' : 'ready'

  const draftImages = (Array.isArray(images) ? images : [])
    .filter((path) => !isPlaceholderImage(path))
    .map((path) => String(path).trim())
    .slice(0, IMAGE_MAX)

  const draft = {
    title: titleList[0] || '',
    desc,
    images: draftImages,
    price: isNum(price.main) ? price.main : null,
    // 原价只做参考：取 P75（市场高位），且必须高于主推价，否则宁可为空
    original_price:
      isNum(latest?.priceP75) && isNum(price.main) && latest.priceP75 > price.main ? round2(latest.priceP75) : null,
    delivery: '无需邮寄',
    post_price: 0,
    // 分类由闲鱼服务端按图片/标题识别，这里不猜
    cat_id: null,
  }

  return {
    subjectId: String(subject?.id || report?.subjectId || ''),
    keyword,
    evidence: buildEvidence(report),
    titles: titleList,
    price,
    desc,
    media,
    compliance: { redlineHits, licenseWarning },
    status,
    draft,
    missingAssets,
  }
}

/**
 * 交接前校验（existsFn 由调用方注入，便于测试）。返回 { ok, issues[], status }。
 *
 * 判据（issues 每条是一句中文，能直接给人看）：
 * - 标题/正文缺失 → 不 ok
 * - 主推价缺失或 ≤0 → 不 ok（宁可不出方案，也不出 0 元方案）
 * - 图片：必须 1–9 张、不能是占位符、每张都要 existsFn 返回 true
 * - 红线词：标题或正文命中 → 不 ok
 * - licenseWarning 只是警告，不作为阻塞项（它已经在 compliance 里给人看）
 *
 * status 复判：图片问题 → awaiting_assets（交接按钮禁用）；其它问题 → drafting；全通过 → ready
 * （plan.status 已是 handed_off 且校验通过时保留 handed_off，避免重复交接）
 */
export function validateDraft(plan, existsFn) {
  const issues = []
  const source = plan && typeof plan === 'object' ? plan : {}
  const draft = source.draft && typeof source.draft === 'object' ? source.draft : {}

  // 只给 draft 里「没填」（undefined/null）才回落到 plan 的字段；明确填成空串算缺失
  const rawTitle = draft.title === undefined || draft.title === null ? source.titles?.[0] : draft.title
  const rawDesc = draft.desc === undefined || draft.desc === null ? source.desc : draft.desc
  const title = String(rawTitle ?? '').trim()
  const desc = String(rawDesc ?? '')
  const images = Array.isArray(draft.images) ? draft.images : []
  const price = draft.price ?? source.price?.main ?? null

  if (!title) issues.push('没有标题：方案标题为空，无法交接。')
  if (!desc.trim()) issues.push('没有正文：正文为空，无法交接。')
  else {
    const required = ['【能做什么】', '【适合谁】', '【不适合谁】', '【交付与售后】']
    const lost = required.filter((item) => !desc.includes(item))
    if (lost.length) issues.push(`正文缺段落：${lost.join('')}（四段式必须齐全，尤其【不适合谁】）。`)
  }

  if (!isNum(price) || price <= 0) issues.push('主推价缺失或不大于 0：先补齐价格分位样本再定价。')

  const assetIssues = []
  if (!images.length) assetIssues.push('没有任何成品图片：素材位全空。')
  if (images.length > IMAGE_MAX) assetIssues.push(`图片 ${images.length} 张，超过闲鱼上限 ${IMAGE_MAX} 张。`)
  const badPaths = []
  for (const [index, raw] of images.entries()) {
    const path = String(raw ?? '').trim()
    const label = `第 ${index + 1} 张`
    if (isPlaceholderImage(path)) {
      assetIssues.push(`${label}还是占位符（${path || '空'}），换成真实图片。`)
      continue
    }
    if (typeof existsFn !== 'function') continue
    let exists = false
    try {
      exists = existsFn(path) === true
    } catch {
      exists = false
    }
    if (!exists) badPaths.push(path)
  }
  if (badPaths.length) assetIssues.push(`图片文件不存在：${badPaths.join('、')}。`)
  if (!images.length || assetIssues.length) issues.push(...assetIssues)

  const hits = scanRedline([title, desc])
  if (hits.length) issues.push(`标题或正文含平台红线词：${hits.join('、')}，必须改写。`)

  const ok = issues.length === 0
  const hasAssetIssue = assetIssues.length > 0
  const status = ok
    ? source.status === 'handed_off'
      ? 'handed_off'
      : 'ready'
    : hasAssetIssue
      ? 'awaiting_assets'
      : 'drafting'

  return { ok, issues, status }
}
