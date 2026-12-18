// dsh-vyra-media-desk host 半片：/media-desk/* 接口、文件服务、Agent 工具和运行时技能。
// 业务逻辑都在 service.js，界面请求和 Agent 工具调的是同一套方法。
import { createReadStream } from 'node:fs'
import { stat, writeFile } from 'node:fs/promises'
import { dirname, extname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { assistantModelOverride, callModel, defaultSelection, modelInfo, modelStatus, setAssistantModel } from './ai.js'
import { createMediaDeskTool, mediaDeskSkill } from './agent.js'
import { generateImage } from './images.js'
import { generateToolImage, imageTool } from './image-tool.js'
import { codeImageAvailable, generateCodeImage } from './code-image.js'
import { createMonidRunner } from './monid.js'
import { Producer } from './produce.js'
import { createDeskService } from './service.js'
import { Settings, imageReady } from './settings.js'
import { Store } from './store.js'
import { currentLang, tr, withLang } from './i18n.js'
import { localizeSamples, samplesNeedLocale } from './seed.js'
import { createVersionCheck } from './version.js'
import { newId } from './ops.js'

const ASSETS_DIR = join(dirname(fileURLToPath(import.meta.url)), '..', 'assets')
const MAX_JSON = 4_000_000
const MAX_UPLOAD = 250_000_000
const MIME = { '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif', '.mp4': 'video/mp4', '.webm': 'video/webm', '.mov': 'video/quicktime' }
const UPLOAD_EXT = Object.fromEntries(Object.entries(MIME).filter(([ext]) => ext !== '.jpeg').map(([ext, type]) => [type, ext]))

function json(res, status, body) {
  res.statusCode = status
  res.setHeader('content-type', 'application/json; charset=utf-8')
  res.setHeader('cache-control', 'no-store')
  res.end(JSON.stringify(body))
}

async function readBuffer(req, limit) {
  const chunks = []
  let size = 0
  for await (const chunk of req) {
    size += chunk.length
    if (size > limit) throw Object.assign(new Error(tr('内容太大')), { status: 413 })
    chunks.push(chunk)
  }
  return Buffer.concat(chunks)
}

async function readJson(req) {
  const raw = await readBuffer(req, MAX_JSON)
  if (!raw.length) return {}
  try {
    return JSON.parse(raw.toString('utf8'))
  } catch {
    throw Object.assign(new Error(tr('请求不是有效的 JSON')), { status: 400 })
  }
}

/** 支持 Range，视频才能正常拖动和循环。 */
async function sendFile(req, res, file) {
  const type = MIME[extname(file).toLowerCase()]
  if (!type) return json(res, 404, { error: tr('不支持的文件类型') })
  let info
  try {
    info = await stat(file)
  } catch {
    return json(res, 404, { error: tr('文件不存在') })
  }
  res.setHeader('content-type', type)
  res.setHeader('accept-ranges', 'bytes')
  res.setHeader('cache-control', 'private, max-age=3600')
  res.setHeader('x-content-type-options', 'nosniff')
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '')
  if (range && (range[1] || range[2])) {
    const start = range[1] ? Number(range[1]) : Math.max(0, info.size - Number(range[2]))
    const end = range[1] && range[2] ? Math.min(Number(range[2]), info.size - 1) : info.size - 1
    if (start >= info.size || start > end) {
      res.statusCode = 416
      res.setHeader('content-range', `bytes */${info.size}`)
      return res.end()
    }
    res.statusCode = 206
    res.setHeader('content-range', `bytes ${start}-${end}/${info.size}`)
    res.setHeader('content-length', end - start + 1)
    return createReadStream(file, { start, end }).pipe(res)
  }
  res.statusCode = 200
  res.setHeader('content-length', info.size)
  if (req.method === 'HEAD') return res.end()
  return createReadStream(file).pipe(res)
}

function engineLabel(ctx) {
  const info = modelInfo(ctx)
  return info ? info.label : null
}

