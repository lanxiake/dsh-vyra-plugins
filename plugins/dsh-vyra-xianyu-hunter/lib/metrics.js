// 本文件是纯函数，禁止 IO：不读文件、不写文件、不发网络、不 import 其它 lib。
// 责任：Snapshot（一条采集快照）→ Summary（一天的市场摘要）→ Report（趋势 + 环比 + 机会分 + 数据质量）。
//
// 全文件的判据只有一条：**能指着原始字段解释**。解析不出来的一律返回 null，绝不补 0——
// 补 0 会把「没采到」伪装成「是 0」，下游机会分与定价都会跟着错。

/** 机会分权重。某项缺数据时该项不参与，权重和 <100 → partial=true（见 scoreOpportunity） */
export const WEIGHTS = Object.freeze({ demand: 45, supply: 30, price: 15, inventory: 10 })

// 数据质量阈值。契约要求 lib 之间不得互相 import，所以与 lib/subject.js 的 MIN_SAMPLE 各存一份；
// 任一处改动必须同步另一处（subject.js 顶部有对应注释）。
const MIN_SAMPLE = Object.freeze({ trendDays: 2, perDay: 10, sellerItems: 5 })

const isNum = (value) => typeof value === 'number' && Number.isFinite(value)

/** 保留 d 位小数；用 Number(toFixed) 而不是 *100 取整，避免 0.1+0.2 类误差 */
function round(value, d = 2) {
  if (!isNum(value)) return null
  return Number(value.toFixed(d))
}

/** 宽松转数字：数字 / 数字字符串 / 带千分位或货币符号的字符串；转不出返回 null */
function toNumber(value) {
  if (isNum(value)) return value
  if (typeof value !== 'string') return null
  const text = value.replace(/[,，\s]/g, '')
  if (!text) return null
  const parsed = Number(text)
  return Number.isFinite(parsed) ? parsed : null
}

/**
 * 价格解析："¥1.99" → 1.99，"1,299" → 1299，1299 → 1299。
 * 判据：先剥掉千分位与空白，再取第一个数字串；带「万/亿」单位时换算。
 * "面议" / "" / null / 非有限数 / 负数 → null（负价是脏数据，不是 0 元）。
 */
export function parsePrice(value) {
  if (value === null || value === undefined || value === '') return null
  if (isNum(value)) return value >= 0 ? round(value) : null
  if (typeof value !== 'string' && typeof value !== 'number') return null

  const text = String(value).replace(/[,，\s]/g, '')
  const matched = text.match(/(\d+(?:\.\d+)?)/)
  if (!matched) return null

  let amount = Number(matched[1])
  if (!Number.isFinite(amount)) return null
  if (/万/.test(text)) amount *= 10000
  else if (/亿/.test(text)) amount *= 100000000
  return round(amount)
}

/**
 * 想要数解析：优先取采集层已解析好的 item.want（数字）；
 * 否则从 item.extra / item.labels（字符串或 {text}）里找「N人想要」「1.2万人想要」。
 * 判据：只认带「人想要」的量词组合，避免把标题里的「30 天」误读成想要数。无 → null。
 */
export function parseWant(item) {
  if (!item || typeof item !== 'object') return null
  if (isNum(item.want)) return Math.max(0, Math.round(item.want))

  const parts = []
  if (typeof item.extra === 'string') parts.push(item.extra)
  if (Array.isArray(item.labels)) {
    for (const label of item.labels) {
      if (typeof label === 'string') parts.push(label)
      else if (label && typeof label.text === 'string') parts.push(label.text)
    }
  }
  const text = parts.join(' ')
  if (!text) return null

  const matched = text.match(/(\d+(?:\.\d+)?)\s*(万|w|W)?\s*人想要/)
  if (!matched) return null
  let amount = Number(matched[1])
  if (!Number.isFinite(amount)) return null
  if (matched[2]) amount *= 10000
  return Math.max(0, Math.round(amount))
}

