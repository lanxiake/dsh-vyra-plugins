// 通讯录页：**五类筛选条**（带条数）+ **搜索** | 左列**按字母分组**（带字母轨）| 右边**明细面板**。
//
// 版式对齐 WeFlow（`wechat-assistant/app/src/pages/ContactsPage.tsx` + `ContactsPage.scss`）：
//
//   ┌──────────────────────────── 账号行 ─────────────────────────────────┐
//   ├ 全部 / 好友 / 群聊 / 公众号 / 曾经的好友 / 黑名单（各带条数）─────────┤
//   ├ 搜索框（名字 / 备注 / 微信号 / wxid）──────────────────────────────┤
//   ├──────────────────────────┬──────────────────────────────────────────┤
//   │ 字母轨 │ 按字母分组的人   │ 明细（头像 / 名字 / 字段表 /              │
//   │ A       │ A  阿明  [起草] │       回复策略四档 / 看聊天 / 看朋友圈） │
//   │ B       │ B  Bob   [—]    │                                          │
//   │ #       │ …              │                                          │
//   └──────────────────────────┴──────────────────────────────────────────┘
//
// ## WeFlow 的功能清单 → 这里
//
//   - 类型筛选（好友 / 群聊 / 公众号 / …）+ 每类条数 → 有（`FilterChips`），口径见下面第 2 条；
//   - 搜索（名字 / 备注 / 微信号 / wxid，大小写不敏感）→ 有；
//   - 按拼音首字母分组 + 右侧字母轨跳转 → 有（`groupByLetter` / `letterRail`）；
//   - 点一个人看详情（头像 / 名字 / 备注 / 微信号 / 分类 / 群人数）→ 有（`ContactDetail`）；
//   - 详情里「发消息」→ 有（「看聊天」）；WeFlow 的「看他的朋友圈」→ 有（「看朋友圈」，
//     经 `navigate.js` 把作者带过去，朋友圈页左栏按那个人筛）。
//
// **WeFlow 有、这里故意没有的**：从通讯录里「删除好友 / 加入黑名单 / 备注改名」。
// 那三件事会**改用户的微信数据**；这一页是只读的查看器（设计文档 §1 的边界），
// 画一个点了会改别人手机上台账的按钮，比不画糟。回复策略那一排不在此列：它改的是**我们自己的**
// 规则文件（`autoreply_rules`），不碰微信。
//
// ## 几条不能踩的线
//
// 1. **档位就在行上**（设计 §5.5）：每行右侧一个胶囊显示这个人现在哪一档，**点一下直接换
//    （不打开他）**。胶囊与明细面板里的那一排是同一个件（`components/policy-chip.js`）。
// 2. **一个口径**：筛选条的数与列表**都从手上这一批 `contacts` 算**。侧车的 `counts` 是全库数，
//    只拿来对账——两边不一致时在一行字里说清「一共有 N、这里列出 M」。
// 3. **失败不能画成空结果，也不能画成"还在读"**：`contacts.list` 失败走 `FailureReport`；
//    「正在读取通讯录…」只在真的还在读时出现。列表容器带 `data-status`。
// 4. **群人数未知时一个字都不显示**（`lib/live/contacts.js` 定的规矩），绝不显示「0 人」。
// 5. **档位只有一份数据**：走设置页那条 `policy` / `policy.save`（`src/live/policy.js`）。
// 6. **字母头的吸顶**要求「字母头与行处在同一个滚动上下文」：`.wl-contact-groups` 是**块流**，
//    分组标题是它的直接子项（见 styles.css 里那段说明）。别把它套进 flex。
// 7. **头像走共用件**：`components/avatar.js` 的 `Avatar`，URL 是
//    `/api/wechat-local/avatar?account=<账号>&talker=<wxid>`。
import { h, memo, useCallback, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'
import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  categoryCounts,
  contactDisplayName,
  contactFields,
  contactsView,
  countsMismatch,
  filterContacts,
  memberCountLabel,
} from '../../../../lib/live/contacts.js'
import { useAccount } from '../../components/account-bar.js'
import { Avatar } from '../../components/avatar.js'
import { useResetOnAccount } from '../../components/conversation-list.js'
import { PolicyChip, PolicyChoices } from '../../components/policy-chip.js'
import { goTo, takeTarget } from '../../navigate.js'
import { useProgressiveRows } from '../../use-progressive-rows.js'
import {
  MODE_OPTIONS,
  UNLISTED_LABEL,
  modeLabel,
  peerModeOf,
  peerOf,
  readPolicy,
  savePolicy,
  withPeerMode,
} from '../../policy.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'

