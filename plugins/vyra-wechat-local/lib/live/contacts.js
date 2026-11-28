// `lib/live/contacts.js` —— 通讯录页的**纯函数**：五类分组、条数、字母索引、搜索、群人数。
//
// 为什么单独一层（与 `chat-ops.js` 同一条理由）：这几件事都是「规矩本身就是逻辑」，
// 一旦写进页面就会变成顺手一个 `if`，而每一条都有真实的坑：
//
//   1. **五类之外收不到**：侧车的 `_classify` 只放五类进来，但页面不能把「多出来的一种」
//      当成不存在——那会让某个联系人从界面上无声消失。认不出的一律归 `friend`，
//      并保留原类型名（`type` 字段原样带下去），界面上仍显示得出来。
//   2. **群人数「未知」不是 0**：侧车在数不出来时给 `memberCount: 0` +
//      `memberCountKnown: false`（`_fill_member_counts`），老桩/新侧车还可能给 `null`。
//      把这三种都当「未知」、都**不当成数字显示**——「0 人」是一个结论，我们并没有它。
//   3. **字母索引只认拉丁字母**：`String.prototype.toUpperCase()` 对全角字母（`ａ`）也生效，
//      对中文与形似拉丁字母的西里尔/希腊字母（`А`/`α`）不生效。前一种会偷偷进 `A`，
//      后一种会落进 `#`——两者都不该靠运气，所以只认 ASCII 的 `A–Z` / `a–z`。
//   4. **`counts` 永远五个键**：缺哪一类就补 0。页面直接按它渲染筛选条，
//      少一个键就会渲染出一个 `undefined` 的计数。
//
// 本文件**不 import 任何东西**（纯函数，node 与浏览器都直接跑），也**不碰 React**：
// 页面把结果拿去渲染，测试直接钉这些规矩。
// 缓存结构版本由 `data.js` 的 `CACHE_SCHEMA_VERSION` 统一管——这里不另立一套版本号。

/** 五个筛选档位，顺序就是界面上筛选条的顺序（与侧车 `CONTACT_CLASSES` 一致）。 */
export const CONTACT_TYPES = ['friend', 'group', 'official', 'former_friend', 'blocked']

/** 五类的中文标签。**只此一份**：筛选条、明细面板、分组标题都从这里取。 */
export const CONTACT_TYPE_LABELS = {
  friend: '好友',
  group: '群聊',
  official: '公众号',
  former_friend: '曾经的好友',
  blocked: '黑名单',
}

/** `groupContacts` 里未知类型落到的那一类（见文件头第 1 条）。 */
const FALLBACK_TYPE = 'friend'

/** 名字不以拉丁字母开头时进的那一格。 */
export const OTHER_BUCKET = '#'

/** 一句短的描述（报错里用；`JSON.stringify(NaN)` 是字符串 `"null"`，不能直接用）。 */
function describe(value) {
  if (value === null) return 'null'
  if (value === undefined) return 'undefined'
  if (typeof value === 'number') return Number.isNaN(value) ? 'NaN' : String(value)
  try {
    return JSON.stringify(value) ?? String(value)
  } catch {
    return String(value)
  }
}

/** 按类型把联系人分到五格；**每一格都在**，未知类型归 `friend`。 */
export function groupContacts(contacts) {
  const out = { friend: [], group: [], official: [], former_friend: [], blocked: [] }
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    if (!contact || typeof contact !== 'object') continue
    const type = CONTACT_TYPES.includes(contact.type) ? contact.type : FALLBACK_TYPE
    out[type].push(contact)
  }
  return out
}

/**
 * 侧车给的 `counts` → `{ counts, complete }`。
 *
 * `counts` **五个键都在**（侧车没说、或给的不是非负整数时）：
 *   - 没给 `contacts`（只有计数）：补 0——我们连数什么都不知道，不能把缺席说成有数；
 *   - 给了 `contacts`：就是**手上这批**的条数。
 *
 * `complete` 说「侧车有没有说全」：`false` 表示至少有一类是按手上这批顶的，
 * 那种数**不能**当全库条数说出去（页面的筛选条按 `all` 这一条口径统一，见 `categoryCounts`）。
 *
 * @param {unknown} counts 侧车的 `counts`
 * @param {{ contacts?: Array<object> }} [options] 手上这批联系人（用来兜底）
 * @returns {{ counts: Record<string, number>, complete: boolean }}
 */
