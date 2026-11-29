// 朋友圈时间线的**外观**：一条帖子长什么样、四种空态长什么样。
//
// 为什么单独一个文件：页面（`pages/sns/index.js`）负责「查什么、什么时候查、筛选条件怎么变」；
// 「一条帖子画哪几块、没有帖子时画哪一种空」是另一件事，而且其中的判定（哪一种是真没有、
// 哪一种是读不懂）已经有专门的纯函数（`lib/live/sns.js` 的 `emptyView`）。页面只按它挑一块。
//
// ## 一条帖子的八块（微信朋友圈自己的顺序）
//
//   头像 + 昵称 · 时间 / 正文 / 九宫格（`components/media-grid.js`）/ 位置 /
//   点赞列表 / 评论（昵称 + 正文）
//
// 每一块**没有就整块不画**：一段空气泡、一个假的「0 赞」、一行空白的「位置：」都比不画糟。
//
// ## 头像
//
// 用共用件 `Avatar`（`components/avatar.js` 经 `conversation-rows.js` 转发的旧签名）：
// 真头像走 `/api/wechat-local/avatar`，拿不到时降级成名字首字块。
// **账号要一路传下来**：多开时同一个 username 在两个号里是两张头像，少了 `account`
// 就会拿另一个号的库去查。
import { h } from '../react.js'
import { MEDIA_PLACEHOLDER_HINT, UNNAMED, emptyView } from '../../../lib/live/sns.js'
import { Avatar } from './conversation-rows.js'
import { MediaGrid } from './media-grid.js'
import { EmptyState, FailureReport } from '../report.js'

// 发布时间那一行：`今天 14:05` 这类（`lib/live/sns.js` 的 `postAge`）。
//
// ⚠️ 本文件里这几个不导出的组件一律用 `//` 行注释，**不要**写成 `/** … */` 紧贴一行：
// 块注释后面直接跟 `function` 时，「函数声明」会变成「函数表达式随即被调用」——
// 整段成了 `(function(){…})(<下一行的名字>)`，页面于是少画一块而**不报任何错**。
function TimeLine({ post }) {
  const text = post.newness || `${post.dayLabel} ${post.timeLabel}`.trim()
  if (!text) return null
  return h('span', { className: 'wl-sns-time', title: `${post.dayLabel} ${post.timeLabel}`.trim() }, text)
}

// 位置：`西湖 · 浙江省杭州市西湖区 · 30.2461, 120.1466`（有哪几段就画哪几段）。
function LocationLine({ location }) {
  if (!location) return null
  return h('p', { className: 'wl-sns-location' },
    h('span', { className: 'wl-sns-location-pin', 'aria-hidden': true }, '⌖'),
    h('span', { className: 'wl-sns-location-title' }, location.title),
    location.detail ? h('span', { className: 'wl-sns-location-detail' }, location.detail) : null,
    location.coords ? h('span', { className: 'wl-sns-location-coords' }, location.coords) : null)
}

// 赞：一排名字。没有赞时整块不画（不画「0 人赞」）。
function LikesLine({ likes }) {
  if (!Array.isArray(likes) || likes.length === 0) return null
  return h('p', { className: 'wl-sns-likes' },
    h('span', { className: 'wl-sns-likes-heart', 'aria-hidden': true }, '♥'),
    h('span', { className: 'wl-sns-likes-names' }, likes.join('、')))
}

// 评论：一行「昵称：正文」。没有评论时整块不画。
function CommentsList({ comments }) {
  if (!Array.isArray(comments) || comments.length === 0) return null
  return h('ul', { className: 'wl-sns-comments', 'aria-label': '评论' },
    comments.map((comment) => h('li', {
      key: comment.id || `${comment.nickname}\u0000${comment.content}`,
      className: 'wl-sns-comment',
    },
      h('span', { className: 'wl-sns-comment-name' }, `${comment.nickname}：`),
      h('span', { className: 'wl-sns-comment-text' }, comment.content))))
}

/**
 * 一条帖子。
 *
 * 时间线**不用 `<article>`**：朋友圈的帖子没有可独立检索的语义（`<article>` 是给「可以单独
 * 摘出来发出去的东西」用的），而且它会让「找这一条帖子的卡片」变成一场与语义标签的捉迷藏
 * （冒烟测试与用户脚本都靠 `data-tid` 认这条帖子）。整条帖子是一个普通的 `div[data-tid]`，
 * 时间线容器给 `role="feed"`。
 *
 * @param {object} props
 * @param {object} props.post `lib/live/sns.js` 的 `snsPost()` 结果
 * @param {string} [props.account] 当前账号（头像要按号取：多开时同一 username 在不同号里）
 * @param {(item: object) => void} [props.onOpenMedia]
 */
