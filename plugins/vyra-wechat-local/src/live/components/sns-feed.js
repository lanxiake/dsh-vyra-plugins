// 朋友圈时间线的**外观**：一条帖子长什么样、四种空态长什么样。
//
// 为什么单独一个文件：页面（`pages/sns/index.js`）负责「查什么、什么时候查、筛选条件怎么变」；
// 「一条帖子画哪几块、没有帖子时画哪一种空」是另一件事，而且其中的判定（哪一种是真没有、
// 哪一种是读不懂）已经有专门的纯函数（`lib/live/sns.js` 的 `emptyView`）。页面只按它挑一块。
//
// ## 一条帖子的几块（对齐 WeFlow `components/Sns/SnsPostItem.tsx` 的 `sns-post-item`）
//
//   ┌──────┬────────────────────────────────────────────┐
//   │ 头像 │ 昵称 · 分类                             时间 │  ← `post-header-row`
//   │      │ 正文                                       │
//   │      │ 位置                                       │
//   │      │ 九宫格（1 / 2 / 3 / 4 / 6 / 9 六种版式）    │
//   │      │ ┌ 赞 ─────────────────────────────────┐    │
//   │      │ │ ♥ A、B                              │    │
//   │      │ ├ 评论 ───────────────────────────────┤    │
//   │      │ │ A：…                                │    │
//   │      │ │ B 回复 A：…                          │    │
//   │      │ └─────────────────────────────────────┘    │
//   └──────┴────────────────────────────────────────────┘
//
// 与 WeFlow 的两处不同，都是**故意**的：
//
//   1. **没有「删除这条记录」**。WeFlow 会把它从本地库里删掉；这一页是只读的（删本地库是
//      备份页 / 导出页的事），画一个点了会改用户数据的按钮，比不画糟。
//   2. **自己画的帖子不额外标注**：侧车这一版不给「这条是不是我发的」。
//
// 每一块**没有就整块不画**：一段空气泡、一个假的「0 赞」、一行空白的「位置：」都比不画糟。
//
// ## 头像
//
// 用共用件 `Avatar`（`components/avatar.js`）：真头像走 `/api/wechat-local/avatar`，
// 拿不到时降级成名字首字块。**账号要一路传下来**：多开时同一个 username 在两个号里是两张
// 头像，少了 `account` 就会拿另一个号的库去查。
import { h } from '../react.js'
import { MEDIA_PLACEHOLDER_HINT, UNNAMED, emptyView } from '../../../lib/live/sns.js'
import { avatarUrl } from './avatar.js'

/** 这个人的头像 URL（`/api/wechat-local/avatar`，按账号取：多开时同一人对号不同图）。 */
function avatarSrc(account, talker) {
  return avatarUrl({ account, talker })
}

import { Avatar } from './avatar.js'
import { MediaGrid, gridColumns } from './media-grid.js'
import { EmptyState, FailureReport } from '../report.js'

// 发布时间：`今天 14:05` 这类（`lib/live/sns.js` 的 `postAge`）。完整时刻留在 `title` 里。
//
// ⚠️ 本文件里这几个不导出的组件一律用 `//` 行注释，**不要**写成 `/** … */` 紧贴一行：
// 块注释后面直接跟 `function` 时，「函数声明」会变成「函数表达式随即被调用」——
// 整段成了 `(function(){…})(<下一行的名字>)`，页面于是少画一块而**不报任何错**
// （`test/live/sns-parse.test.js` 有一条源码门禁专门抓它）。
function TimeLine({ post, standalone }) {
  const text = post.newness || `${post.dayLabel} ${post.timeLabel}`.trim()
  if (!text) return null
  const full = `${post.dayLabel} ${post.timeLabel}`.trim()
  return h('span', {
    className: standalone ? 'wl-sns-time wl-sns-time-standalone' : 'wl-sns-time',
    title: full || text,
  }, text)
}

// 分类角标（分享 / 视频 / 朋友圈的其它动态）：纯文字动态没有这一块。
function KindTag({ label }) {
  if (!label) return null
  return h('span', { className: 'wl-sns-kind' }, label)
}

// 位置：`西湖 · 浙江省杭州市西湖区 · 30.2461, 120.1466`（有哪几段就画哪几段）。
function LocationLine({ location }) {
  if (!location) return null
  return h('p', { className: 'wl-sns-location' },
    h('span', { className: 'wl-sns-location-pin', 'aria-hidden': true }, '⌖'),
    location.title ? h('span', { className: 'wl-sns-location-title' }, location.title) : null,
    location.detail ? h('span', { className: 'wl-sns-location-detail' }, location.detail) : null,
    location.coords ? h('span', { className: 'wl-sns-location-coords' }, location.coords) : null)
}