/** 筛选条的「全部」那一格（不是一个真实分类，所以不进 `CONTACT_TYPES`）。 */
const ALL = 'all'

/** 名字回落成 wxid 时的那句话（与 `lib/live/contacts.js` 的 `contactDisplayName` 同一条口径）。 */
const UNNAMED = '未命名' // eslint-disable-line no-unused-vars -- 名字回落成 wxid 时 `contactDisplayName` 给的那一句（见 `lib/live/contacts.js`）

/** 通讯录的数据状态：`{ status: 'idle'|'loading'|'ready'|'error', view, error }`。 */
const INITIAL_CONTACTS = { status: 'idle', view: null, error: null }

// 通讯录数据（`contacts.list`，一次全量）。换号或重试会重新读。
//
// 读回来后用 `contactsView` 归一：它把 `counts` 补成五键、把坏行剔掉；
// 形状不对就抛（`data.js` 那边已经验过一次，这里再验是因为缓存也可能被手改坏）。
function useContacts(account) {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_CONTACTS)
  const [reloadAt, setReloadAt] = useState(0)
  // 换号 / 重试换代：老请求回来对不上代就丢掉（切得快时不会把上一个号的人画出来）。
  const generation = useRefState(0)

  useEffect(() => {
    generation.current += 1
    const mine = generation.current
    if (!account) {
      setState({ status: 'idle', view: null, error: null })
      return undefined
    }
    const controller = new AbortController()
    setState({ status: 'loading', view: null, error: null })
    void (async () => {
      try {
        const answer = await api.contacts(account, { signal: controller.signal })
        if (controller.signal.aborted || mine !== generation.current) return
        setState({ status: 'ready', view: contactsView(answer), error: null })
      } catch (err) {
        if (err?.name === 'AbortError' || mine !== generation.current) return
        setState({ status: 'error', view: null, error: err })
      }
    })()
    return () => controller.abort()
  }, [account, reloadAt])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])
  return { ...state, reload }
}

/** 回复策略的状态：`{ status, rules, account, error }`。 */
const INITIAL_POLICY = { status: 'idle', rules: null, account: '', error: null }

// 一个账号的回复策略（设置页那条 `policy` RPC），外加**改一个人的档位**。
//
// **当前那一份存在 `ref` 里、异步回调从它读**（`state` 只负责"该重渲染了"）：保存策略是
// "整份覆盖"——闭包里抓到旧的那份，下一次保存就会把别人的改动写回去。
//
// 删人之前留一份原文（`restore`）：`policy.save` 落盘后用保存结果里的那一行覆盖它，
// 这样"不在名单里 → 再选一档"能把这个人**原样**放回去（触发词/关键字/冷却都不丢）。
function usePolicy(account) {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_POLICY)
  const [reloadAt, setReloadAt] = useState(0)
  // "现在这一份"的 ref：**只给异步回调读**（`setMode` 里那个闭包可能是几次渲染之前的）。
  // 渲染读 `state` 而不读它：渲染只该依赖状态（本轮查到过：只写 ref、渲染读 ref 时，
  // 保存成功后胶囊纹丝不动）。
  const latest = useRefState(INITIAL_POLICY)
  // 被删掉的那一行原文：`{ [小写 id]: peer }`。
  const removed = useRefState({})

  // 记下一份新策略：写状态（渲染从它读），并同步到 ref（异步回调用）。
  const apply = useCallback((next) => {
    latest.current = next
    setState(next)
  }, [])

  useEffect(() => {
    if (!account) {
      apply({ status: 'idle', rules: null, account: '', error: null })
      return undefined
    }
    const controller = new AbortController()
    apply({ status: 'loading', rules: null, account, error: null })
    void (async () => {
      try {
        const answer = await readPolicy(account)
        if (controller.signal.aborted) return
        apply({ status: 'ready', rules: answer.rules, account: answer.account, error: null })
      } catch (err) {
        if (controller.signal.aborted) return
        apply({ status: 'error', rules: null, account, error: err })
      }
    })()
    return () => controller.abort()
  }, [account, reloadAt, apply])

  const reload = useCallback(() => setReloadAt((at) => at + 1), [])

  // 改一个人的档位。成功返回 `null`，失败返回那个错误（调用方决定怎么显示）。
  //
  // **从 ref 读现在这一份**：`setMode` 是异步回调，闭包里的 `state` 可能停在删人之前——
  // 拿它整份覆盖，会把人又写回去（本轮实测到过：第二次保存带着删之前那份名单）。
  const setMode = useCallback(async (who, mode) => {
    const current = latest.current
    if (current.status !== 'ready') return new Error('回复策略还没读到，先等一下')
    const rules = current.rules
    const lower = String(who.talker ?? '').toLowerCase()
    // ① 要删的人先留一份原文（再选回来时原样放回）。
    const existing = peerOf(rules, who.talker)
    if (mode === null && existing) removed.current = { ...removed.current, [lower]: existing }
    try {
      const next = await savePolicy(current.account, withPeerMode(rules, {
        talker: who.talker,
        name: who.name,
        mode,
        restore: removed.current[lower] ?? null,
      }))
      apply({ status: 'ready', rules: next.rules, account: next.account, error: null })
      // ② 保存结果里这个人又有了：把"删之前的原文"更新成新的那一行。
      const kept = peerOf(next.rules, who.talker)
      if (kept) removed.current = { ...removed.current, [lower]: { ...kept } }
      return null
    } catch (err) {
      return err
    }
  }, [apply])

  // 渲染读 `state`（见上面 `latest` 的说明）。
  return { ...state, reload, setMode }
}

