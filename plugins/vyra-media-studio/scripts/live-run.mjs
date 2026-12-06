/**
 * Walk the whole workflow against the running DSH host — not a stub.
 *
 * Every call here crosses the real fence, the real SQLite backend and the
 * real rules; a step that would be rejected in the UI must be rejected here
 * too, so the script asserts on the refusals as hard as on the successes.
 *
 *   node scripts/live-run.mjs [base]
 */
const BASE = process.argv[2] ?? 'http://127.0.0.1:55593'

let cookie = ''

async function call(method, path, body) {
  const url = new URL(BASE + path)
  const payload = body === undefined ? null : Buffer.from(JSON.stringify(body), 'utf8')
  const headers = { origin: BASE, 'sec-fetch-site': 'same-origin' }
  if (payload) headers['content-type'] = 'application/json; charset=utf-8'
  if (cookie) headers.cookie = cookie

  const res = await fetch(url, { method, headers, body: payload ?? undefined })
  const set = res.headers.get('set-cookie')
  if (set) cookie = set.split(';')[0]
  const text = await res.text()
  let json = null
  try {
    json = JSON.parse(text)
  } catch {
    json = { raw: text }
  }
  return { status: res.status, json }
}

const results = []
function check(label, condition, detail) {
  results.push({ label, ok: Boolean(condition), detail })
  const mark = condition ? 'ok  ' : 'FAIL'
  console.log(`${mark} ${label}${detail ? `  — ${detail}` : ''}`)
}

function ok(label, answer) {
  check(label, answer.status === 200 && answer.json?.ok !== false, JSON.stringify(answer.json).slice(0, 160))
  return answer.json
}

function refused(label, answer, expected) {
  const msg = JSON.stringify(answer.json)
  check(label, answer.json?.ok === false, msg.slice(0, 200))
  if (expected) {
    check(`  ..理由提到「${expected}」`, msg.includes(expected), msg.slice(0, 200))
  }
}

const step = (title) => console.log(`\n── ${title} ──`)

// ── 1. 定位与账号 ───────────────────────────────────────────────
step('1 定位与账号')
const empty = await call('POST', '/api/media-studio/accounts', {})
check('空账号被拒', empty.json?.ok === false, JSON.stringify(empty.json))

const vague = await call('POST', '/api/media-studio/accounts', {
  name: '测试号',
  who: '所有人',
  situation: '有各种问题',
  step: '帮他解决',
  redLines: ['不承诺收入'],
})
check('泛化受众被拒', vague.json?.ok === false, JSON.stringify(vague.json))

const created = ok(
  '建立账号',
  await call('POST', '/api/media-studio/accounts', {
    name: '小黑',
    who: '刚工作两三年的后端程序员',
    situation: '想接私活但不知道怎么写自我介绍，投出去的活没人回',
    step: '用他做过的真实项目自动生成一页作品集，直接能发出去',
    redLines: ['不承诺收入', '不贬低同行'],
  }),
)
const accountId = created.account?.id
check('账号 id 存在', typeof accountId === 'string', accountId)
check('中文原样存取', created.account?.positioning?.who === '刚工作两三年的后端程序员', created.account?.positioning?.who)

const noRedLine = await call('POST', '/api/media-studio/accounts', {
  name: '无红线号',
  who: '刚工作两三年的后端程序员',
  situation: '想接私活但不知道怎么写自我介绍',
  step: '用真实项目生成作品集',
  redLines: [],
})
refused('缺红线被拒', noRedLine, '红线')

// ── 2. 画像与支柱 ───────────────────────────────────────────────
step('2 画像与支柱')
const persona1 = ok(
  '建画像：接私活的后端',
  await call('POST', '/api/media-studio/assets/persona', {
    accountId,
    name: '接私活的后端',
    role: '刚工作两三年的后端，想接私活',
    pain: '投了十家没一家回，怀疑自己写得太差',
    desire: '一周内有一页能直接发出去的东西',
    where: '接单群和闲鱼',
  }),
)
const persona2 = ok(
  '建画像：做副业的设计',
  await call('POST', '/api/media-studio/assets/persona', {
    accountId,
    name: '做副业的设计',
    role: '白天上班晚上接私活的设计师',
    pain: '作品散落在各处，凑不成一个链接',
    desire: '一个链接发出去就能看全部作品',
    where: '小红书',
  }),
)
const p1 = persona1.persona?.id ?? persona1.item?.id
const p2 = persona2.persona?.id ?? persona2.item?.id
check('两个画像都有 id', Boolean(p1 && p2), `${p1} / ${p2}`)