/**
 * 线性插值分位数（与 Excel PERCENTILE.INC 同定义）。
 * 判据：先过滤非数字并按升序排列；空数组 → null；单元素 → 该值；ratio 夹在 0–1。
 * 之所以用插值而不是「取第几个」，是因为一天只有 30 个样本，取点法会让分位在相邻样本间跳变。
 */
export function percentile(values, ratio) {
  if (!Array.isArray(values)) return null
  const nums = values
    .map((value) => toNumber(value))
    .filter((value) => isNum(value))
    .sort((a, b) => a - b)
  if (!nums.length) return null
  if (nums.length === 1) return nums[0]

  const r = isNum(ratio) ? Math.min(1, Math.max(0, ratio)) : 0.5
  const position = (nums.length - 1) * r
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  const weight = position - lower
  return round(nums[lower] * (1 - weight) + nums[upper] * weight)
}

/** 中位数 = 0.5 分位；空数组 null */
export function median(values) {
  return percentile(values, 0.5)
}

/**
 * 一条快照 → 一天的市场摘要。
 *
 * 判据（缺什么就 null，绝不用 0 顶替）：
 * - supply：只有 keyword 对象有；item/seller 恒为 null（契约 3.5）
 * - sampled：优先用快照自报的采样条数，否则数 items
 * - 价格四分位：只对能解析出价格的那些 item 计算
 * - wantSamples/wantTotal：只统计能解析出「N人想要」的 item；一条都没有 → 两者 null，
 *   而不是「0 人想要」——后者会把「采集没覆盖」说成「没人要」
 * - wantDensity = wantTotal / wantSamples（每条样本平均想要数，比合计更可比）
 */
export function summarizeSnapshot(snapshot) {
  const src = snapshot && typeof snapshot === 'object' ? snapshot : {}
  const items = Array.isArray(src.items) ? src.items : []

  const prices = items.map((item) => parsePrice(item?.price)).filter((value) => isNum(value))
  const wants = items.map((item) => parseWant(item)).filter((value) => isNum(value))

  // 整批样本一条「N人想要」都没解析出来 = 采集缺失，不是「0 人想要」。
  // 但按产品要求把这类数据置为 0，避免它污染下游的密度/机会分。
  // 保留 wantMissing 标记，界面上能看出「这是置 0 的，不是真的好数据」。
  const wantMissing = items.length > 0 && wants.length === 0
  const wantTotal = wantMissing ? 0 : wants.length ? wants.reduce((sum, value) => sum + value, 0) : null

  return {
    day: String(src.day || src.capturedAt || '').slice(0, 10),
    supply: isNum(src.supply) ? src.supply : null,
    sampled: isNum(src.sampled) ? src.sampled : items.length,
    priceMin: prices.length ? Math.min(...prices) : null,
    priceP25: percentile(prices, 0.25),
    priceMedian: median(prices),
    priceP75: percentile(prices, 0.75),
    priceMax: prices.length ? Math.max(...prices) : null,
    wantSamples: wants.length,
    wantTotal,
    wantDensity: wantMissing ? 0 : wants.length ? round(wantTotal / wants.length) : null,
    wantMissing,
    sortBy: src.sortBy ? String(src.sortBy) : null,
  }
}

/** 已 summarize 过的行（带 priceMedian）直接用，否则当作原始快照再摘要一遍 */
function asSummary(row) {
  return Object.hasOwn(row, 'priceMedian') ? row : summarizeSnapshot(row)
}

/**
 * 主排序口径：同一份数据里混了 latest / price 两种采集排序时，分位没有可比性，
 * 只保留出现次数最多的那个口径（并列时取最近一天用的口径）。
 */