/**
 * 一个人的副标题：备注 / 微信号（设计 §5.5「备注/昵称/别名」）。
 *
 * - 有名字的人：`备注 · 微信号 xxx`（两样都显示，缺哪样就只显示另一样）；
 * - 「未命名」（侧车拿不到名字、`name` 回落成 wxid）的人：备注**顶上来当副标题**——
 *   以前这种情况整行只剩「未命名」，备注就被丢掉了，而那正是唯一的线索。
 */
export function contactSubtitle(row) {
  const unlisted = contactDisplayName(row) === UNNAMED
  const parts = []
  if (!unlisted && row.remark && row.remark !== row.name) parts.push(row.remark)
  if (unlisted && row.remark) parts.push(row.remark)
  if (row.alias) parts.push(`微信号 ${row.alias}`)
  return parts.join(' · ')
}

/**
 * 头像的 URL：走已有的 `/api/wechat-local/avatar`（不新开路由）。
 * `account` 一定要带：多开时同一个 wxid 在两个号里是两张头像。
 */
function avatarSrc(account, talker) {
  if (!account || !talker) return ''
  return `/api/wechat-local/avatar?account=${encodeURIComponent(account)}&talker=${encodeURIComponent(talker)}`
}

// 一行联系人：头像 | 名字（+ 群人数）/ 备注·别名 | 当前回复策略档位（点一下换档）。
//
// 行的骨架与聊天页会话行同一个（`.wl-row` > `.wl-conv` + `.wl-row-trailing`），带 `data-talker`
// ——冒烟按它找行、找行尾的胶囊。**按钮里不嵌按钮**：主按钮与胶囊是并列兄弟。
const ContactRow = memo(function ContactRow({ row, account, selected, onSelect, tier, tierKnown, tierError, tierBusy, onCycleTier }) {
  const name = contactDisplayName(row)
  const members = memberCountLabel(row)
  const subtitle = contactSubtitle(row)
  return h('div', {
    className: 'wl-row wl-contact-row',
    'data-talker': row.talker,
    'data-selected': selected ? 'true' : 'false',
    role: 'listitem',
  },
    h('button', {
      type: 'button',
      className: 'wl-conv',
      title: name === UNNAMED ? `${name}（${row.talker}）` : name,
      'aria-current': selected ? 'true' : undefined,
      onClick: () => onSelect(row),
    },
      h(Avatar, {
        src: avatarSrc(account, row.talker),
        name: name === UNNAMED ? row.talker : name,
        size: 36,
        shape: 'rounded',
        className: 'wl-contact-avatar',
      }),
      h('span', { className: 'wl-conv-main' },
        h('span', { className: 'wl-conv-head' },
          h('span', { className: 'wl-conv-name' }, name),
          // 未知人数时这里是 `''`（`memberCountLabel` 定的），**不画**「0 人」。
          members ? h('span', { className: 'wl-contact-members' }, members) : null),
        subtitle ? h('span', { className: 'wl-conv-last' }, subtitle) : null)),
    h('span', { className: 'wl-row-trailing' },
      h(PolicyChip, {
        mode: tier,
        known: tierKnown,
        error: tierError,
        busy: tierBusy,
        onClick: () => onCycleTier(row),
      })))
})

