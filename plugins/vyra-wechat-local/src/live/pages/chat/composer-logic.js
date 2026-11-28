// 发送的**规矩**（纯函数，不 import 任何东西——包括 React）。
//
// 为什么单独一个文件：`composer.js` 要画界面，于是它 import 了 `react` / `api` / `report`，
// 而 `react` 只由 DSH 宿主提供、node 里 import 不到。规矩本身（两步确认、预览作废、
// 权限语义、失败该怎么说）是这一页最该被测的东西，不能被「组件碰不到 React」拖下水。
//
// 三条不能破的规则都在这里：
//   1. **真发的默认值是不发**：`buildSendArgs` 只认明确的 `confirmed === true`；
//   2. **没有有效预览就不许确认**：`previewMatches` 比 `talker + text` 逐字相等；
//   3. **`send_not_confirmed` 不给重试**：回车按了、库里没看到，**可能已经发出去了**。
import { buildSendArgs } from '../../../../lib/live/chat-ops.js'

/**
 * 真发会抢窗口：这句话在**预览旁边**就说，不是发完再说。侧车自带「用户空闲才发」的闸
 * （等不到回 `user_busy`，一个字都没发），这一点也一并告诉用户——他才知道可以放心点。
 */
export const SEND_NOTICE = '真发会以你的身份发出去（不可撤回），而且那几秒会把微信窗口带到前台、发完再还回来；你正在用键鼠时它会先等你空闲。'

/** 一次「预览 → 确认」的进度。`preview` 里存的是**那次预览**的原样入参。 */
export const INITIAL_COMPOSER = {
  status: 'idle',
  preview: null,
  error: null,
  sending: false,
}

/**
 * 现在的正文还能不能发。空白不行（侧车也会以 `bad_args` 拒掉）。
 * @returns {{ ok: boolean, reason: string }}
 */
export function canSend({ talker, text } = {}) {
  if (typeof talker !== 'string' || !talker) return { ok: false, reason: '先选一个会话' }
  if (typeof text !== 'string' || !text.trim()) return { ok: false, reason: '先写点什么' }
  return { ok: true, reason: '' }
}

/**
 * 手里这份预览**还成立吗**：会话与正文必须与预览时**逐字**相同。
 *
 * 比的是 `talker + text` 而不是「预览过没有」：用户预览了「好的」，又改成「好」，
 * 后者是**没被确认过**的另一条消息，必须重新预览。
 */
export function previewMatches(preview, { talker, text } = {}) {
  if (!preview) return false
  return preview.talker === talker && preview.text === text
}

/**
 * 一次发送动作前后的状态迁移（纯函数，页面与测试共用）。
 *
 * @param {typeof INITIAL_COMPOSER} state
 * @param {{ type: 'preview.start' | 'preview.ok' | 'preview.fail' | 'send.start' | 'send.ok' | 'send.fail' | 'reset' | 'edit', preview?, error? }} action
 */
export function composerState(state, action = {}) {
  const base = state && typeof state === 'object' ? state : INITIAL_COMPOSER
  switch (action.type) {
    case 'preview.start':
      return { ...base, status: 'previewing', error: null, sending: false }
    case 'preview.ok':
      // 预览成功：把这一次的 server 侧结果与**原样入参**一起存下，确认按钮据此比对。
      return { ...base, status: 'previewed', preview: action.preview ?? null, error: null, sending: false }
    case 'preview.fail':
      return { ...INITIAL_COMPOSER, status: 'failed', error: action.error ?? null }
    case 'send.start':
      return { ...base, sending: true, error: null }
    case 'send.ok':
      return { ...INITIAL_COMPOSER, status: 'sent' }
    case 'send.fail':
      // 失败**保留**预览：用户改都不改就能再点一次确认（比如 `user_busy`，什么都没发出去）。
      return { ...base, status: 'failed', sending: false, error: action.error ?? null }
    case 'edit':
      // 正文一改，旧预览就失效（但把已确认的内容留在屏幕上让他看见改了哪里）。
      return { ...base, status: base.preview ? 'stale' : 'idle', sending: base.sending }
    case 'reset':
      return INITIAL_COMPOSER
    default:
      return base
  }
}

/** 预览块要显示的那几行（纯函数，组件只管画）。「发给谁」优先用会话名，拿不到才回落 talker。 */
export function previewLines(preview, nameOf) {
  if (!preview) return []
  const name = typeof preview.name === 'string' ? preview.name.trim() : ''
  const who = name || (typeof nameOf === 'function' ? String(nameOf(preview.talker) ?? '').trim() : '')
  return [
    { key: 'to', label: '发给', value: who || preview.talker },
    { key: 'text', label: '内容', value: preview.text },
  ]
}

/**
 * 发送失败时，页面该说的那两句话。**纯函数**：只看错误码，不碰 `report.js`
 * （那里 import 了 React，而这个文件是给 node 单测直接跑的）。
 *
 * 两种失败要分开：**预览**失败（还没发）与**真发**失败（可能发了一半）。后者里
 * `send_not_confirmed` 最要紧——回车按了、库里没看到，**可能已经发出去了**，
 * 这时候页面必须说「先别重发」，而不是给一个「再试一次」的按钮。
 *
 * 文案与 `report.js` 的码表同一口径（那里负责**其它**页面/条目的措辞）；这里多出来的
 * 只有「真发 + 结果不确定」这一条，因为只有发送需要这个特殊说法。
 *
 * @param {{ code?: string, message?: string } | null | undefined} error `LiveError`
 * @param {boolean} confirmed 这次失败发生在预览还是真发
 * @returns {{ title: string, hint: string, retryable: boolean }}
 */
export function sendFailure(error, confirmed) {
  const code = typeof error?.code === 'string' && error.code ? error.code : 'internal_error'
  const suggestion = typeof error?.suggestion === 'string' && error.suggestion.trim() ? error.suggestion.trim() : ''
  const uncertain = confirmed === true && code === 'send_not_confirmed'
  if (uncertain) {
    return {
      title: '发送结果不确定：可能已经发出去了',
      hint: '先别重发——去微信里看一眼对方有没有收到。回车已经按了，只是库里没看到这条。',
      retryable: false,
    }
  }
  const table = {
    voice_unavailable: { title: '这段语音的音频已经不在本机了', hint: '微信清理过，这份音频找不回来了。' },
    user_busy: { title: '你正在用键鼠，这次没发', hint: '侧车会等你空闲再发，等不到就放弃（一个字都没发）。停下手再点一次「确认发送」。' },
    env_not_ready: { title: '微信没运行', hint: '打开微信、登录并点开这个会话，然后重试。' },
    target_not_found: { title: '找不到这个会话', hint: '它可能被删除了，或者换了名字；刷新会话列表再选一次。' },
    target_unconfirmed: { title: '没能确认发给了谁', hint: '侧车一个字都没输入，不会发错人。等微信窗口稳定后隔一阵再发。' },
    bad_args: { title: '请求参数不对', hint: '检查会话与正文后再试。' },
  }
  const mapped = table[code]
  return {
    title: mapped?.title ?? '没有发出去',
    hint: mapped?.hint ?? (suggestion || '点「重新预览」再确认一次；若反复失败，把报错原文反馈给开发者。'),
    // 环境问题与参数问题重试也是白试；`send_not_confirmed` 在上面已经排除了。
    retryable: code !== 'env_not_ready' && code !== 'bad_args',
  }
}

/** 组件真发时用的参（`dry_run: false`）。放这里是为了让「真发只走一个出口」。 */
export function confirmArgs({ talker, text }) {
  return buildSendArgs({ talker, text }, true)
}
