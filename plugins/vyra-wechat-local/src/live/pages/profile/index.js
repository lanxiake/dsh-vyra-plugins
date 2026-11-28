// 「用户画像」页（`profile`）—— 微信 Live 的**第一页**，也是缺省页。
//
// ## 这一页为什么必须存在
//
// `lib/live/pages.js` 的缺省页是 `profile`，可 `src/live/pages/` 里一直没有这个目录：
// 全新安装（没有 `live-ui.json`）打开面板，第一屏是「用户画像 建设中」的占位，
// 设置页那颗「去用户画像」也落在一块占位上（终审 C7）。
//
// ## 范围：**只读地看**已经蒸馏出来的画像
//
// 蒸馏本身（选账号、挑好友、生成、编辑、删除、自动蒸馏开关）留在**设置页**的「画像蒸馏」
// 页签（`src/settings/distill.js`，走 `/api/wechat-local/rpc` 的 `distill.*`）。这一页
// **不另造一套生成入口**：批量生成需要一个会话 + 一串工具调用，那是设置页那一条流程的事；
// 在这里再画一份，就是两套真相（改了一套，另一套还在）。
//
// 所以这一页做三件事，每一件都只需**现有**的 Host 能力（`distill.list` / `distill.get`）：
//
//   1. 列出已产出的画像（本人永远排第一，其余按更新时间）——「有没有画像」一眼看得出；
//   2. 点一份就在右边读它的 Markdown 原文（白盒，可手改；不在这一页改）；
//   3. 一份都没有时，明说去哪生成（设置页），并给一颗跳过去的按钮。
//
// ## 两条不能踩的线（与其它页同一条）
//
//   - **失败不许伪装成空结果**：`distill.list` 读不到时画 `FailureReport`（「读不到」），
//     只有它真的回「0 份」才说「还没有画像」；
//   - **账号清单失败要先于「没有账号」说**（终审 C3）：账号行画错误时，这一页照旧读画像
//     （画像不按账号分，见 `wechat_core.profile_dir`），但不去解释成「没有微信账号」。
import { h, useCallback, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'
import { FailureReport } from '../../report.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { settle } from '../../state.js'

/** 画像清单的一个空状态（`null` = 还没读到；不是「0 份」）。 */
const INITIAL_LIST = { status: 'idle', profiles: [], dir: '', error: null }
const INITIAL_PICKED = { scope: '', status: 'idle', content: '', updated: '', stale: false, error: null }

/** 本人在画像清单里永远是第一行（`wechat_core.profile_list` 的排序规则同一条）。 */
const SELF_SCOPES = new Set(['self', 'me', '我'])

function isSelf(scope) {
  return SELF_SCOPES.has(String(scope ?? ''))
}

/** 一行画像的显示名：本人说「我」，其余就是 scope（好友/群的 wxid 或名字）。 */
export function profileLabel(row) {
  const scope = String(row?.scope ?? '')
  if (isSelf(scope)) return '我'
  return scope || String(row?.rel ?? '（未命名）')
}

/** 「多久没更新」：有 `age_days` 就说天数，没有就原样给更新时间（不猜）。 */
export function profileAge(row) {
  const age = row?.age_days
  if (typeof age === 'number' && Number.isFinite(age)) {
    if (age < 1) return '今天更新'
    return `${Math.round(age)} 天前更新`
  }
  const updated = String(row?.updated ?? '')
  return updated ? `${updated} 更新` : '不知道什么时候更新的'
}

/** 画像清单 → 本页要用的形状（`profiles` 永远只看数组，别的形状一律当成「读到了但为空」）。 */
export function profilesOf(answer) {
  const rows = Array.isArray(answer?.profiles) ? answer.profiles : []
  const profiles = rows
    .filter((row) => row && typeof row === 'object')
    .map((row) => ({
      scope: String(row.scope ?? ''),
      rel: String(row.rel ?? ''),
      updated: String(row.updated ?? ''),
      age_days: typeof row.age_days === 'number' ? row.age_days : null,
      stale: row.stale === true,
      bytes: Number.isFinite(row.bytes) ? row.bytes : null,
    }))
    .filter((row) => row.scope !== '' || row.rel !== '')
  // 本人置顶，其余按更新时间新→旧（`updated` 是 `YYYY-MM-DD HH:MM:SS`，字符串比较就是时间比较）。
  profiles.sort((a, b) => {
    const left = isSelf(a.scope) ? 0 : 1
    const right = isSelf(b.scope) ? 0 : 1
    if (left !== right) return left - right
    if (a.updated === b.updated) return 0
    return a.updated < b.updated ? 1 : -1
  })
  return { profiles, dir: String(answer?.dir ?? '') }
}

/**
 * 画像正文去掉第一行时间戳注释（`<!-- wechat-distill scope=… updated=… -->`）再显示：
 * 那一行已经由右边那块「更新时间」说了，留在正文里只是噪音。**只去这一行**，其余原文不动。
 */
export function profileBody(content) {
  return String(content ?? '').replace(/^<!--[\s\S]*?-->\s*/u, '')
}

// ---------------------------------------------------------------------------
// 页面
// ---------------------------------------------------------------------------

export function Component() {
  const account = useAccount()

  const [rawList, setList] = useState(undefined)
  const list = settle(rawList, INITIAL_LIST)

  const [rawPicked, setPicked] = useState(undefined)
  const picked = settle(rawPicked, INITIAL_PICKED)

  const loadList = useCallback(async () => {
    setList({ status: 'loading', profiles: [], dir: list.dir, error: null })
    try {
      const answer = await api.distillList()
      const { profiles, dir } = profilesOf(answer)
      setList({ status: 'ready', profiles, dir, error: null })
    } catch (err) {
      // 读不到 ≠ 没有：`status: 'error'` 让下面画失败块，而不是「还没有画像」。
      setList({ status: 'error', profiles: [], dir: '', error: err })
    }
  }, [list.dir])

  const openProfile = useCallback(async (scope) => {
    setPicked({ scope, status: 'loading', content: '', updated: '', stale: false, error: null })
    try {
      const answer = await api.distillGet(scope)
      setPicked({
        scope,
        status: 'ready',
        content: String(answer?.content ?? ''),
        updated: String(answer?.updated ?? ''),
        stale: answer?.stale === true,
        error: null,
      })
    } catch (err) {
      setPicked({ scope, status: 'error', content: '', updated: '', stale: false, error: err })
    }
  }, [])

  useEffect(() => {
    const controller = new AbortController()
    let live = true
    void (async () => {
      try {
        const answer = await api.distillList({ signal: controller.signal })
        // **卸载之后到的答复一律丢掉**（`live`，不只是 `aborted`）：面板换页会把这一页卸掉，
        // 但一次「没有 README 之外的安排」的答复仍然会落进槽位。渲染冒烟里所有页面共用同一套
        // 槽位，一次迟到的 `distill.list` 失败就会把别的页面判成「读不到」——那是测试的放大器，
        // 但它指向的也是真事：卸载之后不该再写状态。
        if (!live || controller.signal.aborted) return
        const { profiles, dir } = profilesOf(answer)
        setList({ status: 'ready', profiles, dir, error: null })
      } catch (err) {
        if (!live || err?.name === 'AbortError') return
        setList({ status: 'error', profiles: [], dir: '', error: err })
      }
    })()
    return () => {
      live = false
      controller.abort()
    }
  }, [])

  const accountError = account.status === 'error' ? (account.error?.message ?? String(account.error)) : null

  return h('div', {
    className: 'wl-profile',
    'data-stage': list.status,
  },
    h(AccountBar, {
      accounts: account.accounts,
      active: account.active,
      error: accountError,
      onPick: account.pick,
    }),
    h(ProfileBody, {
      list,
      picked,
      accountError,
      onPick: openProfile,
      onReload: () => { void loadList() },
    }))
}

/**
 * 正文那一块（与 AI Agent 页的 `ActionsSeat` 同一个做法）：页面用到的回调都是 `useCallback`
 * 的稳定函数，而渲染冒烟的桩从 `page.type` **只展开一层**——不把正文做成本文件产出的组件元素，
 * 冒烟就看不到左列与右边那段原文。冒烟拿到的 `onPick` / `onReload` 与页面上那颗按钮是同一个函数。
 */
export function ProfileBody({ list, picked, accountError, onPick, onReload }) {
  return h('div', { className: 'wl-profile-body' },
    h('div', { className: 'wl-pane wl-profile-list' },
      h('h3', { className: 'wl-foot-block-title' }, '已蒸馏的画像'),
      // 「正在读」要说出来（`loading`）。别写成 `loading && profiles.length === 0`：重读时清单里
      // 还留着上一份，那句话会被吞掉，看上去像一块卡住的空面板。
      list.status === 'loading'
        ? h('p', { className: 'wl-foot-block-caption' }, '正在读画像清单…')
        : null,
      list.status === 'error'
        ? h(FailureReport, {
          error: list.error,
          onRetry: onReload,
          retryLabel: '重新读',
          className: 'wl-profile-report',
          title: '读不到画像清单',
        })
        : null,
      list.status === 'ready'
        ? (list.profiles.length === 0
          ? h(ProfileEmpty, { accountError })
          : h('div', { className: 'wl-rows', role: 'list' }, list.profiles.map((row) => h(ProfileRow, {
            key: row.scope || row.rel,
            row,
            selected: picked.scope === row.scope,
            onSelect: onPick,
          }))))
        : null,
      list.status === 'ready' && list.profiles.length > 0
        ? h('p', { className: 'wl-foot-block-caption' }, `画像存在「${list.dir || '~/.lumii/wechat-distill/'}」，是白盒 Markdown，可以手动改。`)
        : null),
    h('div', { className: 'wl-pane wl-profile-view' },
      picked.status === 'ready'
        ? h(ProfileContent, { picked })
        : picked.status === 'error'
          ? h(FailureReport, { error: picked.error, retryLabel: '' })
          : h('div', { className: 'wl-empty' },
            h('p', { className: 'wl-empty-text' }, '左边点一份画像，这里显示它的原文'),
            h('p', { className: 'wl-empty-hint' }, '这一页只读：蒸馏、编辑、删除都在「PC微信」设置页的「画像蒸馏」里。'))))
}

/** 左列一行。 */
export function ProfileRow({ row, selected, onSelect }) {
  return h('div', {
    className: `wl-row wl-profile-row${selected ? ' wl-profile-row-on' : ''}`,
    role: 'listitem',
    'data-scope': row.scope,
    'data-selected': selected ? 'true' : undefined,
    'data-stale': row.stale ? 'true' : undefined,
    tabIndex: 0,
    title: row.scope,
    onClick: () => onSelect(row.scope),
    onKeyDown: (event) => {
      if (event?.key === 'Enter' || event?.key === ' ') onSelect(row.scope)
    },
  },
    h('span', { className: 'wl-conv-main' },
      h('span', { className: 'wl-conv-head' },
        h('span', { className: 'wl-conv-name' }, profileLabel(row)),
        row.stale ? h('span', { className: 'wl-profile-stale' }, '该更新了') : null),
      h('span', { className: 'wl-foot-block-caption' }, profileAge(row))))
}

/** 一份都没有：说清「去哪生成」，不在这里造第二个生成入口（终审 C7 的诚实范围）。 */
export function ProfileEmpty({ accountError }) {
  return h('div', { className: 'wl-empty' },
    h('p', { className: 'wl-empty-text' }, '还没有蒸馏出画像'),
    h('p', { className: 'wl-empty-hint' },
      '到「PC微信」设置页的「画像蒸馏」里选账号、勾好友，点「蒸馏选中」；生成之后回到这一页就能读到。'),
    // 账号清单读不到时说清是哪一步出了错——别让「还没有画像」看起来像「微信里没人」。
    accountError ? h('p', { className: 'wl-empty-hint' }, '另外：现在读不到本机微信账号，上面的账号行写了原因。') : null)
}

/** 右边：一份画像的原文。 */
export function ProfileContent({ picked }) {
  return h('section', { className: 'wl-foot-block wl-profile-content', 'data-scope': picked.scope },
    h('h3', { className: 'wl-foot-block-title' }, profileLabel({ scope: picked.scope })),
    h('p', { className: 'wl-foot-block-caption' }, picked.updated ? `${picked.updated} 更新` : '不知道什么时候更新的'),
    h('pre', { className: 'wl-profile-text' }, profileBody(picked.content) || '（这份画像是空的）'))
}

// ---------------------------------------------------------------------------
// 测试钩子（与 AI Agent 页 / 足迹页同一个做法：冒烟从产物里拿到组件本身）
// ---------------------------------------------------------------------------
export const PROFILE_TEST_HOOKS = Object.freeze({
  ProfileBody,
  ProfileRow,
  ProfileEmpty,
  ProfileContent,
  profilesOf,
  profileLabel,
  profileAge,
  profileBody,
})
Component.PROFILE_TEST_HOOKS = PROFILE_TEST_HOOKS
