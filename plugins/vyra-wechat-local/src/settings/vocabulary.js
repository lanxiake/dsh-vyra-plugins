// 设置页的词表与草稿换算（迁移自 client.js，逻辑未改）。
// ---------------------------------------------------------------------------
// Policy vocabulary — mirrors lumen's channel policy and the sidecar's rules.json.
// ---------------------------------------------------------------------------

const MODE_OPTIONS = [
  { value: 'auto', label: '直接代回' },
  { value: 'draft', label: '起草给我确认' },
  { value: 'notify', label: '只提醒我' },
  { value: 'ignore', label: '不处理（黑名单）' },
]
const MODE_LABELS = new Map(MODE_OPTIONS.map((option) => [option.value, option.label]))

/** Why a message the watcher saw was not handed to the agent. */
const SKIP_LABELS = new Map([
  ['from_me', '你自己发的'],
  ['trigger_miss', '触发条件不匹配'],
  ['not_whitelisted', '名单外'],
  ['blacklisted', '黑名单'],
  ['private_off', '关闭了私聊'],
  ['quiet_hours', '静默时段'],
  ['self_skip', '文件传输助手'],
  ['disabled', '回复策略未启用'],
  ['legacy_rules', '旧版规则'],
])

/** 名单外的人只能「不处理」或「只提醒」：名单外的消息不叫模型。 */
const DEFAULT_MODE_OPTIONS = MODE_OPTIONS.filter(
  (option) => option.value === 'ignore' || option.value === 'notify',
)

const TRIGGER_OPTIONS = [
  { value: 'all', label: '每条都回' },
  { value: 'mention', label: '只回 @我的' },
  { value: 'keyword', label: '命中关键字才回' },
  { value: 'mention_or_keyword', label: '@我 或 命中关键字' },
]
const PRIVATE_TRIGGER_OPTIONS = TRIGGER_OPTIONS.filter(
  (option) => option.value !== 'mention' && option.value !== 'mention_or_keyword',
)
const KEYWORD_TRIGGERS = ['keyword', 'mention_or_keyword']
const GROUP_ONLY_TRIGGERS = ['mention', 'mention_or_keyword']
const VISIBLE_LIMIT = 100

const splitKeywords = (value) =>
  String(value ?? '')
    .split(/[,，、\s]+/)
    .map((word) => word.trim())
    .filter(Boolean)

const isGroupId = (id) => String(id ?? '').trim().toLowerCase().endsWith('@chatroom')
const nameOf = (row) => String(row.label ?? '').trim() || row.id

const emptyDraft = (defaultMode = 'notify') => ({ defaultMode, rows: [] })

const toDraftRows = (peers) =>
  (Array.isArray(peers) ? peers : []).map((peer) => ({
    id: String(peer.id ?? ''),
    label: String(peer.label ?? ''),
    mode: String(peer.mode ?? 'draft'),
    cooldownSeconds:
      peer.cooldown_seconds === null || peer.cooldown_seconds === undefined
        ? ''
        : String(peer.cooldown_seconds),
    trigger: String(peer.trigger ?? 'all'),
    keywords: (Array.isArray(peer.keywords) ? peer.keywords : []).join('，'),
  }))

/** The trusted control channel: your own account and 文件传输助手. */
const trustedRow = (id, label) => ({
  id,
  label,
  mode: 'auto',
  cooldownSeconds: '60',
  trigger: 'all',
  keywords: '',
})

const withTrustedRows = (wxid, draft) => {
  const lowerId = (value) => String(value ?? '').trim().toLowerCase()
  const rows = [...draft.rows]
  const has = (id) => rows.some((row) => lowerId(row.id) === lowerId(id))
  if (!has('filehelper')) rows.unshift(trustedRow('filehelper', '文件传输助手'))
  if (wxid && !has(wxid)) rows.unshift(trustedRow(wxid, '我自己'))
  return { ...draft, rows }
}

const toPeers = (rows) => {
  const out = []
  for (const row of rows) {
    if (!String(row.id).trim()) continue
    const cooldown = Number.parseInt(String(row.cooldownSeconds).trim(), 10)
    const keywords = splitKeywords(row.keywords)
    out.push({
      id: row.id.trim(),
      label: String(row.label ?? '').trim(),
      mode: row.mode,
      trigger: row.trigger,
      keywords: KEYWORD_TRIGGERS.includes(row.trigger) ? keywords : [],
      cooldownSeconds: Number.isFinite(cooldown) && cooldown >= 0 ? cooldown : null,
    })
  }
  return out
}

/** 账号键大小写不敏感（wxid 常混写）。 */
const findDraftKey = (drafts, key) => {
  if (!key) return Object.hasOwn(drafts, '') ? '' : undefined
  if (Object.hasOwn(drafts, key)) return key
  return Object.keys(drafts).find((candidate) => candidate && candidate.toLowerCase() === key.toLowerCase())
}

export {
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
}