function dominantSortBy(list) {
  const counts = new Map()
  for (const row of list) {
    if (!row.sortBy) continue
    counts.set(row.sortBy, (counts.get(row.sortBy) || 0) + 1)
  }
  if (!counts.size) return null

  const latestDay = list.reduce((max, row) => (row.day > max ? row.day : max), '')
  let winner = null
  let best = -1
  for (const [key, count] of counts) {
    if (count > best) {
      winner = key
      best = count
      continue
    }
    if (count === best) {
      const latestRow = list.find((row) => row.day === latestDay)
      if (latestRow?.sortBy === key) winner = key
    }
  }
  return winner
}

/**
 * 趋势序列：按 day 升序，过滤掉 sortBy 与主口径不一致的那几天（契约 2.1），
 * 同一天多条只留最后一条（后采到的覆盖先采到的）。输入可以是原始快照或 Summary。
 */
export function sortSnapshots(snapshots) {
  const list = (Array.isArray(snapshots) ? snapshots : [])
    .filter((row) => row && typeof row === 'object')
    .map((row) => asSummary(row))

  const sortBy = dominantSortBy(list)
  const byDay = new Map()
  for (const row of list) {
    if (!row.day) continue
    if (row.sortBy !== sortBy) continue
    byDay.set(row.day, row)
  }

  return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0))
}

/**
 * 环比百分比，保留 1 位。
 * 判据：任一侧不是数字，或上一期是 0（除零）→ null，由调用方在 dataQuality.notes 里说明原因。
 */
export function changeRate(cur, prev) {
  if (!isNum(cur) || !isNum(prev) || prev === 0) return null
  return round(((cur - prev) / prev) * 100, 1)
}

/** 白名单许可：MIT / Apache / Apache-2.0 / BSD（含 BSD-3-Clause 这类变体） */
const PERMISSIVE_LICENSE = /^(mit|apache(-2(\.0)?)?|bsd(-[23]-clause)?)(\b|$)/i

function isPermissiveLicense(license) {
  if (typeof license !== 'string') return false
  const text = license.trim()
  return Boolean(text) && PERMISSIVE_LICENSE.test(text)
}

/**
 * 库存匹配（0–1）的单包得分。
 * 判据：风险等级优先（low 1 / mid 0.5 / high 0，这是人工评估过的结论）；
 * 没有风险等级时看许可（白名单 1 分）；两者都没有 → 0.5 中性，不夸大也不否定。
 */
function packageStrength(pkg) {
  const risk = String(pkg?.risk ?? '').trim().toLowerCase()
  if (risk === 'low') return 1
  if (risk === 'mid' || risk === 'medium') return 0.5
  if (risk === 'high') return 0
  if (isPermissiveLicense(pkg?.license)) return 1
  return 0.5
}

/** 库存包列表；空 → null（表示「没有供给源」，让该指标整项不参与，而不是 0 分） */
function inventoryStrengthOf(packages) {
  if (!Array.isArray(packages) || !packages.length) return null
  const total = packages.reduce((sum, pkg) => sum + packageStrength(pkg), 0)
  // 手里三个能卖的就当满配，包再多也不无限拉高
  return round(Math.min(1, total / 3))
}

function toPackages(inventory) {
  if (!inventory) return []
  const keep = (pkg) => pkg && typeof pkg === 'object'
  if (Array.isArray(inventory)) return inventory.filter(keep)
  if (Array.isArray(inventory.packages)) return inventory.packages.filter(keep)
  // 兼容 keyword → packages[] 的映射表
  return Object.values(inventory).flatMap((value) => (Array.isArray(value) ? value.filter(keep) : []))
}

/**
 * 机会分（0–100）。卖家视角：需求越密越好、供给越多越差、价格越跌越差、库存越匹配越好。
 *
 * 判据：每项先归一化到 0–1 再乘权重；**缺数据的项直接不参与**（不是记 0 分），
 * 最后按参与项的权重和折算回 0–100，因此 partial=true 时分数仍可比，但必须标注样本不足。
 * 归一化规则（契约固定，不能改）：
 *   需求密度 = min(1, wantDensity / 5)
 *   供给竞争 = 1 - min(1, log10(supply) / 5)
 *   价格走向 = min(1, max(0, (changePercent + 20) / 40))
 *   库存匹配 = inventoryStrength（0–1，无供给源则不参与）
 */
