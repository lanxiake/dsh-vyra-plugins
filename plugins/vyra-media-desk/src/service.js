// 自媒体工作台的业务入口：界面请求和 Agent 工具都走这里，同一件事只有一套实现。
// 每个方法返回和 /media-desk/* 接口一致的形状；失败时抛出带 status 的 Error。
import { execFile } from 'node:child_process'
import { readFile, writeFile } from 'node:fs/promises'
import { extname, join } from 'node:path'
import { callModel, chatPrompts, extractJson, modelStatus } from './ai.js'
import { defaultExportDir, resolveExportDir, saveProduction } from './export.js'
import { harvest, harvestText } from './harvest.js'
import { localIntent } from './intents.js'
import { computeInsights, exportSkill, proposeRules } from './learn.js'
import { fetchAccount, importPosts, monidStatus, postsToMaterial, resolveAccount, saveCovers } from './monid.js'
import { applyOps, newId } from './ops.js'
import { applyRevision } from './produce.js'
import { imageTool } from './image-tool.js'
import { codeImageAvailable } from './code-image.js'
import { publicSettings } from './settings.js'
import { normalizeStyle, referenceExcerpt, stylePrompts } from './style.js'
import { dshHome } from './store.js'
import { platformName, tr } from './i18n.js'

const MIME_BY_EXT = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' }
const MAX_UPLOAD = 250_000_000

function httpError(message, status) {
  return Object.assign(new Error(message), { status })
}

/** 一次对话：模型优先，不可用时退回本地规则。 */
async function planTurn(ctx, state, message, focusId) {
  const snapshot = JSON.parse(JSON.stringify(state))
  const history = snapshot.chat.filter(row => (row.itemId ?? null) === (focusId ?? null))
  const { system, user } = chatPrompts(snapshot, message, { focusId, history })
  const editing = snapshot.items.find(row => row.id === focusId)?.production?.status === 'done'
  const wasDown = modelStatus.ok === false
  try {
    const { text, model } = await callModel(ctx, { system, user, maxTokens: editing ? 8000 : 2000, light: true, signal: AbortSignal.timeout(editing ? 240_000 : 90_000) })
    const plan = extractJson(text)
    if (typeof plan.reply !== 'string') plan.reply = tr('处理好了。')
    return { plan, engine: model, notice: null }
  } catch {
    const notice = wasDown ? null : tr('模型暂时用不了，先用本地规则处理。可以到设置里检查账号或密钥。')
    return { plan: localIntent(snapshot, message, { focusId }), engine: 'local', notice }
  }
}

/**
 * @param {{ctx: object, store: object, desk: object}} deps - 宿主上下文（取模型和生图工具）、存储和设置。
 */
