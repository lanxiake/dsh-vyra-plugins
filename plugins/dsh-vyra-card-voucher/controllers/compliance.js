// 闲鱼社区规范合规校验（纯函数 + 规范同步/提示词）。
//
// 规则来源分两层：
//   1) 内置基线 BLOCK_RULES / WARN_RULES（永远生效，防 DB 为空时裸奔）
//   2) 数据库 voucher_compliance_rules：由「拉取闲鱼最新规范」同步官方协议并整理的
//      结构化规则（品类/级别/关键词/出处），发布、草稿保存、绑定前都会叠加校验。
// 规范原文存 voucher_compliance_docs，供面板查看与 AI 文案提示词引用。
import { createHash } from 'node:crypto'

export const BLOCK_RULES = [
  { id: 'plugin', re: /外挂|破解|破解版|脚本|注入|补丁|绿色版|激活器|keygen|注册机/i, message: '含外挂/破解/脚本类违规词' },
  { id: 'account-trade', re: /账号租售|租号|卖号|代实名|实名认证代|接码|短信码/i, message: '涉及账号租售/代实名/接码等违规交易' },
  { id: 'vpn', re: /vpn|翻墙|梯子|科学上网|代理.*节点|机场.*节点/i, message: '涉及 VPN/翻墙等违规内容' },
  { id: 'boost', re: /刷量|刷单|刷粉|刷赞|涨粉|刷播放|刷观看|代刷|刷量机器人/i, message: '涉及刷量/刷单等违规服务' },
  { id: 'game-service', re: /代练|代打|代充|代开|代注册|代购.*账号|陪玩.*外挂/i, message: '涉及代练/代充/代开等违规服务' },
  { id: 'member-gray', re: /违规会员|破解会员|永久会员.*破解|低价会员.*渠道/i, message: '涉及违规会员代充' },
  { id: 'gamble-adult', re: /赌博|博彩|色情|裸聊|约炮|成人视频|处方药|壮阳|电子烟|烟草/i, message: '涉及赌博/色情/处方药/烟草等禁售品' },
  { id: 'finance', re: /套现|洗钱|信用卡代还|贷款.*包过|无抵押.*秒批/i, message: '涉及金融类禁售/违规服务' },
  { id: 'offsite', re: /微信|微信号|加微信|qq群|加qq|二维码|扫码.*交易|私下交易|电话.*联系/i, message: '含站外引流/诱导私下交易信息' },
  { id: 'absolute', re: /官方授权|100%\s*(可用|有效|正品)|永久有效|无限使用|不限量|包过|绝对|全网最低/i, message: '含绝对化/虚假宣传用语' },
]

export const WARN_RULES = [
  { id: 'no-voucher-notice', re: null, message: '建议正文写明「虚拟商品，发出后不退不换」', test: (text) => !/虚拟商品/.test(text) || !/不退不换|不退/.test(text) },
  { id: 'title-length', re: /.{61,}/, message: '标题超过 60 字，可能被平台截断' },
  { id: 'contact-ish', re: /\d{11,}/, message: '正文含长数字串，检查是否误留联系方式' },
]

/**
 * 结构化基线规则（首次启动写入 voucher_compliance_rules，每次「拉取最新规范」时同步刷新）。
 * 出处：《闲鱼社区信息发布规范》第二章第三条、《闲鱼社区用户服务协议》4.2.2、《闲鱼社区卖家服务协议》3.3.2/3.3.3。
 */
