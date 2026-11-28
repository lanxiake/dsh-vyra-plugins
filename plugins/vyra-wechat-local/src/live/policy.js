// 回复策略（「回复策略」那张设置页的同一份数据）：**走设置页的 RPC，不走 Live 的**。
//
// 为什么另开一条路：策略存在侧车的按账号 `rules.json` 里，设置页经 `/api/wechat-local/rpc`
// 的 `policy` / `policy.save` 读写它（`index.js` 的 `readPolicy` / `writePolicy`）。
// 通讯录页要显示「这个人是哪一档」、并能就地改，就必须是**同一份**数据——
// 在 Live 侧再实现一遍读写，两处迟早会各说各的（而侧车间步的是同一份文件，冲突在用户眼里
// 就是「设置页显示代回、通讯录显示只提醒」）。
//
// ## 两个 op 的形状（`plugins/vyra-wechat-local/index.js`）
//
//   policy       { account }        → `{ rules: { default_mode, peers: [...] }, … }`
//                    `peers[] = { id, label, mode, trigger, keywords, cooldown_seconds }`
//   policy.save  { account, rules } → 保存后读回整份策略（与上面的形状相同）
//                    ⚠️ **整份覆盖**：`rules.peers` 里没有的人就等于被删掉。
//                    所以改一个人的档位时，必须把**其余所有人原样带回去**（见 `withPeerMode`）。
//
// ## 档位词表
//
// 四档：直接代回 / 起草给我确认 / 只提醒我 / 不处理（黑名单）。档位名与中文标签**只有一个
// 出处**——设置页的 `src/settings/vocabulary.js`（`MODE_OPTIONS` / `MODE_LABELS`）。
// 这里不另抄一份：抄一份的那天起，两个页面就会开始慢慢说不同的词。
//
// 失败**一律抛**：通讯录页的明细面板把失败显示成 `FailureReport`（说清是哪一步），
// 不显示成「这个人没有策略」——「没有」与「读不到」是两件事。
import { MODE_LABELS, MODE_OPTIONS } from '../settings/vocabulary.js'
import { call } from '../settings/rpc.js'

/** 四档（与设置页同一个数组、同一个顺序）。 */
export { MODE_LABELS, MODE_OPTIONS }

/** 「这个人不在名单里」时明细面板显示什么（不是一档策略，是事实：没配过）。 */
export const UNLISTED_LABEL = '没配过（不在名单里）'

/** 侧车 `peers[].mode` 的合法值（不认识的一律当「没配过」显示原样，不猜）。 */
const MODE_VALUES = new Set(MODE_OPTIONS.map((option) => option.value))

/**
 * 「不在名单里」之后再选一档时，恢复的那一行**缺哪几项**才用这些缺省。
 *
 * 正常情况下永远不会用到：面板在删除前留了一份原文（`withPeerMode` 的 `restore`），
 * 再选回来是**原样放回**。只有在别处改过策略、`restore` 跟不上了，才退回这几个缺省值——
 * `cooldown_seconds: null` 就是「不冷却」，**不是**设置页挑人时的 60 秒
 * （设置页的 `toPeers` 把 `cooldownSeconds` 映射成 `cooldown_seconds`，两者不是同一个键）。
 */
const NEW_PEER_DEFAULTS = Object.freeze({ trigger: 'all', keywords: [], cooldown_seconds: null })

/** 档位的中文标签；不认识的档位原样显示（不吞、不改写成某一档）。 */
export function modeLabel(mode) {
  return MODE_LABELS.get(mode) ?? (typeof mode === 'string' && mode ? mode : UNLISTED_LABEL)
}

/** 某一份 `rules` 里，某个会话（`talker`）配的是哪一档；没有就 `null`。 */
export function peerModeOf(rules, talker) {
  const peers = Array.isArray(rules?.peers) ? rules.peers : []
  const lower = String(talker ?? '').toLowerCase()
  if (!lower) return null
  // 侧车按 `id` 原样存，大小写可能混着来（wxid 有时大写）——比对时两边都小写。
  const found = peers.find((peer) => String(peer?.id ?? '').toLowerCase() === lower)
  const mode = typeof found?.mode === 'string' ? found.mode : ''
  return MODE_VALUES.has(mode) ? mode : null
}