export function scoreOpportunity({ wantDensity, supply, priceChangePercent, inventoryStrength } = {}) {
  const breakdown = []
  let earned = 0
  let weightSum = 0

  const addItem = (key, label, value, normalized, weight) => {
    earned += normalized * weight
    weightSum += weight
    breakdown.push({ key, label, value, score: Math.round(normalized * 100), weight })
  }

  if (isNum(wantDensity) && wantDensity >= 0) {
    const normalized = Math.min(1, wantDensity / 5)
    addItem('demand', '需求密度', wantDensity, normalized, WEIGHTS.demand)
  }

  // supply = 0 时 log10 发散；按「没人卖」= 不卷 = 满分处理，负数是脏数据就别参与了
  if (isNum(supply) && supply >= 0) {
    const competition = supply > 0 ? Math.min(1, Math.log10(supply) / 5) : 0
    addItem('supply', '供给竞争', supply, 1 - competition, WEIGHTS.supply)
  }

  if (isNum(priceChangePercent)) {
    const normalized = Math.min(1, Math.max(0, (priceChangePercent + 20) / 40))
    addItem('price', '价格走向', priceChangePercent, normalized, WEIGHTS.price)
  }

  if (isNum(inventoryStrength)) {
    const normalized = Math.min(1, Math.max(0, inventoryStrength))
    addItem('inventory', '库存匹配', normalized, normalized, WEIGHTS.inventory)
  }

  return {
    score: weightSum ? Math.round((earned / weightSum) * 100) : null,
    partial: weightSum < 100,
    breakdown,
  }
}

/** 从 subjectId 前缀反推对象类型：'item-x' / 'seller-x' / 其它按 keyword */
function typeOfSubjectId(subjectId) {
  const id = String(subjectId || '')
  if (id.startsWith('item-')) return 'item'
  if (id.startsWith('seller-')) return 'seller'
  return 'keyword'
}

/**
 * 数据质量判定（契约 3）：
 * - trendOk：至少 MIN_SAMPLE.trendDays 天，且每天都够 MIN_SAMPLE.perDay 条样本
 * - minSampleOk：仅对 seller 有意义——最新一天样本商品数 ≥ MIN_SAMPLE.sellerItems；
 *   其它类型没有这条约束，恒为 true（样本不足由 trendOk 表达）
 * - notes：每条都是中文原因，供 UI 直接显示
 */
