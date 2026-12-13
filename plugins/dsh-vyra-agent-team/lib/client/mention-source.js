/**
 * 普通会话输入框里的 `@` **agent 类目**（用户 2026-12-07）。
 *
 * ## 之前做错了什么
 *
 * 第一版我挂了一个自己的浮层（`conversation.input.overlay`）去画下拉框。用户实测：
 * 「输入 @ 只看到文件与文件夹和对话的列表，没有看到 agent 分类的列表数据。」
 *
 * 那句反馈里有一半是我漏掉的事实：**宿主的 `@` 已经是一个成熟的触发词系统**
 *（`inputTriggers`），文件 / 文件夹 / 对话都是它的 source。它自己负责
 * 扫描 `@token`、分组、键盘导航、drill、以及插入引用 chip。
 *
 * 所以正确做法**不是**再画一层，而是**往那套系统里加一个 source** ——
 * 内容是"agent 类目"，位置由宿主决定（自然就排在文件/对话那几组旁边）。
 *
 * ## 宿主契约（`dsh` 里的 `InputTriggerSource`，逐字核对过）
 *
 * ```js
 * inputTriggers.registerSource({
 *   trigger: '@',
 *   name: 'agent',                 // 每组唯一；重名会 throw
 *   order: 0,                      // 小在上
 *   showGroupTitle: true,          // 画组标题行
 *   candidates(session, { query, signal }) => Promise<Candidate[]>,
 *   onPick({ candidate, action }) => PickOutcome,
 * })
 * ```
 *
 * `Candidate` 必填只有 `name`（身份 + 精确匹配键 + 第一个搜索键）；`label` /
 * `description` / `value` 可选。`onPick` 返回 `{ insert: ReferenceInsert }` 才会
 * 变成一个引用 chip（`source` / `ref` / `label` / `appearance` / `clipboardText`）。
 *
 * 这一层只做**纯数据**：从团队快照算出候选、以及"选中它之后插什么"。
 * 注册与生命周期在 `index.js`（要 `ctx.get('inputTriggers')` 与 `ctx.effect`）——
 * 与 `ui-commands` 的 `/` source 同一种写法。
 *
 * @module dsh-vyra-agent-team/client/mention-source
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const strOf = (value) => (typeof value === 'string' ? value : '')
const listOf = (value) => (Array.isArray(value) ? value.filter(isRecord) : [])

/**
 * 给宿主的那一组的名字（`trigger + name` 唯一，重名会 throw）。
 *
 * ## `order` 为什么是负数
 *
 * 宿主的 `InputTriggerSource.order` 契约是「Menu group display order (lower = higher in the
 * list; default 0)」—— **升序**，小的在上面。用户实测后明确要求（2026-12-07）：
 * 「agent 分类需要排在**最上面**，而不是最下面」。
 *
 * 我第一版填的是 `10`（以为"10 比文件名靠前"），而宿主的 `reference` 组（文件/文件夹、
 * 对话）用的是默认 `0` —— 于是 agent 那组被排到了它们**后面**，成了最下面一组。
 *
 * `-10` 是一个明确的"比默认更靠前"，且不依赖任何具体的宿主内部顺序值：
 * 只要别人的 order 是默认 `0` 或正数（契约里默认就是 0），我们就在最前。
 * 万一将来有别的插件也用负数，谁更小谁在前 —— 那是合理的竞争。
 */
export const MENTION_SOURCE = Object.freeze({
  trigger: '@',
  name: 'agent',
  order: -10,
  showGroupTitle: true,
})

/** 最多给多少个候选（下拉框是"小"的）。 */
export const MENTION_LIMIT = 8

/**
 * 引用 chip 的 `source` 标识。
 *
 * ## ★ 它必须**等于** {@link MENTION_SOURCE}.name（2026-12-07 第五个坑）
 *
 * 第一版我把它写成 `'agent-team'`（一个"更清楚"的名字）。结果是用户一发送就报错：
 *
 * ```
 * slash: no serializer for reference source "agent-team"
 * ```
 *
 * 因为宿主的 `serializeReference(source, ref)` 是按 **`s.name === source`** 反查 owner 的：
 *
 * ```js
 * serializeReference(source, ref, signal) {
 *   const owner = this.deps.roster.all().find((s) => s.name === source)
 *   if (owner?.codec === undefined) return Promise.reject(new Error(`slash: no serializer ...`))
 *   return owner.codec.serialize(ref, signal)
 * }
 * ```
 *
 * 名字对不上 → 找不到 owner → 没有 codec → 发送被拒。**这不是"少注册一个序列化器"，
 * 而是"我编了一个不存在的 source 名"**。同一个 registry、两套名字，必然对不上。
 *
 * 现在它就是 `MENTION_SOURCE.name` —— 只有一处真相。
 */
