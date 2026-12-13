/**
 * 失败分类（P2 / 规格 §12.1）：这一轮报错之后，**该等人修还是该自己退**。
 *
 * ## 为什么需要一个分类
 *
 * `turn-failure.js` 现在把**所有**报错一律落成 `task.failure.code = 'turn-error'`、
 * 任务 `failed`、work 结算。这在"模型抛了个真错误"时是对的，但它把两件完全不同的事
 * 混成了一件：
 *
 * | 真实现象 | 现在 | 应该 |
 * |---|---|---|
 * | 没配模型 / key 失效 / 余额不足 | 任务失败，**下一条消息照样派进去**，再失败一次 | 成员标 `blocked`，排队的工作直接失败，**不再往坏掉的成员灌** |
 * | 连续全错步 / 同一工具死循环 | 同上，一直烧 token | 中止、标 `paused`，等人点继续 |
 *
 * 差别不是措辞：第一种**重试一万次也不会好**，灌进去只是把用户的下一句话也烧掉；
 * 第二种是模型自己跑飞了，再给它一次同样的机会只会跑得更远。
 *
 * ## 判据从哪来
 *
 * 宿主在 `turn/end` 里给的是 `error.message` 与 `error.code`（`turn-failure.js` 已经在读）。
 * 但**宿主没有稳定的错误码表** —— 实测只有 `message` 是必然有值的，`code` 经常是空。
 * 所以这里**只能按 message 的语义归类**，而语义分类必须承认它的边界：
 *
 * - 归类**永远不抛错**，认不出来的一律回 `unknown`（→ 按旧行为：只让这一轮失败）。
 * - 关键词表**可以长大**，但不要写成"猜"：只认那些有明确挽回动作的说法。
 *
 * ## 一条硬纪律：`blocked` 不是终态
 *
 * 规格 §12.1 最后一行：用户修好（补 key / 登录）之后要**自愈**。所以 `blocked` 是一个
 * 可解除的标记（`agent.blocked = { reason, at }`），而不是把成员删掉或永久停用。
 *
 * @module dsh-vyra-agent-team/failure-class
 */

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 失败分类的四个桶。
 *
 * | 桶 | 含义 | 处置 |
 * |---|---|---|
 * | `needs-user` | 只有用户能修（凭据 / 余额 / 登录） | 成员 `blocked`；排队的工作直接失败 |
 * | `runaway` | 模型跑飞了（连续错步 / 重复调用） | 标 `paused`，等人继续 |
 * | `transient` | 一次性的（限流 / 超时 / 网络） | 只让这一轮失败，下一轮照常 |
 * | `unknown` | 认不出来 | 与 `transient` 同处置（最保守，不误伤） |
 */
export const FAILURE_CLASS = Object.freeze({
  NEEDS_USER: 'needs-user',
  RUNAWAY: 'runaway',
  TRANSIENT: 'transient',
  UNKNOWN: 'unknown',
})

/**
 * 每个桶的关键词（小写匹配）。
 *
 * ## 为什么按"用户能不能修"来分，而不是按错误来源
 *
 * 用户看到的是"Bot 不回话了"。他要的是"我该做什么"：
 *
 * - 去设置里填 key / 登录 / 充值 → `needs-user`
 * - 什么都不用做，等一会 → `transient`
 * - 点一下继续 → `runaway`
 *
 * 按 HTTP 状态码或 SDK 异常类型分，模型改一行就漂了；按"用户要做什么"分，那一句话
 * 是产品语义，漂得慢。
 *
 * ⚠️ 顺序要紧：先判 `needs-user`（它最危险 —— 不修就永远不好），再判 `runaway`，
 * 最后才 `transient`。例如 `"403 invalid api key (rate limited)"` 必须落在
 * `needs-user`，不能被 `rate limited` 抢走。
 */
