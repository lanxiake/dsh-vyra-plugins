// `src/live/failure.js` —— 错误码 → 一句中文结论 + 「怎么办」（**纯函数，不 import React**）。
//
// 为什么从 `report.js` 里拆出来（复审 C8）：`lib/live/resources.js` 在 Host 侧、在 node 里跑，
// 它也要做同一件判定（「微信没运行」还是「图片密钥没就绪」）。`report.js` 里有 JSX
// （`FailureReport` / `EmptyState`），而宿主的 React 只存在于浏览器构建里——Host 的文件一旦
// `import` 它，`import 'react'` 在 node 里解析不到，整条链直接 `ERR_MODULE_NOT_FOUND`。
//
// 所以：**判定留在这里**（没有 React、任何一侧都能 import），`report.js` 只负责把它画出来、
// 并把 `describeFailure` 原样再导出一次（老的 import 点不用改）。
//
// 这里只在**中文文案**这一层做映射；错误码本身不动，页面要判断 `code` 随时能判断。

/** 不该期待用户看懂的原始错误前缀（侧车抛出来时是 `ERROR: <类型名>: …`）。 */
const ERROR_PREFIX = /^ERROR:\s*([A-Za-z_][\w.]*):\s*/

/** 认不出码时的那一句（与以前一样：说「出错了」并请用户把原文反馈过来）。 */
const FALLBACK = {
  title: '出错了',
  hint: '点「重试」；若反复失败，把下面的原文反馈给开发者。',
}

/**
 * 码 → `{ title, hint }`。`hint` 里用到 `suggestion` 的那几条是「侧车先说，没给再用默认」。
 * 表在函数外：`describeFailure` 每次调用都重新造一个几十键的对象没有意义，而它被页面每渲染
 * 一次就可能调好几次。
 */
