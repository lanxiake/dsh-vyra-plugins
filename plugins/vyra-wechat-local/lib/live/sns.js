// `lib/live/sns.js` —— 朋友圈页的**纯函数**：帖子归一、两种标签、四种状态、诚实性文案。
//
// 与 `resources.js`、`contacts.js` 同一条理由：页面里「什么时候说什么话」的判断每一条都有
// 真实的坑，写进 JSX 就会变成一串顺手写的 `if`，而渲染冒烟只能证明「这一次渲染长什么样」，
// 证不了「哪种情况下该说哪句话」。所以判定放在这里，页面只负责画。
//
// 这一页最容易说错的话有四句，本文件逐条钉住：
//
//   1. **解析失败不是「没有」**。侧车 `live_sns_timeline` 的 `skipped` 是「库里有这行、
//      但 XML 解析不了」的条数。它必须单独说出来（「N 条无法解析」），而不是混进
//      「没有朋友圈」——一条坏 XML 不代表这个人没发过。
//   2. **四种「空」各有各的处置**：微信没运行（去开微信）、朋友圈数据库打不开（先在微信里
//      打开一次朋友圈）、真的没有（微信里确实没人发）、真出错（照原文说 + 重试）。
//      合并成一句「没有朋友圈」就是设计文档 §8 禁止的「失败伪装成空结果」。
//   3. **媒体没缓存在本机不是错误**。朋友圈的图是远端 key，本机没有文件时页面画「未缓存」
//      占位——那是**正常的版式**，不是失败。侧车每项都带 `cached`（`vyra_sns.judge_media`
//      是唯一的判定点），这里只读它，不自己猜。
//   4. **分页说「加载更多」，不说「共 N 条」**。侧车的 `total` 是**过滤后**的条数（完整、
//      可信），但一页只画一屏；「共 N 条」与「下面还有」同时出现只会让人以为列表坏了。
//      所以页面只给「已经显示 M 条 · 还有更多」这一种说法。
//
// 本文件**不 import React**，也不读文件：node 与浏览器都直接跑，测试逐条钉。唯一的外部
// 依赖是 `resources.js` 的时区格式（「哪天 / 几点」必须与资源页、聊天页同一套口径）。
import { clockText, dayText } from './resources.js'

/**
 * 帖子类型（侧车 `post_type_of` 的同一套取值）。`LABELS` 是页面上那一行小字。
 *
 * `3`/`5` 是微信 ContentObject 的两种「其它媒体」：3 常见于多图/图文，5 是音乐/分享卡片。
 * 侧车原样透传，页面不猜它到底是什么，只说「其它动态」。
 */
export const POST_TYPES = { text: 1, video: 15, link: 7, media3: 3, media5: 5 }

export const POST_TYPE_LABELS = { 7: '分享', 15: '视频', 3: '其它动态', 5: '其它动态' }

/**
 * 一页取多少条。
 *
 * 用户第 3 条：「朋友圈……没有刷新到当前最新的时间」。
 *
 * 实测这个号有 **235 条**朋友圈。以前一页 20 条：用户打开只看到 20 条，
 * 想找更早的得一直点"加载更多"——而更早的内容本来就是朋友圈的主体，
 * 20 条连一周的量都不够（209 条压在后面）。
 *
 * 现在首屏 **60 条**：「加载更多」仍然保留（点一次再取 60）。
 * 60 是个折中——够看到最近一两个月的动态，又不至于一次拉几百条 XML 解析。
 *
 * ⚠️ 与侧车的缺省值不必一致：这里给的是**页面要多少**，侧车照办。
 */
export const PAGE_SIZE = 60

/**
 * 空态的四种原因。页面按它选文案，**每一种都不一样**：
 *
 *   - `env`      微信没运行（`env_not_ready` 且不是库那一档）
 *   - `db`       朋友圈库打不开（`db_error`）——能开微信、但朋友圈这类数据要看过才解密
 *   - `no-posts` 真的没有（真 0 条，且这次解析没有跳过任何一条）
 *   - `error`    其它真错误——照原文说，并给重试
 */
export const EMPTY_REASONS = ['env', 'db', 'no-posts', 'error']

