// 通讯录页：**五类筛选条**（带全库条数）+ **字母索引** + **搜索** | 右边是**明细面板**。
//
// ## 结构
//
//   ContactsPage
//   ├── AccountBar        看的是哪个微信号（共用件）
//   ├── 筛选条            全部 / 好友 / 群聊 / 公众号 / 曾经的好友 / 黑名单，各带条数
//   ├── 搜索框            按 名字 / 备注 / 微信号 / wxid 过滤（大小写不敏感）
//   └── 两栏
//       ├── 左：按字母分组的人（A–Z，其余归 #；群的群名旁边是人数）
//       └── 右：ContactDetail
//           ├── 字段表（名字、备注、微信号、会话标识、分类、群成员、归类依据…）
//           ├── 回复策略：当前档位 + 四档 + 「不在名单里」
//           └── 「看聊天」/「看朋友圈」两个跳转
//
// ## 几条不能踩的线
//
// 1. **失败不能画成空结果**：`contacts.list` 的失败走 `FailureReport`（「微信没运行」或侧车
//    原文），只有真的 0 条才说「没有联系人」。读不到策略也是失败，不是「这个人没配过」。
// 2. **群人数未知时一个字都不显示**：侧车数不出来时给 `memberCount: 0` + `Known:false`，
//    真给 0 也当未知（微信群至少有一个群主）——这条在 `lib/live/contacts.js` 里定，
//    本页只按 `memberCountLabel` 的结果画。**绝不显示「0 人」**。
// 3. **档位只有一份数据**：明细面板的档位来自设置页那条 `policy` RPC（`src/live/policy.js`），
//    改档位走 `policy.save`（整份覆盖，`withPeerMode` 负责把别人原样带回去）。不在这里
//    另存一份「本地档位」——那会让两个页面各说各的。
// 4. **跳转不进全局事件**：`navigate.js` 的 `goTo('chat', { talker })` 在模块里留一次性目标，
//    聊天页挂载时取走；朋友圈页还没实现，同样留 `goTo('sns', { author })`，那一页挂载时
//    自己决定怎么用（没有目标时正常显示）。
// 5. **搜索与筛选是两条独立的线**：搜索在**当前筛选之内**过滤；清空搜索回到这个筛选的全量。
import { h, useCallback, useEffect, useState } from '../../react.js'
import * as api from '../../api.js'
import {
  CONTACT_TYPES,
  CONTACT_TYPE_LABELS,
  contactDisplayName,
  contactFields,
  contactsView,
  filterContacts,
  groupByLetter,
  memberCountLabel,
  normalizeCounts,
} from '../../../../lib/live/contacts.js'
import { AccountBar, useAccount } from '../../components/account-bar.js'
import { Avatar, ListRow } from '../../components/conversation-rows.js'
import { useResetOnAccount } from '../../components/conversation-list.js'
import { goTo, takeTarget } from '../../navigate.js'
import { EmptyState, FailureReport } from '../../report.js'
import { settle, useRefState } from '../../state.js'
import {
  MODE_OPTIONS,
  UNLISTED_LABEL,
  modeLabel,
  peerModeOf,
  readPolicy,
  savePolicy,
  withPeerMode,
} from '../../policy.js'

/** 筛选条的「全部」那一格（不是一个真实分类，所以不进 `CONTACT_TYPES`）。 */
const ALL = 'all'

/** 通讯录的数据状态：`{ status: 'idle'|'loading'|'ready'|'error', view, error }`。 */
const INITIAL_CONTACTS = { status: 'loading', view: null, error: null }

/**
 * 通讯录数据（`contacts.list`，一次全量）。换号或重试会重新读。
 *
 * 读回来后用 `contactsView` 归一：它把 `counts` 补成五键、把坏行剔掉、把五类分好；
 * 形状不对就抛（`data.js` 那边已经验过一次，这里再验是因为缓存也可能被手改坏）。
 */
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

/** 回复策略的数据状态：`{ status, rules, account, error }`。 */
const INITIAL_POLICY = { status: 'loading', rules: null, account: '', error: null }

/**
 * 一个账号的回复策略（设置页那条 `policy` RPC）。
 *
 * **失败照实说**：`status: 'error'` 时明细面板显示「读不到回复策略」，而不是把所有人
 * 显示成「没配过」——后者会让用户以为自己的配置丢了。
 *
 * **当前那一份存在 `ref` 里、每次渲染从它读**（`state` 只负责"该重渲染了"）：
 *   - 保存策略是"整份覆盖"，保住"最新那份"很重要——闭包里抓到旧的那份，下一次保存就会
 *     把别人的改动写回去；
 *   - 同时它也避开了渲染冒烟的状态桩在组件分层很深时槽位串掉的问题（`state.js` 文件头）。
 *     真 React 里两者的时序完全一样：写入 → `setState` → 重渲染 → 从 ref 读到新那份。
 */