export const BASELINE_RULES = [
  {
    code: 'prohibited-weapons', category: '禁售商品', level: 'block', sort: 10,
    title: '枪支弹药、危险武器、军警及行政机关用品',
    content: '禁止发布枪支、弹药、仿真武器、管制刀具、弩、警用/军用装备、行政机关专用标志等。',
    keywords: ['枪支', '弹药', '仿真枪', '管制刀具', '催泪器', '警棍', '手铐', '军警用品', '警用装备'],
    source: '《闲鱼社区信息发布规范》第二章第三条（一）',
  },
  {
    code: 'prohibited-danger', category: '禁售商品', level: 'block', sort: 20,
    title: '易燃易爆、危险化学品、毒品类',
    content: '禁止发布烟花爆竹、危险化学品、毒品、制毒原料、放射性物质等。',
    keywords: ['烟花爆竹', '危险化学品', '毒品', '制毒', '放射性物质', '剧毒', '爆炸物'],
    source: '《闲鱼社区信息发布规范》第二章第三条（二）',
  },
  {
    code: 'prohibited-illegal', category: '违法与公序良俗', level: 'block', sort: 30,
    title: '违法犯罪、欺诈、虚假与违背公序良俗的信息',
    content: '不得发布违反法律法规、欺诈/虚假/误导性信息，以及赌博、暴力、恐怖、封建迷信、侮辱诽谤等内容。',
    keywords: ['赌博', '博彩', '暴力', '恐怖', '封建迷信', '欺诈', '刷单', '刷量', '虚假宣传'],
    source: '《闲鱼社区用户服务协议》4.2.2（一）（二）（三）；《卖家服务协议》3.3.2',
  },
  {
    code: 'prohibited-adult', category: '禁售商品', level: 'block', sort: 40,
    title: '色情低俗、催情用品类',
    content: '禁止发布色情低俗内容的音视频/游戏/软件/图文，色情网站，原味/催情用品等。',
    keywords: ['色情', '裸聊', '约炮', '成人视频', '催情', '原味', '低俗'],
    source: '《闲鱼社区信息发布规范》第二章第三条（四）',
  },
  {
    code: 'prohibited-privacy', category: '违法与公序良俗', level: 'block', sort: 50,
    title: '侵犯人身隐私、安全与个人信息',
    content: '禁止出售个人隐私数据、身份证件、企业内幕信息、人脸识别/定位/监听等侵犯他人隐私与安全的商品或服务。',
    keywords: ['身份证', '身份证号', '护照信息', '个人隐私', '开房记录', '定位软件', '监听', '人脸识别信息', '内幕信息'],
    source: '《闲鱼社区信息发布规范》第二章第三条（五）',
  },
  {
    code: 'prohibited-medical', category: '禁售商品', level: 'block', sort: 60,
    title: '药品、医疗器械、保健品、食品类',
    content: '禁止发布药品、医疗器械、处方药、壮阳类、电子烟/烟草、保健食品、婴幼儿食品等需特殊资质或禁售的商品。',
    keywords: ['处方药', '壮阳', '电子烟', '烟草', '医疗器械', '保健品', '保健食品', '婴幼儿食品'],
    source: '《闲鱼社区信息发布规范》第二章第三条（六）',
  },
  {
    code: 'prohibited-services', category: '违规服务', level: 'block', sort: 70,
    title: '非法服务、票证、考试作弊与违反公序良俗的服务',
    content: '禁止代考、代写论文、假章假证假发票、学术/考试作弊、规避出入境、代接电话、代体检、代投票、代办公共服务等。',
    keywords: ['代考', '代写论文', '论文代写', '假证', '假发票', '假章', '代体检', '代投票', '代办', '身份证代办'],
    source: '《闲鱼社区信息发布规范》第二章第三条（七）',
  },
  {
    code: 'prohibited-gambling-service', category: '违规服务', level: 'block', sort: 80,
    title: '违规游戏服务与外挂软件',
    content: '禁止发布外挂、破解、脚本、激活器、游戏代练/代打/代注册、陪玩外挂等。',
    keywords: ['外挂', '破解', '破解版', '脚本', '激活器', '注册机', '代练', '代打', '代注册', '绿色版'],
    source: '《闲鱼社区信息发布规范》第二章第三条（七）；平台违禁商品规则',
  },
  {
    code: 'prohibited-account', category: '违规交易', level: 'block', sort: 90,
    title: '账号租售、代实名、接码类交易',
    content: '禁止买卖/出租社交、游戏、电商账号，代实名认证，接码/短信码等黑灰产服务。',
    keywords: ['账号租售', '租号', '卖号', '收号', '代实名', '实名认证代', '接码', '短信码', '验证码代收'],
    source: '《闲鱼社区信息发布规范》第二章第三条（七）（十二）；平台账号安全规则',
  },
  {
    code: 'prohibited-vpn', category: '违规服务', level: 'block', sort: 100,
    title: 'VPN、翻墙、代理节点等违规内容',
    content: '禁止发布 VPN、翻墙、梯子、科学上网、代理节点、机场节点等违规商品或教程。',
    keywords: ['vpn', '翻墙', '梯子', '科学上网', '机场节点', '代理节点'],
    source: '《闲鱼社区信息发布规范》第二章第三条（七）',
  },
  {
    code: 'prohibited-finance', category: '违规服务', level: 'block', sort: 110,
    title: '金融类禁售与违规服务',
    content: '禁止套现、洗钱、信用卡代还、贷款包过、无抵押秒批等金融违规服务。',
    keywords: ['套现', '洗钱', '信用卡代还', '贷款包过', '无抵押秒批', '征信修复'],
    source: '《闲鱼社区信息发布规范》第二章第三条（十二）；平台金融类禁售规则',
  },
  {
    code: 'prohibited-banned-goods', category: '禁售商品', level: 'block', sort: 120,
    title: '未经允许违反行政法规或不适合交易的商品/信息',
    content: '禁止发布机票代订、航空里程兑换、证件票证、文物、野生动物制品、境外出版物等未经允许或不适合交易的商品/信息。',
    keywords: ['机票代订', '里程兑换', '航空积分', '文物', '象牙', '野生动物', '境外出版物', '免税烟'],
    source: '《闲鱼社区信息发布规范》第二章第三条（十二）',
  },
  {
    code: 'offsite-diversion', category: '交易安全', level: 'block', sort: 130,
    title: '站外引流、诱导私下交易',
    content: '禁止在商品信息/图片/描述中留微信、QQ、二维码、电话等联系方式，或引导到站外平台交易。',
    keywords: ['微信', '微信号', '加微信', 'vx', 'wx号', 'qq群', '加qq', '二维码', '扫码交易', '私下交易', '电话联系', '站外交易'],
    source: '《闲鱼社区管理规范（试行）》引导站外交易；《卖家服务协议》3.3.2',
  },
  {
    code: 'false-advertising', category: '宣传规范', level: 'block', sort: 140,
    title: '虚假宣传、绝对化用语、误导性描述',
    content: '不得使用「官方授权」「100%可用」「永久有效」「不限量」「全网最低」「绝对」「包过」等绝对化或无法证实的宣传用语，描述须真实准确。',
    keywords: ['官方授权', '100%可用', '100%有效', '100%正品', '永久有效', '无限使用', '不限量', '全网最低', '包过', '绝对有效', '最便宜'],
    source: '《广告法》第九条；《用户服务协议》4.2.2（三）',
  },
  {
    code: 'infringement', category: '知识产权', level: 'block', sort: 150,
    title: '侵犯知识产权、盗版、共享账号',
    content: '禁止发布盗版软件、影视资源、课程录屏、共享会员账号、破解补丁等侵犯他人知识产权的商品或信息。',
    keywords: ['盗版', '录屏课程', '共享账号', '共享会员', '破解补丁', '影视资源', '网盘资源'],
    source: '《用户服务协议》4.2.2（四）；《卖家服务协议》3.3.3（二）',
  },
  {
    code: 'warn-virtual-notice', category: '发布要求', level: 'warn', sort: 210,
    title: '虚拟商品需写明售后说明',
    content: '虚拟卡券/充值类商品建议在正文写明「虚拟商品，发出后不退不换」及使用说明，减少售后纠纷。',
    keywords: ['虚拟商品', '不退不换'],
    source: '平台交易体验与售后规范（建议项）',
  },
  {
    code: 'warn-title-length', category: '发布要求', level: 'warn', sort: 220,
    title: '标题长度',
    content: '标题建议 30 字以内（最多 60 字），过长可能被平台截断。',
    keywords: [],
    source: '闲鱼发布页标题限制',
  },
  {
    code: 'warn-contact-number', category: '发布要求', level: 'warn', sort: 230,
    title: '正文避免长数字串',
    content: '正文含 11 位以上连续数字时，检查是否为误留的联系方式。',
    keywords: [],
    source: '站外引流规则延伸检查',
  },
]