const BY_CODE = {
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
    suggestionFirst: true,
    fallbackHint: '刷新页面后重试；若仍不行，说明插件版本与页面不匹配。',
  },
  // 内部错：页面**确实会抛**这个码（`resources-grid.js` 读不出来时按它收场），而用户看到
  // 兜底的「出错了 / 把原文反馈给开发者」只会以为是插件坏了（终审 C10）。说清「这是插件这边
  // 的内错、原文留在下面」，下一步仍然是重试或反馈，但语气不再是「未知」。
  internal_error: {
    title: '插件这边出了个内部错误',
    hint: '点「重试」；若反复出现，把下面的原文反馈给开发者（那是定位用的唯一线索）。',
  },
  tool_error: {
    title: '侧车拒绝了这次请求',
    suggestionFirst: true,
    fallbackHint: '点「重试」；若反复失败，把下面的原文反馈给开发者。',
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
    suggestionFirst: true,
    fallbackHint: '撤回防护要先启动守护才会留存历史。',
  },
  // ── 通讯录（Task 8）──────────────────────────────────────────────────
  // 读通讯录失败大多是「contact.db 打不开」：与「环境」分开说，因为用户能做的不一样
  // （前者是重启微信，后者是登录/开微信）。
  db_error: {
    title: '读取通讯录数据库失败',
    suggestionFirst: true,
    fallbackHint: '确认微信正在运行；若一直失败，重启微信后再点「重试」。',
  },
  not_ready: {
    title: '这项功能这个版本还没做好',
    suggestionFirst: true,
    fallbackHint: '这个页面依赖的工具还没做完；先用其它页，或等插件更新。',
  },
  // ── 媒体（Task 6）─────────────────────────────────────────────────────
  // 这三种是「环境是好的，但这份字节不在本机」：说清楚是哪一种，用户才知道该去微信里
  // 点一下、还是根本没下载过——一句「出错了」等于什么都没说。
  image_missing: {
    title: '本机没有这张图片',
    suggestionFirst: true,
    fallbackHint: '微信通常只缓存看过的图：在微信里点开这张图，或让对方重发。',
  },
  video_missing: {
    title: '本机没有这段视频',
    suggestionFirst: true,
    fallbackHint: '微信只在你看过或存过之后才把视频留在磁盘上：在微信里点开一次，或让对方重发。',
  },
  cache_write_failed: {
    title: '图片解密成功，但写不进本地缓存',
    hint: '检查磁盘剩余空间，或清理 `wechat-local/live-cache` 后重试。',
  },
  // ── 朋友圈图片（转发，2026-12-01）──────────────────────────────────────
  // 这两个是**转发层**的失败：朋友圈的图不在本机，要去腾讯的图片 CDN 取。
  // 与「本机没有这张图」（`image_missing`）必须分开——前者是网络问题，可以重试；
  // 后者是这张图从来没落到本地，重试无用。
  upstream_failed: {
    title: '没能从图片服务器取回这张图',
    suggestionFirst: true,
    fallbackHint: '可能是网络问题，或这张朋友圈图片已经被原作者删除。稍后重试；一直失败就是它真的取不到了。',
  },
  too_large: {
    title: '这张图太大，没有转发',
    hint: '朋友圈的个别原图会超过 8MB。这一版不转发那么大的文件；缩略图仍然能看。',
  },
  // 朋友圈图片是 ISAAC64 加密的（用户第二轮："还是看不到图片"）；
  // 解密失败要单独说，不能和"取不到"混成一件事。
  decrypt_failed: {
    title: '这张朋友圈图片解不开',
    hint: '解密密钥可能已经过期（朋友圈的 key 有时效）。刷新一下朋友圈再试；一直失败就是这张图取不到了。',
  },
  decrypt_required: {
    title: '这张朋友圈图片是加密的，但请求里没带密钥',
    hint: '这是插件的内部问题：刷新页面重试；仍不行请反馈。',
  },
  // 朋友圈图片的**链接过期**（2026-12-02）。
  //
  // 与上面几个的区别：这里不是网络问题、不是解密问题、不是图太大——
  // 是微信服务器**只肯回一张 120×120 的「暂时无法查看」占位图**了。
  // 它是一张合法 PNG，如果不单独识别，页面会把它当照片显示（一屏灰块）。
  placeholder_image: {
    title: '这张朋友圈图片已经过期',
    suggestionFirst: true,
    fallbackHint: '微信服务器只返回了「暂时无法查看」的占位图，原图地址已失效。'
      + '在微信客户端里点开这条朋友圈、让客户端自己加载一次原图，再回来刷新，通常就能看到了。',
  },
  // ── 资源浏览（Task 9）─────────────────────────────────────────────────
  cache_delete_failed: {
    title: '没能删掉这条本地缓存',
    suggestionFirst: true,
    fallbackHint: '文件可能正被播放器占用：关掉预览后重试；或稍后再试一次。',
  },
  // ── 语音转写（Task 7）─────────────────────────────────────────────────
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
  // ── 发送（Task 7）────────────────────────────────────────────────────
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
    suggestionFirst: true,
    fallbackHint: '侧车一个字都没输入，不会发错人。等微信窗口稳定后隔一阵再发。',
  },
  user_busy: {
    title: '你正在用键鼠，这次没发',
    suggestionFirst: true,
    fallbackHint: '侧车会等你空闲再发，等不到就放弃（一个字都没发）。停下手再点一次「确认发送」。',
  },
  input_not_landed: {
    title: '文字没能输进微信的输入框',
    suggestionFirst: true,
    fallbackHint: '侧车已经自动重试过；仍失败就去微信里点开这个会话，再回来发一次。',
  },
  clipboard_failed: {
    title: '剪贴板被占用，文字没贴进去',
    suggestionFirst: true,
    fallbackHint: '关掉抢剪贴板的程序（密码管理器、远程桌面），再重试。',
  },
  need_foreground: {
    title: '这一步需要微信窗口在前台',
    suggestionFirst: true,
    fallbackHint: '把微信窗口切到前台（不要最小化）后再试。',
  },
  // ── 开 DSH 会话（AI Agent 页；终审 C2 / C10）─────────────────────────────
  // 这三个码以前没有进码表，用户只看到「出错了」+「反馈给开发者」，而信封里本来就带着
  // 正确答案（「会话可能已经建好了」）。**会话建没建**是这里的全部区别：
  //   session_failed  = 会话都没建成（或改名卡住，会话在但不确定）——`sessionId` 有值才算后一种；
  //   prompt_failed   = 会话建好了，第一条消息没投进去（`sessionId` 一定有）；
  //   not_available   = DSH 的会话服务没接上，**一个会话都没建**。
  session_failed: {
    title: '没开成会话',
    suggestionFirst: true,
    fallbackHint: 'DSH 的会话服务这会儿没接上。稍等几秒再点「再试一次」；反复失败就去「PC微信 → 状态信息」看一眼。',
  },
  prompt_failed: {
    title: '会话建好了，但第一条消息没投进去',
    suggestionFirst: true,
    fallbackHint: '那个会话还在 DSH 里（页面下方有它的 id）。去会话列表里打开它，或点「重新投一次」补投这一条。',
  },
  not_available: {
    title: 'DSH 会话服务不可用',
    hint: '这个版本的 DSH 没给出会话服务，AI Agent 页开不了会话。升级 DSH 后再试；其它页面不受影响。',
  },
  // —— AI Agent 页的对话（Task 4）：挂不上 / 停不下 / 跑了一半 ——
  //
  // 这三个码说的是**已经有一份对话了**：与 `session_failed`（没开成）不同，用户手里的对话
  // 与已经说过的话都还在磁盘上——所以第一句都是「别新建、接着用它」。
  not_attached: {
    title: '这份对话这会儿没挂上',
    hint: 'DSH 可能重启过。再发一句话就会重新挂上；如果它说找不到，去 DSH 的会话列表里看看那份会话还在不在。',
  },
  resume_failed: {
    title: '没能把这份对话重新挂上',
    suggestionFirst: true,
    fallbackHint: '对话本身没丢（说过的话都在磁盘上）。点「重试」；反复失败就新建一份对话，把最后那句再说一遍。',
  },
  cancel_failed: {
    title: '没能停下这一轮',
    suggestionFirst: true,
    fallbackHint: '这一轮可能还在跑：等它说完再操作；要是按钮一直转，刷新面板再看。',
  },
  // ── 导出（终审 C10）──────────────────────────────────────────────────────
  // 以前这四个码掉进「出错了」，而它们的下一步各不相同：目录可写、格式不支持、
  // 侧车什么都没写、收尾时文件没了。
  export_write_failed: {
    title: '导出目录写不进去',
    hint: '检查磁盘剩余空间与「Documents/微信 Live」的权限，再点「重试」。',
  },
  export_format: {
    title: '这个格式没导出来',
    hint: 'PDF 需要本机的 Edge 或 Chrome。装一个（或换 md / html）再重试。',
  },
  export_empty: {
    title: '导出来的文件是空的或不见了',
    hint: '侧车说写好了，磁盘上却没有这份文件。点「重试」再导一次；反复失败把原文反馈给开发者。',
  },
  export_failed: {
    title: '这一段没导出成',
    suggestionFirst: true,
    fallbackHint: '点「重试」再导一次；若反复失败，把下面的原文反馈给开发者。',
  },
  // ── 数据库备份（终审 C10）────────────────────────────────────────────────
  // 备份的是**我们自己的缓存**，不是微信库；这几个码说的都是「这份归档本身有问题」。
  backup_corrupt: {
    title: '这份备份是坏的',
    hint: '归档里的清单或数据校验没过（下到一半、被改过）。换一份备份，或重新做一份。',
  },
  // `backup.js` 的写盘失败（建不出来目录 / 归档写不下来 / 目标里被同名目录占着 / 收尾时
  // 归档不见了）。终审 C10 之前它没有这一条，页面上只剩「出错了」+ 一句「反馈给开发者」——
  // 而用户能做的事其实很具体（看磁盘、看目录权限）。
  backup_write_failed: {
    title: '备份没写进磁盘',
    suggestionFirst: true,
    fallbackHint: '检查磁盘剩余空间与文件夹权限；要是备份目录被同步盘挪走了，重新做一份。',
  },
  backup_account_mismatch: {
    title: '这份备份不是这个账号的',
    suggestionFirst: true,
    fallbackHint: '备份是按账号分的：只能载入到它自己的那个账号。先切到那个号，再载入。',
  },
  backup_version: {
    title: '这份备份来自更新的版本',
    hint: '归档的格式版本比当前插件新，载进来可能读不对。升级插件后再载入。',
  },
  backup_path_escape: {
    title: '这份备份里有不安全的路',
    suggestionFirst: true,
    fallbackHint: '归档里有一条路径会写到备份目录外面（被改过？）。这份不要载入，重新做一份。',
  },
  backup_task_missing: {
    title: '找不到这个备份任务',
    hint: '插件重启过，任务表在内存里会清空。刷新页面；备份目录里那份归档还在不在是另一回事。',
  },
  // ── 侧车子进程（终审 C10）────────────────────────────────────────────────
  spawn_failed: {
    title: '微信侧车起不来',
    hint: '到「PC微信 → 状态信息」里看它为什么没起来（多半缺 uv 或 Python 依赖），修好再回来。',
  },
  start_failed: {
    title: '微信侧车启动失败',
    hint: '到「PC微信 → 状态信息」里点「重启」，或看那里的自检结果。',
  },
  bad_initialize: {
    title: '微信侧车没报出工具清单',
    hint: '侧车起来了但握手没完成。点「重启」；反复失败就把「状态信息」的原文反馈给开发者。',
  },
  aborted: {
    title: '这次请求被取消了',
    hint: '你切走了页面或又点了一次别的操作。什么都没写下去，需要的话重新来一遍。',
  },
  stopped: {
    title: '微信侧车已停止',
    hint: '到「PC微信 → 状态信息」里点「启动」。',
  },
}