// 赞：一排名字（WeFlow 是 `post.likes.join('、')` 配一颗心）。没有赞、或只有「赞了一下却读不到
// 名字」时整块不画——不画「0 人赞」。
function LikesLine({ likes }) {
  if (!Array.isArray(likes) || likes.length === 0) return null
  return h('p', { className: 'wl-sns-likes', 'data-likes': String(likes.length) },
    h('span', { className: 'wl-sns-likes-heart', 'aria-hidden': true }, '♥'),
    h('span', { className: 'wl-sns-likes-names' }, likes.join('、')))
}

// 一条评论：`A：正文`；回复别人时是 `A 回复 B：正文`（WeFlow 的 `comment-row` 就是这个形状）。
function commentPrefix(comment) {
  const who = comment?.nickname ? String(comment.nickname) : UNNAMED
  const at = comment?.refNickname ? String(comment.refNickname) : ''
  return at ? `${who} 回复 ${at}：` : `${who}：`
}

// 评论：一段浅底，一行一条。没有评论时整块不画。
function CommentsList({ comments }) {
  if (!Array.isArray(comments) || comments.length === 0) return null
  return h('ul', { className: 'wl-sns-comments', 'aria-label': '评论' },
    comments.map((comment, index) => h('li', {
      key: comment?.id || `${index}\u0000${comment?.nickname}\u0000${comment?.content}`,
      className: 'wl-sns-comment',
      'data-reply': comment?.refNickname ? 'true' : undefined,
    },
      h('span', { className: 'wl-sns-comment-name' }, commentPrefix(comment)),
      h('span', { className: 'wl-sns-comment-text' }, String(comment?.content ?? '')))))
}

// 赞与评论之间的那条细线（WeFlow 的 `likes-block` 与 `comments-block` 是一块里的两段）。
function interactionsOf(post) {
  const likes = Array.isArray(post?.likes) ? post.likes : []
  const comments = Array.isArray(post?.comments) ? post.comments : []
  return { likes, comments }
}

// 一条帖子真正要画的东西——直接挂在本组件树上，而不是调用方 `map` 里拼好的结果。
// 与 `conversation-list.js` 的 `RowSlot`、`resources-grid.js` 的 `PickSlot` 同一个理由：
// 渲染冒烟的遍历器只展开它自己走到的元素里的函数组件；页面若把 `PostCard(...)` 的返回值
// 塞进数组，那一条内部的一切（`data-tid`、评论）在冒烟里就整块看不见了（真 React 无此问题）。
export function PostSlot({ post, account, onOpenMedia }) {
  return h(PostCard, { post, account, onOpenMedia })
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
  // 不是一个可以拿来反猜的文案。拿不到显示名时：标题画 `UNNAMED` 那一句，头像把
  // `undefined` 交给共用件 `Avatar`，让它自己按约定画占位——本文件不重复一遍那个判断。
  const unnamed = post.hasName === false
  const name = unnamed ? UNNAMED : post.name
  const media = Array.isArray(post.media) ? post.media : []
  const { likes, comments } = interactionsOf(post)
  const hasInteractions = likes.length > 0 || comments.length > 0
  const columns = gridColumns(media.length)
  return h('div', {
    className: 'wl-sns-post',
    'data-tid': post.tid,
    'data-username': post.username,
    'data-type': String(post.type),
    'data-named': unnamed ? 'false' : 'true',
    'data-media': String(media.length),
    'data-layout': String(columns),
  },
    h('div', { className: 'wl-sns-avatar-col' },
      h(Avatar, { name: post.hasName === false ? undefined : post.name, src: avatarSrc(account, post.username), size: 40, shape: 'rounded', className: 'wl-sns-avatar' })),
    h('div', { className: 'wl-sns-content-col' },
      h('div', { className: 'wl-sns-head' },
        h('div', { className: 'wl-sns-who' },
          h('span', {
            className: 'wl-sns-name',
            title: unnamed
              ? post.username || name
              : (post.username === name ? name : `${name}（${post.username}）`),
          }, name),
          h(KindTag, { label: post.typeLabel })),
        h(TimeLine, { post })),
      post.text ? h('p', { className: 'wl-sns-text' }, post.text) : null,
      h(LocationLine, { location: post.location }),
      h(MediaGrid, { media, video, onOpen: onOpenMedia }),
      media.length > 0 && media.every((item) => !item?.cached)
        ? h('p', { className: 'wl-sns-media-note' }, MEDIA_PLACEHOLDER_HINT)
        : null,
      hasInteractions
        ? h('div', { className: 'wl-sns-interactions' },
          h(LikesLine, { likes }),
          h(CommentsList, { comments }))
        : null))
}

