// Agent 工具与运行时技能：把整个自媒体工作台交给 Agent，界面能做的事这里都能做。
// 工具只做一层薄转发：参数校验后调 service（和 /media-desk/* 接口同一个实例），结果原样返回。
import { byLang, currentLang, tr } from './i18n.js'
import { STATUSES, STATUS_LABEL, KINDS, PLATFORMS } from './ops.js'
import { draftFormat } from './style.js'

const ACTIONS = [
  'state', 'items', 'item', 'ops', 'chat', 'chat_clear',
  'produce', 'produce_status', 'produce_regen', 'produce_cancel', 'produce_save', 'produce_reveal',
  'capture_url', 'upload', 'undo',
  'insights', 'account_refresh', 'monid_status', 'monid_import',
  'style_extract', 'settings', 'settings_update', 'settings_test',
  'skills_learn', 'skills_export',
]

function briefItem(item) {
  // 没成稿时把正文给一两百字，够 Agent 判断要不要接着做
  const body = typeof item.body === 'string' ? item.body.slice(0, 200) : ''
  return {
    id: item.id,
    title: item.title,
    kind: item.kind,
    status: item.status,
    tags: item.tags ?? [],
    angleId: item.angleId ?? null,
    personaIds: item.personaIds ?? [],
    platform: item.platform ?? null,
    scheduledAt: item.scheduledAt ?? null,
    publishedAt: item.publishedAt ?? null,
    parentId: item.parentId ?? null,
    source: item.source ?? null,
    url: item.url ?? null,
    media: item.media ?? null,
    body,
    hasProduction: item.production?.status === 'done',
    productionStatus: item.production?.status ?? null,
    hasDrafts: Object.keys(item.drafts ?? {}),
    sample: Boolean(item.sample),
    createdAt: item.createdAt,
  }
}

function compactState(state) {
  return {
    items: state.items.map(briefItem),
    people: state.people,
    angles: state.angles,
    styles: (state.styles ?? []).map(row => ({ id: row.id, name: row.name, summary: row.summary ?? '', preset: Boolean(row.preset), sample: Boolean(row.sample) })),
    activeStyleId: state.activeStyleId ?? null,
    draftFormat: draftFormat(state.draftFormat),
    skills: state.skills.map(row => ({ id: row.id, name: row.name, rule: row.rule, status: row.status, confidence: row.confidence, evidence: row.evidence ?? '', sample: Boolean(row.sample) })),
    accounts: state.accounts,
    metrics: state.metrics.map(row => ({ id: row.id, itemId: row.itemId ?? null, platform: row.platform, date: row.date, views: row.views, likes: row.likes, comments: row.comments, shares: row.shares, saves: row.saves, sample: Boolean(row.sample), externalId: row.externalId ?? null })),
    chat: (state.chat ?? []).slice(-12).map(row => ({ role: row.role, text: row.text, itemId: row.itemId ?? null, at: row.at })),
    sampleCleared: Boolean(state.sampleCleared),
    hasSamples: state.items.some(row => row.sample),
  }
}

export function mediaDeskSkill() {
  return {
    name: 'media-desk',
    description: byLang(
      '操作 DeepSeek Harness「自媒体工作台」插件：记录灵感、管理选题与内容状态、把灵感一键成稿（脚本/文章、标题、封面、配图、分镜）、排期、复盘数据、提炼风格、导入账号、更新设置。当用户要写一篇内容、做选题、排期、看数据、改风格，或者提到「工作台/自媒体/灵感/成稿/封面/分镜/脚本」时使用。',
      'Operate the Media Desk (自媒体工作台) plugin: capture inspirations, manage content and statuses, turn an inspiration into a finished post (script/article, title, cover, figures, storyboard), schedule, review insights, extract styles, import accounts and change settings. Use when the user wants to write or plan a post, schedule content, check stats or change their voice, or mentions the media desk, inspiration, production, cover or storyboard.',
    ),
    source: 'dsh-vyra-media-desk',
    // 不写 invocation：运行时注册缺省的策略是模型和用户都能调（见 dsh-skill 的 register）
    content: skillBody(),
  }
}