export function normalizeCounts(counts, { contacts } = {}) {
  const raw = counts && typeof counts === 'object' && !Array.isArray(counts) ? counts : {}
  const listed = Array.isArray(contacts) ? contacts : null
  const local = listed ? groupContacts(listed) : null
  const out = {}
  let complete = true
  for (const type of CONTACT_TYPES) {
    const value = raw[type]
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
      out[type] = Math.floor(value)
    } else if (local) {
      out[type] = local[type].length
      complete = false
    } else {
      out[type] = 0
      complete = false
    }
  }
  return { counts: out, complete }
}

/**
 * 筛选条的数：**全部来自同一批联系人**（`contacts`）。
 *
 * 为什么不用侧车的 `counts`（那是全库数）：它们是两个口径。手上的列表有 40 行时，
 * 筛选条写着「好友 812」而点进去只有 40 个人——用户没法判断是列表没读完还是数错了。
 * 与其显示两个数，不如只显示一个、并说清它是哪个口径（见 `countsMismatch`）。
 * 侧车的 `counts` 只用来**对账**：两边不一致时页面上一行字说明。
 *
 * @param {Array<object>} contacts 手上这一批（已归一）
 * @returns {Record<string, number>} 五类的条数（`#` 之外没有别的口径）
 */
export function categoryCounts(contacts) {
  const groups = groupContacts(contacts)
  const out = {}
  for (const type of CONTACT_TYPES) out[type] = groups[type].length
  return out
}

/**
 * 侧车说「全库有 N 个」、手上只有 M 个时，返回要告诉用户的那句话；一致就 `null`。
 *
 * 只比较**总数**：分类之间的差异可能只是归类口径（侧车 `_classify` 的判据在变），
 * 而总数不等只有一种解释——**这一页不是全部**。说这一句就够了，不必把两张表都摆出来。
 *
 * @param {{ total?: number, hasMore?: boolean }} view `contactsView` 的结果
 * @param {Array<object>} contacts 手上这一批
 * @returns {string|null}
 */
export function countsMismatch(view, contacts) {
  const held = Array.isArray(contacts) ? contacts.length : 0
  const total = Number.isFinite(view?.total) ? view.total : held
  if (!(total > held)) return null
  return `这个号一共有 ${total} 个联系人，这里先列出 ${held} 个；上面的分类数字按列出的这批算。`
}

/** 字母轨上的那一行：只有**真实存在**的字母，`#` 永远最后。 */
export function letterRail(groups) {
  return (Array.isArray(groups) ? groups : []).map((group) => group.letter)
}

/**
 * 字母索引：`A`–`Z`，其余（中文、数字、符号、空名字）一律 `#`。
 *
 * 只认 ASCII：见文件头第 3 条（全角字母与西里尔/希腊字母都不能靠 `toUpperCase` 的运气）。
 */
export function letterIndex(name) {
  const text = typeof name === 'string' ? name.trim() : String(name ?? '').trim()
  const first = text.charAt(0)
  // 先单独比小写：正则里 `/[a-z]/i` 的 `i` 会把 Unicode 里长得像拉丁字母的码位也放进来。
  if (first && first >= 'A' && first <= 'Z') return first
  if (first && first >= 'a' && first <= 'z') return first.toUpperCase()
  return OTHER_BUCKET
}

/** 行的显示名：`name` → `remark` → （名字就是 wxid 时）「未命名」。与聊天页同一套口径。 */
export function contactDisplayName(contact) {
  const name = typeof contact?.name === 'string' ? contact.name.trim() : ''
  const talker = typeof contact?.talker === 'string' ? contact.talker.trim() : ''
  if (name && name !== talker) return name
  return '未命名'
}