/**
 * 页面的主体：`ready` 且有条 → 时间线；否则按 `lib/live/sns.js` 的判定画一种空/失败。
 *
 * 「有帖子但滚到底还说要更多」时**追加**一行「加载更多」：WeFlow 是滚到底自动取（`Virtuoso` 的
 * `endReached`），这一页在 `onScroll` 里做同一件事，但键盘 / 读屏用户没法「滚」到那里，
 * 所以要留一颗能按的按钮（调的是同一个 `loadMore()`）。
 *
 * @param {object} props
 * @param {string|null} props.account
 * @param {object} props.feed `useFeed()` 的返回值
 * @param {boolean} props.filtered 有没有在用筛选（决定 0 条时说「没发过」还是「这些条件下没有」）
 * @param {number|null} [props.total] 侧车说这一份筛选一共几条（`feed.total`）
 * @param {number} [props.unreadable] 解析不了的条数（侧车 `skipped` + 页面自己丢掉的）
 * @param {() => void} props.onRetry
 * @param {() => void} [props.onLoadMore]
 */
export function FeedBody({ account, feed, filtered, total, unreadable, onRetry, onLoadMore, onOpenMedia }) {
  const posts = Array.isArray(feed?.posts) ? feed.posts : []
  const view = emptyView({
    status: feed?.status,
    error: feed?.error,
    account,
    count: posts.length,
    // 两份都传：`unreadable` 是页面说的那个数（并过侧车与页面自己丢的），`total` 用来挡住
    // 「侧车说有 N 条、能画的 0 条」被说成「没有朋友圈」。
    skipped: Number.isFinite(unreadable) ? unreadable : feed?.skipped,
    total: Number.isSafeInteger(total) ? total : undefined,
    filtered,
  })
  if (view === null) {
    return h('div', { className: 'wl-sns-feed', role: 'feed', 'aria-label': '朋友圈' },
      posts.map((post) => h(PostSlot, { key: post.key, post, account, onOpenMedia })))
  }
  // 「真有错」走统一的失败块（原文、码、重试都在）；其余几种「空」各有各的话。
  if (view.reason === 'error') {
    return h(FailureReport, {
      error: feed?.error ?? { code: 'internal_error', message: view.detail || view.title },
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

/**
 * 整个时间线那一栏：`FeedBody` + 底部那一行（加载更多 / 正在取 / 取失败 / 到底了）。
 *
 * 单开一个组件而不是塞进页面：「按当前这一屏算该说哪一种」是纯展示，冒烟可以单独喂它。
 *
 * @param {object} props
 * @param {object} props.feed
 * @param {string|null} props.account
 * @param {boolean} props.filtered
 * @param {number} [props.unreadable]
 * @param {() => void} props.onRetry
 * @param {(item: object) => void} [props.onOpenMedia]
 */
export function FeedPane({ account, feed, filtered, unreadable, onRetry, onOpenMedia }) {
  const posts = Array.isArray(feed?.posts) ? feed.posts : []
  const status = feed?.status ?? 'idle'
  return h('div', { className: 'wl-sns-body', 'data-status': status, 'data-shown': String(posts.length) },
    h(FeedBody, {
      account,
      feed: { ...feed, posts },
      filtered,
      total: feed?.total ?? null,
      unreadable,
      onRetry,
      onOpenMedia,
    }),
    h(FeedFooter, { feed: { ...feed, posts }, onLoadMore: feed?.loadMore }))
}

// 列表底部：正在取 / 取失败 / 还有更多 / 到底了。**四种说法都不一样**。
function FeedFooter({ feed, onLoadMore }) {
  const posts = Array.isArray(feed?.posts) ? feed.posts : []
  if (!feed || feed.status !== 'ready') return null
  if (feed.loadingMore) {
    return h('div', { className: 'wl-sns-footer', 'data-state': 'loading' }, '正在读取更多朋友圈…')
  }
  if (feed.moreError) {
    return h('div', { className: 'wl-sns-footer', 'data-state': 'error' },
      h(FailureReport, {
        error: feed.moreError,
        onRetry: onLoadMore,
        retryLabel: '重试读取更多',
        className: 'wl-report-inline',
        title: '没能读到更多朋友圈',
      }))
  }
  if (feed.hasMore) {
    return h('div', { className: 'wl-sns-footer', 'data-state': 'more' },
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'load-more',
        disabled: typeof onLoadMore !== 'function',
        onClick: () => {
          if (typeof onLoadMore === 'function') onLoadMore()
        },
      }, '加载更多'))
  }
  return posts.length > 0
    ? h('div', { className: 'wl-sns-footer', 'data-state': 'end' }, '没有更早的朋友圈了')
    : null
}
