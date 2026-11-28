// 页面与数据层之间的一句话：**发生了什么错、用户该做什么**。
//
// `lib/live/rpc.js` 的失败信封是 `{ ok: false, error_code, detail, suggestion, stage }`，
// 由 `src/live/rpc.js` 还原成 `LiveError`（`code` / `suggestion` / `stage` 都在）。
// 页面不直接显示 `detail`：同一句话「微信没运行」在用户看来该有一句「怎么办」，
// 而且 `env_not_ready` 与「这个会话没有消息」必须长得不一样——前者是环境问题，
// 后者是空结果（设计文档 §8：失败不许伪装成空结果）。
//
// 这里只在**中文文案**这一层做映射；错误码本身不动，页面要判断 `code` 随时能判断。
import { h } from './react.js'

/** 不该期待用户看懂的原始错误前缀（侧车抛出来时是 `ERROR: <类型名>: …`）。 */
const ERROR_PREFIX = /^ERROR:\s*([A-Za-z_][\w.]*):\s*/

/**
 * `LiveError` → `{ title, hint, detail, env }`。
 *
 * - `title`：一句中文结论（「微信没运行」这类），页面顶部/中间显示它；
 * - `hint`：下一步做什么（侧车已给 `suggestion` 就用它，没有就按码给一句）；
 * - `detail`：原始错误（去掉 `ERROR: XxxError:` 前缀），放在标题下面小字里——
 *   用户点「复制报错」或截图反馈时需要它；
 * - `env`：是不是「微信没运行 / 环境没就绪」这一类——它决定界面走「环境」而不是「错误」。
 */
export function describeFailure(err) {
  const code = typeof err?.code === 'string' ? err.code : ''
  const raw = String(err?.message ?? err ?? '').trim()
  const detail = raw.replace(ERROR_PREFIX, '').trim()
  const suggestion = typeof err?.suggestion === 'string' && err.suggestion.trim() ? err.suggestion.trim() : ''
  const env = code === 'env_not_ready'
  const mapped = {
    env_not_ready: {
      title: '微信没运行',
      hint: '打开微信、登录并点开一个会话，然后点「重试」。',
    },
    not_running: {
      title: '微信侧车没在运行',
      hint: '到「PC微信」设置页的「状态信息」里点「启动」（或「重启」），再回到这里。',
    },
    exited: {
      title: '微信侧车已退出',
      hint: '到「PC微信」设置页的「状态信息」里点「重启」，再回到这里。',
    },
    timeout: {
      title: '侧车超时没有回应',
      hint: '微信可能正忙；等几秒后点「重试」。',
    },
    target_not_found: {
      title: '找不到这个会话',
      hint: '它可能被删除了，或者换了名字；刷新会话列表再选一次。',
    },
    bad_args: {
      title: '请求参数不对',
      hint: suggestion || '刷新页面后重试；若仍不行，说明插件版本与页面不匹配。',
    },
    tool_error: {
      title: '侧车拒绝了这次请求',
      hint: suggestion || '点「重试」；若反复失败，把下面的原文反馈给开发者。',
    },
    network_error: {
      title: '连不上微信 Live 服务',
      hint: 'DSH 可能正在重启；稍等片刻再点「重试」。',
    },
    http_error: {
      title: '微信 Live 服务拒绝了这个请求',
      hint: 'DSH 可能正在重启，或插件版本不匹配；刷新页面后重试。',
    },
    not_archived: {
      title: '这条消息不在归档里',
      hint: suggestion || '撤回防护要先启动守护才会留存历史。',
    },
    // ── 通讯录（Task 8）────────────────────────────────────────────────
    // 读通讯录失败大多是「contact.db 打不开」：与「环境」分开说，因为用户能做的不一样
    // （前者是重启微信，后者是登录/开微信）。
    db_error: {
      title: '读取通讯录数据库失败',
      hint: suggestion || '确认微信正在运行；若一直失败，重启微信后再点「重试」。',
    },
    not_ready: {
      title: '这项功能这个版本还没做好',
      hint: suggestion || '这个页面依赖的工具还没做完；先用其它页，或等插件更新。',
    },
    // ── 媒体（Task 6）───────────────────────────────────────────────────
    // 这三种是「环境是好的，但这份字节不在本机」：说清楚是哪一种，用户才知道该去微信里
    // 点一下、还是根本没下载过——一句「出错了」等于什么都没说。
    image_missing: {
      title: '本机没有这张图片',
      hint: suggestion || '微信通常只缓存看过的图：在微信里点开这张图，或让对方重发。',
    },
    video_missing: {
      title: '本机没有这段视频',
      hint: suggestion || '微信只在你看过或存过之后才把视频留在磁盘上：在微信里点开一次，或让对方重发。',
    },
    cache_write_failed: {
      title: '图片解密成功，但写不进本地缓存',
      hint: '检查磁盘剩余空间，或清理 `wechat-local/live-cache` 后重试。',
    },
    // ── 语音转写（Task 7）───────────────────────────────────────────────
    // 「音频不在本机」与「模型没就绪」必须分开说：前者**永久缺失**、重试无用；
    // 后者是环境问题、去下载一次就好。混成一句「出错了」，用户两边都会白试。
    voice_unavailable: {
      title: '这段语音的音频已经不在本机了',
      hint: '微信会清理较早的语音数据，这份音频找不回来了。只知道是「语音」——听不到就是听不到，不猜内容。',
    },
    asr_unavailable: {
      title: '本地语音转写模型还没就绪',
      hint: '点「下载语音模型」即可（约 82 MB，只下一次）。缺依赖时先装 `pilk` / `sherpa-onnx` / `numpy`。',
    },
    asr_failed: {
      title: '这段语音转不出文字',
      hint: '音频在、模型也在，但解码或识别失败（多半是这段音频本身坏了）。换一条试试。',
    },
    // ── 发送（Task 7）──────────────────────────────────────────────────
    // 发送的失败码与聊天页的「读」失败码是同一套（都来自 `app._get_fix_suggestion`），
    // 这里只补读操作里没出现过的几个。**`send_not_confirmed` 最要紧**：它可能已经发出去了。
    // 预览回执没证明「这次没发」时（`data.js` 的 `assertPreviewed`）：这句话是**结论**，
    // 不是细节——用户此刻最需要的是「先去看一眼，别重发」，所以给它一个醒目的标题。
    bad_response: {
      title: '没能确认这条消息到底发没发出去',
      hint: '侧车的回执不完整。先别重发：去微信里看一眼这个会话有没有这条消息，再决定。',
    },
    send_not_confirmed: {
      title: '发送结果不确定：可能已经发出去了',
      hint: '回车已经按了，但微信库里没看到这条。先别重发——去微信里看一眼对方有没有收到。',
    },
    target_unconfirmed: {
      title: '没能确认发给了谁',
      hint: suggestion || '侧车一个字都没输入，不会发错人。等微信窗口稳定后隔一阵再发。',
    },
    user_busy: {
      title: '你正在用键鼠，这次没发',
      hint: suggestion || '侧车会等你空闲再发，等不到就放弃（一个字都没发）。停下手再点一次「确认发送」。',
    },
    input_not_landed: {
      title: '文字没能输进微信的输入框',
      hint: suggestion || '侧车已经自动重试过；仍失败就去微信里点开这个会话，再回来发一次。',
    },
    clipboard_failed: {
      title: '剪贴板被占用，文字没贴进去',
      hint: suggestion || '关掉抢剪贴板的程序（密码管理器、远程桌面），再重试。',
    },
    need_foreground: {
      title: '这一步需要微信窗口在前台',
      hint: suggestion || '把微信窗口切到前台（不要最小化）后再试。',
    },
  }[code]
  // `env_not_ready` 对**媒体**说的不是「微信没运行」，而是「图片密钥没抓到」（设计文档 §6.1）；
  // `target_not_found` 对**媒体**说的也不是「找不到这个会话」，而是「消息对不上」。
  // 两者共用同一个码，靠 `stage` 区分：媒体路由把 `stage` 标成 `'media'`。
  if (err?.stage === 'media') {
    const byMedia = {
      env_not_ready: {
        title: '图片解密密钥还没拿到',
        hint: suggestion || '微信只在刚查看过图片时才把密钥放进内存：先在微信里点开一张图，再回来重试。',
      },
      target_not_found: {
        title: '对不上这条消息',
        hint: suggestion || '消息可能已被撤回，或本地库已更新；重新翻开这个会话再点一次。',
      },
    }[code]
    if (byMedia) return { title: byMedia.title, hint: byMedia.hint, detail, env: env || code === 'env_not_ready', code }
  }
  return {
    title: mapped?.title ?? '出错了',
    hint: mapped?.hint ?? (suggestion || '点「重试」；若反复失败，把下面的原文反馈给开发者。'),
    detail,
    env,
    code,
  }
}