/**
 * 「同一条码，在媒体语境里说另一件事」（设计文档 §6.1）：靠 `stage === 'media'` 区分，
 * 媒体路由与媒体服务会把 `stage` 标成这个值。
 */
const BY_MEDIA = {
  env_not_ready: {
    title: '图片解密密钥还没拿到',
    suggestionFirst: true,
    fallbackHint: '微信只在刚查看过图片时才把密钥放进内存：先在微信里点开一张图，再回来重试。',
  },
  target_not_found: {
    title: '对不上这条消息',
    suggestionFirst: true,
    fallbackHint: '消息可能已被撤回，或本地库已更新；重新翻开这个会话再点一次。',
  },
}

/**
 * 一条码表项 → 那一句「怎么办」。
 * 两条规矩，缺一不可：
 *   - `hint: null` 的码（`bad_args` / `tool_error` / 「本机没有这份字节」那几种）：
 *     **侧车的原话优先**，它比一句通用的更具体；
 *   - 其余码给的是**确定的那句话**（「打开微信、登录并点开一个会话」），它不该被侧车一句
 *     泛泛的 `suggestion` 顶掉。
 * 侧车没给 `suggestion` 时，两条规矩都落到码表自己那一句上——绝不给用户一个空提示。
 */
function hintOf(entry, suggestion) {
  if (entry.hint) return entry.hint
  return suggestion || entry.fallbackHint || FALLBACK.hint
}