export function skillBody() {
  const statusDoc = STATUSES.map(key => `${key}=${tr(STATUS_LABEL[key])}`).join('，')
  const zh = `# 自媒体工作台

你是「自媒体工作台」的 Agent 操作手。用户在界面里能做的每一件事，都能通过 \`media_desk\` 工具完成。先读状态再动手，一次只做一件事，做完告诉用户结果。

## 工具

\`media_desk\` 工具，参数 \`action\` + 其余字段。先调 \`state\` 看工作台现状（灵感、内容、排期、风格、规则、账号、数据），再决定下一步。

## 五步工作流（和工作台界面一致）

1. **记灵感** — \`ops\` 里 \`add_item {kind, title, body, tags[]}\`。kind 是 image/video/web/quote/note 之一。链接想自动抓标题简介用 \`capture_url {url}\` 或 \`ops\` 里的 \`add_item {kind:"web", url}\`。
2. **选角度/配人群（可选）** — 灵感可以带 \`angleId\`（创作角度）、\`personaIds\`（目标人物），或 \`parentId\` 挂到上一级灵感下。先 \`state\` 里读出现有的角度和人物 id。
3. **一键成稿** — \`produce {id, withImages?}\` 会异步跑完整流水线：策划案 → 标题、封面大字、事实、大纲 → 脚本/文章 → 封面、配图、分镜图。随后用 \`produce_status {id}\` 轮询，直到 \`production.status\` 是 done/failed/cancelled。成稿中途可以用 \`produce_cancel\` 取消。
   - 体裁由 \`draftFormat\` 决定（script 口播脚本 / article 文章），可用 ops 的 \`set_format {format}\` 切换。
   - 写作风格由 \`activeStyleId\` 决定，用 \`set_style {id}\` 切换；规则由 skills 里 status=active/exported 的条目生效。
   - 成稿完成后，想改标题/封面大字/正文，用 \`chat {message}\`（带 \`focusId\`），它会按工作台的对话逻辑改并重画受影响的图；不改图只改字也可以直接 \`ops update_production {id, article|title|coverText}\`（\`update_item\` 改的是灵感本身，不是成稿）。
   - 重画单张图用 \`produce_regen {id, target}\`，target 是 \`cover\`、\`image:0\`、\`shot:2\` 这类。没有接入生图模型时图会跳过，\`withImages:false\` 可以只出文字稿。
   - 成稿满意后用 \`produce_save {id}\` 保存到导出文件夹（脚本/封面/配图/分镜成文件）；\`produce_reveal {id}\` 在系统文件管理器里打开保存目录。
4. **排期** — \`ops schedule_item {id, scheduledAt, platform?}\`；scheduledAt 用 ISO 8601 带时区的时间，传 null 取消排期。排上后状态自动变待发布（draft/ready/outline→ready，没成稿的→outline）。
5. **发布与复盘** — 发布后用 \`ops set_status {id, status:"published"}\`（会自动记录发布时间）；用 \`ops add_metric {itemId, platform, date, views, likes, comments, shares, saves}\` 记数据，\`insights\` 看汇总（趋势、平台分布、排行、互动率）。\`skills_learn\` 从真实数据里提炼规则提案，\`skills_export\` 把生效的风格和规则导出成 DSH 技能。

## 其他常用能力

- **风格**：\`style_extract {text?|urls?[], name?}\` 从一段文字或最多 5 个链接提炼风格卡并设为当前风格。
- **账号**：\`account_refresh {id?, url, platform?, handle?}\` 抓取主页信息更新账号档案；\`monid_import {text}\` 用 Monid 导入平台账号（会花 Monid 余额，先确认）。
- **上传**：\`upload {path}\` 把本地图片/视频放进工作台素材库，返回 \`src\`，再 \`add_item {media:{src}, kind:"image"|"video"}\`。
- **设置**：\`settings\` 读当前设置（密钥只显示末四位），\`settings_update {patch}\` 改设置（生图接口、助手模型、导出目录、图片数量、语言等），\`settings_test\` 验证生图配置。生图来源 \`image.source\` 可选 \`http\`（图片 API）、\`tool\`（DSH 生成工具）、\`code\`（代码生图：不用模型和密钥，用本机无头浏览器把 HTML 渲染成图，提示词写 HTML 或纯文本要点即可）。设置里不要填真实密钥以外的未知字段。
- **其他**：\`chat_clear\` 清空工作台对话记录；\`undo\` 撤回最近一次改动（和界面上的撤销是同一个栈）；\`account_refresh\` 抓取主页信息更新账号档案；\`monid_status\` 查看 Monid 连接状态和余额（未安装/未配置密钥时返回对应状态）。

## ops 一览（\`ops {ops:[...], label?}\`）

- \`add_item {kind, title, body, tags[], status, scheduledAt, platform, url, angleId, personaIds, parentId, media}\`
- \`update_item {id, title?, body?, tags?, status?, platform?, angleId?, personaIds?, scheduledAt?, parentId?, media?}\`
- \`delete_item {id}\`
- \`schedule_item {id, scheduledAt, platform?}\`
- \`set_status {id, status}\`（${statusDoc}）
- \`save_draft {id, format: script|article, text, by?}\`
- \`update_production {id, title?, coverText?, article?}\`
- \`add_person/update_person/delete_person {id?, name?, role?, note?, traits?}\`
- \`add_angle/update_angle/delete_angle {id?, name?, hook?, prompt?}\`
- \`add_style/update_style/delete_style {id?, name?, ...风格字段}\`、\`set_style {id|null}\`、\`set_format {format}\`
- \`add_skill/update_skill/delete_skill {id?, name?, rule?, status?, confidence?, evidence?}\`
- \`add_metric {itemId?, platform, date?, views, likes, comments, shares, saves}\`
- \`add_account/update_account/delete_account {id?, platform, handle, url, followers, ...}\`
- \`clear_samples {}\` 清空示例数据

## 硬规矩

- 平台只能用：${PLATFORMS.join('、')}；状态只能是：${STATUSES.join('、')}；kind 只能是：${KINDS.join('、')}。
- 只动用户真实数据：示例数据（\`sample:true\`）不要当成用户的真实内容来改、来删；\`clear_samples\`、删除类操作、\`monid_import\`（花钱）、\`settings_update\`（改配置）这些不可逆或会产生费用的动作，先向用户确认再做。
- 写操作失败时 \`errors\` 会说明原因，照实转告用户，不要假装成功。
- 生成正文/标题时遵守用户的风格卡（\`activeStyleId\`）和生效规则（status 为 active/exported 的 skills）；它们会自动进入成稿提示词，你不需要自己再重复一遍。
- 成稿流水线是异步的：\`produce\` 返回 \`started: true\` 之后要轮询 \`produce_status\`，不要立刻说已经做完。
- 你可以在需要时用工具注入的当前时间（\`state\`、\`produce_status\` 返回的 \`at\` 字段），不要自己编日期。
- 返回体里的 \`state\` 是完整状态，长对话里不要反复把整个 state 塞回给用户；用 \`items\` 过滤，用 \`item {id}\` 取单条详情。`
  return zh
}