/** 官方规范/协议来源：拉取最新原文存库（terms.alicdn.com 为闲鱼官方协议页面，可匿名访问）。 */
export const OFFICIAL_RULE_SOURCES = [
  {
    key: 'user-agreement', title: '闲鱼社区用户服务协议',
    url: 'https://terms.alicdn.com/legal-agreement/terms/suit_bu1_other/suit_bu1_other201708081618_51146.html',
  },
  {
    key: 'seller-agreement', title: '闲鱼社区卖家服务协议',
    url: 'https://terms.alicdn.com/legal-agreement/terms/platform_service/20220929192826912/20220929192826912.html',
  },
  {
    key: 'legal-notice', title: '闲鱼社区法律声明',
    url: 'https://terms.alicdn.com/legal-agreement/terms/suit_bu1_taobao/suit_bu1_taobao202103061039_91765.html',
  },
  {
    key: 'buyer-agreement', title: '闲鱼社区买家保障服务协议',
    url: 'https://terms.alicdn.com/legal-agreement/terms/platform_service/20220929192101114/20220929192101114.html',
  },
]

const escapeRe = (s) => String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&')

/** 把库里的「硬性禁止」规则（keywords 数组）转成可测试项；warn 类在下面按 code 单独处理。 */
function dbRulesToChecks(rules) {
  const out = []
  for (const r of rules || []) {
    if (r.level === 'warn') continue
    const kws = Array.isArray(r.keywords) ? r.keywords.filter(Boolean) : []
    if (!kws.length) continue
    out.push({
      id: `db:${r.code}`, level: 'block',
      re: new RegExp(kws.map(escapeRe).join('|'), 'i'),
      keywords: kws,
      message: `${r.title}（违规风险）`,
      source: r.source || '', category: r.category || '',
    })
  }
  return out
}

