// 回复策略：卡片 + 按人的策略对话框（迁移自 client.js，逻辑未改）。
import React from 'react'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { call } from './rpc.js'
import {
  DEFAULT_MODE_OPTIONS,
  GROUP_ONLY_TRIGGERS,
  KEYWORD_TRIGGERS,
  MODE_LABELS,
  MODE_OPTIONS,
  PRIVATE_TRIGGER_OPTIONS,
  SKIP_LABELS,
  TRIGGER_OPTIONS,
  VISIBLE_LIMIT,
  emptyDraft,
  findDraftKey,
  isGroupId,
  nameOf,
  toDraftRows,
  toPeers,
  withTrustedRows,
} from './vocabulary.js'
import { Avatar, Button, Checkbox, Modal, S, Select, StatusPill, TextInput, WechatMark } from './ui.js'

const h = React.createElement

// ---------------------------------------------------------------------------
// Reply-policy dialog — the Lumii pcwechat PolicyModal, adapted to the sidecar's
// per-account rules store. One tab per WeChat account, one row per peer.
// ---------------------------------------------------------------------------

function PolicyModal({ open, onClose, onSaved }) {
  const [accounts, setAccounts] = useState([])
  const [contactsByAccount, setContactsByAccount] = useState({})
  const [active, setActive] = useState('')
  const [drafts, setDrafts] = useState({})
  const [touched, setTouched] = useState(new Set())
  const [checked, setChecked] = useState(new Set())
  const [batchMode, setBatchMode] = useState('draft')
  const [pickerOpen, setPickerOpen] = useState(false)
  const [search, setSearch] = useState('')
  const [pickerChecked, setPickerChecked] = useState(new Set())
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const draftOf = (key) => {
    const found = findDraftKey(drafts, key)
    return (found !== undefined ? drafts[found] : undefined) ?? emptyDraft()
  }

  const loadContacts = useCallback(async (wxid) => {
    try {
      const res = await call('contacts', wxid ? { account: wxid } : {})
      if (res) setContactsByAccount((prev) => ({ ...prev, [wxid]: res }))
      return res
    } catch {
      return undefined
    }
  }, [])

  const applyPolicy = useCallback((wxid, policy) => {
    const rules = policy?.rules
    const base = {
      defaultMode: rules?.default_mode === 'ignore' ? 'ignore' : 'notify',
      rows: toDraftRows(rules?.peers),
    }
    return withTrustedRows(wxid, base)
  }, [])

  useEffect(() => {
    if (!open) return undefined
    let cancelled = false
    setLoading(true)
    setError('')
    setPickerOpen(false)
    setPickerChecked(new Set())
    setChecked(new Set())
    void (async () => {
      try {
        const accountRes = await call('accounts')
        const list = (accountRes?.accounts ?? []).map((account) => ({
          wxid: account.wxid,
          running: Boolean(account.running),
        }))
        const targets = list.length > 0 ? list.map((account) => account.wxid) : ['']
        const policies = await Promise.all(
          targets.map((wxid) => call('policy', wxid ? { account: wxid } : {}).catch(() => undefined)),
        )
        if (cancelled) return
        const next = {}
        for (let index = 0; index < targets.length; index += 1) {
          next[targets[index]] = applyPolicy(targets[index], policies[index]) ?? emptyDraft()
        }
        setAccounts(list)
        setDrafts(next)
        setTouched(new Set())
        const first = list[0]?.wxid ?? ''
        setActive(first)
        if (first) void loadContacts(first)
      } catch (err) {
        if (!cancelled) setError(String(err?.message ?? err))
      } finally {
        if (!cancelled) setLoading(false)
      }
    })()
    return () => {
      cancelled = true
    }
  }, [open, applyPolicy, loadContacts])

  const current = draftOf(active)

  const mutateCurrent = useCallback((mutator) => {
    const key = active
    setDrafts((prev) => {
      const found = findDraftKey(prev, key)
      const seed = (found !== undefined ? prev[found] : undefined) ?? emptyDraft()
      const next = { ...prev }
      for (const candidate of Object.keys(next)) {
        if (candidate && candidate.toLowerCase() === key.toLowerCase() && candidate !== key) delete next[candidate]
      }
      next[key] = mutator(seed)
      return next
    })
    setTouched((prev) => {
      const keyName = key.toLowerCase()
      return prev.has(keyName) ? prev : new Set(prev).add(keyName)
    })
  }, [active])

  const setRows = useCallback((updater) => {
    mutateCurrent((draft) => ({ ...draft, rows: updater(draft.rows) }))
  }, [mutateCurrent])

  const switchAccount = (wxid) => {
    setActive(wxid)
    setChecked(new Set())
    setPickerOpen(false)
    setSearch('')
    setPickerChecked(new Set())
    if (Object.hasOwn(contactsByAccount, wxid)) return
    void loadContacts(wxid)
  }

  const resetAccount = () => {
    if (!active) return
    mutateCurrent(() => withTrustedRows(active, emptyDraft('notify')))
  }

  const accountName = (wxid) => {
    const self = contactsByAccount[wxid]?.self
    return self?.name && self.name.toLowerCase() !== wxid.toLowerCase() ? self.name : ''
  }

  const accountTabs = useMemo(() => {
    const out = [...accounts]
    const seen = new Set(accounts.map((account) => account.wxid.toLowerCase()))
    for (const key of Object.keys(drafts)) {
      if (!key || seen.has(key.toLowerCase())) continue
      out.push({ wxid: key, running: false })
      seen.add(key.toLowerCase())
    }
    return out
  }, [accounts, drafts])

  const candidates = (contactsByAccount[active]?.contacts ?? []).map((contact) => ({
    id: String(contact.talker),
    label: String(contact.name || contact.talker),
    isGroup: contact.kind === 'group',
  }))
  const inList = new Set(current.rows.map((row) => row.id.toLowerCase()))
  const selectable = candidates
    .filter((candidate) => !inList.has(candidate.id.toLowerCase()))
    .filter((candidate) => {
      const query = search.trim().toLowerCase()
      return query === '' || candidate.label.toLowerCase().includes(query) || candidate.id.toLowerCase().includes(query)
    })
  const visible = selectable.slice(0, VISIBLE_LIMIT)

  const openPicker = () => {
    setPickerOpen(true)
    setSearch('')
    setPickerChecked(new Set())
    if (!Object.hasOwn(contactsByAccount, active)) void loadContacts(active)
  }

  const addChecked = () => {
    // Resolve against the full candidate list, not the search-filtered one: the checked
    // set accumulates across searches, and the earlier picks may not be visible now.
    const byId = new Map(candidates.map((candidate) => [candidate.id, candidate]))
    const resolved = [...pickerChecked].map((id) => byId.get(id)).filter(Boolean)
    if (resolved.length === 0) return
    setRows((prev) => prev.concat(resolved.map((candidate) => ({
      id: candidate.id,
      label: candidate.label,
      // Adding a person is the high-frequency path: reply directly unless
      // the user switches the row later.
      mode: 'auto',
      cooldownSeconds: '',
      trigger: candidate.isGroup ? 'mention' : 'all',
      keywords: '',
    }))))
    setPickerOpen(false)
    setPickerChecked(new Set())
  }

  const toggleChecked = (id, on) => {
    setChecked((prev) => {
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
  }

  const applyBatchMode = () => {
    setRows((prev) => prev.map((row) => (checked.has(row.id) ? { ...row, mode: batchMode } : row)))
  }

  const removeChecked = () => {
    setRows((prev) => prev.filter((row) => !checked.has(row.id)))
    setChecked(new Set())
  }

  const save = async () => {
    setSaving(true)
    setError('')
    try {
      for (const key of touched) {
        const found = findDraftKey(drafts, key)
        const draft = (found !== undefined ? drafts[found] : undefined) ?? emptyDraft()
        // `touched` holds lower-cased keys; send the account exactly as the rules store
        // spelled it, or the sidecar would write a second directory for the same account.
        const account = found !== undefined ? found : key
        await call('policy.save', {
          ...(account ? { account } : {}),
          rules: { defaultMode: draft.defaultMode, peers: toPeers(draft.rows) },
        })
      }
      if (onSaved) onSaved()
      onClose()
    } catch (err) {
      setError(String(err?.message ?? err))
    } finally {
      setSaving(false)
    }
  }

  const footer = [
    h(Button, { key: 'cancel', quiet: true, onClick: onClose, disabled: saving }, '取消'),
    h(Button, { key: 'save', primary: true, onClick: () => void save(), disabled: loading || saving }, saving ? '保存中…' : '保存'),
  ]

  return h(Modal, { open, title: 'PC微信 · 回复策略', onClose, footer },
    error ? h('div', { style: { color: 'var(--dsw-alias-state-error-primary, #d1242f)', fontSize: '13px' } }, error) : null,

    h('div', null,
      h('div', { style: S.label }, '按账号配置'),
      h('div', { style: S.tabs },
        accountTabs.map((account) => h(Button, {
          key: account.wxid,
          primary: active.toLowerCase() === account.wxid.toLowerCase(),
          onClick: () => switchAccount(account.wxid),
          disabled: loading,
          title: '每个微信号独立配置名单与档位',
        }, h('span', { style: { display: 'inline-flex', alignItems: 'center', gap: '6px' } },
          h(Avatar, { account: account.wxid, talker: account.wxid, name: accountName(account.wxid) || account.wxid, size: 18 }),
          (() => {
            const name = accountName(account.wxid)
            return name ? `${name}（${account.wxid}）` : account.wxid
          })() + (account.running ? '' : ' · 离线')))),
        accountTabs.length === 0 && !loading
          ? h('span', { style: S.hint }, '没读到 PC 微信账号；确认微信已登录后再打开这个页面')
          : null)),

    h('div', { style: { display: 'flex', gap: '10px', flexWrap: 'wrap', alignItems: 'flex-end' } },
      h('div', { style: { flex: '1 1 200px', minWidth: 180 } },
        h(Select, {
          label: '名单外的人怎么处理',
          value: current.defaultMode,
          options: DEFAULT_MODE_OPTIONS,
          onChange: (event) => mutateCurrent((draft) => ({ ...draft, defaultMode: event.target.value })),
          disabled: loading,
          title: '名单外的人不叫模型；只能不处理或只提醒。',
        })),
      touched.has(active.toLowerCase())
        ? h(Button, {
          quiet: true,
          onClick: resetAccount,
          disabled: loading,
          title: '清空这个账号的名单与档位',
        }, '清空这个号的名单')
        : null),

    h('div', { style: S.divider },
      h('div', { style: { display: 'flex', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
        h('span', {
          style: { fontSize: '13px', fontWeight: 600, color: 'var(--dsw-alias-label-primary, #1a1a1a)' },
          title: '本人/文件传输助手是控制通道：完整工具权限，只有你能发消息。其他好友必须在这里明确加入，且监听会话只能发送回复，不能读文件、其他会话或执行命令。',
        }, `谁可以被代回（${current.rows.length}）`),
        active ? h('span', { style: S.badge }, `当前：${accountName(active) || active}`) : null,
        h(Button, {
          onClick: openPicker,
          disabled: loading,
          title: '从微信通讯录挑人，勾选后加入名单',
        }, pickerOpen ? '收起' : '从微信里挑人')),
        current.rows.length > 0
          ? h(Button, {
            quiet: true,
            onClick: () => setChecked((prev) => (prev.size === current.rows.length ? new Set() : new Set(current.rows.map((row) => row.id)))),
            disabled: loading,
          }, checked.size === current.rows.length ? '取消全选' : `全选（${current.rows.length}）`)
          : null,

      pickerOpen
        ? h('div', { style: S.panel },
          h('div', { style: { display: 'flex', gap: '8px', alignItems: 'center', flexWrap: 'wrap' } },
            h('div', { style: { flex: '1 1 220px', minWidth: 180 } },
              h(TextInput, {
                value: search,
                onChange: (event) => setSearch(event.target.value),
                placeholder: '搜名字或 wxid',
              })),
            h(Button, {
              quiet: true,
              disabled: loading || visible.length === 0,
              onClick: () => setPickerChecked((prev) => new Set([...prev, ...visible.map((candidate) => candidate.id)])),
            }, '全选'),
            h(Button, { quiet: true, onClick: () => setPickerChecked(new Set()), disabled: pickerChecked.size === 0 }, '清空勾选'),
            h(Button, { primary: true, onClick: addChecked, disabled: pickerChecked.size === 0 }, `加入名单（${pickerChecked.size}）`)),
          h('div', { style: { maxHeight: '240px', overflowY: 'auto', marginTop: '8px' } },
            loading ? h('div', { style: S.hint }, '正在读微信通讯录…') : null,
            !loading && selectable.length === 0
              ? h('div', { style: S.hint }, search.trim() ? '没有匹配的人' : '没有可选的人（可能都已经在名单里了）')
              : null,
            visible.map((candidate) => h('div', { key: candidate.id, style: { display: 'flex', alignItems: 'center', gap: '8px', padding: '4px 0' } },
              h(Checkbox, {
                checked: pickerChecked.has(candidate.id),
                label: '',
                onChange: (on) => setPickerChecked((prev) => {
                  const next = new Set(prev)
                  if (on) next.add(candidate.id)
                  else next.delete(candidate.id)
                  return next
                }),
              }),
              h(Avatar, { account: active, talker: candidate.id, name: candidate.label, size: 24 }),
              h('span', { style: { fontSize: '13px', color: 'var(--dsw-alias-label-primary, #1a1a1a)' } }, candidate.label),
              candidate.isGroup ? h('span', { style: S.badge }, '群') : null,
              h('span', { style: S.mono }, candidate.id))))
          )
        : null,

      checked.size > 0
        ? h('div', { style: { ...S.panel, display: 'flex', gap: '8px', alignItems: 'flex-end', flexWrap: 'wrap' } },
          h('span', { style: { fontSize: '13px', color: 'var(--dsw-alias-label-secondary, #666)' } }, `已勾选 ${checked.size} 人：`),
          h('div', { style: { flex: '0 1 190px', minWidth: 160 } },
            h(Select, { value: batchMode, options: MODE_OPTIONS, onChange: (event) => setBatchMode(event.target.value) })),
          h(Button, { onClick: applyBatchMode }, '应用'),
          h(Button, { quiet: true, onClick: removeChecked }, '移出名单'))
        : null,

      h('div', { style: S.list },
        current.rows.length === 0
          ? h('div', { style: S.hint }, '名单为空。点「从微信里挑人」加入允许代回的好友。')
          : current.rows.map((row) => {
            const patch = (next) => setRows((prev) => prev.map((item) => (item.id === row.id ? { ...item, ...next } : item)))
            const group = isGroupId(row.id)
            const trusted = row.id.toLowerCase() === 'filehelper'
              || (active && row.id.toLowerCase() === active.toLowerCase())
            const needsKeywords = KEYWORD_TRIGGERS.includes(row.trigger)
            return h('div', { key: row.id, style: { ...S.peerRow, background: checked.has(row.id) ? 'var(--dsw-alias-bg-layer-3, #fff)' : undefined } },
              h('div', { style: S.peerHead },
                h(Checkbox, { label: '', checked: checked.has(row.id), onChange: (on) => toggleChecked(row.id, on) }),
                h(Avatar, { account: active, talker: row.id, name: nameOf(row), size: 28 }),
                h('span', { style: S.peerName }, nameOf(row)),
                trusted
                  ? h('span', {
                    style: { ...S.badge, color: 'var(--dsw-alias-state-success-primary, #1a7f37)', borderColor: 'currentColor' },
                    title: '只有你自己能往这里发消息，所以它是你的控制通道：完整工具权限，消息就是指令。',
                  }, '控制通道')
                  : h('span', { style: S.badge }, group ? '群' : '私聊'),
                h('span', { style: { ...S.mono, marginLeft: 'auto' } }, row.id)),
              h('div', { style: S.rowInputs },
                h('div', { style: { flex: '1 1 170px', minWidth: 150 } },
                  h(Select, {
                    label: '怎么处理',
                    value: row.mode,
                    options: MODE_OPTIONS,
                    onChange: (event) => patch({ mode: event.target.value }),
                    title: '直接代回 / 起草确认 / 只提醒 / 黑名单',
                  })),
                h('div', { style: { flex: '0 1 120px', minWidth: 108 } },
                  h('span', { style: S.label }, '冷却（秒）'),
                  h(TextInput, {
                    'aria-label': `${nameOf(row)} 的冷却秒数`,
                    title: '同一人两次自动动作的最小间隔；留空按 60 秒。',
                    value: row.cooldownSeconds,
                    placeholder: '60',
                    onChange: (event) => patch({ cooldownSeconds: event.target.value }),
                  })),
                h('div', { style: { flex: '1 1 170px', minWidth: 150 } },
                  h(Select, {
                    label: '什么消息才惊动助手',
                    value: row.trigger,
                    options: group ? TRIGGER_OPTIONS : PRIVATE_TRIGGER_OPTIONS,
                    onChange: (event) => patch({ trigger: event.target.value }),
                    title: '不满足条件的消息不叫模型。',
                  })),
                needsKeywords
                  ? h('div', { style: { flex: '1 1 100%' } },
                    h('span', { style: S.label }, '关键字（出现任一个才回，逗号分隔）'),
                    h(TextInput, {
                      'aria-label': `${nameOf(row)} 的关键字`,
                      value: row.keywords,
                      placeholder: '报错，上线，帮我看下',
                      onChange: (event) => patch({ keywords: event.target.value }),
                    }))
                  : null)
            )
          })),

    ))
}

// ---------------------------------------------------------------------------
// Main settings page — the channel card plus the policy dialog.
// ---------------------------------------------------------------------------

function policySummary(policy, wxid) {
  const rules = policy?.rules ?? {}
  const peers = Array.isArray(rules.peers) ? rules.peers : []
  const sendable = peers.filter((peer) => peer.mode !== 'ignore')
  // Mirror the watcher's trusted defaults so the card does not say "nobody"
  // while self/filehelper are actually allowed.
  const has = (id) => peers.some((peer) => String(peer.id ?? '').toLowerCase() === String(id).toLowerCase())
  if (wxid && !has(wxid)) sendable.push({ id: wxid, label: '我自己', mode: 'auto' })
  if (!has('filehelper')) sendable.push({ id: 'filehelper', label: '文件传输助手', mode: 'auto' })
  const defaultMode = rules.default_mode === 'ignore' ? 'ignore' : 'notify'
  return {
    sendable,
    defaultMode,
    summary:
      sendable.length === 0
        ? '还没配人：助手不会替任何人回消息'
        : sendable
          .slice(0, 4)
          .map((peer) => `${peer.label || peer.id}·${MODE_LABELS.get(peer.mode) ?? peer.mode}`)
          .join('，') + (sendable.length > 4 ? ` 等 ${sendable.length} 人` : ''),
  }
}

function PolicyView() {
  const [status, setStatus] = useState(null)
  const [env, setEnv] = useState(null)
  const [accounts, setAccounts] = useState(null)
  const [policy, setPolicy] = useState(null)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')

  const load = useCallback(async () => {
    setError('')
    try {
      const nextStatus = await call('status')
      setStatus(nextStatus)
      const [nextEnv, accountRes] = await Promise.all([
        call('diagnose').then((answer) => answer.env).catch(() => undefined),
        call('accounts').catch(() => undefined),
      ])
      setEnv(nextEnv)
      setAccounts(accountRes)
      const wxid = nextEnv?.active_account || accountRes?.active || accountRes?.accounts?.[0]?.wxid || ''
      const nextPolicy = await call('policy', wxid ? { account: wxid } : {}).catch(() => undefined)
      setPolicy(nextPolicy)
    } catch (err) {
      setError(String(err?.message ?? err))
    }
  }, [])

  useEffect(() => {
    void load()
    const timer = setInterval(() => void call('status').then(setStatus).catch(() => undefined), 5000)
    return () => clearInterval(timer)
  }, [load])

  const watch = status?.watch
  const notifications = watch?.notifications ?? []
  const skips = watch?.skips ?? []
  const watchAction = async (op) => {
    try {
      const next = await call(op)
      setStatus((current) => (current ? { ...current, watch: next } : current))
    } catch (err) {
      setError(String(err?.message ?? err))
    }
  }

  const state = status?.state ?? 'idle'
  const ready = state === 'ready'
  // A hidden/tray window is still a live connection: the sender wakes it on
  // demand, so only the process and the data directory decide "connected".
  const connected = ready && env?.weixin_running === true && env?.db_ok === true
  const tone = connected ? 'connected' : state === 'failed' ? 'error' : state === 'starting' ? 'pending' : 'idle'
  const label = connected ? '已连接' : state === 'starting' ? '启动中' : state === 'failed' ? '未就绪' : ready ? '未就绪' : '未启动'
  const accountCount = accounts?.accounts?.length ?? 0
  const activeWxid = env?.active_account || accounts?.active || accounts?.accounts?.[0]?.wxid || ''
  const detail = policySummary(policy, activeWxid)

  return h(React.Fragment, null,
    h('section', { style: S.card },
      h('div', { style: S.row },
        h('span', { style: S.icon }, h(WechatMark)),
        h('div', { style: S.text },
          h('div', {
            style: S.name,
            title: '以你本人身份，跟这台电脑上登录的微信好友说话。',
          }, 'PC微信'),
          h('div', { style: S.descRow },
            h('span', { style: S.capability }, '只对名单里的人'))),
        h(StatusPill, { tone, label }),
        h('div', { style: S.actions },
          h(Button, {
            onClick: () => setOpen(true),
            title: '按人设置：直接代回 / 起草确认 / 只提醒 / 黑名单',
          }, '配置'))),

      error
        ? h('div', { style: S.error }, error)
        : null,

      h('dl', { style: S.meta },
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '助手'),
          h('dd', {
            style: S.metaValue,
            title: '本地 Python 侧车版本；「状态信息」里有依赖与自检。',
          }, status?.version ? `v${status.version}` : '侧车')),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '在线'),
          h('dd', {
            style: S.metaValue,
            title: watch?.lastError || env?.reason || status?.error || '',
          }, connected ? '已就绪' : '未就绪')),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '可代回'),
          h('dd', {
            style: S.metaValue,
            title: detail.summary,
          },
            (detail.sendable.length === 0 ? '还没有人' : `${detail.sendable.length} 人`)
            + (accountCount > 1 ? ` · ${accountCount} 个号` : ''))),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '名单外'),
          h('dd', {
            style: S.metaValue,
            title: '名单外的人不叫模型；只能「不处理」或「只提醒」。',
          }, MODE_LABELS.get(detail.defaultMode) ?? detail.defaultMode)),
        h('div', { style: S.metaItem },
          h('dt', { style: S.metaLabel }, '监听'),
          h('dd', {
            style: S.metaValue,
            title: `每 ${watch?.pollSeconds ?? 2}s 检查；合并窗口 ${watch?.mergeWindowSeconds ?? 20}s；回复后按名单冷却。`,
          },
            watch === undefined
              ? '未启动'
              : watch.enabled === false ? '已关闭' : watch.running ? '运行中' : '已暂停'))),

      h('div', { style: S.children },
        h('div', { style: S.divider },
          h('div', { style: { display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: '10px', flexWrap: 'wrap' } },
            h('span', {
              style: S.chipsLabel,
              title: `合并窗口 ${watch?.mergeWindowSeconds ?? 20}s；同一个人再来消息会重新计时；回复后按名单冷却。`,
            }, watch?.enabled === false ? '实时监听已关闭' : watch?.running ? '实时监听中' : '实时监听已暂停'),
            h('span', { style: { display: 'flex', gap: '6px' } },
              h(Button, {
                quiet: true,
                onClick: () => void watchAction('watch.tick'),
                title: '立即执行一次检查和交付',
              }, '立即检查'),
              h(Button, {
                onClick: () => void watchAction(watch?.running ? 'watch.stop' : 'watch.start'),
                disabled: watch?.enabled === false,
                title: '暂停/继续轮询新消息',
              }, watch?.enabled === false ? '监听已关闭' : watch?.running ? '暂停监听' : '开始监听'))),
          watch?.lastError
            ? h('p', {
              style: { ...S.note, color: 'var(--dsw-alias-state-error-primary, #d1242f)' },
            }, watch.lastError)
            : null,
          watch?.pending?.length
            ? h('div', { style: S.hint, title: '每条会话独立合并；冷却结束后整批交付给 Agent。' },
              watch.pending.map((peer) => {
                const talker = peer.key.split('|')[1]
                const now = Date.now()
                const cooling = Number(peer.cooldownUntil) > now
                const waiting = Number(peer.awaitingUntil) > now
                const timing = cooling
                  ? `冷却中 ${Math.max(1, Math.ceil((peer.cooldownUntil - now) / 1000))}s`
                  : waiting ? '等回复' : '合并中'
                return `${talker} · ${peer.count} 条 · ${timing}`
              }).join('，'))
            : null,
          watch?.lastDelivery
            ? h('div', {
              style: { ...S.chipsLabel, cursor: 'default' },
              title: `会话 ${watch.lastDelivery.sessionId}`,
            }, `最近交付：${watch.lastDelivery.name} · ${watch.lastDelivery.count} 条 · ${new Date(watch.lastDelivery.at).toLocaleTimeString()}`)
            : null,
          notifications.length > 0
            ? h('details', { style: S.chipsLabel },
              h('summary', null, `最近提醒 · ${notifications.length}`),
              notifications.slice(0, 8).map((item, index) => h('div', {
                key: index,
                style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, #666)', overflowWrap: 'anywhere', marginTop: '3px' },
              }, `${item.name} · ${new Date(item.ts * 1000).toLocaleTimeString()} · ${item.text}`)))
            : null,
          skips.length > 0
            ? h('details', { style: S.chipsLabel, title: '监听看到了这些消息，但按回复策略没有交给 Agent。' },
              h('summary', null, `最近跳过 · ${skips.length}`),
              skips.slice(0, 8).map((item, index) => h('div', {
                key: index,
                style: { fontSize: '12px', lineHeight: '18px', color: 'var(--dsw-alias-label-secondary, #666)', overflowWrap: 'anywhere', marginTop: '3px' },
              }, `${item.name} · ${new Date(item.ts * 1000).toLocaleTimeString()} · ${item.text || '(无文字)'}（${SKIP_LABELS.get(item.reason) || item.reason}）`)))
            : null))),

    h(PolicyModal, {
      open,
      onClose: () => setOpen(false),
      onSaved: () => void load(),
    }))
}

export { PolicyView, PolicyModal }