const OP_DOCS = `ops 里的每一项是对象，op 字段必填。字段名必须精确：
add_item / update_item / delete_item / schedule_item / set_status / save_draft / update_production /
add_person / update_person / delete_person / add_angle / update_angle / delete_angle /
add_style / update_style / delete_style / set_style / set_format /
add_skill / update_skill / delete_skill / add_metric / add_account / update_account / delete_account / clear_samples`

function toolDescription() {
  return [
    byLang(
      '操作 DeepSeek Harness 的「自媒体工作台」：记灵感、管理内容与状态、一键成稿（脚本/文章/标题/封面/配图/分镜）、排期、复盘数据、提炼风格、导入账号、改设置。每个界面操作都有对应 action，先调用 action=state 读取工作台现状。',
      'Operate the Media Desk plugin in DeepSeek Harness: capture inspirations, manage content and statuses, run one-click production (script/article, title, cover, figures, storyboard), schedule, review insights, extract styles, import accounts and change settings. Every UI operation has a matching action. Call action=state first to read the desk.',
    ),
    'actions: state | items | item | ops | chat | chat_clear | produce | produce_status | produce_regen | produce_cancel | produce_save | produce_reveal | capture_url | upload | undo | insights | account_refresh | monid_status | monid_import | style_extract | settings | settings_update | settings_test | skills_learn | skills_export',
    'Prefer action=ops for structured edits; write ops against the ids returned by state/items. Producing is async: poll produce_status until production.status is done/failed/cancelled. Destructive or paid actions (clear_samples, deletes, monid_import, settings_update) need the user\'s confirmation first.',
  ].join(' ')
}