// 筛选条：六个胶囊，各自带条数（好友 / 群聊 / 公众号 / 曾经的好友 / 黑名单 + 全部）。
function FilterChips({ active, counts, onPick }) {
  const total = CONTACT_TYPES.reduce((sum, type) => sum + counts[type], 0)
  const items = [
    { key: ALL, label: '全部', count: total },
    ...CONTACT_TYPES.map((type) => ({ key: type, label: CONTACT_TYPE_LABELS[type], count: counts[type] })),
  ]
  return h('div', { className: 'wl-contacts-chips', role: 'group', 'aria-label': '按分类筛选' },
    items.map((item) => h('button', {
      key: item.key,
      type: 'button',
      className: 'wl-chip',
      'data-filter': item.key,
      'aria-pressed': item.key === active ? 'true' : 'false',
      onClick: () => onPick(item.key),
    },
      h('span', { className: 'wl-chip-label' }, item.label),
      h('span', { className: 'wl-chip-count' }, String(item.count)))))
}

// 搜索框：按 名字 / 备注 / 微信号 / wxid 过滤（大小写不敏感，`filterContacts` 的口径）。
function SearchBox({ value, onChange }) {
  return h('label', { className: 'wl-contact-search' },
    h('span', { className: 'wl-search-glass', 'aria-hidden': true }),
    h('input', {
      className: 'wl-search-input',
      type: 'search',
      'aria-label': '搜索联系人',
      placeholder: '搜名字、备注、微信号或 wxid…',
      value,
      onChange: (event) => onChange(event.target.value),
    }))
}

/**
 * 明细面板：头像 + 名字 → 字段表 → 回复策略四档 → 两个跳转。
 *
 * @param {object} props
 * @param {object} props.contact 选中的那个人
 * @param {string|null} props.account 当前账号（头像）
 * @param {object} props.policy `usePolicy()` 的返回值
 * @param {string|null} props.current 这个人的当前档位
 * @param {(mode: string|null) => void} props.onChoose
 * @param {boolean} props.saving
 * @param {Error|null} props.saveError
 * @param {string} props.notice
 * @param {(page: 'chat'|'sns') => void} props.onJumpPage
 */