export function PostCard({ post, account, onOpenMedia }) {
  const video = post.type === 15
  // 「这个人没有显示名」是**一个字段**（`hasName: false`，见 `lib/live/sns.js` 的 `snsPost`），
  // 不是一个可以拿来反猜的文案。拿不到显示名时：标题画页面那一句「未命名」，头像把
  // `undefined` 交给共用件 `Avatar`，让它自己按约定画占位——本文件不重复一遍那个判断。
  const name = post.hasName === false ? UNNAMED : post.name
  return h('div', {
    className: 'wl-sns-post',
    'data-tid': post.tid,
    'data-username': post.username,
    'data-type': String(post.type),
    'data-named': post.hasName === false ? 'false' : 'true',
  },
    h('header', { className: 'wl-sns-head' },
      Avatar({ name: post.hasName === false ? undefined : post.name, talker: post.username, account }),
      h('div', { className: 'wl-sns-who' },
        h('span', { className: 'wl-sns-name', title: post.hasName === false ? post.username || name : (post.username === name ? name : `${name}（${post.username}）`) },
          name),
        h(TimeLine, { post }),
        post.typeLabel ? h('span', { className: 'wl-sns-kind' }, post.typeLabel) : null)),
    post.text ? h('p', { className: 'wl-sns-text' }, post.text) : null,
    h(MediaGrid, { media: post.media, video, onOpen: onOpenMedia }),
    post.media.length > 0 && post.media.every((item) => !item.cached)
      ? h('p', { className: 'wl-sns-media-note' }, MEDIA_PLACEHOLDER_HINT)
      : null,
    h(LocationLine, { location: post.location }),
    h(LikesLine, { likes: post.likes }),
    h(CommentsList, { comments: post.comments }))
}

// 一条帖子真正要画的东西——直接挂在本组件树上，而不是调用方 `map` 里拼好的结果。
// 与 `conversation-list.js` 的 `RowSlot`、`resources-grid.js` 的 `PickSlot` 同一个理由：
// 渲染冒烟的遍历器只展开它自己走到的元素里的函数组件；页面若把 `PostCard(...)` 的返回值
// 塞进数组，那一条内部的一切（`data-tid`、评论）在冒烟里就整块看不见了（真 React 无此问题）。
export function PostSlot({ post, account, onOpenMedia }) {
  return PostCard({ post, account, onOpenMedia })
}

/**
 * 页面的主体：`ready` 且有条 → 时间线；否则按 `lib/live/sns.js` 的判定画一种空/失败。
 *
 * @param {object} props
 * @param {string|null} props.account
 * @param {object} props.feed `useFeed()` 的返回值
 * @param {boolean} props.filtered 有没有在用筛选（决定 0 条时说「没发过」还是「这些条件下没有」）
 * @param {number|null} [props.total] 侧车说这一份筛选一共几条（`feed.total`）
 * @param {number} [props.unreadable] 解析不了的条数（侧车 `skipped` + 页面自己丢掉的）
 * @param {() => void} props.onRetry
 */
export function FeedBody({ account, feed, filtered, total, unreadable, onRetry }) {
  const view = emptyView({
    status: feed.status,
    error: feed.error,
    account,
    count: feed.posts.length,
    // 两份都传：`unreadable` 是页面说的那个数（并过侧车与页面自己丢的），`total` 用来挡住
    // 「侧车说有 N 条、能画的 0 条」被说成「没有朋友圈」。
    skipped: Number.isFinite(unreadable) ? unreadable : feed.skipped,
    total: Number.isSafeInteger(total) ? total : undefined,
    filtered,
  })
  if (view === null) {
    return h('div', { className: 'wl-sns-feed', role: 'feed', 'aria-label': '朋友圈' },
      feed.posts.map((post) => h(PostSlot, { key: post.key, post, account })))
  }
  // 「真有错」走统一的失败块（原文、码、重试都在）；其余几种「空」各有各的话。
  if (view.reason === 'error') {
    return h(FailureReport, {
      error: feed.error ?? { code: 'internal_error', message: view.detail || view.title },
      onRetry,
      className: 'wl-report-inline',
      title: view.title,
    })
  }
  return h('div', { className: 'wl-res-empty', 'data-reason': view.reason },
    h(EmptyState, { text: view.title, hint: view.hint }),
    view.detail ? h('p', { className: 'wl-res-detail' }, view.detail) : null,
    view.reason === 'env' || view.reason === 'db' || view.reason === 'no-match'
      ? h('button', { type: 'button', className: 'wl-button', onClick: onRetry }, '重试')
      : null)
}