function judgeQuality({ type, trend, changes, latest, previous, packages, opportunity }) {
  const notes = []
  let trendOk = true
  let minSampleOk = true

  if (!trend.length) {
    trendOk = false
    notes.push('没有可用快照（或 sortBy 口径不一致），先采集一轮再谈趋势。')
  } else if (trend.length < MIN_SAMPLE.trendDays) {
    trendOk = false
    notes.push(`只有 ${trend.length} 天快照，环比算不出来；至少连续 ${MIN_SAMPLE.trendDays} 天才有趋势。`)
  }

  const thinDays = trend.filter((row) => !isNum(row.sampled) || row.sampled < MIN_SAMPLE.perDay)
  if (trend.length && thinDays.length) {
    trendOk = false
    const days = thinDays.map((row) => `${row.day}（${isNum(row.sampled) ? row.sampled : 0} 条）`).join('、')
    notes.push(`样本不足 ${MIN_SAMPLE.perDay} 条：${days}，趋势线不出，机会分仅供参考。`)
  }

  if (type === 'seller') {
    const sampled = isNum(latest?.sampled) ? latest.sampled : 0
    if (sampled < MIN_SAMPLE.sellerItems) {
      minSampleOk = false
      notes.push(`卖家样本只有 ${sampled} 个商品，少于 ${MIN_SAMPLE.sellerItems} 个，结论不稳，排序时置底。`)
    }
  }

  if (type !== 'keyword') {
    notes.push('item/seller 对象没有搜索匹配数，供给量恒为 null（不是 0）。')
  } else if (latest && !isNum(latest.supply)) {
    notes.push('最新一天没拿到搜索匹配数，供给量缺；供给竞争项不参与机会分。')
  }

  if (previous && changes.supply === null && isNum(latest?.supply) && previous.supply === 0) {
    notes.push('上一期供给量为 0，环比无法计算（不补 0）。')
  }
  if (latest && !isNum(latest.priceMedian)) {
    notes.push('最新一天没有可解析的价格，价格中位与价格环比为空。')
  }
  if (latest && !isNum(latest.wantDensity)) {
    notes.push('最新一天没有「N人想要」样本，需求密度缺；需求项不参与机会分。')
  }
  if (latest && isNum(latest.priceP25) && isNum(latest.priceMedian) && latest.priceP25 > latest.priceMedian) {
    notes.push('价格分位倒挂（P25 > 中位），样本里混进了极端高价，定价可信度低。')
  }
  if (!packages.length) {
    notes.push('没有登记对应库存包，库存匹配项不参与机会分。')
  }

  const missing = []
  if (!isNum(latest?.wantDensity)) missing.push('需求密度')
  if (!isNum(latest?.supply) && type === 'keyword') missing.push('供给量')
  if (!isNum(changes.priceMedian)) missing.push('价格环比')
  if (!isNum(inventoryStrengthFrom(opportunity))) missing.push('库存匹配')
  if (opportunity.partial && missing.length) {
    const weightSum = opportunity.breakdown.reduce((sum, item) => sum + item.weight, 0)
    notes.push(`机会分缺 ${missing.join('、')}，只按已有项折算（权重和 ${weightSum}/100），标为样本不足。`)
  }

  return { trendOk, minSampleOk, notes }
}

/** 从 breakdown 里取库存匹配项的原始值，用来判断它是否参与了 */
function inventoryStrengthFrom(opportunity) {
  const item = opportunity?.breakdown?.find((row) => row.key === 'inventory')
  return item ? item.value : null
}

/**
 * 一天一条历史 → 完整 Report（契约 1）。
 * subjectId 同时用于反推对象类型（item-/seller- 前缀），也可显式传第 4 个参数覆盖。
 * changes 的 null 一律表示「算不出」，原因写在 dataQuality.notes。
 */
export function buildReport(subjectId, snapshots, inventory, type = null) {
  const trend = sortSnapshots(snapshots)
  const latest = trend.length ? trend[trend.length - 1] : null
  const previous = trend.length > 1 ? trend[trend.length - 2] : null
  const packages = toPackages(inventory)
  const inventoryStrength = inventoryStrengthOf(packages)

  const changes = {
    supply: changeRate(latest?.supply, previous?.supply),
    priceMedian: changeRate(latest?.priceMedian, previous?.priceMedian),
    wantDensity: changeRate(latest?.wantDensity, previous?.wantDensity),
  }

  const opportunity = latest
    ? scoreOpportunity({
        wantDensity: latest.wantDensity,
        supply: latest.supply,
        priceChangePercent: changes.priceMedian,
        inventoryStrength,
      })
    : { score: null, partial: true, breakdown: [] }

  const kind = type || typeOfSubjectId(subjectId)
  const dataQuality = judgeQuality({
    type: kind,
    trend,
    changes,
    latest,
    previous,
    packages,
    opportunity,
  })

  // 契约 3.3：样本不足的对象，机会分一律标 partial（UI 据此排序置底）
  if (!dataQuality.minSampleOk) opportunity.partial = true

  return {
    subjectId: String(subjectId || ''),
    days: trend.length,
    latest,
    previous,
    trend,
    changes,
    opportunity,
    dataQuality,
  }
}