export function createDeskService({ ctx, store, desk }) {
  const { settings, producer } = desk
  const publicOut = cfg => publicSettings(cfg, Boolean(imageTool(ctx)), codeImageAvailable())

  async function readState() {
    if (!desk.settled) { desk.settled = true; await producer.settleAll().catch(() => {}) }
    return store.read()
  }

  /** 提炼一张风格卡并设为当前风格。同一个账号再抓一次时更新原来那张。 */
  async function styleFromMaterial({ material, name, source, sourceUrls = [], failures = [], accountKey = null }) {
    let style
    try {
      const { system, user } = stylePrompts(material, name)
      const { text } = await callModel(ctx, { system, user, maxTokens: 1500, light: true, signal: AbortSignal.timeout(120_000) })
      style = normalizeStyle(extractJson(text), name)
    } catch (err) {
      throw httpError(tr('提炼风格需要文字模型：{error}', { error: err.message }), 502)
    }
    return store.mutate(tr('提炼风格「{name}」', { name: style.name }), (draft) => {
      const existing = accountKey ? (draft.styles ?? []).find(row => row.accountKey === accountKey) : null
      const id = existing?.id ?? newId('st')
      const row = { id, ...style, reference: referenceExcerpt(material), source, sourceUrls, ...(accountKey ? { accountKey } : {}), createdAt: existing?.createdAt ?? new Date().toISOString() }
      draft.styles = existing ? draft.styles.map(entry => (entry.id === id ? row : entry)) : [row, ...(draft.styles ?? [])]
      draft.activeStyleId = id
      return { id, failures, state: draft }
    })
  }

  return {
    state: async () => ({ state: await readState() }),

    async productState(id) {
      await producer.settle(id)
      const state = await store.read()
      const item = state.items.find(row => row.id === id)
      return { production: item?.production ?? null, status: item?.status, live: producer.status(id) }
    },

    settings: async () => ({ ...publicOut(await settings.read()), defaultExportDir: defaultExportDir() }),

    insights: async () => computeInsights(await store.read()),

    monidStatus: () => monidStatus(desk.monid),

    /** 和界面一样：执行一批 ops。 */
    async ops(body) {
      const label = typeof body.label === 'string' && body.label.trim() ? body.label : tr('操作')
      return store.mutate(label, (draft) => {
        const applied = applyOps(draft, body.ops)
        return { ...applied, state: draft }
      }, { undoable: body.undoable !== false })
    },

    async undo() {
      const label = await store.undoLast()
      return { label, state: await store.read(), canUndo: store.undo.length > 0 }
    },

    async upload(filePath) {
      const ext = extname(filePath).toLowerCase()
      const type = MIME_BY_EXT[ext]
      if (!type) throw httpError(tr('不支持这种文件：{type}', { type: ext || tr('未知') }), 415)
      const buffer = await readFile(filePath)
      if (buffer.length > MAX_UPLOAD) throw httpError(tr('内容太大'), 413)
      await store.read()
      const name = `${newId('f')}${ext === '.jpeg' ? '.jpg' : ext}`
      await writeFile(join(store.filesDir, name), buffer)
      return { src: `media-desk/files/${name}`, kind: type.startsWith('video/') ? 'video' : 'image' }
    },

    async chat(body) {
      const message = String(body.message || '').trim()
      if (!message) throw httpError(tr('消息为空'), 400)
      const focusId = typeof body.focusId === 'string' ? body.focusId : undefined
      const state = await readState()
      const { plan, engine, notice } = await planTurn(ctx, state, message, focusId)
      const cfg = await settings.read()
      const canDraw = producer.ready(cfg)
      // 只把真正改了数据的那一步放进撤销；问一句话不占撤销位
      const changed = await store.mutate(tr('对话：{text}', { text: message.slice(0, 18) }), (draft) => {
        const target = focusId ? draft.items.find(row => row.id === focusId) : null
        const production = target?.production?.status === 'done' ? target.production : null
        const ops = (Array.isArray(plan.ops) ? plan.ops : []).map((op) => {
          if (production && op?.op === 'update_item' && op.id === focusId && typeof op.title === 'string') return { op: 'update_production', id: focusId, title: op.title }
          return op
        })
        const { receipts, errors } = applyOps(draft, ops)
        let targets = []
        if (production && plan.revise) {
          const revision = applyRevision(production, plan.revise, { canDraw })
          receipts.push(...revision.receipts.map(text => ({ text })))
          errors.push(...revision.errors)
          targets = canDraw ? revision.targets : []
        }
        return { receipts, errors, targets, done: Boolean(production) }
      })
      const result = await store.mutate('对话记录', (draft) => {
        const { receipts, errors, targets, done } = changed
        const at = new Date().toISOString()
        const itemId = focusId ?? undefined
        const actions = (Array.isArray(plan.actions) ? plan.actions : [])
          .filter(a => a && ['produce', 'open', 'nav'].includes(a.type))
          .filter(a => !(a.type === 'produce' && (done && a.id === focusId || draft.items.find(row => row.id === a.id)?.production?.status === 'done')))
        draft.chat.push({ id: newId('c'), at, role: 'user', text: message, itemId })
        const answer = { id: newId('c'), at, role: 'assistant', text: plan.reply, receipts, errors, engine, notice, undoable: receipts.length > 0, itemId }
        draft.chat.push(answer)
        draft.chat = draft.chat.slice(-300)
        return { answer, actions, targets, state: draft, modelOk: modelStatus.ok, modelError: modelStatus.error }
      }, { undoable: false })
      if (canDraw) {
        await Promise.all(result.targets.map(target => producer.regenerate(focusId, target).catch(() => {})))
        return { ...result, state: await store.read() }
      }
      return result
    },

    async chatClear() {
      const state = await store.mutate('清空对话', (draft) => { draft.chat = []; return draft }, { undoable: false })
      return { state }
    },

    async produce(id, withImages) {
      const started = await producer.start(String(id), typeof withImages === 'boolean' ? { withImages } : {})
      return { started, state: await store.read() }
    },

    async produceCancel(id) {
      await producer.cancel(String(id))
      return { ok: true }
    },

    async produceRegen(id, target) {
      await producer.regenerate(String(id), target)
      return { state: await store.read() }
    },

    async produceSave(id, videoCover = null) {
      const cfg = await settings.read()
      const state = await store.read()
      const item = state.items.find(row => row.id === id)
      if (!item?.production?.article) throw httpError(tr('还没有可以保存的成稿'), 400)
      await store.read()
      // 视频封面由浏览器合成（画面叠大字），这里只接受 JPEG
      const match = /^data:image\/jpeg;base64,([A-Za-z0-9+/=]+)$/.exec(videoCover ?? '')
      const cover = match ? Buffer.from(match[1], 'base64') : null
      if (cover && !(cover[0] === 0xff && cover[1] === 0xd8)) throw httpError(tr('封面不是有效的图片'), 400)
      const saved = await saveProduction(item.production, { filesDir: store.filesDir, exportDir: resolveExportDir(cfg.exportDir), videoCover: cover })
      const next = await store.mutate('保存成稿', (draft) => {
        const target = draft.items.find(row => row.id === id)
        if (target?.production) {
          target.production.savedPath = saved.path
          target.production.savedHashes = saved.hashes
          target.production.savedAt = new Date().toISOString()
        }
        return draft
      }, { undoable: false })
      return { ...saved, state: next }
    },

    async produceReveal(id) {
      // 路径只取自保存记录，不接受请求里传来的路径
      const state = await store.read()
      const path = state.items.find(row => row.id === id)?.production?.savedPath
      if (!path) throw httpError(tr('还没有保存过'), 400)
      const command = process.platform === 'darwin' ? 'open' : process.platform === 'win32' ? 'explorer' : 'xdg-open'
      execFile(command, [path], () => {})
      return { path }
    },

    async captureUrl(body) {
      const url = String(body.url || '').trim()
      const info = await harvest(url)
      const op = { op: 'add_item', kind: 'web', title: body.title || info.title || url, body: body.note || info.description || '', url: info.url, source: info.siteName, tags: Array.isArray(body.tags) ? body.tags : [], media: info.image ? { src: info.image } : null }
      return store.mutate(tr('收藏《{title}》', { title: op.title.slice(0, 12) }), (draft) => {
        const { receipts, errors } = applyOps(draft, [op])
        return { receipts, errors, id: receipts[0]?.target, state: draft }
      })
    },

    async accountRefresh(body) {
      const url = String(body.url || '').trim()
      const now = new Date().toISOString()
      let patch
      try {
        const info = await harvest(url)
        patch = { url: info.url, title: info.title ?? undefined, description: info.description ?? undefined, avatar: info.image ?? undefined, fetchedAt: now, fetchError: '', ...(info.followers ? { followers: info.followers } : {}) }
      } catch (err) {
        patch = { url, fetchedAt: now, fetchError: err.message }
      }
      return store.mutate(tr('更新账号档案'), (draft) => {
        const op = body.id ? { op: 'update_account', id: body.id, ...patch } : { op: 'add_account', platform: body.platform ?? '', handle: body.handle ?? '', ...patch }
        const { errors } = applyOps(draft, [op])
        return { state: draft, errors, fetchError: patch.fetchError || null }
      })
    },

    async styleExtract(body) {
      const urls = (Array.isArray(body.urls) ? body.urls : []).map(row => String(row).trim()).filter(Boolean).slice(0, 5)
      const parts = [String(body.text ?? '').trim()].filter(Boolean)
      const failures = []
      for (const url of urls) {
        try {
          const page = await harvestText(url)
          if (page.text.length >= 80) parts.push(`${page.title ?? ''}\n${page.text}`)
          else failures.push(tr('{url}：页面上几乎没有文字，可能需要登录', { url }))
        } catch (err) {
          failures.push(tr('{url}：{error}', { url, error: err.message }))
        }
      }
      const material = parts.join('\n\n---\n\n')
      if (material.length < 80) {
        const reason = failures[0]
        throw httpError(failures.length ? tr('抓不到内容。{reason}。可以把内容直接贴进来。', { reason }) : tr('内容太少了，至少贴一段完整的文字'), 400)
      }
      const name = typeof body.name === 'string' ? body.name.trim().slice(0, 20) : ''
      const source = urls.length && parts.length === urls.length ? tr('链接') : urls.length ? tr('内容和链接') : tr('内容')
      return styleFromMaterial({ material, name, source, sourceUrls: urls, failures })
    },

    async monidImport(body) {
      if (desk.importing) throw httpError(tr('上一个账号还在导入，等它结束再试'), 409)
      desk.importing = true
      try {
        const account = await resolveAccount(body.text)
        const { posts, profile, cost } = await fetchAccount(account, desk.monid)
        const covers = await saveCovers(posts, account.platform, await store.read(), store.filesDir)
        const added = await store.mutate(tr('导入{platform}账号', { platform: platformName(account.platform) }), draft => importPosts(draft, { account, profile, posts, covers }).added)
        const nickname = profile.nickname || platformName(account.platform)
        let styleError = null
        const material = postsToMaterial(posts)
        if (material.length >= 80) {
          try {
            await styleFromMaterial({ material, name: nickname, source: tr('{platform}账号', { platform: platformName(account.platform) }), sourceUrls: [account.url], accountKey: `${account.platform}:${account.id}` })
          } catch (err) {
            styleError = err.message
          }
        } else {
          styleError = tr('这个账号的文字太少，提炼不出风格')
        }
        return { platform: account.platform, nickname, count: posts.length, added, cost, styleName: styleError ? null : nickname, styleError, state: await store.read() }
      } finally {
        desk.importing = false
      }
    },

    async settingsUpdate(patch) {
      const updated = await settings.update(patch)
      return { ...publicOut(updated), defaultExportDir: defaultExportDir() }
    },

    async settingsTest() {
      const cfg = await settings.read()
      if (!producer.ready(cfg)) throw httpError(tr(cfg.image.source === 'tool' ? '未找到订阅生图工具，或默认执行器不支持直接调用；请检查插件和执行器后刷新工作台' : cfg.image.source === 'code' ? '未检测到可用于代码生图的浏览器（Edge / Chrome / Chromium）' : '先填好接口地址、模型和密钥'), 400)
      await store.read()
      const { buffer, ext } = await producer.generate(cfg.image, 'A single paper boat on calm water, black and white pencil line art sketch, plain white paper background, no text.')
      const name = `${newId('t')}${ext}`
      await writeFile(join(store.filesDir, name), buffer)
      return { src: `media-desk/files/${name}` }
    },

    async skillsLearn() {
      const proposals = proposeRules(await store.read())
      if (!proposals.length) return { added: 0, state: await store.read() }
      const state = await store.mutate(tr('从数据中学习'), (draft) => {
        // 只用示例数据算出来的建议也算示例，清空示例时一起清掉，也不会被导出
        const fromSamples = !draft.metrics.some(metric => !metric.sample)
        const { receipts } = applyOps(draft, proposals.map(row => ({ op: 'add_skill', ...row, status: 'proposed' })))
        if (fromSamples) for (const receipt of receipts) { const skill = draft.skills.find(row => row.id === receipt?.target); if (skill) skill.sample = true }
        return draft
      })
      return { added: proposals.length, state }
    },

    async skillsExport() {
      const state = await store.read()
      const result = await exportSkill(state, dshHome())
      const next = await store.mutate('导出 Skill', (draft) => {
        applyOps(draft, draft.skills.filter(s => !s.sample && s.status === 'active').map(s => ({ op: 'update_skill', id: s.id, status: 'exported' })))
        return draft
      }, { undoable: false })
      return { ...result, state: next }
    },
  }
}