/**
 * 合规校验。
 * @param {string|{title?:string, desc?:string, images?:string[]}} input
 * @param {{rules?: Array}} opts rules = store.listComplianceRules()
 */
export function checkCompliance(input, opts = {}) {
  const title = typeof input === 'string' ? input : String(input?.title || '')
  const desc = typeof input === 'string' ? '' : String(input?.desc || '')
  const images = typeof input === 'string' ? [] : (Array.isArray(input?.images) ? input.images : [])
  const text = [title, desc, images.join(' ')].filter(Boolean).join('\n')
  const errors = []
  const warnings = []
  const hits = []
  const seenErr = new Set()
  const seenWarn = new Set()
  const add = (level, id, message, source = '') => {
    if (level === 'block') {
      if (seenErr.has(message)) return
      seenErr.add(message)
      errors.push(message)
      hits.push({ id, level, message, source })
    } else {
      if (seenWarn.has(message)) return
      seenWarn.add(message)
      warnings.push(message)
      hits.push({ id, level, message, source })
    }
  }

  // 1) 内置硬规则（已有检测词保持不变，命中后同一关键词不再被 DB 规则重复报错）
  for (const rule of BLOCK_RULES) {
    if (rule.re && rule.re.test(text)) add('block', rule.id, rule.message, '内置规则')
  }
  // 2) 数据库里同步下来的结构化规则（补充内置规则没覆盖的品类，并带出处）
  for (const rule of dbRulesToChecks(opts.rules)) {
    if (!rule.re.test(text)) continue
    const matched = rule.keywords.find((k) => text.toLowerCase().includes(String(k).toLowerCase()))
    // 命中的关键词已被内置规则覆盖 → 内置规则已经报过，不重复
    if (matched && BLOCK_RULES.some((b) => b.re && b.re.test(matched))) continue
    add('block', rule.id, rule.message, rule.source)
  }
  // 3) 警告类
  for (const rule of WARN_RULES) {
    let hit = false
    if (rule.test) hit = Boolean(rule.test(text))
    else if (rule.re) hit = rule.re.test(title)
    if (hit) add('warn', rule.id, rule.message, '内置规则')
  }
  // 4) 库里的 warn 规则（按 code 做通用检查）
  for (const r of opts.rules || []) {
    if (r.level !== 'warn') continue
    if (r.code === 'warn-title-length' && title.length > 60) add('warn', `db:${r.code}`, '标题超过 60 字，可能被平台截断', r.source)
    if (r.code === 'warn-contact-number' && /\d{11,}/.test(desc)) add('warn', `db:${r.code}`, '正文含长数字串，检查是否误留联系方式', r.source)
  }
  return { ok: errors.length === 0, errors, warnings, hits }
}