export const MENTION_REF_SOURCE = MENTION_SOURCE.name

/**
 * 引用 chip 的编解码器（宿主 `ReferenceCodec`）。
 *
 * 契约只有两个方法：
 *
 * | 方法 | 用途 |
 * |---|---|
 * | `clipboardText(ref)` | 复制 / 剪切 / 草稿持久化时的文本投影 |
 * | `serialize(ref, signal)` | **发送时**投给模型的那一段；失败会**阻断发送**（不会静默降级） |
 *
 * agent 的 `ref` 是 `agentId`，但用户和模型看的是名字 —— 所以序列化时转成 `@名字`。
 * 名字由 {@link MENTION_REF_SOURCE} 那一组在 pick 时一并带上（见 `agentPickOutcome`），
 * 这里只保留 ref 本身，因此用一个"名字 ← agentId"的登记表来回查。
 */
export const agentReferenceCodec = Object.freeze({
  /**
   * 剪贴板投影：`agent:名字`。
   *
   * 用 `agent:` 前缀而不是裸名字，理由是复制到别处之后**仍然能看出它是一个引用**
   * （宿主自己的文件 chip 用 `@path` 的形式，同理）。
   *
   * @param {string} ref - agentId
   * @returns {string}
   */
  clipboardText(ref) {
    const id = strOf(ref)
    return id === '' ? '' : `agent:${id}`
  },

  /**
   * 序列化给模型：`@名字`（拿不到名字时退回 `@agentId`）。
   *
   * **必须 resolve 一个非空字符串**：空串会让模型收到一个空引用；
   * 抛错会阻断用户发送（契约原文：failure blocks the send）。所以我们永远 resolve。
   *
   * @param {string} ref - agentId
   * @returns {Promise<string>}
   */
  async serialize(ref) {
    const id = strOf(ref)
    if (id === '') return '@(未知成员)'
    const name = resolveAgentName(id)
    return `@${name === '' ? id : name}`
  },
})

/**
 * `agentId → 显示名` 的登记表。
 *
 * `ReferenceCodec.serialize` 只拿得到 `ref`（agentId），拿不到当时那个 candidate 的
 * 显示名。所以 pick 时把名字记进来，序列化时查回去。
 *
 * 有上限（{@link AGENT_NAME_LIMIT}）：这是一个只在当前页面存活的映射，
 * 不清理会随着用户 @ 过的人慢慢变大；但用户 @ 过的成员数量天然很少。
 */
const AGENT_NAMES = new Map()
/** 登记表上限（导出给用例钉住"不会无限长大"）。 */
export const AGENT_NAME_LIMIT = 200

/** 记下 `agentId → 名字`（pick 时调用）。 */
export function rememberAgentName(agentId, name) {
  const id = strOf(agentId)
  const label = strOf(name)
  if (id === '' || label === '') return
  // 简单的 LRU：超了就丢掉最早那条。
  if (AGENT_NAMES.size >= AGENT_NAME_LIMIT) {
    const oldest = AGENT_NAMES.keys().next()
    if (oldest.done !== true) AGENT_NAMES.delete(oldest.value)
  }
  AGENT_NAMES.set(id, label)
}

/** 查 `agentId` 的名字（没有就回空串）。 */
export function resolveAgentName(agentId) {
  return AGENT_NAMES.get(strOf(agentId)) ?? ''
}

/** 清空登记表（用例用；宿主生命周期内不需要调）。 */
export function resetAgentNames() {
  AGENT_NAMES.clear()
}

/**
 * 从团队快照的 `bots` 算出这一组的候选。
 *
 * ## 三条取舍
 *
 * 1. **搜索两个键**：`name`（身份）与 `label`（显示名）。宿主会把 `label` 当第二个搜索键，
 *    所以中文名与英文 id 都能被搜到。
 * 2. **没有团队/没有 Bot → 空数组**，而不是抛错。抛错会让宿主把整次 `@` 菜单染红
 *    （`reference` source 就 `throw`，那是有意的：它需要 retained session）。
 *    我们这一组是**附加信息**，没有它不该影响用户用别的组。
 * 3. **排序**：Lead 排第一（它是默认应答者），其余按快照给的名册顺序 ——
 *    那个顺序本身是有意义的（服务端按 id 稳定排序）。
 *
 * @param {Array<unknown>} bots - 快照的 `bots`。
 * @param {string} query - 用户在 `@` 后面打的字。
 * @param {object} [options]
 * @param {(key: string, vars?: object) => string} [options.t]
 * @param {number} [options.limit]
 * @returns {Array<object>} 宿主 `InputTriggerCandidate` 形状
 */