const parameters = {
  type: 'object',
  properties: {
    action: {
      type: 'string',
      enum: ACTIONS,
      description: 'What to do. state reads everything compactly; items filters content; item returns one item with its full production; ops applies the workbench op list; chat runs the conversational assistant; produce starts one-click production and produce_status polls it.',
    },
    id: { type: 'string', description: 'Item id for item / produce / produce_status / produce_regen / produce_cancel / produce_save / produce_reveal / account_refresh. For ops it is ignored.' },
    ids: { type: 'array', items: { type: 'string' }, description: 'Item ids for produce (batch) or items (batch detail).' },
    target: { type: 'string', description: 'produce_regen target: "cover", "image:0".."image:N", or "shot:0"..' },
    withImages: { type: 'boolean', description: 'produce: whether to draw cover/figures/shots. Defaults to the workbench setting.' },
    message: { type: 'string', description: 'chat: the sentence to interpret (same as typing in the workbench chat).' },
    focusId: { type: 'string', description: 'chat: item the conversation is about.' },
    ops: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'ops: the workbench operations to apply, e.g. [{"op":"add_item","title":"...","body":"..."}].' },
    label: { type: 'string', description: 'ops: name shown in the workbench undo entry.' },
    undoable: { type: 'boolean', description: 'ops: false to skip the undo stack (default true).' },
    url: { type: 'string', description: 'capture_url / account_refresh: public http(s) URL.' },
    title: { type: 'string', description: 'capture_url: override the page title.' },
    note: { type: 'string', description: 'capture_url: your note to store as the item body.' },
    tags: { type: 'array', items: { type: 'string' }, description: 'capture_url: tags for the captured item.' },
    path: { type: 'string', description: 'upload: absolute path of a local image/video file.' },
    text: { type: 'string', description: 'chat / style_extract / monid_import: input text.' },
    urls: { type: 'array', items: { type: 'string' }, description: 'style_extract: up to 5 URLs of the author\'s public pages.' },
    name: { type: 'string', description: 'style_extract: preferred style name.' },
    platform: { type: 'string', description: 'account_refresh: platform name (公众号 / 小红书 / 抖音 / B站 / 视频号 / TikTok / Instagram / YouTube / X).' },
    handle: { type: 'string', description: 'account_refresh: account handle.' },
    status: { type: 'string', description: 'items: filter by status (idea/outline/draft/ready/published).' },
    kind: { type: 'string', description: 'items: filter by kind (image/video/web/quote/note).' },
    query: { type: 'string', description: 'items: filter by substring of title/body/tags.' },
    limit: { type: 'number', description: 'items: max rows (default 60).' },
    patch: { type: 'object', additionalProperties: true, description: 'settings_update: partial settings object.' },
    videoCover: { type: 'string', description: 'produce_save: optional data:image/jpeg;base64,... video cover.' },
  },
}