function usePolicy(account) {
  const [rawState, setState] = useState()
  const state = settle(rawState, INITIAL_POLICY)
  const latest = useRefState(INITIAL_POLICY)
  const [reloadAt, setReloadAt] = useState(0)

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
  /** 保存成功后直接用返回值替换本地那一份（不重新读：刚写的这一份就是最新的）。 */
  const replace = useCallback((next) => {
    apply({ status: 'ready', rules: next.rules, account: next.account, error: null })
  }, [apply])
  // `state` 只是"该重渲染了"的信号；真正被读的是 `latest.current`（见上面的说明）。
  void state
  return { ...latest.current, reload, replace }
}

/** 一行联系人：头像 + 名字 + 备注/微信号，群的后面跟人数。 */
function ContactRow({ row, selected, onSelect }) {
  const name = contactDisplayName(row)
  const detail = row.remark && row.name !== row.remark ? row.remark : ''
  const members = memberCountLabel(row)
  return h(ListRow, {
    talker: row.talker,
    selected,
    title: name === '未命名' ? `${name}（${row.talker}）` : name,
    onSelect: () => onSelect(row),
    avatar: h(Avatar, { name: name === '未命名' ? row.talker : name, talker: row.talker }),
    body: h('span', { className: 'wl-conv-main' },
      h('span', { className: 'wl-conv-head' },
        h('span', { className: 'wl-conv-name' }, name),
        // 未知人数时这里是 `''`（`memberCountLabel` 定的），**不画**「0 人」。
        members ? h('span', { className: 'wl-contact-members' }, members) : null),
      detail ? h('span', { className: 'wl-conv-last' }, detail) : null),
  })
}

/** 筛选条：六个胶囊，各自带条数（好友 / 群聊 / 公众号 / 曾经的好友 / 黑名单 + 全部）。 */
function FilterChips({ active, counts, total, onPick }) {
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

/**
 * 明细面板：字段表 + 回复策略 + 两个跳转。选中的人可以是左列里点的，也可以是
 * 「看聊天」跳进来时带的（`talker` + 名字）。
 */
function ContactDetail({ contact, policy, onPolicySaved }) {
  const [saving, setSaving] = useState(false)
  const [rawSaveState, setSaveState] = useState()
  const saveState = settle(rawSaveState, { status: 'idle', error: null })
  const [notice, setNotice] = useState('')

  if (!contact) {
    return h('div', { className: 'wl-pane wl-contact-detail' },
      h(EmptyState, { text: '选一个联系人', hint: '左边点一个人，这里是他知道的全部，以及你怎么回他。' }))
  }

  const name = contactDisplayName(contact)
  const fields = contactFields(contact).filter((field) => field.value !== '')
  const currentMode = policy.status === 'ready' ? peerModeOf(policy.rules, contact.talker) : null

  const choose = async (mode) => {
    if (policy.status !== 'ready' || saving) return
    setSaving(true)
    setSaveState({ status: 'saving', error: null, mode })
    try {
      const next = await savePolicy(policy.account, withPeerMode(policy.rules, {
        talker: contact.talker,
        name: contact.name,
        mode,
      }))
      onPolicySaved(next)
      setSaveState({ status: 'idle', error: null })
      setNotice(`已改成「${mode === null ? UNLISTED_LABEL : modeLabel(mode)}」`)
    } catch (err) {
      // 失败不许悄悄吞掉：档位没改成功，用户必须知道（否则他会以为已经生效了）。
      setSaveState({ status: 'error', error: err, mode })
      setNotice('')
    } finally {
      setSaving(false)
    }
  }

  return h('div', { className: 'wl-pane wl-contact-detail' },
    h('div', { className: 'wl-stream-title' }, name),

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
          className: 'wl-report-inline',
        })
        : h('p', { className: 'wl-contact-current' },
          '当前：',
          h('strong', { className: 'wl-contact-current-value', 'data-policy': currentMode ?? 'unlisted' },
            policy.status === 'ready' ? modeLabel(currentMode) : '读取中…')),
      h('div', { className: 'wl-contact-modes', role: 'group', 'aria-label': '改成哪一档' },
        MODE_OPTIONS.map((option) => h('button', {
          key: option.value,
          type: 'button',
          className: 'wl-chip',
          'data-mode': option.value,
          'aria-pressed': currentMode === option.value ? 'true' : 'false',
          disabled: saving || policy.status !== 'ready',
          onClick: () => void choose(option.value),
        }, option.label)),
        // 「不在名单里」= 把这个人从名单删掉。它是一档**处置**，不是一档策略。
        h('button', {
          type: 'button',
          className: 'wl-chip',
          'data-mode': 'unlisted',
          'aria-pressed': currentMode === null && policy.status === 'ready' ? 'true' : 'false',
          disabled: saving || policy.status !== 'ready',
          title: '把这个人从名单里去掉（名单外的人只会被「只提醒」或「不处理」）',
          onClick: () => void choose(null),
        }, '不在名单里')),
      saveState.status === 'error'
        ? h(FailureReport, {
          error: saveState.error,
          // 重试的是**刚才那一档**（不是当前档位：用户点的还没成功）。
          onRetry: () => void choose(saveState.mode ?? currentMode),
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
        onClick: () => {
          const moved = goTo('chat', { talker: contact.talker, name: contact.name })
          if (!moved) setNotice('主面板还没准备好，切不过去；稍等一下再点。')
        },
      }, '看聊天'),
      h('button', {
        type: 'button',
        className: 'wl-button',
        'data-action': 'open-sns',
        title: '朋友圈页还没做好：现在只会切过去，并把这个人带过去',
        onClick: () => {
          const moved = goTo('sns', { author: contact.talker, name: contact.name })
          if (!moved) setNotice('主面板还没准备好，切不过去；稍等一下再点。')
        },
      }, '看朋友圈')))
}