export function agentCandidates(bots, query, { t, limit = MENTION_LIMIT } = {}) {
  const translate = typeof t === 'function' ? t : (key) => key
  const needle = strOf(query).toLowerCase()
  const all = listOf(bots)
    .map((bot) => ({
      agentId: strOf(bot.id),
      name: strOf(bot.name),
      badge: strOf(bot.badge),
      isLead: bot.isLead === true,
    }))
    .filter((item) => item.name !== '' && item.agentId !== '')
  const matched = needle === ''
    ? all
    : all.filter((item) => item.name.toLowerCase().includes(needle)
      || item.agentId.toLowerCase().includes(needle))
  // 前缀命中优先，其次 Lead 优先，其余保持原顺序。
  const ranked = [
    ...matched.filter((item) => needle !== '' && item.name.toLowerCase().startsWith(needle)),
    ...matched.filter((item) => !(needle !== '' && item.name.toLowerCase().startsWith(needle)) && item.isLead),
    ...matched.filter((item) => !(needle !== '' && item.name.toLowerCase().startsWith(needle)) && !item.isLead),
  ]
  return ranked.slice(0, Math.max(1, limit)).map((item) => ({
    // `name` 是身份 + 精确匹配键。用**显示名**：用户在正文里看到的就是它。
    name: item.name,
    label: item.name,
    description: item.isLead ? translate('mention.lead') : item.badge === '' ? '' : translate('badge.' + item.badge),
    // `value` 是 source 自己的 payload，`onPick` 拿它决定插什么。
    value: item.agentId,
  }))
}

/**
 * 选中一个候选之后，该返回什么给宿主。
 *
 * 返回 `{ insert }` 而不是 `{ text }`：前者会变成**引用 chip**（`@架构师` 显示为一个整体，
 * 删除时一起走），后者只是把普通文字打进正文。用户要的是"@ AGENT"，chip 才是那个语义。
 *
 * `clipboardText` 用 `@名字`：复制出去仍然读得通。
 *
 * @param {{ candidate?: object }} pick - 宿主的 `InputTriggerPick`（只用 `candidate`）
 * @returns {{ insert: object } | undefined}
 */
export function agentPickOutcome(pick) {
  const candidate = isRecord(pick) ? pick.candidate : undefined
  if (!isRecord(candidate)) return undefined
  const name = strOf(candidate.name)
  if (name === '') return undefined
  const ref = strOf(candidate.value) === '' ? name : strOf(candidate.value)
  // ★ 记下 `agentId → 名字`：`codec.serialize(ref)` 只拿得到 ref，拿不到名字，
  //   而发给模型的应该是 `@名字` 而不是 `@b_6d1fcec1`。
  rememberAgentName(ref, name)
  return {
    insert: {
      // ★ 必须等于 `MENTION_SOURCE.name`（`'agent'`）—— 宿主的 `serializeReference`
      //   按 `s.name === source` 反查 codec；写别的名字会报
      //   `slash: no serializer for reference source "…"` 并**阻断发送**。
      source: MENTION_REF_SOURCE,
      ref,
      label: `@${name}`,
      // `appearance` 只接受 `session` / `file` / `folder`；agent 用 `session` 最接近
      //（它确实是一条会话的拥有者），不自己发明第四种。
      appearance: 'session',
      clipboardText: `@${name}`,
    },
  }
}

/**
 * 把快照读成"这一组该给的候选"。
 *
 * 单独一层是为了让 `index.js` 里那个注册回调只剩三行 —— 它不该包含任何判据。
 *
 * @param {object} input
 * @param {unknown} input.snapshot - 团队快照（`sourceOf().state().snap`）
 * @param {string} input.query
 * @param {object} [input.t]
 * @returns {Array<object>}
 */
export function candidatesFromSnapshot({ snapshot, query, t } = {}) {
  const bots = isRecord(snapshot) ? snapshot.bots : undefined
  return agentCandidates(bots, query, { t })
}