// PATCH sends only what changes, and `saveAccount` re-validates the whole
// positioning from the payload it receives — so a pillar-only patch has to
// carry the three boxes too, exactly as the form does.
const accountFields = {
  name: '小黑',
  who: '刚工作两三年的后端程序员',
  situation: '想接私活但不知道怎么写自我介绍，投出去的活没人回',
  step: '用他做过的真实项目自动生成一页作品集，直接能发出去',
  redLines: ['不承诺收入', '不贬低同行'],
}
const loosePillar = await call('PATCH', `/api/media-studio/accounts/${accountId}`, {
  ...accountFields,
  pillars: [{ name: '随便聊聊' }],
})
refused('不挂受众的支柱被拒', loosePillar, '受众')

const withPillars = ok(
  '建三条支柱（接单经验 / 作品集演示 / 踩坑记录）',
  await call('PATCH', `/api/media-studio/accounts/${accountId}`, {
    ...accountFields,
    pillars: [
      { name: '接单经验', personaIds: [p1] },
      { name: '作品集演示', personaIds: [p2] },
      { name: '踩坑记录', personaIds: [p1, p2] },
    ],
  }),
)
const pillars = withPillars.account?.pillars ?? []
check('支柱落库三条且都挂了受众', pillars.length === 3 && pillars.every((x) => x.personaIds?.length >= 1),
  JSON.stringify(pillars.map((x) => [x.name, x.personaIds?.length])))
const k1 = pillars[0]?.id
const k2 = pillars[1]?.id
const k3 = pillars[2]?.id

const assetList = await call('GET', '/api/media-studio/assets/persona')
check('画像可列出', Array.isArray(assetList.json?.items) && assetList.json.items.length >= 2, `count=${assetList.json?.items?.length}`)

// ── 3. 发现与采集 ───────────────────────────────────────────────
step('3 发现与采集')
const probe = await call('POST', '/api/media-studio/discoveries/probe', {})
check('Agent-Reach 探测有回答', probe.status === 200, JSON.stringify(probe.json).slice(0, 160))

const d1 = ok(
  '登记一条发现',
  await call('POST', '/api/media-studio/discoveries', {
    accountId,
    url: 'https://example.com/post/hello',
    title: '面试官视角下的作品集',
    note: '结构清楚',
  }),
)
const d1id = d1.discovery?.id ?? d1.item?.id
const dup = await call('POST', '/api/media-studio/discoveries', {
  accountId,
  url: 'https://example.com/post/hello',
  title: '重复',
})
// Registering the same URL twice must return the row that already exists rather
// than a second one — that is what dedupe means here, not a refusal.
const dupId = dup.json?.item?.id ?? dup.json?.discovery?.id
check('同 URL 去重（复用同一条）', dupId === d1id, `${dupId} vs ${d1id}`)

const d2 = ok(
  '登记第二条发现',
  await call('POST', '/api/media-studio/discoveries', {
    accountId,
    url: 'https://example.com/post/world',
    title: '一条爆款的拆解',
  }),
)

// ── 4. 爆款拆解 ─────────────────────────────────────────────────
step('4 爆款拆解')
const td = ok(
  '从发现建拆解',
  await call('POST', '/api/media-studio/teardowns', {
    accountId,
    discoveryId: d1id,
    url: 'https://example.com/post/hello',
    title: '面试官视角下的作品集',
  }),
)
const tdId = td.teardown?.id ?? td.item?.id
const incomplete = await call('POST', `/api/media-studio/teardowns/${tdId}/complete`, {})
check('未填满层不允许完成', incomplete.json?.ok === false, JSON.stringify(incomplete.json).slice(0, 200))