/** 把站内商品转成草稿文本时的安全清洗：去 HTML 标签，保留换行。 */
export function cleanDescription(html) {
  return String(html || '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/p>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function htmlToText(html) {
  return String(html || '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|li|h[1-6]|tr|section)>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim()
}

/**
 * 拉取闲鱼官方最新协议/规范原文 → 存 voucher_compliance_docs，并刷新结构化规则（基线规则写库）。
 * extraSources: [{ key, title, url }]（可在设置里追加规则中心页面）
 */
export async function syncComplianceDocs({ store, fetchImpl = fetch, extraSources = [], timeoutMs = 20000, logger = () => {} } = {}) {
  const sources = [...OFFICIAL_RULE_SOURCES]
  const seen = new Set(sources.map((s) => s.key))
  for (const s of extraSources || []) {
    if (!s?.url) continue
    const key = String(s.key || `extra-${createHash('md5').update(String(s.url)).digest('hex').slice(0, 8)}`)
    if (seen.has(key)) continue
    seen.add(key)
    sources.push({ key, title: String(s.title || key), url: String(s.url) })
  }
  const docs = []
  for (const src of sources) {
    try {
      const res = await fetchImpl(src.url, {
        headers: { 'user-agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131 Safari/537.36' },
        signal: AbortSignal.timeout(timeoutMs),
      })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const html = await res.text()
      const content = htmlToText(html)
      const titleMatch = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)
      const title = String(titleMatch?.[1] || src.title).trim() || src.title
      const dateMatch = /(?:最新版本更新日期|最新版本日期|更新日期)[：:]\s*(\d{4}年\d{1,2}月\d{1,2}日)/.exec(content)
      const effMatch = /(?:最新版本生效日期|版本生效日期|生效日期)[：:]\s*(\d{4}年\d{1,2}月\d{1,2}日)/.exec(content)
      const version = [dateMatch?.[1] && `${dateMatch[1]}版`, effMatch?.[1] && `生效 ${effMatch[1]}`].filter(Boolean).join(' / ')
      const contentHash = createHash('sha256').update(content).digest('hex').slice(0, 16)
      store.upsertComplianceDoc({ key: src.key, title, url: src.url, version, effectiveAt: effMatch?.[1] || '', content, contentHash, ok: 1, error: '' })
      docs.push({ key: src.key, title, url: src.url, version, effectiveAt: effMatch?.[1] || '', length: content.length, ok: true })
    } catch (err) {
      const msg = String(err?.message || err)
      const prev = store.getComplianceDoc(src.key)
      if (!prev) {
        store.upsertComplianceDoc({ key: src.key, title: src.title, url: src.url, ok: 0, error: msg })
      } else {
        store.upsertComplianceDoc({ key: src.key, title: prev.title, url: src.url, version: prev.version, effectiveAt: prev.effective_at, content: prev.content, contentHash: prev.content_hash, ok: 0, error: msg })
      }
      docs.push({ key: src.key, title: src.title, url: src.url, ok: false, error: msg })
      try { logger(`compliance doc ${src.key} sync failed: ${msg}`) } catch { /* ignore */ }
    }
  }
  const rules = store.saveComplianceRules(BASELINE_RULES)
  return { docs, rules, ...store.complianceMeta() }
}

/**
 * 生成「AI 编写闲鱼商品标题/介绍」的提示词：把数据库里的最新规范（硬性禁止关键词 + 要求 + 文档版本）全部注入，
 * AI 产出后必须再调用合规校验（voucher_compliance_check / 保存草稿二次校验）。
 */
export function buildCopyPrompt({ store, goods = null, draft = null } = {}) {
  const rules = store.listComplianceRules()
  const docs = store.listComplianceDocs()
  const meta = store.complianceMeta()
  const blockRules = rules.filter((r) => r.level !== 'warn')
  const warnRules = rules.filter((r) => r.level === 'warn')
  const docsLine = docs.length
    ? docs.map((d) => `- 《${d.title}》${d.version ? `（${d.version}）` : ''}${d.ok ? '' : `（最近同步失败：${d.error}）`}`).join('\n')
    : '- 尚未拉取规范原文（使用内置基线规则）'
  const blockLines = blockRules.map((r, i) => `${i + 1}. 【${r.category}】${r.title}：${r.content}${r.keywords?.length ? `\n   禁用词/表达：${r.keywords.join('、')}` : ''}（出处：${r.source}）`).join('\n')
  const warnLines = warnRules.map((r) => `- ${r.title}：${r.content}`).join('\n')
  const g = goods || {}
  const d = draft || {}
  const infoLines = [
    `- 站内商品名：${g.name || d.title || '（未命名）'}`,
    g.category || g.parent_category ? `- 站内分类：${[g.parent_category, g.category].filter(Boolean).join(' › ')}` : '',
    g.stock_price ? `- 成本：${g.stock_price} 元（不要写进文案）` : '',
    d.price ? `- 计划售价：${d.price} 元` : '',
    g.goods_desc ? `- 站内商品描述（参考，可提炼卖点，不要照抄违规词）：\n${String(g.goods_desc).slice(0, 1200)}` : '',
    d.title ? `- 当前标题（可优化）：${d.title}` : '',
    d.desc ? `- 当前正文（可优化）：\n${String(d.desc).slice(0, 1200)}` : '',
  ].filter(Boolean).join('\n')

  const prompt = [
    '你是闲鱼虚拟卡券商品的资深文案编辑，请为下面的商品写一条合规、真实、好读的闲鱼商品标题和正文。',
    '',
    '【必须遵守的闲鱼社区规范（已存本地库，来自最新拉取的官方规范）】',
    `规范版本：规则 ${meta.ruleCount} 条 / 文档 ${meta.docCount} 份 / 最近同步：${meta.lastSyncAt || '尚未同步'}`,
    docsLine,
    '',
    '一、硬性禁止（出现任一禁用词或同类表达即判违规，必须规避）：',
    blockLines || '（无）',
    '',
    '二、发布要求与提醒：',
    warnLines || '（无）',
    '',
    '三、写作要求：',
    '1. 标题 30 字以内（绝对不超过 60 字），说清商品是什么、规格/时长、发货方式；不要堆砌关键词。',
    '2. 正文 80–220 字，分点写：商品内容/适用说明、发货方式（自动发货、拍下后发卡密）、使用/售后说明（写明「虚拟商品，发出后不退不换」）。',
    '3. 不写联系方式、二维码、微信/QQ、站外平台名称，不引导私下交易。',
    '4. 不使用「官方授权」「100%可用」「永久有效」「全网最低」「绝对」「包过」等绝对化/夸大用语；不确定的信息不写。',
    '5. 不承诺平台未授权的品牌授权，不出现账号租售、代充、外挂破解等违规服务描述。',
    '',
    '四、商品信息：',
    infoLines || '（无）',
    '',
    '五、输出格式：只输出一个 JSON 对象，不要解释：',
    '{"title":"...","desc":"..."}',
    '',
    '六、二次验证（必须执行）：',
    '文案生成后，请把它交给合规校验（工具 voucher_compliance_check 或保存草稿时的自动校验）做二次验证；',
    '若返回 ok=false 或出现 warnings，请根据错误/提醒改写并再次校验，直到通过后再提交。',
  ].join('\n')
  return {
    prompt,
    meta,
    docs: docs.map(({ content, ...r }) => r),
    ruleCount: rules.length,
    blockRuleCount: blockRules.length,
    warnRuleCount: warnRules.length,
  }
}