export function createMediaDeskTool({ service }) {
  return {
    name: 'media_desk',
    description: toolDescription(),
    parameters,
    output: {
      schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'] },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(input) {
      return dispatch(service, input)
    },
  }
}

const ok = (data) => ({ ok: true, ...data })
const fail = (error) => ({ ok: false, error: String(error?.message ?? error) })

function pickItem(item) {
  const out = briefItem(item)
  if (item.body && item.body.length > 200) out.body = item.body
  out.drafts = item.drafts ?? {}
  return out
}

function pickProduction(item) {
  const p = item.production
  if (!p) return null
  return {
    status: p.status, stage: p.stage, format: draftFormat(p.format), title: p.title, article: p.article, coverText: p.coverText,
    facts: p.facts ?? [], outline: p.outline ?? [], characters: p.characters ?? '', notice: p.notice ?? null, error: p.error ?? null,
    cover: p.cover ? { status: p.cover.status, prompt: p.cover.prompt, src: p.cover.src ?? null } : null,
    images: (p.images ?? []).map((row, i) => ({ no: i + 1, anchor: row.anchor, caption: row.caption, prompt: row.prompt, status: row.status, src: row.src ?? null })),
    shots: (p.shots ?? []).map(row => ({ no: row.no, shot: row.shot, visual: row.visual, voice: row.voice, seconds: row.seconds, prompt: row.prompt, status: row.status, src: row.src ?? null })),
    savedPath: p.savedPath ?? null, savedAt: p.savedAt ?? null, startedAt: p.startedAt ?? null, finishedAt: p.finishedAt ?? null,
    withImages: p.withImages,
  }
}