async function handleUpload(req, store, res) {
  const type = (req.headers['content-type'] || '').split(';')[0].trim().toLowerCase()
  const ext = UPLOAD_EXT[type]
  if (!ext) return json(res, 415, { error: tr('不支持这种文件：{type}', { type: type || tr('未知') }) })
  const buffer = await readBuffer(req, MAX_UPLOAD)
  await store.read()
  const name = `${newId('f')}${ext}`
  await writeFile(join(store.filesDir, name), buffer)
  return json(res, 200, { src: `media-desk/files/${name}`, kind: type.startsWith('video/') ? 'video' : 'image' })
}

/** 工作台的全部操作，HTTP 路由和 Agent 工具共用这一张表。 */
function actions(service) {
  return {
    ops: body => service.ops(body),
    undo: () => service.undo(),
    chat: body => service.chat(body),
    'chat/clear': () => service.chatClear(),
    produce: body => service.produce(body.id, body.withImages),
    'produce/cancel': body => service.produceCancel(body.id),
    'produce/regen': body => service.produceRegen(body.id, body.target),
    'produce/save': body => service.produceSave(body.id, body.videoCover),
    'produce/reveal': body => service.produceReveal(body.id),
    'style/extract': body => service.styleExtract(body),
    'monid/import': body => service.monidImport(body),
    settings: body => service.settingsUpdate(body),
    'settings/test': () => service.settingsTest(),
    'capture-url': body => service.captureUrl(body),
    'account/refresh': body => service.accountRefresh(body),
    'skills/learn': () => service.skillsLearn(),
    'skills/export': () => service.skillsExport(),
  }
}

async function route(ctx, store, desk, service, req, res) {
  const url = new URL(req.url || '/', 'http://local')
  const path = url.pathname.replace(/^\/media-desk\/?/, '')
  const method = req.method || 'GET'

  if ((method === 'GET' || method === 'HEAD') && path.startsWith('assets/')) {
    const name = path.slice('assets/'.length)
    if (!/^[\w.-]+$/.test(name)) return json(res, 400, { error: tr('路径无效') })
    return sendFile(req, res, join(ASSETS_DIR, name))
  }
  if ((method === 'GET' || method === 'HEAD') && path.startsWith('files/')) {
    const name = path.slice('files/'.length)
    if (!/^[\w.-]+$/.test(name)) return json(res, 400, { error: tr('路径无效') })
    await store.read()
    return sendFile(req, res, join(store.filesDir, name))
  }
  if (method === 'GET') {
    if (path === 'state') {
      // 示例数据跟着界面语言走；用户自己的内容不动
      const state = await store.read()
      if (samplesNeedLocale(state, currentLang())) await store.mutate('', draft => (localizeSamples(draft, currentLang()), draft), { undoable: false })
      const response = await service.state()
      return json(res, 200, { state: response.state, model: engineLabel(ctx), modelOk: modelStatus.ok, modelError: modelStatus.error, canUndo: store.undo.length > 0 })
    }
    if (path === 'production') return json(res, 200, await service.productState(url.searchParams.get('id') ?? ''))
    if (path === 'settings') return json(res, 200, await service.settings())
    if (path === 'models') {
      // 列出 Harness 里已接的提供方和它们公布的模型，给工作台的助手模型选择器用
      const llm = ctx.get('llm')
      const providers = llm ? await llm.listProviders() : []
      const settled = await Promise.allSettled(providers.map(async p => ({
        provider: p.id, name: p.name,
        models: (await llm.listModels(p.id)).map(m => ({ id: m.id, name: m.name || m.id })),
      })))
      return json(res, 200, {
        providers: settled.filter(r => r.status === 'fulfilled').map(r => r.value).filter(p => p.models.length),
        default: defaultSelection(ctx),
        current: assistantModelOverride(),
      })
    }
    if (path === 'insights') return json(res, 200, await service.insights())
    if (path === 'monid/status') return json(res, 200, await service.monidStatus())
    if (path === 'version') return json(res, 200, await desk.versionCheck.read())
    return json(res, 404, { error: tr('接口不存在') })
  }
  if (method !== 'POST') return json(res, 405, { error: tr('不支持的方法') })

  // 所有写操作都拒绝跨站请求
  const site = req.headers['sec-fetch-site']
  if (site && site !== 'same-origin' && site !== 'none') return json(res, 403, { error: tr('拒绝跨站请求') })

  if (path === 'upload') return handleUpload(req, store, res)
  const body = await readJson(req)
  const action = actions(service)[path]
  if (!action) return json(res, 404, { error: tr('接口不存在') })
  if (path === 'settings') {
    const before = modelInfo(ctx)
    const updated = await action(body)
    setAssistantModel(updated.assistant ?? { provider: '', model: '' })
    const after = modelInfo(ctx)
    // 换了模型，上一个模型的失败状态不再算数
    if (before?.provider !== after?.provider || before?.model !== after?.model) Object.assign(modelStatus, { ok: null, error: null })
    return json(res, 200, { ...updated, assistantEffective: modelInfo(ctx)?.label ?? null })
  }
  return json(res, 200, await action(body))
}