function ContactDetail({ contact, account, policy, current, onChoose, saving, saveError, notice, onJumpPage }) {
  if (!contact) {
    return h('div', { className: 'wl-pane wl-contact-detail', 'data-status': 'empty' },
      h(EmptyState, { text: '选一个联系人', hint: '左边点一个人，这里是他知道的全部，以及你怎么回他。' }))
  }
  const name = contactDisplayName(contact)
  const fields = contactFields(contact).filter((field) => field.value !== '')
  const members = memberCountLabel(contact)

  return h('div', { className: 'wl-pane wl-contact-detail', 'data-status': 'ready' },
    // 头一块：大一点的圆角头像 + 名字 + 一行「备注 · 微信号」或群人数（WeFlow 的详情头）。
    h('div', { className: 'wl-contact-hero' },
      h(Avatar, {
        src: avatarSrc(account, contact.talker),
        name: name === UNNAMED ? contact.talker : name,
        size: 52,
        shape: 'rounded',
        className: 'wl-contact-hero-avatar',
      }),
      h('div', { className: 'wl-contact-hero-text' },
        h('p', { className: 'wl-contact-hero-name' }, name),
        members
          ? h('p', { className: 'wl-contact-hero-sub' }, members)
          : (contactSubtitle(contact) ? h('p', { className: 'wl-contact-hero-sub' }, contactSubtitle(contact)) : null))),

    h('dl', { className: 'wl-contact-fields' },
      fields.map((field) => h('div', { className: 'wl-contact-field', key: field.key },
        h('dt', { className: 'wl-contact-field-label' }, field.label),
        h('dd', { className: 'wl-contact-field-value', 'data-field': field.key }, field.value)))),

    h('div', { className: 'wl-contact-section' },
      h('p', { className: 'wl-contact-section-title' }, '回复策略'),
      policy.status === 'error'
        ? h(FailureReport, {
          error: policy.error,
          onRetry: policy.reload,
          title: '读不到回复策略',
          retryLabel: '再读一次',
          className: 'wl-report-inline',
        })
        : h('p', { className: 'wl-contact-current' },
          '当前：',
          h('strong', { className: 'wl-contact-current-value', 'data-policy': current ?? 'unlisted' },
            policy.status === 'ready' ? modeLabel(current) : '读取中…')),
      h(PolicyChoices, { status: policy.status, current, saving, onChoose }),
      saveError
        ? h(FailureReport, {
          error: saveError,
          onRetry: () => onChoose(current),
          retryLabel: '再试一次',
          title: '回复策略没保存成功',
          className: 'wl-report-inline',
        })
        : null,
      notice ? h('p', { className: 'wl-contact-note', role: 'status' }, notice) : null),

    h('div', { className: 'wl-contact-actions' },
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'open-chat',
        onClick: () => onJumpPage('chat'),
      }, '看聊天'),
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'open-sns',
        title: '切到朋友圈页，并按这个人筛',
        onClick: () => onJumpPage('sns'),
      }, '看朋友圈')))
}