// The five layers are fixed, and each one has named fields rather than a blob
// of text — so a teardown can only be completed when every observation was
// actually written down somewhere specific.
const painted = [
  ['audience', { sentence: '刚工作两三年的后端，想接私活', raw: '投了十家没一家回' }],
  ['hook', {
    cover: '你的作品集，可能比你的技术更值钱',
    title: '投了十家没回，问题不在代码',
    first: '先说结论：不是你不会，是你没让对方一眼看懂',
    reasoning: '真假缺口：大家以为要提升技术，其实卡在呈现',
  }],
  ['structure', {
    rows: [
      { from: '开场：抛结论', to: '给出反常识判断' },
      { from: '中段：三个真实项目', to: '拆成能看懂的一页' },
      { from: '收尾：怎么开始', to: '给一个今晚能做的动作' },
    ],
    sentence: '结论先行，再用三个真实项目证明，最后给一个今晚就能做的动作',
  }],
  ['action', {
    takeaway: '一页作品集胜过十行自我介绍',
    next: '今晚挑一个项目写三句话',
    sentence: '读者拿走的是一个可复制的排版思路',
  }],
  ['distribution', {
    contentTag: '#接私活',
    evidence: '同标签下三条爆款都用了「结论先行」的开场',
    sentence: '发在接单群和闲鱼，用#接私活标签，开场先抛结论',
  }],
]
for (const [layer, value] of painted) {
  const filled = await call('PATCH', `/api/media-studio/teardowns/${tdId}/layers/${layer}`, value)
  check(`填层 ${layer}`, filled.json?.ok !== false, JSON.stringify(filled.json).slice(0, 160))
}
const completed = await call('POST', `/api/media-studio/teardowns/${tdId}/complete`, {})
check('填满后可以完成', completed.json?.ok !== false, JSON.stringify(completed.json).slice(0, 200))

// ── 5. 选题库 ───────────────────────────────────────────────────
step('5 选题库')
// A topic needs the same three boxes a form asks for: an audience, the problem
// in that audience's words, and an angle. Naming only a title is refused.
const vagueIdea = await call('POST', '/api/media-studio/ideas', { accountId, title: '一个想法' })
refused('只写标题的选题被拒', vagueIdea, '受众')

const idea = ok(
  '手工记一条想法',
  await call('POST', '/api/media-studio/ideas', {
    accountId,
    title: '投了十家没回，可能不是写得差',
    personaId: p1,
    audience: '刚工作两三年的后端，想接私活',
    problem: '投了十家没一家回，怀疑自己写得太差',
    angle: '把作品集做成一页，比多写三行自我介绍有用',
    source: 'pain',
  }),
)
const ideaId = idea.item?.id ?? idea.idea?.id
const blanks = await call('POST', '/api/media-studio/ideas', { accountId, title: '' })
refused('空标题被拒', blanks, '')

// Splitting a teardown asks which audiences to write for: one topic per
// audience, all citing the same structure model.
const split = await call('POST', `/api/media-studio/teardowns/${tdId}/split`, { accountId, personaIds: [p1, p2] })
check('从拆解拆出选题（按受众）', split.status === 200 && split.json?.ok !== false, JSON.stringify(split.json).slice(0, 240))

// The bulk route offers the two actions the list page actually has: move to a
// state, or delete. Priority is shifted one at a time, which is what the row
// buttons do.
const bumped = await call('POST', `/api/media-studio/ideas/${ideaId}`, { priority: 3 })
const bulkStatus = await call('POST', '/api/media-studio/ideas/bulk', {
  accountId,
  ids: [ideaId],
  action: 'status',
  status: 'writing',
})
check('批量改状态', bulkStatus.json?.ok !== false, JSON.stringify(bulkStatus.json).slice(0, 160))
const unknownBulk = await call('POST', '/api/media-studio/ideas/bulk', {
  accountId,
  ids: [ideaId],
  action: 'raise',
})
refused('未知批量操作被拒', unknownBulk, '未知的批量操作')