export function Component() {
  const account = useAccount()
  /**
   * 选中的人。初值是**从别的页跳进来时指定的那个**（目前没有别的页往通讯录跳，留好形状：
   * `takeTarget('contacts')` 只取一次，之后的重渲染不会再被拽回来）。
   */
  const [selected, setSelected] = useState(() => takeTarget('contacts'))
  useResetOnAccount(account.active, selected, () => setSelected(null))

  const contacts = useContacts(account.active)
  const policy = usePolicy(account.active)
  const [filter, setFilter] = useState(ALL)
  const [query, setQuery] = useState('')

  const view = contacts.view
  // 筛选条要五类都在、且是**全库**条数；`view` 没到时用空表占位（计数显示 0 而不是「—」，
  // 因为筛选条本身就是「还没读」的状态——列表那边会说「正在读取通讯录…」）。
  const { counts } = normalizeCounts(view?.counts ?? null)
  const all = view?.contacts ?? []
  const inFilter = filter === ALL ? all : all.filter((row) => row.type === filter)
  const rows = filterContacts(inFilter, query)
  const groups = groupByLetter(rows)
  // 选中的那个人可能已经不在这一批里（换号、重试后数据变了）：名字照样显示，
  // 因为 `selected` 自带 `name`；要不要继续显示由用户决定（点别的人就换了）。
  const current = selected && typeof selected === 'object' && selected.talker ? selected : null

  const body = () => {
    if (!account.active) {
      return h(EmptyState, { text: '还没有可以看的微信账号', hint: '先打开微信并登录。' })
    }
    if (contacts.status === 'error') {
      return h(FailureReport, { error: contacts.error, onRetry: contacts.reload })
    }
    if (contacts.status !== 'ready') {
      return h(EmptyState, { text: '正在读取通讯录…' })
    }
    if (all.length === 0) {
      return h(EmptyState, { text: '没有联系人', hint: '这个账号的通讯录里一个人都没有。' })
    }
    if (rows.length === 0) {
      // 失败不会走到这里（上面已经拦下了）；这里是「真没有匹配」。
      return h(EmptyState, {
        text: query.trim() ? `没有匹配「${query.trim()}」的联系人` : `这个分类下没有联系人`,
        hint: query.trim() ? '换个名字、备注或微信号再试；也可以先切回「全部」。' : '换一个分类看看。',
      })
    }
    return h('div', { className: 'wl-contact-groups' },
      groups.map((group) => h('section', { className: 'wl-contact-group', key: group.letter },
        h('h3', { className: 'wl-contact-letter', 'data-letter': group.letter }, group.letter),
        h('div', { className: 'wl-rows', role: 'listbox', 'aria-label': `${group.letter} 开头的联系人` },
          group.rows.map((row) => h(ContactRow, {
            key: row.talker,
            row,
            selected: row.talker === current?.talker,
            onSelect: setSelected,
          }))))))
  }

  return h('div', { className: 'wl-contacts' },
    // 账号那一侧**只负责换号**：清掉选中的人由 `useResetOnAccount` 在渲染期做。
    h(AccountBar, {
      accounts: account.accounts,
      active: account.active,
      error: account.status === 'error' ? (account.error?.message ?? String(account.error)) : null,
      onPick: account.pick,
    }),
    h(FilterChips, {
      active: filter,
      counts,
      total: all.length,
      onPick: (key) => setFilter(key),
    }),
    h('label', { className: 'wl-contact-search' },
      h('input', {
        className: 'wl-search-input',
        type: 'search',
        'aria-label': '搜索联系人',
        placeholder: '搜名字、备注、微信号或 wxid…',
        value: query,
        onChange: (event) => setQuery(event.target.value),
      })),
    h('div', { className: 'wl-contacts-body' },
      h('div', { className: 'wl-pane wl-contact-list' },
        // 这一行说明「看的是全库多少、手上几行」——侧车分页时两者不相等，别让人误会。
        view && view.hasMore
          ? h('p', { className: 'wl-contact-note' }, `这个号有 ${view.total} 个联系人，这里先列出 ${view.contacts.length} 个。`)
          : null,
        body()),
      h(ContactDetail, {
        contact: current,
        policy,
        onPolicySaved: (next) => policy.replace(next),
      })))
}