/**
 * 这个码是不是「工具层的笼统码」——它没有把人话桥到用户能做的事上。
 *
 * `envelope.js` 的 `TOOL_ERROR_CODES` 同口径（`tool_error` / `internal_error` / `bad_args`），
 * 外加「没有码」。这类码**不是**「认不出的错」，而是「错在更细的地方」：一个挂着
 * `error_code: 'env_not_ready'` 的 `tool_error` 仍然是**环境没就绪**，不该被笼统码说成
 * 「侧车拒绝了这次请求」让用户去反馈。
 */
function isGenericCode(code) {
  return code === '' || code === 'tool_error' || code === 'internal_error' || code === 'bad_args'
}

/**
 * `LiveError` → `{ title, hint, detail, env, code }`。
 *
 * - `title`：一句中文结论（「微信没运行」这类），页面顶部/中间显示它；
 * - `hint`：下一步做什么（侧车已给 `suggestion` 就用它，没有就按码给一句）；
 * - `detail`：原始错误（去掉 `ERROR: XxxError:` 前缀），放在标题下面小字里——
 *   用户点「复制报错」或截图反馈时需要它；
 * - `env`：是不是「微信没运行 / 环境没就绪」这一类——它决定界面走「环境」而不是「错误」；
 * - `code`：侧车/客户端那个码（没有 `err.code` 时取异常上挂着的 `error_code`）。
 */
export function describeFailure(err) {
  const raw = String(err?.message ?? err ?? '').trim()
  const detail = raw.replace(ERROR_PREFIX, '').trim()
  const suggestion = typeof err?.suggestion === 'string' && err.suggestion.trim() ? err.suggestion.trim() : ''
  const own = typeof err?.code === 'string' ? err.code : ''
  const carried = typeof err?.error_code === 'string' ? err.error_code : ''
  // `env_not_ready` 有两种挂法（与 `envelope.js` 同一条形态）：直接是 `code`，或 `code` 是
  // 工具层的笼统码、真正的码挂在 `error_code` 上。判「是不是环境问题」两种都要认，
  // 否则「图片密钥没就绪」会被笼统码盖成「出错了」。
  const env = own === 'env_not_ready' || carried === 'env_not_ready'
  // **没有码就别说「微信没运行」。** 这一句是结论，得有证据：侧车回来的码才算。
  // 真正没就绪时侧车一定带 `env_not_ready`（`vyra_live.live_fail` 的默认 `stage='live'`
  // 也一样），所以「没码」只可能是我们自己的异常——那不该被说成环境问题。
  if (!own && !carried) return { ...FALLBACK, detail, env: false, code: '' }

  // 媒体语境优先：同一个码在那里说的是另一件事。
  if (err?.stage === 'media') {
    const key = env ? 'env_not_ready' : own
    const byMedia = Object.hasOwn(BY_MEDIA, key) ? BY_MEDIA[key] : null
    if (byMedia) {
      return { title: byMedia.title, hint: hintOf(byMedia, suggestion), detail, env, code: own || carried }
    }
  }
  // 「环境没就绪」的结论只认 `env_not_ready` 本身：码表里没有它的时候（工具层的笼统码
  // 却挂着 `error_code: 'env_not_ready'`），也要说「微信没运行」，而不是「出错了」。
  // 这也是「环境问题」与「出错了」的分界：前者用户能自己解决，后者只能反馈。
  const mapped = Object.hasOwn(BY_CODE, own) ? BY_CODE[own] : null
  if (env && isGenericCode(own)) {
    return {
      title: BY_CODE.env_not_ready.title,
      hint: hintOf(BY_CODE.env_not_ready, suggestion),
      detail,
      env,
      code: own || carried,
    }
  }
  return {
    title: mapped?.title ?? FALLBACK.title,
    hint: mapped ? hintOf(mapped, suggestion) : (suggestion || FALLBACK.hint),
    detail,
    env,
    code: own || carried,
  }
}