/** 空态文案。一句话说「发生了什么」+ 一句话说「怎么办」（与 `report.js` 同一套规矩）。 */
export const EMPTY_COPY = {
  env: {
    title: '微信没运行',
    hint: '打开微信、登录并点开一次朋友圈，然后点「重试」。',
  },
  db: {
    title: '朋友圈数据库打不开',
    hint: '朋友圈的库（sns.db）要微信运行时才能解密：确认微信正在运行，并在微信里打开一次朋友圈，再点「重试」。',
  },
  'no-posts': {
    title: '没有朋友圈',
    hint: '这个微信号的本地库里还没有朋友圈记录。在微信里打开一次朋友圈、往下翻一翻，再回来点「重试」。',
  },
  error: {
    title: '读不到朋友圈',
    hint: '点「重试」；若反复失败，把下面的原文反馈给开发者。',
  },
}

/** 页面上那张「未缓存」占位要说的话（媒体项的 `cached === false`）。 */
export const MEDIA_PLACEHOLDER_LABEL = '未缓存'

/**
 * 媒体为什么会是「未缓存」——**一句话，说给用户听**，不是错误。
 *
 * 真相：朋友圈图片在库里只有远端的 `url`/`thumb`（带 token / key），本机没有
 * 「远端 key → 磁盘文件」的对照表，插件也不连腾讯的服务器。所以这里只解释「为什么看不到」，
 * 不承诺任何「点一下就会出现」。
 */
export const MEDIA_PLACEHOLDER_HINT = '朋友圈的图片不保存在本机，这个插件也不会连网去取。'

const isText = (value) => typeof value === 'string' && value.trim() !== ''

/**
 * 通讯录里没有名字的人，页面上怎么称呼。**只在这里写一次**（`snsUsernames` 的胶囊与
 * `sns-feed.js` 的昵称都用它）：另写一份字面量，改文案时就只改到一半。
 */
export const UNNAMED = '未命名'

/**
 * 一条帖子 → 页面要的形状。**认不出就不画**（`null`）——与 `mediaItem` / 联系人坏行同一条
 * 口径：没有 `tid` 的条目不能当 key，`time` 不是合法的 unix 秒就不能排进时间流（排到几千年后）。
 *
 * **没有 `username` 不算认不出**：侧车的 `username` 照理一定非空（XML 或行内 `user_name`
 * 兜底），真坏了也不必整条丢掉——丢掉就等于「这条朋友圈不存在」，与文件头第 1 条冲突。
 * 这里保留它，`name` 回落成 `UNNAMED`，`hasName: false` 让页面知道「这是没名字的人」
 * （而不是拿一句文案去反猜）。
 *
 * @param {unknown} post 侧车 `live_sns_timeline.posts[]` 的一条
 * @param {{ now?: number }} [options] `now` 只用来判「哪天」（秒）
 * @returns {null | object}
 */
export function snsPost(post, options = {}) {
  if (!post || typeof post !== 'object') return null
  const tid = typeof post.tid === 'string' ? post.tid.trim() : String(post.tid ?? '').trim()
  if (!tid) return null
  const username = typeof post.username === 'string' ? post.username.trim() : ''
  const time = Number(post.time)
  if (!Number.isFinite(time) || time <= 0 || time >= 1e12) return null
  const seconds = Math.floor(time)
  const now = Number.isFinite(options.now) ? options.now : Date.now() / 1000
  const type = Number.isSafeInteger(post.type) ? post.type : POST_TYPES.text
  const name = isText(post.name) && post.name.trim() !== username ? post.name.trim() : ''
  return {
    key: tid,
    tid,
    username,
    // `hasName: false`：侧车没给出与 username 不同的显示名（通讯录里没有他 / 数据缺了）。
    // 页面据此画 `UNNAMED`，要放头像时再把 `username` 交给共用件——不靠比对 `name` 的字面量。
    hasName: name !== '',
    name: name || UNNAMED,
    time: seconds,
    text: typeof post.text === 'string' ? post.text : '',
    type,
    typeLabel: POST_TYPE_LABELS[type] ?? '',
    media: normalizeMedia(post.media),
    location: normalizeLocation(post.location),
    // 赞是一串名字：认不出的（空串、非字符串）丢掉，但**保留各自的顺序**（点赞顺序）。
    likes: (Array.isArray(post.likes) ? post.likes : [])
      .filter((name) => isText(name))
      .map((name) => String(name).trim()),
    comments: (Array.isArray(post.comments) ? post.comments : [])
      .filter((entry) => entry && typeof entry === 'object' && isText(entry.content))
      .map((entry) => ({
        id: String(entry.id ?? ''),
        // 昵称三级回落已在侧车做完（通讯录显示名 → 行内昵称 → username）；这里只保证不是空串。
        nickname: isText(entry.nickname) ? entry.nickname.trim() : String(entry.username ?? ''),
        content: String(entry.content),
      })),
    dayLabel: dayText(seconds),
    timeLabel: clockText(seconds),
    newness: postAge(seconds, now),
  }
}