const RULES = Object.freeze([
  {
    class: FAILURE_CLASS.NEEDS_USER,
    // 缺凭据 / 凭据失效 / 余额 / 未登录 / 模型不存在。
    // 这些的共同点：**重试一万次也一样**，必须人去设置里改。
    patterns: [
      'no provider/model',
      'no provider',
      'missing api key',
      'api key',
      'api_key',
      'invalid key',
      'invalid api',
      'unauthorized',
      'authentication',
      'not authenticated',
      'unauthenticated',
      'invalid token',
      'token expired',
      'token 过期',
      'insufficient',
      'quota',
      'credit',
      'balance',
      'billing',
      'payment required',
      'not logged in',
      'login required',
      'please log in',
      'model not found',
      'unknown model',
      'no such model',
      '凭据',
      '密钥',
      '余额',
      '未登录',
      '未授权',
      '额度',
      '欠费',
      '模型不存在',
      '没有可用的模型',
    ],
  },
  {
    class: FAILURE_CLASS.RUNAWAY,
    // 模型自己跑飞：连续全错步、重复调用、超出步数。
    patterns: [
      'too many tool',
      'tool call limit',
      'maximum number of steps',
      'max steps',
      'step limit',
      'exceeded.*step',
      'repeated tool',
      'duplicate tool',
      'infinite loop',
      '死循环',
      '重复调用',
      '超出步数',
      '步数上限',
    ],
  },
  {
    class: FAILURE_CLASS.TRANSIENT,
    // 等一会就好，用户不用做任何事。
    patterns: [
      'rate limit',
      'rate-limit',
      'too many requests',
      '429',
      'timeout',
      'timed out',
      'etimedout',
      'econnreset',
      'econnrefused',
      'enotfound',
      'socket hang up',
      'network',
      'temporarily unavailable',
      'service unavailable',
      '503',
      '502',
      'overloaded',
      '限流',
      '超时',
      '网络',
      '暂时不可用',
    ],
  },
])

/**
 * 把一条轮次失败归到一个桶。
 *
 * **永不抛错**：`message` 不是字符串、是空串、或者什么都不匹配 → `unknown`。
 *
 * @param {{ message?: unknown, code?: unknown }} input
 * @returns {{ class: string, matched: string | null, detail: string }}
 */
export function classifyFailure(input) {
  const message = isRecord(input) && typeof input.message === 'string' ? input.message.toLowerCase() : ''
  const code = isRecord(input) && typeof input.code === 'string' ? input.code.toLowerCase() : ''
  // `code` 也要看：宿主给的通常是 `EAI_AGAIN` / `ERR_...` 这类，语义比 message 稳。
  const haystack = `${message}\n${code}`

  for (const rule of RULES) {
    for (const raw of rule.patterns) {
      // 少数条目带 `.*`（"exceeded ... step"这种夹词的），其余按纯子串匹配 —— 纯子串
      // 比正则更难误伤（`"valid api key"` 不该命中 `api key`？它其实该命中，见下）。
      const hit = raw.includes('.*')
        ? new RegExp(raw, 'u').test(haystack)
        : haystack.includes(raw)
      if (hit) {
        return {
          class: rule.class,
          matched: raw,
          detail: describe(rule.class, raw),
        }
      }
    }
  }
  return {
    class: FAILURE_CLASS.UNKNOWN,
    matched: null,
    detail: '认不出这条报错的类别：按最保守的方式处理（只让这一轮失败，不动成员状态）。',
  }
}

/** 每个桶给用户看的一句话。 */
function describe(kind, matched) {
  void matched
  switch (kind) {
    case FAILURE_CLASS.NEEDS_USER:
      return '这类错误重试不会好，需要用户去设置里修（凭据 / 余额 / 登录 / 模型）。'
    case FAILURE_CLASS.RUNAWAY:
      return '模型跑飞了（连续错步或重复调用）：这一轮已中止，等用户点继续。'
    case FAILURE_CLASS.TRANSIENT:
      return '一次性的（限流 / 超时 / 网络）：只让这一轮失败，下一轮照常。'
    default:
      return '认不出这条报错的类别：按最保守的方式处理。'
  }
}

/**
 * 失败分类 → 用户能读的一句话（面板与回执都用它）。
 *
 * 不用原始 `message`：那是宿主/模型的报错原文（常带英文栈或长串 id），
 * 用户看不出“我该做什么”。原文仍在 `task.failure.message` 上，排查时可以看到。
 *
 * @param {string} kind - {@link FAILURE_CLASS} 之一。
 * @returns {string}
 */