/** 字母分组用的名字：显示名优先，其次是备注（显示名是「未命名」时按备注排）。 */
function sortNameOf(contact) {
  const shown = contactDisplayName(contact)
  if (shown !== '未命名') return shown
  const remark = typeof contact?.remark === 'string' ? contact.remark.trim() : ''
  return remark
}

/**
 * 按一级分组排好的列表：`[{ letter, rows }]`，字母升序、`#` **永远最后**。
 *
 * 每组内部按名字排（`localeCompare` 用中文拼音序；再按 talker 定序，结果稳定）。
 * 空名字进 `#`（见 `letterIndex`），不会被丢掉——丢掉才是真丢了人。
 *
 * @param {Array<object>} contacts
 * @returns {Array<{ letter: string, rows: Array<object> }>}
 */
export function groupByLetter(contacts) {
  const buckets = new Map()
  for (const contact of Array.isArray(contacts) ? contacts : []) {
    if (!contact || typeof contact !== 'object') continue
    const letter = letterIndex(sortNameOf(contact))
    if (!buckets.has(letter)) buckets.set(letter, [])
    buckets.get(letter).push(contact)
  }
  const letters = [...buckets.keys()].sort((a, b) => {
    if (a === OTHER_BUCKET) return 1
    if (b === OTHER_BUCKET) return -1
    return a.localeCompare(b)
  })
  return letters.map((letter) => ({
    letter,
    rows: buckets.get(letter).sort((a, b) => (
      sortNameOf(a).localeCompare(sortNameOf(b), 'zh-Hans-CN')
      || String(a.talker ?? '').localeCompare(String(b.talker ?? ''))
    )),
  }))
}

/** 归一后的关键词；空白 → `''`（= 不过滤）。 */
export function normalizeContactQuery(query) {
  return typeof query === 'string' ? query.trim().toLowerCase() : ''
}

/**
 * 在 `name` / `remark` / `alias` / `talker`（wxid）上做**大小写不敏感**的子串匹配。
 *
 * 空关键词 = 全部（不是「全不匹配」）：筛选条与搜索框是两条独立的线，
 * 搜索框空着时不该把列表清空。只拼接存在的字段，`undefined` 会被 `String()` 成
 * `'undefined'`——那样搜「undefined」会命中所有人。
 */
export function matchContact(contact, query) {
  const keyword = normalizeContactQuery(query)
  if (!keyword) return true
  return [contact?.name, contact?.remark, contact?.alias, contact?.talker]
    .filter((value) => typeof value === 'string' && value)
    .some((value) => value.toLowerCase().includes(keyword))
}

/** 按关键词过滤（保持原顺序）。 */
export function filterContacts(contacts, query) {
  return (Array.isArray(contacts) ? contacts : []).filter((contact) => matchContact(contact, query))
}

/**
 * 一个类型已知、但**可能为 0、可能未知**的整数。
 *
 * 只认非负整数；其它（字符串、`NaN`、负数、`null`）一律 `null`——代表**值未知**，
 * 而不是 0。`describe` 只用在报错文案里，这里不抛（人数坏了不该让整页白屏）。
 */
function countOf(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return null
  return Math.floor(value)
}

/**
 * 群人数：`{ known: true, count }` 或 `{ known: false }`。**永远不返回 `count: 0` 当未知**。
 *
 * 「未知」的三种来路都算未知：`memberCountKnown === false`、`memberCount` 是 `null`/非整数、
 * 以及**如实给出的 0 人**。为什么 0 也算未知：微信的群至少有 1 个人（群主），
 * 侧车那边 0 的唯一来路就是「`group_members()` 读不到，回 `[]`」（`_fill_member_counts`）。
 * 即便真有 0 人，界面上写「0 人」与「人数未知」对用户没有任何区别——那就不猜。
 *
 * 非群（`type !== 'group'`）永远未知：侧车对它们给的就是 `memberCount: null`。
 */