const ideaList = await call('GET', '/api/media-studio/ideas')
check('选题可列出', Array.isArray(ideaList.json?.items) && ideaList.json.items.length >= 2, `count=${ideaList.json?.items?.length}`)

// ── 6. 脚本与派发 ───────────────────────────────────────────────
step('6 脚本与派发')
const draft = ok(
  '从选题建脚本',
  await call('POST', '/api/media-studio/drafts', {
    accountId,
    ideaId,
    title: '投了十家没回，可能不是写得差',
  }),
)
const draftId = draft.draft?.id ?? draft.item?.id
const illegal = await call('POST', `/api/media-studio/drafts/${draftId}/advance`, { to: 'published' })
check('非法状态跳转被拒', illegal.json?.ok === false, JSON.stringify(illegal.json).slice(0, 200))

const desk = await call('GET', '/api/media-studio/drafts/desk')
check('能读到 media-desk 状态', desk.status === 200, JSON.stringify(desk.json).slice(0, 200))

// ── 7. 发布与日历 ───────────────────────────────────────────────
step('7 发布与日历')
const scheduled = ok(
  '排期',
  await call('POST', '/api/media-studio/publishes/schedule', {
    accountId,
    draftId,
    platform: 'xiaohongshu',
    // A schedule is a calendar day, not a timestamp: the route refuses anything
    // that is not YYYY-MM-DD, because a day is what the week view draws.
    day: new Date(Date.now() + 86400000).toISOString().slice(0, 10),
  }),
)
const pubId = scheduled.publish?.id ?? scheduled.item?.id
check('排期拿到 id', Boolean(pubId), pubId)

// The word list is checked against the draft, not the publish record: the copy
// lives on the draft, and the gate reads what will actually be posted.
const dirtyDraft = await call('PATCH', `/api/media-studio/drafts/${draftId}`, {
  title: '保证月入过万的作品集写法',
  body: '这是全网最好的方法，100% 一定能接到单。',
})
const dirtyCheck = await call('POST', `/api/media-studio/publishes/${pubId}/check`, {})
const dirtyBody = JSON.stringify(dirtyCheck.json)
check('敏感词被拦', dirtyCheck.json?.ok === false, dirtyBody.slice(0, 200))

const cleanDraft = await call('PATCH', `/api/media-studio/drafts/${draftId}`, {
  title: '投了十家没回，可能不是写得差',
  body: '把作品集做成一页，比多写三行自我介绍有用。',
})
check('干净正文可保存', cleanDraft.json?.ok !== false, JSON.stringify(cleanDraft.json).slice(0, 160))

const clean = await call('PATCH', `/api/media-studio/publishes/${pubId}`, {
  // Three tiers, because a tag that only names the topic is unsearchable by the
  // person who actually has the problem.
  tags: { topic: '作品集', problem: '接私活没人回', audience: '刚工作两三年的后端' },
})
check('干净内容可保存', clean.json?.ok !== false, JSON.stringify(clean.json).slice(0, 160))

const go = await call('POST', `/api/media-studio/publishes/${pubId}/go`, {})
check('发布通过闸门', go.json?.ok !== false, JSON.stringify(go.json).slice(0, 200))

const week = await call('GET', '/api/media-studio/publishes/week')
check('日历可按周读', week.status === 200 && Array.isArray(week.json?.days ?? week.json?.items), JSON.stringify(week.json).slice(0, 160))

// ── 8. 归因 ─────────────────────────────────────────────────────
step('8 归因')
// Metrics arrive in rounds: the first hour is what tells you whether the hook
// held, the 24-hour round is what attribution is allowed to reason about.
const hour = await call('POST', `/api/media-studio/publishes/${pubId}/metrics`, {
  round: 'firstHour',
  // A funnel only narrows: 200 saw it, 12 opened it, 4 finished it, 2 acted.
  metrics: { exposure: 200, clicks: 12, completions: 4, interactions: 2 },
})
check('录首小时读数', hour.json?.ok !== false, JSON.stringify(hour.json).slice(0, 160))