/**
 * Web 服务不会替插件路由鉴权，所以每个请求都要自己走一遍 Host/Origin 和登录凭证检查。
 * 拿不到鉴权服务时一律拒绝。
 * @param {object} ctx - Cordis 上下文。
 * @param {{headers: object}} req - HTTP 请求。
 * @returns {number|undefined} 拒绝时的状态码；可以继续时为 undefined。
 */
export function requestRejection(ctx, req) {
  const connection = ctx.get('connection')
  if (typeof connection?.requestRejection !== 'function') return 403
  return connection.requestRejection({ headers: req.headers })
}

export const name = 'dsh-vyra-media-desk'

export default {
  inject: ['webServer', 'connection'],
  apply(ctx) {
    const store = new Store()
    const settings = new Settings(store.root)
    const producer = new Producer({
      store, settings, callText: options => callModel(ctx, options),
      ready: saved => imageReady(saved, Boolean(imageTool(ctx)), codeImageAvailable()),
      generate: (image, prompt, options) => image.source === 'tool'
        ? generateToolImage(ctx, image, prompt, options)
        : image.source === 'code'
          ? generateCodeImage(image, prompt, options)
          : generateImage(image, prompt, options),
    })
    const desk = { settings, producer, monid: createMonidRunner(), versionCheck: createVersionCheck() }
    const service = createDeskService({ ctx, store, desk })
    // 启动时恢复用户在工作台里选过的助手模型
    settings.read().then(saved => setAssistantModel(saved.assistant)).catch(() => {})
    ctx.effect(() => ctx.webServer.register({
      kind: 'prefix',
      path: '/media-desk',
      handler: async (req, res) => {
        try {
          const rejection = requestRejection(ctx, req)
          if (rejection) {
            json(res, rejection, { error: tr('未授权') })
            return
          }
          await withLang(req.headers['x-media-desk-lang'], () => route(ctx, store, desk, service, req, res))
        } catch (err) {
          if (res.headersSent) {
            res.end()
            return
          }
          json(res, err.status || 500, { error: err.message })
        }
      },
    }), 'dsh-vyra-media-desk: /media-desk routes')

    // Agent 工具和运行时技能注册成可选依赖：没有这两个服务的组合照样能启动工作台。
    if (typeof ctx.inject === 'function' && typeof ctx.effect === 'function') {
      ctx.effect(() => ctx.inject(['tools'], (owner) => {
        if (typeof owner.tools?.register !== 'function') return
        owner.effect(() => owner.tools.register(createMediaDeskTool({ service })), 'dsh-vyra-media-desk: media_desk tool')
      }), 'dsh-vyra-media-desk: media_desk tool')
      ctx.effect(() => ctx.inject(['skills'], (owner) => {
        if (typeof owner.skills?.register !== 'function') return
        owner.effect(() => owner.skills.register(mediaDeskSkill()), 'dsh-vyra-media-desk: media-desk skill')
      }), 'dsh-vyra-media-desk: media-desk skill')
    }
  },
}