/**
 * 一块失败提示：标题 + 做什么 + 原始报错（小字）+ 可选的「重试」按钮。
 *
 * 全插件的失败都走这一个组件：不同页面各写一套「哎呀出错了」最容易出现
 * 「有的页面把环境问题写成空列表」。`className` 追加在 `wl-report` 后面做局部调整。
 *
 * `title` 可选：**结局比错误码更具体**的地方（发送的 `send_not_confirmed`「可能已经发出去了」）
 * 用它覆盖码表那句结论，其余仍走 `describeFailure`。别拿它当第二套文案系统。
 */
export function FailureReport({ error, onRetry, retryLabel = '重试', className = '', title }) {
  const report = describeFailure(error)
  return h('div', {
    className: `wl-report ${className}`.trim(),
    role: 'alert',
    'data-error-code': report.code || undefined,
    'data-tone': report.env ? 'env' : 'error',
  },
    h('p', { className: 'wl-report-title' }, title || report.title),
    h('p', { className: 'wl-report-hint' }, report.hint),
    report.detail
      ? h('p', { className: 'wl-report-detail' }, report.detail)
      : null,
    typeof onRetry === 'function'
      ? h('button', { type: 'button', className: 'wl-button', onClick: onRetry }, retryLabel)
      : null,
  )
}

/**
 * 空结果的统一样子（「这个会话没有消息」这类）——**只用于「真没有」**，
 * 失败一律走 `FailureReport`。`tone="error"` 留给「筛选后什么都没有」这种真错误。
 */
export function EmptyState({ text, hint }) {
  return h('div', { className: 'wl-empty' },
    h('p', { className: 'wl-empty-text' }, text),
    hint ? h('p', { className: 'wl-empty-hint' }, hint) : null)
}