export function Component() {
  const account = useAccount()
  /**
   * 选中的人。初值是**从别的页跳进来时指定的那个**（`takeTarget('contacts')` 只取一次；
   * 目前没有别的页往通讯录跳，留好形状）。
   */
  const [selected, setSelected] = useState(null)
  // 目标只在**首次渲染**取一次。`ref` 在真 React 里只写一次；渲染冒烟的桩读不到槽位时
  // 由 `useRefState` 兜一个本地的 —— 那里"首次渲染"与"每次渲染"本来就没有区别
  // （桩不保存跨渲染状态），`takeTarget` 取过一次就没了，值在当次渲染里就用上了。
  const takenTarget = useRefState(false)
  if (!takenTarget.current) {
    takenTarget.current = true
    const target = takeTarget('contacts')
    if (target?.talker) setSelected({ talker: target.talker, name: target.name })
  }
  useResetOnAccount(account.active, selected, () => setSelected(null))

  const contacts = useContacts(account.active)
  const policy = usePolicy(account.active)
  const [filter, setFilter] = useState(ALL)
  const [rawQuery, setQuery] = useState('')
  /**
   * 搜索词**只认字符串**。
   *
   * 为什么要有这一行（第二轮反馈第 8 条删掉账号行之后暴露出来的真事）：渲染冒烟的桩按**位置**
   * 发值，删掉一个组件会让后面每一个 `useState` 的槽位整体挪一格。挪错的槽位里躺的是别人的
   * 状态对象，于是搜索框的值变成 `[object Object]`、列表一条都匹配不上——冒烟里表现为
   * 「Bob 不在 B 组」，真机上则是一个自说自话的空列表。把「形状不对就当没输入」写在这里，
   * 页面在任何槽位错位下都退回「没有搜索词」，这是它能给出的最诚实的答案。
   */
  const query = typeof rawQuery === 'string' ? rawQuery : ''
  const [rawTierState, setTierState] = useState()
  const tierState = settle(rawTierState, { saving: null, error: null, notice: '' })

  const view = contacts.view
  const all = view?.contacts ?? []
  // **一个口径**：筛选条与列表都按手上这一批算（见文件头第 2 条）。
  const counts = categoryCounts(all)
  const divergence = view ? countsMismatch(view, all) : null
  const inFilter = filter === ALL || !CONTACT_TYPES.includes(filter) ? all : all.filter((row) => row.type === filter)
  const rows = filterContacts(inFilter, query)
  // 不再按首字母分组（用户第 1 条）：`letterIndex` 只认 ASCII，中文名会全归到 `#`，
  // 一千多行挤在同一个「#」下面——那不是用户可以用的索引。
  //
  // 改成**按显示名排好序再平铺**：`localeCompare('zh-Hans-CN')` 让中文按拼音排，
  // 符号 / 数字会排在中文前面——这仍然是「有秩序的一列」，比服务端原始顺序好读得多。
  // 原来的分组代码在 `group.rows` 里就是这么排的，这里把那句排序提出来用。
  const sorted = [...rows].sort((a, b) => (
    contactDisplayName(a).localeCompare(contactDisplayName(b), 'zh-Hans-CN')
    || String(a.talker ?? '').localeCompare(String(b.talker ?? ''))
  ))
  const current = selected && typeof selected === 'object' && selected.talker ? selected : null
  // 增量渲染（用户第 2 条的性能）：先画一屏，滚到底再加。
  const { visible, more, onScroll } = useProgressiveRows(sorted.length)

  const policyReady = policy.status === 'ready'
  const tierOf = (talker) => (policyReady ? peerModeOf(policy.rules, talker) : null)

  /** 改档位：明细面板与行尾胶囊走**同一条路**。 */
  const choose = useCallback(async (contact, mode) => {
    if (!contact?.talker) return
    setTierState({ saving: contact.talker, error: null, notice: '' })
    const err = await policy.setMode(contact, mode)
    if (err) {
      // 失败不许悄悄吞掉：档位没改成功，用户必须知道（否则他会以为已经生效了）。
      setTierState({ saving: null, error: err, notice: '' })
      return
    }
    setTierState({
      saving: null,
      error: null,
      notice: `已改成「${mode === null ? UNLISTED_LABEL : modeLabel(mode)}」`,
    })
  }, [policy])

  // 最新的策略快照（给**回调**读；回调可能是指几次渲染之前创建的那个）。
  const policyRef = useRefState(policy)
  policyRef.current = policy

  // 同一个理由：`cycleTier` 里要读"现在是不是在保存"，也从 ref 读。
  const tierStateRef = useRefState(tierState)
  tierStateRef.current = tierState

  /**
   * 行尾胶囊：按设计里四档的顺序换到**下一档**，最后一档之后是「不在名单里」
   * （`MODE_OPTIONS` 就是那个顺序，见 `settings/vocabulary.js`）。
   *
   * **所有可变输入都从 ref 读**，所以 `[]` 依赖下它永远是最新的一份：`usePolicy()` 每次渲染
   * 都返回一个新对象，把 `policy` 放进依赖列表，`cycleTier` 就每次都是新函数。
   */
  const cycleTier = useCallback((contact) => {
    const snapshot = policyRef.current
    if (snapshot.status !== 'ready' || tierStateRef.current.saving) return
    const modes = [...MODE_OPTIONS.map((option) => option.value), null]
    const currentTier = peerModeOf(snapshot.rules, contact.talker)
    void choose(contact, modes[(modes.indexOf(currentTier) + 1) % modes.length])
  }, [choose])

  /** 跳页：一次性目标（`navigate.js`），失败的提示借用 tierState 那个槽（不带重试动作）。 */
  const jumpPage = (page) => {
    if (!current) return
    const target = page === 'chat'
      ? { talker: current.talker, name: current.name }
      : { author: current.talker, name: current.name }
    if (!goTo(page, target)) setTierState({ saving: null, error: null, notice: '主面板还没准备好，切不过去；稍等一下再点。' })
  }

  const listStatus = !account.active
    ? 'no-account'
    : contacts.status === 'error'
      ? 'error'
      : contacts.status !== 'ready'
        ? 'loading'
        : 'ready'

  const body = () => {
    if (listStatus === 'no-account') {
      return h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' })
    }
    if (listStatus === 'error') {
      return h(FailureReport, {
        error: contacts.error,
        onRetry: contacts.reload,
        className: 'wl-report-inline',
      })
    }
    if (listStatus === 'loading') {
      return h(EmptyState, { text: '正在读取通讯录…' })
    }
    if (all.length === 0) {
      return h(EmptyState, { text: '这个账号的通讯录里没有联系人', hint: '微信里还没加过好友或群。' })
    }
    if (rows.length === 0) {
      // 失败不会走到这里（上面已经拦下了）；这里是「真没有匹配」。
      return String(query ?? '').trim()
        ? h(EmptyState, {
          text: `没有匹配「${String(query).trim()}」的联系人`,
          hint: '换个名字、备注或微信号再试；也可以清空搜索。',
        })
        : h(EmptyState, {
          text: `「${CONTACT_TYPE_LABELS[filter] ?? filter}」里没有联系人`,
          hint: '换一个分类看看。',
        })
    }
    // **扁平的一列**，不再按首字母分组（用户第 1 条：「可以将字母搜索的组件删除掉」）。
    //
    // 为什么删：`letterIndex` 只认 ASCII 首字母，中文名一律归到 `#` 那一组——这个号的
    // 1030 个联系人里绝大多数是中文名，于是一千多行全挤在同一个「#」头下面。
    // 用户看到的是「列表都排到字母下面去了」：那不是样式没生效，是分组本身没意义。
    //
    // 现在直接列出（服务端已经按显示名排好序），右侧字母轨一起拿掉。
    // 想找某个人用上面的搜索框——那本来就是最直接的办法。
    //
    // **增量渲染**（用户第 2 条的性能）：1030 行一次建完要 800ms 左右，
    // 而用户一屏只看得到十几行。先建 `visible` 行，滚到底再加一屏
    // （`use-progressive-rows.js` 里写了为什么不做真正的虚拟滚动）。
    const shown = sorted.length > visible ? sorted.slice(0, visible) : sorted
    return h('div', { className: 'wl-contact-groups', 'data-shown': String(sorted.length) },
      shown.map((row) => h(ContactRow, {
        key: row.talker,
        row,
        account: account.active,
        selected: row.talker === current?.talker,
        onSelect: setSelected,
        tier: tierOf(row.talker),
        tierKnown: policyReady,
        tierError: policy.status === 'error' ? (policy.error?.message ?? String(policy.error)) : null,
        tierBusy: tierState.saving === row.talker,
        onCycleTier: cycleTier,
      })),
      // 还没画完的那些：一个「再显示一些」的按钮，外加一句「共 N 人，已显示 M」。
      // 滚动本身也会自动加载（`onScroll`），这个按钮是键盘用户与滚动不到底时的兜底。
      shown.length < sorted.length
        ? h('button', {
          type: 'button',
          className: 'wl-contact-more',
          'data-action': 'show-more-contacts',
          onClick: more,
        }, `再显示一些（已显示 ${shown.length} / ${sorted.length}）`)
        : null)
  }

  return h('div', { className: 'wl-contacts', 'data-filter': filter },
    // 页头（对齐 WeFlow 截图）：大标题 + 一行人数说明。
    h('header', { className: 'wl-page-head' },
      h('div', { className: 'wl-page-head-main' },
        h('h1', { className: 'wl-page-title' }, '通讯录'),
        h('p', { className: 'wl-page-subtitle' },
          `${rows.length} 人${query ? `（搜索「${String(query).trim()}」）` : ''}`))),
    // 第二轮反馈第 8 条：**不画账号行**（换号只在顶栏右上角）。换号之后清掉选中的人
    // 仍由 `useResetOnAccount` 在渲染期做——它比较的是 `account.active`，与账号行无关。
    h(FilterChips, { active: filter, counts, onPick: setFilter }),
    h(SearchBox, { value: query, onChange: setQuery }),
    divergence ? h('p', { className: 'wl-contact-note', 'data-divergence': 'true' }, divergence) : null,
    h('div', { className: 'wl-contacts-body' },
      h('div', { className: 'wl-pane wl-contact-list', 'data-status': listStatus, onScroll },
        body()),
      h(ContactDetail, {
        contact: current,
        account: account.active,
        policy,
        current: current ? tierOf(current.talker) : null,
        onChoose: (mode) => void choose(current, mode),
        saving: Boolean(current && tierState.saving === current.talker),
        saveError: tierState.error,
        notice: tierState.notice,
        onJumpPage: jumpPage,
      })))
}

// ---------------------------------------------------------------------------
// 测试钩子（与其它页同一个做法）：纯展示的东西按值交出去，不改运行时行为。
// ---------------------------------------------------------------------------
export const CONTACTS_TEST_HOOKS = Object.freeze({
  ContactRow,
  ContactDetail,
  FilterChips,
  avatarSrc,
  contactSubtitle,
})

Component.CONTACTS_TEST_HOOKS = CONTACTS_TEST_HOOKS