export function memberCountOf(contact) {
  if (contact?.type !== 'group') return { known: false }
  if (contact?.memberCountKnown === false) return { known: false }
  const count = countOf(contact?.memberCount)
  if (count === null || count === 0) return { known: false }
  return { known: true, count }
}

/** 行右侧的人数文案；未知时是 `''`（**不显示**，而不是显示「0 人」或「未知」两个字）。 */
export function memberCountLabel(contact) {
  const info = memberCountOf(contact)
  return info.known ? `${info.count} 人` : ''
}

/**
 * 明细面板的字段表：`[{ key, label, value }]`，`value` 为 `''` 表示「这一项没有值」。
 *
 * 只列**已知**的东西：`basis`（侧车说「这条为什么算这一类」的判据）与 `isFriend`/`deleted`
 * 也带上——用户问「他为什么算曾经的好友」时，界面上得有据可查。
 */
export function contactFields(contact) {
  const text = (value) => (typeof value === 'string' ? value.trim() : '')
  const memberCount = memberCountOf(contact)
  return [
    { key: 'name', label: '名字', value: text(contact?.name) },
    { key: 'remark', label: '备注', value: text(contact?.remark) },
    { key: 'alias', label: '微信号', value: text(contact?.alias) },
    { key: 'talker', label: '会话标识', value: text(contact?.talker) },
    { key: 'type', label: '分类', value: CONTACT_TYPE_LABELS[contact?.type] ?? text(contact?.type) },
    {
      key: 'memberCount',
      label: '群成员',
      value: contact?.type === 'group' ? (memberCount.known ? `${memberCount.count} 人` : '人数未知') : '',
    },
    { key: 'isFriend', label: '还是好友', value: contact?.isFriend === true ? '是' : '不是' },
    { key: 'deleted', label: '联系人已删除', value: contact?.deleted === true ? '是（消息记录仍在）' : '' },
    { key: 'basis', label: '归类依据', value: text(contact?.basis) },
  ]
}

/**
 * 一份**完整**的通讯录载荷（`live_contacts` 归一后）。
 *
 * 侧车分页（`limit`/`offset`）时 `counts` 是**全库**条数、`contacts` 只是这一页。
 * 页面的筛选条与列表**都按 `contacts` 算**（一个口径），`counts` 只用来对账
 * （`countsMismatch`）。这里只把形状补全（`counts` 五键、`contacts` 数组、`total` 数字）。
 *
 * @param {unknown} payload `contacts.list` 的 `data`
 */
export function contactsView(payload) {
  if (!payload || typeof payload !== 'object') {
    throw new TypeError(`通讯录载荷不是对象：${describe(payload)}`)
  }
  if (!Array.isArray(payload.contacts)) {
    throw new TypeError(`通讯录载荷里没有 contacts 数组：${describe(payload)}`)
  }
  const contacts = payload.contacts.filter((row) => row && typeof row === 'object')
  const { counts, complete } = normalizeCounts(payload.counts, { contacts })
  const total = typeof payload.total === 'number' && Number.isFinite(payload.total) && payload.total >= 0
    ? Math.floor(payload.total)
    : contacts.length
  const offset = typeof payload.offset === 'number' && Number.isFinite(payload.offset) && payload.offset > 0
    ? Math.floor(payload.offset)
    : 0
  // 「这一页之外还有」：侧车给了 `total`/`offset` 时按它们算；没给就当「手上就是全部」。
  const hasMore = total > offset + contacts.length
  return {
    contacts,
    counts,
    /** 侧车的分类数是不是说全了（`false` = 至少一类是按手上这批顶的）。 */
    countsComplete: complete,
    total,
    offset,
    hasMore,
    self: payload.self && typeof payload.self === 'object' ? payload.self : null,
  }
}

/**
 * 缓存里存的 `value` → 页面能用的载荷。缓存里额外记了 `savedAt`（`data.js` 加的），这里不往外带。
 */
export function contactsFromCache(value) {
  if (!value || typeof value !== 'object' || !Array.isArray(value.contacts)) return null
  return contactsView(value)
}