/**
 * 一整页帖子归一 → `{ posts, dropped }`。
 *
 * `dropped` 是**页面这一层**认不出、因而没画的条数（没有 `tid` / 时间不是合法的 unix 秒）。
 * 它不能停在函数里：侧车说 `total: 3`、页面拿到 3 条、画出来 0 条、`skipped: 0`——那就是
 * 一条被**丢掉**的朋友圈被说成了「没有朋友圈」（文件头第 1 条）。所以调用方必须把它并进
 * `skipped`，让「N 条无法解析」把这一份也算上。`posts` 仍是数组（调用方 `map` 得出来）。
 *
 * @param {unknown[]} posts
 * @returns {{ posts: Array<object>, dropped: number }}
 */
export function snsPage(posts, options = {}) {
  const list = Array.isArray(posts) ? posts : []
  const out = []
  for (const raw of list) {
    const post = snsPost(raw, options)
    if (post) out.push(post)
  }
  return { posts: out, dropped: list.length - out.length }
}

/**
 * 只要那份数组的旧名字（`snsPage(...).posts`）。
 * **页面不要用它**：它把 `dropped` 丢在原地，正是 C3 那个故障的形状。
 * @param {unknown[]} posts
 */
export function snsPosts(posts, options = {}) {
  return snsPage(posts, options).posts
}

/**
 * 媒体项归一：**`cached` 只认显式的 `true`**。
 *
 * 字段名只有一个：`src`。侧车 `vyra_sns.judge_media()` 升级之后（它的文档写的也是 `src`）
 * 返回 `{"cached": True, "src": "/api/wechat-live/sns-media?…"}`，页面这一句就自动开始显示图，
 * `components/media-grid.js` 的 `MediaTile` 读的也是 `item.src`——三处同一个名字。
 * 认不出来（缺席 / 坏值）一律当「没缓存」——把「不知道」画成一张图，比画一个占位块糟得多。
 */
export function normalizeMedia(media) {
  const list = Array.isArray(media) ? media : []
  return list
    .filter((item) => item && typeof item === 'object')
    .map((item, index) => ({
      index,
      // 键只在这一条帖子里唯一：媒体没有全局 id（远端 key 也可能重复）。
      key: `${index}`,
      kind: item.kind === 'video' ? 'video' : 'image',
      url: typeof item.url === 'string' ? item.url : '',
      thumb: typeof item.thumb === 'string' ? item.thumb : '',
      md5: typeof item.md5 === 'string' && item.md5 ? item.md5 : '',
      cached: item.cached === true,
      // 只有侧车说「本机真有这份文件」时才有：URL 由侧车自己给（`/api/wechat-live/sns-media`）。
      // 这一版恒为 `''`，页面于是画「未缓存」——升级点只有 `vyra_sns.judge_media` 一处。
      src: item.cached === true && typeof item.src === 'string' ? item.src : '',
      ...(item.cached === true && typeof item.fullSrc === 'string' && item.fullSrc ? { fullSrc: item.fullSrc } : {}),
    }))
}

/** 位置：`{title, detail, coords}`；一个字段都没有时 `null`（页面不画那一行）。 */
export function normalizeLocation(location) {
  if (!location || typeof location !== 'object') return null
  const pick = (key) => (isText(location[key]) ? location[key].trim() : '')
  const title = pick('poiName') || pick('city') || pick('label') || pick('country')
  const detail = pick('poiAddress')
  const lat = Number(location.latitude)
  const lng = Number(location.longitude)
  const coords = Number.isFinite(lat) && Number.isFinite(lng) && (lat || lng)
    ? `${lat.toFixed(4)}, ${lng.toFixed(4)}`
    : ''
  if (!title && !detail && !coords) return null
  return { title: title || detail, detail: title ? detail : '', coords }
}