async function dispatch(service, input) {
  const action = String(input?.action ?? '')
  try {
    switch (action) {
      case 'state': {
        const { state } = await service.state()
        return ok({ state: compactState(state) })
      }
      case 'items': {
        const { state } = await service.state()
        let list = state.items
        if (input.status) list = list.filter(row => row.status === input.status)
        if (input.kind) list = list.filter(row => row.kind === input.kind)
        if (input.query) {
          const q = String(input.query).toLowerCase()
          list = list.filter(row => [row.title, row.body, row.source, ...(row.tags ?? [])].some(value => String(value ?? '').toLowerCase().includes(q)))
        }
        list = [...list].sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt)).slice(0, Math.min(200, Math.max(1, Number(input.limit) || 60)))
        return ok({ count: list.length, total: state.items.length, items: list.map(briefItem) })
      }
      case 'item': {
        const id = String(input.id ?? '')
        const { state } = await service.state()
        const item = state.items.find(row => row.id === id)
        if (!item) return fail(tr('找不到对象：{id}', { id }))
        return ok({ item: { ...pickItem(item), production: pickProduction(item) } })
      }
      case 'ops': {
        if (!Array.isArray(input.ops) || !input.ops.length) return fail(OP_DOCS)
        const result = await service.ops({ ops: input.ops, label: input.label, undoable: input.undoable })
        return ok({ receipts: result.receipts, errors: result.errors, state: compactState(result.state) })
      }
      case 'chat': {
        const result = await service.chat({ message: input.message, focusId: input.focusId })
        return ok({ answer: result.answer, actions: result.actions, modelOk: result.modelOk, modelError: result.modelError, state: compactState(result.state) })
      }
      case 'chat_clear': return ok({ state: compactState((await service.chatClear()).state) })
      case 'produce': {
        const ids = [...new Set([...(Array.isArray(input.ids) ? input.ids : []), input.id].filter(value => typeof value === 'string' && value))]
        if (!ids.length) return fail('produce 需要 id')
        const started = []
        for (const id of ids) {
          const result = await service.produce(id, input.withImages)
          started.push({ id, started: result.started, status: result.state.items.find(row => row.id === id)?.production?.status ?? null })
        }
        return ok({ started })
      }
      case 'produce_status': {
        const id = String(input.id ?? '')
        if (!id) return fail('produce_status 需要 id')
        const result = await service.productState(id)
        const { state } = await service.state()
        const item = state.items.find(row => row.id === id)
        return ok({ id, status: result.status, live: result.live, production: item ? pickProduction(item) : null })
      }
      case 'produce_regen': {
        if (!input.id || !input.target) return fail('produce_regen 需要 id 和 target')
        await service.produceRegen(input.id, input.target)
        return ok({ id: input.id, target: input.target, started: true })
      }
      case 'produce_cancel': {
        if (!input.id) return fail('produce_cancel 需要 id')
        return ok(await service.produceCancel(input.id))
      }
      case 'produce_save': {
        if (!input.id) return fail('produce_save 需要 id')
        const result = await service.produceSave(input.id, input.videoCover)
        return ok({ path: result.path, files: result.files, backups: result.backups })
      }
      case 'produce_reveal': {
        if (!input.id) return fail('produce_reveal 需要 id')
        return ok(await service.produceReveal(input.id))
      }
      case 'capture_url': {
        if (!input.url) return fail('capture_url 需要 url')
        const result = await service.captureUrl({ url: input.url, title: input.title, note: input.note, tags: input.tags })
        return ok({ id: result.id, receipts: result.receipts, errors: result.errors, state: compactState(result.state) })
      }
      case 'upload': {
        if (!input.path || typeof input.path !== 'string') return fail('upload 需要本地文件绝对路径 path')
        const result = await service.upload(input.path)
        return ok(result)
      }
      case 'undo': {
        const result = await service.undo()
        return ok({ label: result.label, canUndo: result.canUndo, undone: Boolean(result.label), state: compactState(result.state) })
      }
      case 'insights': return ok({ insights: await service.insights() })
      case 'account_refresh': {
        if (!input.url) return fail('account_refresh 需要 url')
        const result = await service.accountRefresh({ id: input.id, url: input.url, platform: input.platform, handle: input.handle })
        return ok({ errors: result.errors, fetchError: result.fetchError, accounts: result.state.accounts })
      }
      case 'monid_status': return ok({ status: await service.monidStatus() })
      case 'monid_import': {
        if (!input.text) return fail('monid_import 需要 text（账号主页链接或分享文案）')
        const result = await service.monidImport({ text: input.text })
        return ok({ platform: result.platform, nickname: result.nickname, count: result.count, added: result.added, cost: result.cost, styleName: result.styleName, styleError: result.styleError, accounts: result.state.accounts })
      }
      case 'style_extract': {
        const result = await service.styleExtract({ text: input.text, urls: input.urls, name: input.name })
        return ok({ id: result.id, failures: result.failures, activeStyleId: result.state.activeStyleId, styles: (result.state.styles ?? []).map(row => ({ id: row.id, name: row.name })) })
      }
      case 'settings': return ok({ settings: await service.settings() })
      case 'settings_update': {
        if (!input.patch || typeof input.patch !== 'object') return fail('settings_update 需要 patch 对象')
        return ok({ settings: await service.settingsUpdate(input.patch) })
      }
      case 'settings_test': return ok({ src: (await service.settingsTest()).src })
      case 'skills_learn': {
        const result = await service.skillsLearn()
        return ok({ added: result.added, skills: result.state.skills })
      }
      case 'skills_export': {
        const result = await service.skillsExport()
        return ok({ name: result.name, path: result.path, rules: result.rules })
      }
      default: return fail(`未知 action：${action || '(空)'}。可用：${ACTIONS.join(' / ')}`)
    }
  } catch (error) {
    return fail(error)
  }
}