export function userHintOf(kind) {
  switch (kind) {
    case FAILURE_CLASS.NEEDS_USER:
      return '这个 Bot 暂停接活：它的模型/凭据/余额需要你去设置里修。修好之后它下一次正常跑完，标记会自动解除。'
    case FAILURE_CLASS.RUNAWAY:
      return '这个 Bot 上一轮跑飞了（连续错步或重复调用）：已暂停，你点「继续」它就会再试一次。'
    case FAILURE_CLASS.TRANSIENT:
      return '一次性错误（限流/超时/网络）：不用管，下一轮会自己恢复。'
    default:
      return '这一轮报错了，原因未能归类：下一轮会照常尝试。'
  }
}

/**
 * 这一类失败要不要**拦住宿主继续往这个成员灌活**。
 *
 * 只有 `needs-user` 要：修不好之前，灌进去的每一条都会再失败一次，而且会烧掉用户的
 * 额度。其余三类都不拦 —— `transient` 下一轮可能自己好了，`runaway` 是这一轮的事，
 * `unknown` 不该因为认不出来就惩罚一个可能完全正常的成员。
 *
 * @param {string} kind - {@link FAILURE_CLASS} 之一。
 * @returns {boolean}
 */
export function shouldBlockMember(kind) {
  return kind === FAILURE_CLASS.NEEDS_USER
}

/**
 * 这一类失败要不要把成员标成"暂停，等人点继续"。
 *
 * @param {string} kind
 * @returns {boolean}
 */
export function shouldPauseMember(kind) {
  return kind === FAILURE_CLASS.RUNAWAY
}

/**
 * 一条 `turn/error` 的 message 能不能被认出是"用户能修的阻塞"。
 *
 * 给面板 / 日志用的一句话；认不出来回 `null`。
 *
 * @param {unknown} message
 * @returns {string | null}
 */
export function blockingReasonOf(message) {
  const verdict = classifyFailure({ message })
  return shouldBlockMember(verdict.class) ? verdict.detail : null
}

/**
 * 失败分类 → 任务的 `failure.code`。
 *
 * 以前一律写 `'turn-error'`（一条信息都不带），现在按桶细分：面板与用户看的是这个。
 *
 * @param {string} kind
 * @returns {string}
 */
export function failureCodeOf(kind) {
  switch (kind) {
    case FAILURE_CLASS.NEEDS_USER: return 'needs-user'
    case FAILURE_CLASS.RUNAWAY: return 'runaway'
    case FAILURE_CLASS.TRANSIENT: return 'transient'
    default: return 'turn-error'
  }
}

/**
 * 用户"修好了"之后，这个成员能不能解除阻塞（规格 §12.1 最后一行：用户修好即自愈）。
 *
 * ## 为什么用"已经跑通一轮"当判据，而不是"用户点了设置"
 *
 * 我们**不知道**用户到底改了什么（模型配置在宿主的 `llm` 服务里，实操上拿不到
 * "key 现在有效了"这个事实）。唯一可信的自愈信号是**行为**：这个成员又开始正常跑了。
 *
 * 所以解除点放在"一轮成功结束"（`turn/end` 的 `reason.kind === 'stop'` / `'tool-calls'`）
 * 之后 —— 那一轮真的跑完了，说明凭据/模型/余额至少现在是对的。这比让用户点一个
 * "我修好了"按钮更可靠：按钮可以在没修好的时候被点。
 *
 * 返回 `true` 表示**该清掉这个标记**。
 *
 * @param {unknown} agent - 名册里的成员记录。
 * @param {{ stopped?: boolean }} evidence - 这一轮的证据：是否正常结束（不是报错）。
 * @returns {boolean}
 */
export function shouldClearBlock(agent, evidence) {
  if (!isRecord(agent)) return false
  if (!isRecord(agent.blocked) && !isRecord(agent.paused)) return false
  // 只有"真的跑完了一轮"才算证据。报错结束不算 —— 那正是当初被锁的原因。
  return isRecord(evidence) && evidence.stopped === true
}