/**
 * 一条帖子是「刚刚 / N 分钟前 / 今天 HH:mm / 哪天」——**只说手上真有的时间**。
 * 时间戳不合法就给空串（页面就不画那一块），不编一个「很久以前」。
 */
export function postAge(seconds, now = Date.now() / 1000) {
  if (!Number.isFinite(seconds) || seconds <= 0) return ''
  const gap = Number(now) - seconds
  if (gap < 60) return '刚刚'
  if (gap < 3600) return `${Math.floor(gap / 60)} 分钟前`
  const day = dayText(seconds)
  if (day === dayText(now)) return `今天 ${clockText(seconds)}`
  return `${day} ${clockText(seconds)}`
}

/**
 * 一次翻页的结果并进手上那份。**按 `key` 去重**：「加载更多」是 `offset` 翻页，而期间
 * 只要有人在发新的，同一个 `offset` 就可能再次拿到上一页最后一条。
 */
export function mergePosts(current, incoming) {
  const out = Array.isArray(current) ? current.slice() : []
  const seen = new Set(out.map((post) => post.key))
  for (const post of Array.isArray(incoming) ? incoming : []) {
    if (!post || seen.has(post.key)) continue
    seen.add(post.key)
    out.push(post)
  }
  return out
}

/**
 * 「N 条无法解析」那句话。`skipped === 0` 时返回空串（不画）。
 *
 * 这是朋友圈页最容易被误会的一条：坏 XML 的那几条既不在列表里、也不会出现在任何别的地方，
 * 用户只会觉得「少了」。说清条数比一句「只显示能解析的」有用得多。
 */
export function skippedNote(skipped, scope = 'all') {
  const count = Number(skipped) || 0
  if (count <= 0) return ''
  const where = scope === 'all' ? '这个微信号的朋友圈' : '这次筛选到的范围里'
  return `另有 ${count} 条${where}无法解析（本地库里的记录格式认不出来），所以这里没有它们。`
}

/**
 * 条数那句话。**分页的列表不说「共 N 条」**（见文件头第 4 条）：
 *   - 还没全部显示：「已显示 M 条 · 还有更多」
 *   - 全部显示完了：「已显示 M 条 · 到底了」
 *
 * @param {{ shown: number, total: number|null, hasMore: boolean }} state
 */
export function countNote({ shown, total, hasMore }) {
  const count = Number(shown) || 0
  if (count === 0) return ''
  const known = Number.isSafeInteger(total) && total >= count
  // 还没翻完：只说已经显示多少，**不说总数**——一行里同时出现「已显示 20 条」与「共 57 条」
  // 会让人以为列表坏了（明明只画了 20 条）。总数在翻到底那一句里自然出现。
  if (hasMore) return `已显示 ${count} 条 · 还有更多`
  return known ? `已显示 ${count} 条 · 到底了（这次筛出来共 ${total} 条）` : `已显示 ${count} 条 · 到底了`
}

/**
 * 页面此刻该显示哪一种「空」。**一个判定函数**，不是散落在 JSX 里的 `if`。
 *
 * ⚠️ 顺序有讲究：**失败先判，再判有没有账号**。账号取不到（`account === null`）时同样可能
 * 已经拿到了一个真实的失败（侧车超时、库打不开）：先把 `no-account` 判掉，用户看到的永远是
 * 「还没有可以看的微信账号」，`env_not_ready` / `db_error` 就再也到不了人眼前——那正是
 * 「失败伪装成别的状态」。
 *
 * @param {object} state
 * @param {string} state.status `'idle' | 'loading' | 'ready' | 'error'`
 * @param {unknown} [state.error] 失败原因（`LiveError`：有 `code` / `stage` / `suggestion`）
 * @param {number} [state.count] 手上这一页的条数
 * @param {number} [state.skipped] 解析不了的条数（侧车 + 页面自己丢掉的，调用方先加好）
 * @param {number} [state.total] 侧车说这一份筛选**一共**有多少条（过滤之后）
 * @param {boolean} [state.filtered] 有没有在用筛选（好友 / 关键词 / 时间范围）
 * @param {string|null} [state.account] 当前账号
 * @returns {'no-account'|'loading'|'env'|'db'|'no-posts'|'no-match'|'error'|'ready'}
 */