const metrics = await call('POST', `/api/media-studio/publishes/${pubId}/metrics`, {
  round: 'day24',
  metrics: { exposure: 1000, clicks: 40, completions: 12, interactions: 6 },
})
check('录 24 小时读数', metrics.json?.ok !== false, JSON.stringify(metrics.json).slice(0, 160))

// A record whose completions exceed its clicks would make the funnel lie about
// where it broke, so it is refused.
const impossible = await call('POST', `/api/media-studio/publishes/${pubId}/metrics`, {
  round: 'day24',
  metrics: { exposure: 100, clicks: 10, completions: 90, interactions: 1 },
})
refused('漏斗倒挂被拒', impossible, '完读数')

const diag = await call('GET', `/api/media-studio/attributions/diagnose/${pubId}`)
check('能出诊断', diag.status === 200 && diag.json?.ok !== false, JSON.stringify(diag.json).slice(0, 300))

const applied = await call('POST', `/api/media-studio/attributions/${pubId}/apply`, {
  conclusion: '开头三秒没给到具体结果，读者划走了',
  // The two destinations are chosen explicitly and written independently, so a
  // conclusion can be trusted as evidence without also moving the topic.
  targets: ['evidence', 'priority'],
})
check('归因写回（证据 + 优先级）', applied.json?.ok !== false, JSON.stringify(applied.json).slice(0, 240))

const writes = applied.json?.item?.writeBacks ?? applied.json?.writeBacks ?? []
const firstTarget = writes[0]?.targetId ?? writes[0]?.id
if (firstTarget) {
  // Undo puts back the value recorded before the write — it never subtracts, so
  // a fact already seen twice goes back to twice.
  const attributionId = applied.json?.item?.id
  const undone = await call('DELETE', `/api/media-studio/attributions/${attributionId}/writebacks/${firstTarget}`)
  check('撤回写回', undone.json?.ok !== false, JSON.stringify(undone.json).slice(0, 200))
} else {
  check('撤回写回', false, '写回结果里没有 target id：' + JSON.stringify(applied.json).slice(0, 300))
}

// ── 9. 今天做什么 ───────────────────────────────────────────────
step('9 今天做什么')
const today = await call('GET', '/api/media-studio/today')
check('今日清单可读', today.status === 200 && today.json?.ok !== false, JSON.stringify(today.json).slice(0, 300))

// ── 10. 回收站与导出 ───────────────────────────────────────────
step('10 回收站与导出')
// A row only exists in the bin after it was binned through the typed route:
// the route looks the row up in the service that owns it, so a caller names the
// kind rather than a table.
const removed = await call('POST', '/api/media-studio/trash', { accountId, kind: 'idea', id: ideaId })
check('删除进回收站', removed.json?.ok !== false, JSON.stringify(removed.json).slice(0, 160))

const bin = await call('GET', '/api/media-studio/trash')
check('回收站里能看见', bin.status === 200 && Array.isArray(bin.json?.items), JSON.stringify(bin.json).slice(0, 200))

// Restore takes the bin entry's own id, not the id the record had before it was
// binned — the entry is a snapshot, and the row itself is gone until restored.
const binEntryId = removed.json?.item?.id
const restored = await call('POST', `/api/media-studio/trash/${binEntryId}/restore`, { accountId })
check('可以恢复', restored.json?.ok !== false, JSON.stringify(restored.json).slice(0, 160))

const exported = await call('GET', '/api/media-studio/export')
check('可导出全量', exported.status === 200 && exported.json?.ok !== false, Object.keys(exported.json ?? {}).join(','))

const state = await call('GET', '/api/media-studio/state')
check('状态汇总可读', state.status === 200 && state.json?.ok !== false, JSON.stringify(state.json).slice(0, 300))

// ── 汇总 ───────────────────────────────────────────────────────
const failed = results.filter((r) => !r.ok)
console.log(`\n${results.length - failed.length}/${results.length} 通过`)
if (failed.length) {
  console.log('\n失败项：')
  for (const f of failed) console.log(` - ${f.label}: ${f.detail}`)
  process.exitCode = 1
}