/**
 * 读一个账号的策略。`account` 为空时按设置页的习惯不带账号（读当前选中那个号）。
 *
 * 侧车不回 `account` 字段（它把规则存在按账号的 `rules.json` 里），所以这里的 `account`
 * 就是**调用方问的那个**，原样带回去给保存用——不要从 `rules` 里猜。
 * @returns {Promise<{ rules: object, account: string }>}
 */
export async function readPolicy(account) {
  const answer = await call('policy', account ? { account } : {})
  const rules = answer && typeof answer === 'object' && answer.rules && typeof answer.rules === 'object'
    ? answer.rules
    : null
  if (!rules) {
    // 形状不对是「读不到」，不是「这个号没有任何策略」：后者会默默把所有人显示成「没配过」。
    throw new Error(`策略的返回形状看不懂（没有 rules 对象）：${JSON.stringify(answer)?.slice(0, 200)}`)
  }
  return { rules, account }
}

/** 在整份 `rules` 里找某个会话那一行（大小写不敏感）；没有就 `null`。 */
export function peerOf(rules, talker) {
  const lower = String(talker ?? '').toLowerCase()
  if (!lower) return null
  const peers = Array.isArray(rules?.peers) ? rules.peers : []
  return peers.find((peer) => String(peer?.id ?? '').toLowerCase() === lower) ?? null
}

/**
 * 改一个会话的档位，**其余人的配置原样带回去**。
 *
 * `policy.save` 是整份覆盖（见文件头），所以这里不是"改一行"，而是"改这一行、把别的行
 * 一起交上去"。返回要交给 `policy.save` 的 `rules`（不含 `account`）。
 *
 * 不在名单里的人被设成某一档：**插入**一行。插入时先看 `restore`——面板在把这个人删掉之前
 * 留下的那一行原文；有就**原样放回**（`trigger` / `keywords` / `cooldown_seconds` 都不丢），
 * 只把 `mode` 换掉。没有（没删过，或别处改过）才用 `NEW_PEER_DEFAULTS`。
 *
 * 设成 `null`（「不在名单里」）：把这行**删掉**——删掉才是"没配过"的意思。
 *
 * 已有的那一行只改 `mode`，其余字段一律照旧。
 *
 * @param {object} rules 读回来的整份策略
 * @param {{ talker: string, name?: string, mode: string|null, restore?: object|null }} change
 *   `restore`：这个人被删掉之前的那一行原文（`peerOf(saved, talker)` 的结果）
 * @returns {object} 新的 rules（可直接给 `savePolicy`）
 */
export function withPeerMode(rules, { talker, name, mode, restore = null } = {}) {
  const id = String(talker ?? '').trim()
  if (!id) throw new Error('没有会话标识，改不了档位')
  if (mode !== null && !MODE_VALUES.has(mode)) {
    throw new Error(`不认识的档位：${JSON.stringify(mode)}`)
  }
  const lower = id.toLowerCase()
  const peers = (Array.isArray(rules?.peers) ? rules.peers : []).map((peer) => ({ ...peer }))
  const index = peers.findIndex((peer) => String(peer?.id ?? '').toLowerCase() === lower)
  if (mode === null) {
    if (index >= 0) peers.splice(index, 1)
  } else if (index >= 0) {
    peers[index] = { ...peers[index], mode }
  } else if (restore && typeof restore === 'object') {
    // 原样放回：连 `id` 的写法（大小写）都用原来那一行的。
    peers.push({ ...restore, mode })
  } else {
    peers.push({ id, label: String(name ?? '').trim() || id, mode, ...NEW_PEER_DEFAULTS })
  }
  return {
    ...(rules && typeof rules === 'object' ? rules : {}),
    peers,
  }
}

/**
 * 保存整份策略 → 读回保存后的那一份（`policy.save` 自己就会读回）。
 *
 * @param {string} account
 * @param {object} rules 通常是 `withPeerMode(...)` 的返回值
 * @returns {Promise<{ rules: object, account: string }>}
 */
export async function savePolicy(account, rules) {
  if (!rules || typeof rules !== 'object') throw new Error('没有要保存的策略')
  const answer = await call('policy.save', { ...(account ? { account } : {}), rules })
  const saved = answer && typeof answer === 'object' && answer.rules && typeof answer.rules === 'object'
    ? answer.rules
    : rules
  return { rules: saved, account }
}