export function emptyReason(state) {
  if (state?.status === 'error') {
    const err = state.error
    const code = typeof err?.code === 'string' ? err.code : ''
    const carried = typeof err?.error_code === 'string' ? err.error_code : ''
    const effective = carried && (!code || code === 'tool_error') ? carried : code
    if (effective === 'env_not_ready') return 'env'
    // 侧车把「读 sns.db 失败」标成 `db_error`（`vyra_sns._db_failure`）。它与「微信没运行」
    // 分开说：用户能做的不一样（一个是开微信，一个是先在微信里打开一次朋友圈）。
    if (effective === 'db_error' || effective === 'not_ready') return 'db'
    return 'error'
  }
  if (!state?.account) return 'no-account'
  if (state.status !== 'ready') return 'loading'
  if (state.count > 0) return 'ready'
  // 0 条有两种真相：筛出来的是 0（真心没有这一类），还是整库真没有。
  if (state.filtered) return 'no-match'
  // 侧车说「这一份筛选里一共有 N 条」，而页面一条都没画出来：**不许**说「没有朋友圈」
  // ——真相是「有 N 条，但一条都没能读成能显示的样子」（都是坏 XML，或者页面自己认不出）。
  if ((Number(state.skipped) || 0) > 0) return 'error'
  if ((Number(state.total) || 0) > 0) return 'error'
  return 'no-posts'
}

/**
 * `emptyReason` 的结果 → 页面要画的那一块。`ready` 时返回 `null`（画时间线）。
 *
 * 与资源页同一套形状（`{reason, title, hint, detail}`），页面拿它画同一块框。
 * `detail` 只在失败类里带原始原因（用户截图能对得上）。
 *
 * @returns {null | {reason: string, title: string, hint: string, detail: string}}
 */
export function emptyView(state) {
  const reason = emptyReason(state)
  if (reason === 'ready') return null
  const skipped = Number(state?.skipped) || 0
  if (reason === 'no-account') {
    return { reason, title: '还没有可以看的微信账号', hint: '先打开微信并登录。', detail: '' }
  }
  if (reason === 'loading') {
    return { reason, title: '正在读取朋友圈…', hint: '', detail: '' }
  }
  if (reason === 'no-match') {
    return {
      reason,
      title: '这些条件下没有朋友圈',
      hint: '换一个人、换个关键词，或者把时间范围放宽（比如「近 30 天」）。',
      detail: '',
    }
  }
  if (reason === 'error' && skipped > 0 && state?.status === 'ready') {
    // 一条都没解析出来：这是**读不懂**，不是**没有**。
    return {
      reason: 'error',
      title: '朋友圈记录一条都读不出来',
      hint: '本地库里的记录格式认不出来（可能是还没适配的微信版本）。把下面的数字反馈给开发者。',
      detail: `共 ${skipped} 条记录解析失败。`,
    }
  }
  if (reason === 'error' && state?.status === 'ready') {
    // 侧车说这一份筛选里有 N 条，页面一条都没画出来，而且这些条目本身没有记数
    // （多半是少了 `skipped`）：同样是「读不懂」，不许说「没有朋友圈」。
    const total = Number(state?.total) || 0
    return {
      reason: 'error',
      title: '这一页的朋友圈都读不出来',
      hint: '本地库里的记录格式认不出来（可能是还没适配的微信版本）。把下面的数字反馈给开发者。',
      detail: `侧车说有 ${total} 条，能显示的 0 条。`,
    }
  }
  const copy = EMPTY_COPY[reason] ?? EMPTY_COPY.error
  const detail = reason === 'env' || reason === 'db' || reason === 'error'
    ? String(state?.error?.message ?? state?.error ?? '').trim()
    : ''
  return { reason, title: copy.title, hint: copy.hint, detail }
}

/** 好友胶囊上的一行 `{username, name, posts}`；`name` 为空时回落到 `UNNAMED`（页面照画）。 */
export function snsUsernames(rows) {
  const list = Array.isArray(rows) ? rows : []
  return list
    .filter((row) => row && typeof row === 'object' && isText(row.username))
    .map((row) => ({
      username: row.username.trim(),
      name: isText(row.name) && row.name.trim() !== row.username.trim() ? row.name.trim() : UNNAMED,
      posts: Number.isFinite(row.posts) && row.posts > 0 ? Math.floor(row.posts) : 0,
    }))
}
