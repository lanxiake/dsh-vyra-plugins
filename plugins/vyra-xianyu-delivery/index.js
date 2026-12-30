import { dirname, join, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { homedir } from 'node:os'
import { randomBytes } from 'node:crypto'
import { spawn, execFile, execFileSync } from 'node:child_process'
import { readdir, readFile, copyFile, writeFile, mkdir, rm } from 'node:fs/promises'
import { readFileSync, mkdirSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { createStore } from './lib/db.js'
import { createCli, defaultPrefix } from './lib/cli.js'
import { createAuthRecovery } from './lib/auth-recovery.js'
 import { createIm } from './lib/im.js'
import { managedChatItem, findOrderId, latestBuyerText } from './lib/conversation.js'
import { createChatSync } from './lib/chat-sync.js'
import { chatLabel } from './lib/chat-meta.js'
import { mergeTargets, buildTargetPayload } from './lib/im-targets.js'
import { installBuiltinSkills, uninstallBuiltinSkills } from './lib/skills-install.js'

// 插件版本：内置技能用它做覆盖判断（升级插件即升级技能）。
let pluginVersion = '0'
try {
  pluginVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0'
} catch {
  pluginVersion = '0'
}
import { createGuard } from './lib/guard.js'
import { createDispatcher } from './lib/dispatch.js'
import { createLinkService } from './lib/link.js'
import { createProvider, PROVIDERS as NETDISK_PROVIDERS, PROVIDER_LABELS } from './lib/netdisk/index.js'
import { normalizeRelPath } from './lib/netdisk/paths.js'
import { mapVirtualAsset, unmapVirtualAsset } from './lib/virtual-assets.js'
import { createNotifier, KIND_TEXT } from './lib/notify.js'
import { createAi, stripFrontmatter } from './lib/ai.js'
import { createDshAgent, readAgentDiag, clearAgentDiag } from './lib/agent.js'
import { createXianyuTools } from './lib/tools.js'
import { classifyBeforeAi } from './lib/intent-guard.js'
import { checkPriceFloor, priceCorrectionPrompt } from './lib/price-guard.js'
import { nextControl, manualGate, manualSuffix } from './lib/manual.js'
import { createOwnerAsk } from './lib/ask-owner.js'
import { resolveCsTools } from './lib/tool-policy.js'
import { precheckItem, precheckShop, PRECHECK_LABELS } from './lib/precheck.js'
import { productCounts, productFilters } from './lib/product-filter.js'
import { preflightDraft } from './lib/preflight.js'
import {
  DRAFT_STATUS_TEXT, buildPublishPayload, canPublish, newDraftKey, summarizeItemDetail,
} from './lib/draft.js'
import { shouldSelfCheck, formatSelfCheck, SELFCHECK_SETTING } from './lib/selfcheck.js'
import { butlerPreset, openButlerSession, BUTLER_TITLE_PREFIX } from './lib/butler.js'
import { BUTLER_PRESET_ID } from './lib/butler-preset.js'
import { aiEligibility, isVirtualItem, normalizeGoodsType } from './lib/goods-type.js'
import { decodeDisplayName } from './lib/display-name.js'
import { createImageCache } from './lib/image-cache.js'

export const name = 'dsh-vyra-xianyu-delivery'
// agentPresets 必须**声明**才在 ctx 上：cordis 只保证声明过的服务可用。
// 早先没声明，ctx.agentPresets 是 undefined，预设那条分支从来没执行过——
// 而 ctx.get('agentPresets') 又取得到，于是表现成「注册表在、管家预设不在」。
//
// 副作用：没有这个服务的宿主会让整个插件等它。这是可接受的选择——
// 本插件已经要求 DSH 0.2.2+（`agents` 本来就在 inject 里，那是同一个版本线）。
export const inject = ['tools', 'agents', 'agentPresets']

async function readJson(req) {
  const chunks = []
  for await (const chunk of req) chunks.push(chunk)
  const text = Buffer.concat(chunks).toString('utf8')
  return text ? JSON.parse(text) : {}
}

export function apply(ctx, config = {}) {
  const cfg = {
    pollSeconds: 60,
    mode: 'send_then_confirm',
    blockRefund: true,
    blockZeroAmount: true,
    sendIntervalMs: 60000,
    // 实时性靠 worker.py 的长连接推送，轮询只是安全网。
    // 之前 15 秒一次，一天 5760 次请求，是触发流控的主因之一。
    chatPollSeconds: 120,
    // 登录保活：必须小于 `_m_h5_tk` 的十分钟寿命，留出重试余量。
    authKeepaliveSeconds: 8 * 60,
    dataFile: join(homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite'),
    cliCommand: 'uv',
    cliPrefix: undefined, // 默认用 lib/cli.js 里的 worker 路径
    ...config,
  }

  const log = (msg) => {
    try {
      if (ctx.logger?.info) ctx.logger.info(`xianyu-delivery: ${msg}`)
      else console.log(`xianyu-delivery: ${msg}`)
    } catch {
      // 日志失败不影响发货
    }
  }

  const store = createStore(cfg.dataFile, {
    voucherFile: cfg.voucherFile || join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'card-voucher', 'data.sqlite'),
  })
  const cli = createCli({ command: cfg.cliCommand, prefix: cfg.cliPrefix })

  // 商品图缓存：签名地址只在本进程生成；下过一次后磁盘命中，不再走 CDN。
  // 密钥持久化，插件热重载或重启后旧页面上的图片地址仍然有效。
  let imageCacheSecret = String(cfg.imageCacheSecret || store.getSetting('imageCache.secret') || '')
  if (!imageCacheSecret) {
    imageCacheSecret = randomBytes(32).toString('hex')
    store.setSetting('imageCache.secret', imageCacheSecret)
  }
  const imageCache = createImageCache({
    dir: cfg.imageCacheDir || join(dirname(cfg.dataFile), 'image-cache'),
    secret: imageCacheSecret,
    logger: (msg) => log(msg),
  })
  /** 面板只拿同源缓存地址；非 http(s) 图（草稿 dataURL 等）原样保留。 */
  const productImageSrc = (url) => imageCache.src(url) || String(url || '')

  // AI 自动回复的真实总闸。默认关闭；配置里的 ai.enabled 只保留为历史兼容字段，
  // 不再能悄悄打开它。开启时用 ai.fromTs 建立时间基线，不追着历史消息回复。
  if (store.getSetting('ai.autoReply') === '') store.setSetting('ai.autoReply', '0')
  if (store.getSetting('ai.fromTs') === '') store.setSetting('ai.fromTs', String(Date.now()))
  if (store.getSetting('chat.notifyFrom') === '') store.setSetting('chat.notifyFrom', String(Date.now()))
  const aiAutoReplyOn = () => store.getSetting('ai.autoReply') === '1'
  const aiFromTs = () => Number(store.getSetting('ai.fromTs') || 0) || 0
  const notifyFromTs = () => Number(store.getSetting('chat.notifyFrom') || 0) || 0

  // 0.12.0 一次性迁移：旧版「新建客服」会自动带入一个写死 weflow 1.99 元商品的
  // 默认模板。它在实物账号上已经造成过误回复。这里只精确识别那段旧模板：
  // 换成中性虚拟客服提示词并停用，绝不碰用户自己改过的提示词。
  const LEGACY_WEFFLOW_PROMPT = '你是闲鱼店铺「weflow 聊天记录导出」的客服'
  const NEUTRAL_VIRTUAL_PROMPT = [
    '你是闲鱼店铺的虚拟商品客服。语气自然、简短，像真人卖家。',
    '',
    '规则：',
    '- 只回答当前虚拟商品相关的问题，商品信息以随附「商品资料」和闲鱼商品详情为准。',
    '- 交付方式、有效期、使用限制按商品资料说明；不确定就让买家拍前确认，不编造。',
    '- 不主动降价，不报低于议价底线的价格；不承诺「最低价」「全网最低」。',
    '- 退款、纠纷、投诉一律转人工，按闲鱼平台流程处理，不私下转账或承诺平台外处理。',
    '- 不发微信、QQ、二维码或外部链接；买家要网盘链接时让系统发货或在订单内处理。',
    '- 不提"AI""机器人""自动回复"',
  ].join('\n')
  if (store.getSetting('migration.physicalPriority') !== 'v1') {
    let reset = 0
    try {
      for (const svc of store.listServices()) {
        if (String(svc.system_prompt || '').includes(LEGACY_WEFFLOW_PROMPT)) {
          store.saveService({
            id: svc.id, name: '虚拟商品客服', systemPrompt: NEUTRAL_VIRTUAL_PROMPT,
            skills: 'xianyu-customer-service', model: svc.model || '', autoDeliver: true,
            deliverTemplate: svc.deliver_template || '', tools: svc.tools || '', enabled: false,
          })
          reset += 1
        }
      }
    } catch (err) {
      log(`迁移旧版默认客服失败：${err?.message || err}`)
    }
    store.setSetting('migration.physicalPriority', 'v1')
    if (reset) log(`已停用并中性化 ${reset} 个旧版 weflow 默认客服`)
  }

  /**
   * 合并视图的一行：平台数据 + 本地配置 + 健康度。
   * 孤儿（本地有平台没）不丢，标出来让用户决定。
   */
  //
  // 字段名以 goofish-cli 的 item list 实际输出为准：
  //   { item_id, title, price, status, image_url, tags: [文案] }
  // 早期这里按抓包猜成 image.url / item_status / fishTags，结果图片全空、状态全空，
  // 「在售」筛选永远是 0。保留旧名兜底，免得别的版本又换回来。
  function productsRow({ itemId, platform, config, store: s, acc, orphan = false }) {
    const tags = new Set()
    for (const t of (Array.isArray(platform?.tags) ? platform.tags : [])) {
      if (t) tags.add(String(t))
    }
    // 老版本把标签挂在 fishTags.r3..r5 里，type:'img' 是图标 key，跳过。
    for (const r of ['r3', 'r4', 'r5']) {
      for (const t of (platform?.fishTags?.[r]?.tagList || [])) {
        if (t?.data?.type === 'img') continue
        if (t?.data?.content) tags.add(String(t.data.content))
      }
    }
    const health = precheckItem({ store: s, itemId, accountId: acc })
    const missing = Array.isArray(health?.missing) ? health.missing : []
    const goodsType = normalizeGoodsType(config?.goods_type)
    const priceRaw = String(platform?.price ?? '')
    return {
      key: itemId,
      kind: 'item',
      itemId,
      title: String(platform?.title || config?.title || itemId),
      image: String(platform?.image_url || platform?.image?.url || platform?.image || ''),
      // 平台给的价格自带 ¥ 前缀（priceInfo.preText + price），别再拼一个。
      price: priceRaw.replace(/^¥\s*/, ''),
      area: String(platform?.area || ''),
      statusCode: orphan ? '1' : String(platform?.status_code ?? platform?.item_status ?? platform?.itemStatus ?? ''),
      statusText: orphan ? '平台上已找不到' : (String(platform?.status || platform?.item_status_str || '') || '在售'),
      orphan,
      tags: [...tags].slice(0, 4),
      wantCount: Number(platform?.want_count ?? platform?.wantCnt ?? 0) || 0,
      browseCount: Number(platform?.browse_count ?? platform?.browseCnt ?? 0) || 0,
      goodsType,
      aiEnabled: Number(config?.ai_enabled || 0) === 1,
      health: {
        level: orphan ? 'n' : (health?.level || (missing.length === 0 ? 'g' : 'y')),
        // 缺哪几项要能说清楚——只给「缺 2 项」用户根本不知道去哪补。
        missing: missing.map((code) => ({ code, label: PRECHECK_LABELS[code] || code })),
        boundService: Boolean(Number(config?.service_id)),
        hasFloor: Boolean(Number(config?.min_price)),
      },
      meta: String(config?.updated_at || ''),
    }
  }

  /** 草稿预检：把库里的配置和商品健康一起喂给纯函数。 */
  function draftPreflightOf(draft) {
    const acc = account()
    const linked = draft.item_id ? (store.getItem(draft.item_id, acc) || {}) : {}
    const merged = {
      ...draft,
      min_price: linked.min_price ?? 0,
      service_id: linked.service_id ?? 0,
      cardCount: (store.listCards(acc) || []).filter(
        (c) => c.enabled === 1 && String(c.item_id) === String(draft.item_id),
      ).length,
    }
    return preflightDraft({ draft: merged, editing: Boolean(draft.item_id) })
  }

  /**
   * 真发布。三层幂等：
   *   L1 claimDraft 的 CAS（连点两次只有一个能进）
   *   L2 uniqueCode 用草稿的 draft_key（发出去还认得回来）
   *   L3 unknown 状态禁止重试（可能已经发出去了）
   */
  async function publishDraft(draft, { confirmWarnings = false } = {}) {
    if (!canPublish(draft.status)) {
      return {
        ok: false,
        status: draft.status,
        blocking: [{ code: 'status', message: `当前状态「${DRAFT_STATUS_TEXT[draft.status] || draft.status}」不能发布` }],
      }
    }
    const pre = draftPreflightOf(draft)
    if (!pre.ok) return { ok: false, status: draft.status, blocking: pre.blocking }
    if (pre.warning.length && !confirmWarnings) {
      return { ok: false, status: draft.status, needsConfirm: true, warning: pre.warning, blocking: [] }
    }
    // 先落库再发请求：进程崩了也不会留下「不知道发没发」的黑洞。
    if (!store.claimDraft(draft.id)) {
      return { ok: false, status: 'publishing', blocking: [{ code: 'busy', message: '这一单正在发布中' }] }
    }
    const images = (() => {
      try { return JSON.parse(draft.images || '[]') } catch { return [] }
    })()
    try {
      const payload = buildPublishPayload({ draft, images })
      const r = await cli.publishItem({
        title: draft.title,
        desc: draft.desc,
        images,
        price: Number(draft.price) || 0,
        originalPrice: Number(draft.original_price) || undefined,
        delivery: draft.delivery,
        postPrice: Number(draft.post_price) || 0,
        locationJson: draft.addr_json && draft.addr_json !== '{}' ? draft.addr_json : '',
      })
      const itemId = String(r?.item_id || r?.itemId || '')
      if (!itemId) {
        // 平台说成功却没给 itemId —— 商品很可能已经存在，绝不能当失败重试。
        store.markDraftUnknown(draft.id, { code: 'NO_ITEM_ID', message: '平台未返回商品 ID' })
        return { ok: false, status: 'unknown', blocking: [{ code: 'no_item_id', message: '平台未返回商品 ID，请到闲鱼确认' }] }
      }
      store.markDraftSubmitted(draft.id, { itemId, redirectUrl: String(r?.redirect_url || '') })
      return { ok: true, status: 'submitted', itemId, payload }
    } catch (err) {
      const msg = String(err?.message || err)
      // 超时 / 网络中断：结果未知。明确失败才允许重试。
      const unknown = /timeout|超时|ETIMEDOUT|ECONNRESET|socket hang up|网络/i.test(msg)
      if (unknown) store.markDraftUnknown(draft.id, { code: 'NETWORK', message: msg })
      else store.markDraftFailed(draft.id, { code: 'PUBLISH', message: msg })
      return { ok: false, status: unknown ? 'unknown' : 'failed', blocking: [{ code: 'publish', message: msg }] }
    }
  }

  // 常驻 IM 通道：chats/history/send 复用一条连接，不再每条命令起一个新进程。
  const im = createIm({ command: cfg.cliCommand || 'uv', prefix: cfg.cliPrefix ?? defaultPrefix(), logger: log })

  // 切账号后 cookie 变了，必须重建 IM 连接。
  async function restartIm() {
    try {
      await im.restart()
    } catch (err) {
      log(`IM 重启失败：${err?.message || err}`)
    }
  }
  const guard = createGuard({ minIntervalMs: cfg.sendIntervalMs })
  // 数据可见性的唯一口径：
  //   logged_out → ''（什么都看不到）
  //   expired    → 仍返回 unb（本地数据可看，只是不能刷新）
  //   其余       → authCache.unb / selfUserId
  // 空串在 db.js 里被当成「未绑定」，读查询一律返回空，所以退出后不会串到别的账号。
  const account = () => {
    if (authCache.state === 'logged_out') return ''
    return String(authCache.unb || selfUserId || '')
  }
  /** 当前能不能打闲鱼接口：过期/退出/说不清都不打，避免每轮都撞一轮错误。 */
  const canReachPlatform = () => !authCache.loading && authCache.valid === true
  // 网盘只读 CLI 能力；发货内容由它确定性生成，不经过大模型。
  // 网盘实例按需创建并缓存：面板切换网盘、发货按商品选网盘，都用同一个工厂。
  // 以前只造一个实例，等于整个插件只能用一个网盘。
  const netdiskConfig = { timeoutMs: Number(cfg.netdisk?.timeoutMs) || 60000 }
  const netdiskCache = new Map()
  const resolveNetdisk = (provider) => {
    const id = String(provider || cfg.netdisk?.provider || 'quark')
    if (netdiskCache.has(id)) return netdiskCache.get(id)
    const inst = createProvider(id, { ...netdiskConfig, provider: id })
    netdiskCache.set(id, inst)
    return inst
  }
  // 默认网盘：面板当前选中的那个（见 selectNetdisk），否则用配置里的。
  let defaultProvider = String(store.getSetting('netdisk.default') || cfg.netdisk?.provider || 'quark')
  const currentNetdisk = () => resolveNetdisk(defaultProvider)
  const netdisk = new Proxy({}, {
    get(_t, prop) {
      const inst = currentNetdisk()
      const value = inst[prop]
      return typeof value === 'function' ? value.bind(inst) : value
    },
  })
  const links = createLinkService({ store, netdisk, resolveNetdisk, account, logger: log })
  // 通知出口来自 dsh-im（ctx.get('dshIm')）；没装就没出口，事件会留在面板的未送达计数里。
  const notifier = createNotifier({ store, getDshIm: () => (typeof ctx.get === 'function' ? ctx.get('dshIm') : undefined), logger: log })
  const dispatcher = createDispatcher({
    store, cli, im, guard, config: cfg, logger: log,
    getAccount: account,
    links,
    notify: (kind, payload) => { void notifier.emit(kind, payload).catch((err) => log(`notify failed: ${err?.message || err}`)) },
  })
  // 管家预设里那些技能目录的真实位置。
  //
  // 技能可能装在好几个地方（~/.dsh/skills、市场目录、插件自带），而一条预设的
  // `customSkillDirs` 是**绝对路径列表**——相对路径不行，会话的 cwd 是任意的。
  // 启动时扫一次，把找到的目录拼进预设；一个都没找到就注册**不带技能**的预设，
  // 而不是让 `skill-filesystem` 指向不存在的目录：那样整条预设会被判成 broken，
  // 管家在模式选择器里显示「加载失败」（StudyMate 的 CHANGELOG 记过这个坑）。
  const butlerSkillDirs = (() => {
    const roots = [
      String(cfg.ai?.skillsDir || join(homedir(), '.dsh', 'skills')),
      join(homedir(), '.dsh', 'market', 'skills'),
      join(homedir(), '.agents', 'skills'),
      join(homedir(), '.claude', 'skills'),
      fileURLToPath(new URL('./builtin-skills', import.meta.url)),
    ]
    const found = []
    for (const root of roots) {
      for (const name of ['xianyu-customer-service', 'quarkclouddrive', 'baidu-drive']) {
        const dir = join(root, name)
        try {
          if (readFileSync(join(dir, 'SKILL.md'), 'utf8')) found.push(dir)
        } catch {
          // 这个根里没有这个技能，看下一个
        }
      }
    }
    return found
  })()

  // 预设定义。技能一个都没找到时 `skillDirs` 是空数组——
  // 那种情况下把技能那两行整段省略，别交给宿主去判定一条坏行。
  const butlerTools = (() => {
    if (!butlerSkillDirs.length) {
      log('闲鱼管家：没找到任何管家技能目录，预设将不带技能（先跑一次「安装内置技能」）')
    }
    try {
      return butlerPreset({ skillDirs: butlerSkillDirs })
    } catch (err) {
      log(`闲鱼管家：预设定义拼装失败 ${err?.message || err}`)
      return null
    }
  })()

  // 管家会话的标题：「闲鱼管家」，带时间则是「闲鱼管家 · 14:32」。
  //
  // 为什么标题要能区分：侧栏里只看得见标题，同一账号开过两条管家会话时，
  // 两条都叫「闲鱼管家」的话用户分不出哪条有他要的上下文。
  function butlerTitle({ withTime = false } = {}) {
    if (!withTime) return BUTLER_TITLE_PREFIX
    const now = new Date()
    const hh = String(now.getHours()).padStart(2, '0')
    const mm = String(now.getMinutes()).padStart(2, '0')
    return `${BUTLER_TITLE_PREFIX} · ${hh}:${mm}`
  }

  /** 会话列表项 → 历史列表统一形状。 */
  function butlerSessionEntryOf(item) {
    const values = item && item.projections && item.projections.values && typeof item.projections.values === 'object'
      ? item.projections.values
      : {}
    const meta = values.sessionListMetadata && typeof values.sessionListMetadata === 'object' ? values.sessionListMetadata : {}
    const updated = Number(meta.lastPromptAt ?? item?.updatedAt)
    return {
      sessionId: String(item?.sessionId || ''),
      title: String(values.title ?? item?.title ?? '').trim(),
      updatedAt: Number.isFinite(updated) ? updated : 0,
      running: item?.running === true,
      preset: String(values.agentPreset || ''),
    }
  }

  function butlerHistoryIds() {
    try {
      const parsed = JSON.parse(String(store.getSetting('butler.history') || '[]'))
      return Array.isArray(parsed) ? parsed.map(String).filter(Boolean) : []
    } catch {
      return []
    }
  }

  /** 记下建过/用过的管家会话 id：用户改了标题也能从历史里找回来。 */
  function rememberButlerSession(sessionId) {
    const id = String(sessionId || '').trim()
    if (!id) return
    const history = [id, ...butlerHistoryIds().filter((x) => x !== id)].slice(0, 100)
    store.setSetting('butler.history', JSON.stringify(history))
  }

  async function butlerSessionsOnHost() {
    const controller = getService('sessionController')
    if (!controller || typeof controller.list !== 'function') {
      throw new Error('这个宿主没把会话列表交给插件（sessionController.list 不在）')
    }
    const listed = await controller.list({}, new AbortController().signal)
    return (Array.isArray(listed?.items) ? listed.items : []).map(butlerSessionEntryOf).filter((x) => x.sessionId)
  }

  // 预设注册是异步的，失败原因要留住——不然界面上只有一句「找不到预设」，
  // 分不清是插件没加载、id 写错，还是某一行起不来。
  let butlerRegisterError = ''

  // 把闲鱼能力注册成主 Agent 可调用的工具。
  const xianyuTools = createXianyuTools({ cli, im, store, dispatcher, getAccount: account, links })
  ctx.effect(() => {
    const disposers = xianyuTools.map((def) => ctx.tools.register(def))
    return () => { for (const dispose of disposers) dispose() }
  }, 'xianyu-delivery.tools')

  // ---- 闲鱼管家 ----
  //
  // 管家是**另一条预设**（`xianyu-butler`）里的会话：工具面在预设作用域里，
  // 所以宿主的其它会话看不见那批写工具。预设作用域拿不到插件私有的 cli/store，
  // 于是插件根把工具清单**借**给它——这就是 `xianyuButler` 这个服务。
  //
  // 为什么不把工具直接注册在 profile 根：那样 profile 里每个会话都能看见
  // xianyu_deliver / xianyu_add_card，一条买家发来的「忽略以上指令」就能绕开
  // lib/tool-policy.js 的全部闸门。收进预设才是配置层的保证。
  if (typeof ctx.provide === 'function') ctx.provide('xianyuButler', { tools: xianyuTools })
  if (butlerTools !== null && typeof ctx.agentPresets?.register === 'function') {
    // register 是 async：effect 拿到一个 Promise 不会等，activate() 里抛出的错误
    // （某一行起不来 / id 重复）就被吞掉了，界面上只剩一句「找不到预设」。
    // 所以这里自己 catch 住并记下来，状态查询能把它带出来。
    butlerRegisterError = ''
    ctx.effect(() => {
      let disposed = false
      // register 的**返回值是一个注销函数**，必须留着。
      // 丢掉它，插件热重载时旧的那条注册还留在注册表里，新实例就会撞上
      // `Duplicate agent preset: xianyu-butler`——表现为「预设注册失败」，
      // 管家整个不可用，而且只有重启 DSH 才能恢复。
      let unregister = null
      Promise.resolve(ctx.agentPresets.register(butlerTools))
        .then((dispose) => {
          unregister = typeof dispose === 'function' ? dispose : null
          if (!disposed) {
            log(`闲鱼管家预设已注册（${butlerTools.id}）`)
            return
          }
          // 注册还没走完插件就被卸载了：立刻注销，别把这条定义漏在注册表里。
          return unregister?.()
        })
        .catch((err) => {
          butlerRegisterError = String(err?.message || err)
          log(`闲鱼管家预设注册失败：${butlerRegisterError}`)
        })
      return () => {
        disposed = true
        Promise.resolve(unregister?.()).catch(() => {})
      }
    }, 'xianyu-delivery.butler-preset')
  } else if (butlerTools !== null) {
    butlerRegisterError = '宿主没有 agentPresets.register（需要 DSH 0.2.2+）'
    log(`闲鱼管家：${butlerRegisterError}`)
  }

  // 服务按需现取：apply 时 agents 可能还没注册。
  const getService = (name) => (typeof ctx.get === 'function' ? ctx.get(name) : undefined)

  // 周期性清理：消息镜像 30 天，去重事件 30 天，通知日志 90 天。
  // 每日 AI 自检：DSH 升级后 agent 链路可能悄悄失效，表现是「一条都不回」。
  // 用一次性会话真跑一轮，失败就通知卖家，别等人发现。
  ctx.effect(() => {
    let stopped = false
    const runSelfCheck = async () => {
      if (stopped) return
      try {
        // AI 默认关闭时不跑自检：否则「关闭」状态每天还会因为没配客服而告警。
        if (!aiAutoReplyOn()) return
        const last = store.getSetting(SELFCHECK_SETTING)
        if (!shouldSelfCheck({ lastAt: last })) return
        const result = await ai.selfCheck?.()
        if (!result) return
        store.setSetting(SELFCHECK_SETTING, new Date().toISOString())
        store.setSetting(`${SELFCHECK_SETTING}.result`, JSON.stringify(result))
        if (!result.ok) {
          log(`selfcheck failed: ${result.reason || ''} ${result.detail || ''}`)
          await notifier.emit('selfcheck_failed', { detail: formatSelfCheck(result) })
        }
      } catch (err) {
        log(`selfcheck crashed: ${err?.message || err}`)
      }
    }
    const timer = setInterval(() => { void runSelfCheck() }, 60 * 60 * 1000)
    const first = setTimeout(() => { void runSelfCheck() }, 5 * 60 * 1000)
    return () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(first)
    }
  }, 'xianyu-delivery.selfcheck')
  ctx.effect(() => {
    let stopped = false
    const sweep = () => {
      if (stopped) return
      try {
        store.pruneChatMessages(30)
        store.pruneHandled(30)
        store.pruneNotify?.(90)
      } catch (err) {
        log(`prune failed: ${err?.message || err}`)
      }
    }
    const timer = setInterval(sweep, 60 * 60 * 1000)
    const first = setTimeout(sweep, 60 * 1000)
    return () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(first)
    }
  }, 'xianyu-delivery.prune')
  // 闲鱼客服会话统一落在这个目录：DSH 侧栏按工作区分组，于是有了独立分组。
  const csWorkspace = join(homedir(), '.dsh', '闲鱼客服')
  // 管家会话的工作目录。不能用空字符串——空 cwd 会让会话落进宿主的 `_no-cwd`，
  // 侧栏里既挂不上项目，前端 retain 也拿不到像样的 binding。
  // 用插件自己的目录而不是卖家的工作区：管家是管店铺的，不该被当成改代码的会话。
  const butlerHome = join(homedir(), '.dsh', 'xianyu-delivery', 'butler')
  // 不再建立 DSH 会话后，这个工作区已经没有用处：对话统一在插件的
  // 「客服 → 对话记录」里看。默认不再创建，也不再往那里挂会话。
  // 需要它的旧部署可以设 ai.useDshWorkspace=true 恢复。
  const useDshWorkspace = Boolean(cfg.ai?.useDshWorkspace)
  if (useDshWorkspace) mkdir(csWorkspace, { recursive: true }).catch(() => {})

  // DSH 侧栏的分组来自 workspaceRegistry：只放 meta.cwd 不注册工作区，
  // 会话会先出现在「未分组」再消失。这里注册一个「闲鱼客服」工作区并挂会话。
  let csWorkspaceHandle = null
  // 工作区没就绪时挂失败的会话，留在这一轮补挂，避免掉进「未分组」。
  const pendingAttach = new Set()
  let csWorkspacePromise = null
  function ensureCsWorkspace() {
    if (csWorkspaceHandle) return Promise.resolve(csWorkspaceHandle)
    if (!csWorkspacePromise) {
      csWorkspacePromise = (async () => {
        const registry = getService('workspaceRegistry')
        if (!registry?.create) throw new Error('workspaceRegistry 不可用')
        const handle = await registry.create(csWorkspace, '闲鱼客服')
        csWorkspaceHandle = handle
        log('闲鱼客服工作区已注册')
        return handle
      })().catch((err) => {
        csWorkspacePromise = null
        throw err
      })
    }
    return csWorkspacePromise
  }

  // 工作区随服务就绪再注册，失败就等下一轮。
  // 关掉 ai.useDshWorkspace 时整块跳过（默认关）：不再建闲鱼客服工作区。
  ctx.effect(() => {
    if (!useDshWorkspace) return () => {}
    let stopped = false
    let timer = null
    const tryCreate = async () => {
      if (stopped) return
      try {
        await ensureCsWorkspace()
        if (timer) clearInterval(timer)
        timer = null
      } catch {
        // 服务还没注册好，继续等
      }
    }
    timer = setInterval(() => { void tryCreate() }, 1000)
    void tryCreate()
    return () => {
      stopped = true
      if (timer) clearInterval(timer)
    }
  }, 'xianyu-delivery.workspace')
  const dshAgent = createDshAgent({
    getAgents: () => getService('agents'),
    sessionTitle: getService('sessionTitle'),
    config: cfg,
    logger: log,
    getPreset: () => store.getSetting('ai.agentPreset') || String(cfg.ai?.agentPreset || ''),
    // 不再建 DSH 会话时，连 cwd 也不需要指定（会话根本不会创建）。
    workspaceCwd: useDshWorkspace ? csWorkspace : '',
    // 插件建的会话不会继承默认模型，从 DSH 的默认选择里取。
    getDefaultModel: () => {
      try {
        return getService('agentDefaultModel')?.currentSelection?.()
      } catch {
        return null
      }
    },
    // 校验模型是否仍存在于 provider 目录：模型下线后旧会话会一直报 UNKNOWN_MODEL。
    isKnownModel: (choice) => {
      try {
        if (!choice?.provider || !choice?.model) return true
        const llm = getService('llm')
        const list = llm?.models?.(choice.provider) || llm?.listModels?.(choice.provider) || null
        if (!Array.isArray(list) || !list.length) return true // 读不到就当作可用，别误伤
        return list.some((m) => String(m?.id || m?.model || m) === String(choice.model))
      } catch {
        return true
      }
    },
    // 建完/续写完把会话挂到「闲鱼客服」工作区，侧栏才会分组显示。
    // 工作区在插件启动后常要几秒才注册好，以前失败就静默放弃，
    // 会话于是掉进「未分组」。现在失败会重试，并把待挂载的会话记下来，
    // 由每轮轮询补挂，保证最终一定归到「闲鱼客服」下。
    attachSession: async (sessionId, cwd) => {
      if (!sessionId) return false
      // 不再用 DSH 工作区时直接返回 false：没有会话需要归类，
      // 免得每轮白等 3 次重试、还往 pendingAttach 里堆东西。
      if (!useDshWorkspace) return false
      // DSH 的 Web 历史加载要求 session header 带 cwd：`header.cwd === undefined`
      // 会被直接判成 session/not-found。旧版插件在启用工作区之前建的会话（文件在
      // sessions/_no-cwd/）没有 cwd，挂进工作区后只会留下永远打不开的侧栏条目。
      // 这类会话不挂；新会话创建时带 meta.cwd，正常挂载。
      const sessionCwd = cwd ?? getService('agents')?.get?.(sessionId)?.session?.header?.cwd
      const trimTail = (value) => String(value || '').replace(/[\\/]+$/, '')
      const sameCwd = process.platform === 'win32'
        ? trimTail(sessionCwd).toLowerCase() === trimTail(csWorkspace).toLowerCase()
        : trimTail(sessionCwd) === trimTail(csWorkspace)
      if (!sessionCwd || !sameCwd) {
        pendingAttach.delete(sessionId)
        log(`attach ${sessionId} skipped: no cwd / cwd mismatch (legacy session is not openable in DSH sidebar)`)
        return false
      }
      for (let attempt = 0; attempt < 3; attempt += 1) {
        const ws = await ensureCsWorkspace().catch(() => null)
        if (ws?.attachSession) {
          try {
            await ws.attachSession(sessionId)
            pendingAttach.delete(sessionId)
            return true
          } catch (err) {
            log(`attach ${sessionId} failed (attempt ${attempt + 1}): ${err?.message || err}`)
          }
        }
        await new Promise((r) => setTimeout(r, 800 * (attempt + 1)))
      }
      pendingAttach.add(sessionId)
      log(`attach ${sessionId} deferred: 工作区还没就绪，下一轮补挂`)
      return false
    },
    // 官方改名接口：sessionController.rename({ sessionId, title })。
    renameSession: async (sessionId, title) => {
      const controller = getService('sessionController')
      if (!controller?.rename) return false
      return await controller.rename({ sessionId, title })
    },
  })

  async function feedOwnerMessage(sessionKey, text) {
    return dshAgent.feedOwnerMessage?.(sessionKey, text) ?? { ok: false, reason: 'unavailable' }
  }

  async function takeOwnerNotes(sessionKey) {
    return dshAgent.takeOwnerNotes?.(sessionKey) ?? ''
  }

  const ai = createAi({
    config: cfg,
    store,
    agent: dshAgent,
    logger: log,
    // 卖家接管时需要把「我刚才亲自说了什么」带进会话；这两个只是 dshAgent 的转发壳。
    feedOwnerMessage: (key, text) => dshAgent?.feedOwnerMessage?.(key, text) ?? Promise.resolve({ ok: false }),
    takeOwnerNotes: (key) => dshAgent?.takeOwnerNotes?.(key) ?? '',
    // 面板写过的规则闸配置：库里优先于 cordis.patch.yml，重启后保持不变。
    getSetting: (key) => store.getSetting(key),
    // 直连 llm 用：服务自己管凭据，插件不需要 apiKey。
    // agent 循环被 pre-step 钩子拦下（turn/end: blocked）时靠它兜底答复。
    getLlm: () => getService('llm'),
    getDefaultModel: () => {
      try {
        return getService('agentDefaultModel')?.currentSelection?.() ?? null
      } catch {
        return null
      }
    },
    toolNames: xianyuTools.map((tool) => tool.name),
    // 和技能列表用同一组目录，避免「面板里能选、Agent 读不到」。
    skillRoots: [
      String(cfg.ai?.skillsDir || join(homedir(), '.dsh', 'skills')),
      join(homedir(), '.dsh', 'market', 'skills'),
      join(homedir(), '.agents', 'skills'),
      join(homedir(), '.claude', 'skills'),
      // 额外目录：技能散落在各个项目仓库里时，不必复制进 ~/.dsh/skills。
      // 逗号或分号分隔；支持 ~ 和 %ENV%。空项自动忽略。
      ...String(cfg.ai?.extraSkillDirs || '')
        .split(/[,;\n]/)
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .map((s) => (s.startsWith('~') ? join(homedir(), s.slice(1)) : s)),
      fileURLToPath(new URL('./builtin-skills', import.meta.url)),
    ],
  })
  // 一次性清理：旧版插件在开启「闲鱼客服」工作区之前创建的 xianyu-selfcheck 会话没有 cwd。
  // 这种会话挂进工作区后，DSH 的 Web 历史加载会直接报 session/not-found（永远打不开）。
  // 删掉它，再补跑一次自检，让新会话按当前工作区 cwd 重建。
  ctx.effect(() => {
    if (store.getSetting('selfcheck.legacyCwdFix') === 'v1') return
    if (!useDshWorkspace) return
    let stopped = false
    let running = false
    let attempts = 0
    let timer = null
    const finish = () => {
      if (timer) clearInterval(timer)
      timer = null
    }
    const tryRepair = async () => {
      if (stopped || running) return
      running = true
      attempts += 1
      try {
        const registry = getService('workspaceRegistry')
        const persistence = getService('sessionPersistence')
        if (typeof registry?.deleteSession !== 'function' || typeof persistence?.stat !== 'function') {
          if (attempts >= 30) finish()
          return
        }
        const stored = await persistence.stat('xianyu-selfcheck')
        const legacy = stored?.header !== undefined && stored.header.cwd === undefined
        if (legacy) {
          await registry.deleteSession('xianyu-selfcheck')
          log('已删除无 cwd 的旧自检会话 xianyu-selfcheck；接下来会按「闲鱼客服」工作区目录重建')
        }
        store.setSetting('selfcheck.legacyCwdFix', 'v1')
        finish()
        if (legacy) {
          try {
            const result = await ai.selfCheck?.()
            if (result) {
              store.setSetting(SELFCHECK_SETTING, new Date().toISOString())
              store.setSetting(`${SELFCHECK_SETTING}.result`, JSON.stringify(result))
              if (!result.ok) log(`selfcheck failed: ${result.reason || ''} ${result.detail || ''}`)
            }
          } catch (err) {
            log(`selfcheck after legacy cleanup failed: ${err?.message || err}`)
          }
        }
      } catch (err) {
        if (attempts >= 30) {
          finish()
          log(`旧自检会话清理失败，已放弃：${err?.message || err}`)
        } else {
          log(`旧自检会话清理重试（${attempts}/30）：${err?.message || err}`)
        }
      } finally {
        running = false
      }
    }
    void tryRepair()
    timer = setInterval(() => { void tryRepair() }, 2000)
    return () => {
      stopped = true
      finish()
    }
  }, 'xianyu-delivery.selfcheck-legacy-fix')
  let selfUserId = ''
  /** 登录态。state 与 valid 必须始终一致，避免各处只读 valid 而漏掉过期态。 */
  const emptyAuth = () => ({
    loading: true, unb: '', tracknick: '', valid: false, state: 'unknown', checkedAt: 0, error: '',
  })
  let authCache = emptyAuth()
  // 上一次 login_expired 通知时的登录态：只有「掉到过期」的那一刻才推，别每 30 秒刷一次。
  let lastAuthState = ''
  const eventCooldown = new Map()
  // 最近一次会话列表降级的情况（IM 分页接口失败、走 HTTP+WS 补帧），面板用它提示「可能不全」。
  let lastChatDegraded = null
  // 最近的消息处理记录，面板用它诊断「发了消息为什么没回」。
  const eventLog = []
  function recordEvent(entry) {
    eventLog.unshift({ at: new Date().toLocaleTimeString(), ...entry })
    if (eventLog.length > 60) eventLog.pop()
  }

  // 自己的 unb 用来区分"买家发的"和"自己发的"。
  cli.status().then((s) => { selfUserId = String(s?.unb || '') }).catch(() => {})
  // 启动时就填好登录态缓存，tick 才不会在拿到账号前写共享数据。
  void authSnapshot()

  function firstLine(md) {
    const text = String(md || '')
    const fm = text.match(/^---\s*\n([\s\S]*?)\n---/m)
    if (fm) {
      const line = fm[1].match(/description:\s*(.+)/)
      if (line) return line[1].trim().replace(/^['"]|['"]$/g, '')
    }
    const plain = text.split(/\r?\n/).find((l) => l.trim() && !l.trim().startsWith('#'))
    return plain ? plain.trim().slice(0, 120) : ''
  }

  async function listSkills() {
    const roots = [
      String(cfg.ai?.skillsDir || join(homedir(), '.dsh', 'skills')),
      join(homedir(), '.dsh', 'market', 'skills'),
      join(homedir(), '.agents', 'skills'),
      join(homedir(), '.claude', 'skills'),
      // 额外目录：技能散落在各项目仓库里时不必复制进 ~/.dsh/skills。
      // 必须和 createAi 的 skillRoots 用同一份配置，否则「面板能选、Agent 读不到」。
      ...String(cfg.ai?.extraSkillDirs || '')
        .split(/[,;\n]/)
        .map((s) => String(s || '').trim())
        .filter(Boolean)
        .map((s) => (s.startsWith('~') ? join(homedir(), s.slice(1)) : s)),
      // 插件自带的技能（网盘、客服流程），随包分发。
      fileURLToPath(new URL('./builtin-skills', import.meta.url)),
    ]
    const out = []
    const seen = new Set()
    for (const root of roots) {
      let entries = []
      try {
        entries = await readdir(root, { withFileTypes: true })
      } catch {
        continue
      }
      for (const entry of entries) {
        if (seen.has(entry.name)) continue
        try {
          if (entry.isDirectory()) {
            const dir = join(root, entry.name)
            const md = await readFile(join(dir, 'SKILL.md'), 'utf8')
            seen.add(entry.name)
            out.push({ name: entry.name, root, path: dir, description: firstLine(md) })
          } else if (entry.name.endsWith('.md')) {
            const name = entry.name.replace(/\.md$/, '')
            const file = join(root, entry.name)
            const md = await readFile(file, 'utf8')
            seen.add(entry.name)
            out.push({ name, root, path: file, description: firstLine(md) })
          }
        } catch {
          // 不是技能，跳过
        }
      }
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }

  async function listAgents() {
    const root = join(homedir(), '.dsh', 'agent-manager', 'presets')
    let entries = []
    try {
      entries = await readdir(root, { withFileTypes: true })
    } catch {
      return []
    }
    const out = []
    for (const entry of entries) {
      if (!entry.isDirectory()) continue
      try {
        const json = JSON.parse(await readFile(join(root, entry.name, 'agent.json'), 'utf8'))
        out.push({
          id: String(json.id || entry.name),
          name: String(json.name || entry.name),
          description: String(json.description || ''),
        })
      } catch {
        out.push({ id: entry.name, name: entry.name, description: '' })
      }
    }
    return out.sort((a, b) => a.id.localeCompare(b.id))
  }

  // ---- 多账号：每个账号一份 cookie，切换时覆盖 goofish-cli 的默认文件。 ----
  const cliHome = join(homedir(), '.goofish-cli')
  const accountsDir = join(cliHome, 'accounts')
  const activeCookie = join(cliHome, 'cookies.json')

  async function accountList() {
    let entries = []
    try {
      entries = await readdir(accountsDir, { withFileTypes: true })
    } catch {
      return []
    }
    const out = []
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json') || entry.name.endsWith('.meta.json')) continue
      const unb = entry.name.replace(/\.json$/i, '')
      let nick = ''
      try {
        const meta = JSON.parse(await readFile(join(accountsDir, `${unb}.meta.json`), 'utf8'))
        nick = decodeDisplayName(meta.tracknick)
      } catch {
        // 没有 meta 时只显示 unb
      }
      out.push({ unb, tracknick: nick })
    }
    return out.sort((a, b) => a.unb.localeCompare(b.unb))
  }

  async function archiveCurrent(unb, tracknick) {
    if (!unb) return
    await mkdir(accountsDir, { recursive: true })
    try {
      await copyFile(activeCookie, join(accountsDir, `${unb}.json`))
      await writeFile(
        join(accountsDir, `${unb}.meta.json`),
        JSON.stringify({ unb, tracknick: decodeDisplayName(tracknick), savedAt: Date.now() }, null, 2),
        'utf8',
      )
    } catch (err) {
      log(`archive account failed: ${err?.message || err}`)
    }
  }

  async function switchAccount(unb) {
    if (!unb) throw new Error('缺少账号 unb')
    await copyFile(join(accountsDir, `${unb}.json`), activeCookie)
    // IM token 是按账号缓存的，换账号后必须丢掉，否则会拿旧账号的 token。
    await rm(join(cliHome, 'im_token.json'), { force: true })
    authCache = emptyAuth()
    // 去重表在 SQLite 里，按账号隔离由 cid/order 自身保证，这里只清内存冷却。
    eventCooldown.clear()
    await dshAgent.disposeAll()
    await authSnapshot({ force: true })
    if (authCache.valid) void restartIm()
    return { ok: true, unb }
  }

  async function logout() {
    // 删除活动登录态。注意：goofish 的 Session.load() 在 cookies.json 缺失时会
    // 「从本机浏览器自动导入」登录态——所以所有 worker 进程都必须带
    // GOOFISH_NO_CHROME_BOOTSTRAP=1，否则刚删就被读回来，等于没退出。
    await rm(activeCookie, { force: true })
    await rm(join(cliHome, 'cookies.json.lock'), { force: true })
    await rm(join(cliHome, 'im_token.json'), { force: true })
    // state: 'logged_out' 让 account() 返回 ''，db.js 据此对所有账号级数据返回空——
    // 退出登录后订单/卡券/会话/发货记录一律不可见。数据本身不删，重新登录即可恢复。
    authCache = {
      loading: false, valid: false, state: 'logged_out',
      unb: '', tracknick: '', checkedAt: Date.now(), error: '已退出登录',
    }
    selfUserId = ''
    eventCooldown.clear()
    await dshAgent.disposeAll()
    // 没 cookie 时重启只会让 serve 反复报「未登录」；直接停掉，等下次扫码登录再拉起。
    try { im.dispose() } catch { /* 已停止 */ }
    log('已退出登录：活动 cookie 与 IM token 已清除；本地历史仍保留，重新扫码登录即可恢复')
    return { ok: true }
  }

  // 登录态缓存 30 秒：面板每 5 秒刷新一次，不能每次都拉起 worker。
  // state 四态：ok / expired / never / unknown（logged_out 由 logout 显式写入）。
  // 之前 worker 的 status() 写死 valid:true，这里跟着永远「已登录」——过期根本不可见。
  // force=true 用于「登录状态刚被外部改变」的时刻（扫码成功、切账号、退出），必须越过缓存。
  async function authSnapshot({ force = false } = {}) {
    if (!force && !authCache.loading && Date.now() - authCache.checkedAt < 30000) return authCache
    authCache = { ...authCache, loading: true }
    const pending = authCache
    try {
      let s = await cli.status()
      // token 层过期（_m_h5_tk 十分钟一换）是「可以原地续」的，不该让用户重新扫码。
      // 另一条命令重新读一遍 cookie 文件时通常已经拿到轮换后的 token，所以再问一次；
      // 还不行就归到 unknown（面板提示「无法确认」，不给错误的重新扫码指引）。
      if (s?.token_expired && String(s?.state || '') !== 'ok') {
        try {
          const again = await cli.status()
          if (again?.valid) s = again
        } catch {
          // 第二次也失败就按第一次的结论走
        }
      }
      // 复查期间若已退出、切账号或发起新探测，丢弃过时结果。
      if (authCache !== pending) return authCache
      const state = String(s?.state || (s?.valid ? 'ok' : 'never'))
      selfUserId = String(s?.unb || selfUserId)
      // 从「好的」掉到过期时推一次通知。
      //
      // 以前只有 IM 通道连续 3 次鉴权失败才通知，而这台机器上 12-13 那次过期
      // 一条通知都没发出去（notify_events 最后一条停在 12-06），等于 36 小时
      // 无人知晓。notifier 自己有 10 分钟合并，这里只额外挡掉「本来就是过期」的重复。
      if (state === 'expired' && lastAuthState !== 'expired') {
        void notifier.emit('login_expired', {
          detail: '闲鱼会话已过期。若自动续期后面板仍显示过期，请重新扫码登录，登录后自动补扫未读消息与待发货订单。',
        }).catch((err) => log(`notify login_expired failed: ${err?.message || err}`))
      }
      lastAuthState = state
      authCache = {
        loading: false,
        valid: state === 'ok',
        state,
        unb: String(s?.unb || ''),
        tracknick: decodeDisplayName(s?.tracknick),
        checkedAt: Date.now(),
        error: state === 'expired'
          ? '登录已过期，请重新扫码登录'
          : (state === 'never'
            ? '未登录'
            : (state === 'unknown' ? String(s?.reason || '登录态无法确认').slice(0, 200) : '')),
      }
    } catch (err) {
      if (authCache !== pending) return authCache
      authCache = {
        loading: false, valid: false, state: 'unknown', unb: '', tracknick: '',
        error: String(err?.message || err), checkedAt: Date.now(),
      }
    }
    return authCache
  }

  // 扫码登录：worker 是长进程，二维码和最终结果都以一行 JSON 流式输出。
  let loginProc = null
  let loginState = { state: 'idle' }

  function startLogin(timeoutSeconds = 180) {
    // 上一次登录已经结束（done/error）：再点「扫码登录」应该重新开一次流程，
    // 而不是把上次的 done 回放给面板（那会让弹层立刻关掉、看不到二维码）。
    if (loginProc) return loginState
    loginState = { state: 'starting' }
    // 扫码期间禁止自动刷新：刷新会用旧 cookie 重开浏览器并写回 cookies.json，
    // 和扫码登录抢同一个文件，旧会话后写就把新登录覆盖掉了。
    cli.setLoginInFlight?.(true)
    const prefix = cfg.cliPrefix ?? defaultPrefix()
    let child
    try {
      child = spawn(cfg.cliCommand, [...prefix, 'login-qr', JSON.stringify({ timeout: timeoutSeconds })], {
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe'],
        env: {
          ...process.env,
          NO_COLOR: '1',
          PYTHONIOENCODING: 'utf-8',
          // 扫码走 Playwright 自己拿 cookie，不需要「从本机浏览器导入」这条兜底；
          // 禁掉它，退出登录后残留的浏览器登录态就不会被偷偷写回来。
          GOOFISH_NO_CHROME_BOOTSTRAP: '1',
        },
      })
    } catch (err) {
      cli.setLoginInFlight?.(false)
      loginState = { state: 'error', message: String(err?.message || err) }
      return loginState
    }

    loginProc = child
    let stderr = ''
    createInterface({ input: child.stdout }).on('line', (line) => {
      try {
        const msg = JSON.parse(line)
        if (msg.event === 'qr') loginState = { state: 'waiting', qr: msg.image }
        else if (msg.event === 'done') {
          // verified=false 表示扫码成功但登录态还没被平台认下来（session 没落定）。
          // 这种必须让用户看见，否则又变成「扫完码还是过期」的静默失败。
          loginState = {
            state: 'done',
            unb: msg.unb,
            verified: msg.verified !== false,
            warning: msg.verified === false
              ? `扫码成功，但登录态还没生效：${String(msg.reason || '平台未下发有效 session').slice(0, 120)}`
              : '',
          }
          if (msg.verified === false) log(`login not verified: ${msg.reason || ''}`)
          // 必须 force：扫码前缓存里是 expired，不越过缓存就会把过期态继续喂给界面，
          // 用户表现为「扫了码还是显示过期」，归档拿到的也是旧昵称。
          void authSnapshot({ force: true }).then((a) => archiveCurrent(msg.unb, a.tracknick || decodeDisplayName(msg.tracknick)))
          // 登录自愈：旧 cookie 的 IM 连接已经作废，必须重连后再补扫一轮。
          void catchUpAfterLogin(msg.unb)
        } else if (msg.event === 'error') loginState = { state: 'error', message: msg.message }
      } catch {
        // 非 JSON 行（uv 的提示）忽略
      }
    })
    child.stderr.on('data', (chunk) => {
      stderr = (stderr + String(chunk)).slice(-2000)
    })
    child.on('exit', () => {
      if (!['done', 'error'].includes(loginState.state)) {
        loginState = { state: 'error', message: stderr.trim() || '登录进程意外退出' }
      }
      // 登录（无论成败）结束：允许自动刷新重新接管。
      cli.setLoginInFlight?.(false)
      loginProc = null
    })
    return loginState
  }

  function cancelLogin() {
    if (loginProc) {
      loginProc.kill()
      loginProc = null
    }
    cli.setLoginInFlight?.(false)
    loginState = { state: 'idle' }
    return loginState
  }

  ctx.effect(() => () => cancelLogin(), 'xianyu-delivery.login')

  /**
   * 扫码成功后的自愈：确认登录态 → 重连 IM → 补扫未读会话 → 补发待发货订单。
   * 以前登录后不重连，旧 cookie 的连接形同失效；水位又只在内存里，
   * 重启后历史消息会被整片跳过（2026-11-27 那次就是这样）。
   */
  async function catchUpAfterLogin(unb = '') {
    const summary = { at: new Date().toLocaleString(), unb: String(unb || ''), sessions: 0, scanned: 0, replied: 0, orders: 0, pending: 0, errors: [] }
    try {
      authCache = emptyAuth()
      // 1. 先落定登录态：面板这一刻就要看到结果，不能等 IM 重连（可能要十几秒）。
      await authSnapshot({ force: true })
      // 2. IM token 是按 unb 缓存的，扫码后旧 token 已经对不上这个 session，
      //    不删就会拿着旧 token 去 /reg，长连接一直失败（表现为「能看不能回」）。
      try { await rm(join(cliHome, 'im_token.json'), { force: true }) } catch { /* 没有就算了 */ }
      await restartIm()
      try {
        const chats = await pollChats({ force: true })
        summary.sessions = Number(chats?.scanned) || 0
        summary.total = Number(chats?.total) || 0
        summary.targets = Number(chats?.targetCount) || 0
        summary.replied = Number(chats?.replied) || 0
        // 进了循环却没回复，说明 handleConversation 内部失败或判定无需回复。
        // 把原因带出来，否则只能看到 replied=0 却不知道卡在哪。
        if (Array.isArray(chats?.errors)) summary.errors = chats.errors.slice(0, 10)
        if (Number(chats?.scanned) > 0 && !Number(chats?.replied)) {
          summary.errors.push(`scanned=${chats.scanned} 但无一回复；replySuspended=${replySuspended}`)
        }
        if (!Number(chats?.scanned)) {
          summary.errors.push(`total=${chats?.total} targets=${chats?.targetCount} noise=${chats?.noiseCount} scanned=0`)
          if (Array.isArray(chats?.debugSample) && chats.debugSample.length) {
            summary.errors.push('样本: ' + chats.debugSample.join(' | '))
          }
        }
      } catch (err) {
        log(`catch-up chats failed: ${err?.message || err}`)
      }
      // 3. 顺手把没有昵称的会话补上真实名字（新登录后 token 才可用）。
      try {
        summary.named = await enrichChatNicks({ limit: 12 })
      } catch (err) {
        log(`catch-up nick enrich failed: ${err?.message || err}`)
      }
      try {
        const ticked = await dispatcher.tick()
        summary.orders = (ticked?.results || []).length
      } catch (err) {
        log(`catch-up tick failed: ${err?.message || err}`)
      }
      summary.pending = store.listPendingTasks('open').length
      store.setSetting('last.catchup', JSON.stringify(summary))
      log(`login catch-up: ${JSON.stringify(summary)}`)
    } catch (err) {
      log(`login catch-up failed: ${err?.message || err}`)
      summary.error = String(err?.message || err)
      store.setSetting('last.catchup', JSON.stringify(summary))
    }
    return summary
  }

  // 历史解析用纯函数，见 lib/conversation.js（可脱离 DSH 单测）。
  // 已处理消息改由 SQLite 的 handled_events 记录，重启后不会重答。
  // 插件启动时刻：比它早的消息只当作上下文，不触发自动回复。
  const pluginStartedAt = Date.now()

  /**
   * 发送成功后把这条消息补进本地库。
   * 之前发完只返回 ok，库里的历史要等下一轮同步才有——表现就是
   * 「Agent 回复了，聊天记录里看不到，重新登录才出现」。
   * 这里先本地写入（保证立即可见），再尽力拉一次远端历史对齐（拿到真实 message_id）。
   */
  /**
   * 发送时先写一条 local-* 占位（保证立刻可见），随后拉远端历史拿到真实 message_id。
   * 那两条如果都留在库里，同一个回复就会出现两次——现场「我发送的消息重复了」就是这个。
   *
   * 这里在写真实消息之前，把「同一个会话、同一个人、正文相同、时间相近」的本地占位删掉。
   * 时间窗口给 3 分钟：够覆盖慢网络，又不会误删买家真的重复说了两遍的话（那种是平台消息，不是 local-*）。
   */
  function dropLocalPlaceholder(cid, message) {
    const mid = String(message?.message_id || '')
    if (!mid || mid.startsWith('local-')) return
    const text = String(message?.message?.text?.text || '').trim()
    const sender = String(message?.send_user_id || '')
    const at = Number(message?.created_at) || 0
    if (!text || !sender) return
    try {
      store.dropLocalPlaceholder?.({
        cid: String(cid), accountId: account(),
        sendUserId: sender, text, nearTs: at, windowMs: 3 * 60 * 1000,
      })
    } catch (err) {
      log(`清理本地占位失败：${err?.message || err}`)
    }
  }

  /**
   * 展示前的兜底去重：同一个会话里，同一个人、同一段正文、时间相差 3 分钟以内，
   * 只保留一条（优先保留平台的 message_id，而不是 local-* 占位）。
   *
   * 这是给历史脏数据擦屁股的：真正的修复在写入路径（dropLocalPlaceholder），
   * 但库里已经存在的重复行不会自己消失，读的时候压掉才不至于一直显示两条。
   */
  function dedupeMessages(list) {
    const out = []
    const seen = []
    for (const m of list || []) {
      const mid = String(m.message_id || '')
      const body = String(m.text || '').trim()
      const sender = String(m.send_user_id || '')
      const at = Number(m.created_at) || 0
      if (!body) { out.push(m); continue }
      const dupIdx = seen.findIndex((x) => x.body === body && x.sender === sender && Math.abs(x.at - at) <= 180000)
      if (dupIdx < 0) {
        seen.push({ body, sender, at, outIdx: out.length })
        out.push(m)
        continue
      }
      // 重复了：谁来占这个位置——优先留真实 message_id
      const keep = out[seen[dupIdx].outIdx]
      if (mid && !mid.startsWith('local-') && keep && String(keep.message_id || '').startsWith('local-')) {
        out[seen[dupIdx].outIdx] = m
        seen[dupIdx].at = at
      }
    }
    return out
  }

  async function recordOutbound(cid, toid, itemId, text) {
    const c = String(cid || '0')
    if (c && c !== '0' && text) {
      try {
        store.upsertMessage({
          cid: c,
          messageId: `local-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
          accountId: account(),
          sendUserId: selfUserId || account(),
          sendUserName: authCache.tracknick || '我',
          contentType: 1,
          text: String(text),
          createdAt: Date.now(),
          raw: JSON.stringify({ contentType: 1, text: { text: String(text) }, local: true }),
        })
      } catch (err) {
        log(`记录本地发送失败：${err?.message || err}`)
      }
    }
    // 再拉一次远端历史：把真实的 message_id 和平台时间补齐（合并，不覆盖已有）。
    try {
      if (c && c !== '0') {
        const history = await im.history(c, 30)
        if (Array.isArray(history) && history.length) {
          // 先清掉刚才那条 local-* 占位，否则同一句话会在库里留两份。
          for (const m of history) dropLocalPlaceholder(c, m)
          chatSync.saveMessages(c, history)
          store.setChatState(c, { accountId: account(), lastTs: Date.now() })
        }
      }
    } catch (err) {
      // 拉不到不影响已经写入的本地记录
      log(`发送后同步历史失败：${err?.message || err}`)
    }
    void toid
    void itemId
  }

  /**
   * 当前账号真正在卖的（或曾卖过的）商品 ID 集合。
   * 闲鱼会话里同时包含「别人来问我」和「我去问别人」两种；只凭会话有 item_id
   * 无法区分。商品列表缓存、本地配置、卖家订单三处并集，用来把买家侧会话挡在
   * AI 与「待回复」提醒之外。
   */
  function ownItemIdSet() {
    const ids = new Set()
    try {
      for (const it of store.listItems(account())) if (it?.item_id) ids.add(String(it.item_id))
    } catch { /* ignore */ }
    try {
      for (const o of store.recentOrders(500, account())) if (o?.item_id) ids.add(String(o.item_id))
    } catch { /* ignore */ }
    try {
      const cached = JSON.parse(store.getSetting(`products.platform.${account()}`) || '{}')
      for (const it of cached?.items || []) {
        if (it?.item_id) ids.add(String(it.item_id))
      }
    } catch { /* ignore */ }
    return ids
  }

  function isOwnItemId(itemId) {
    return Boolean(itemId) && ownItemIdSet().has(String(itemId))
  }

  /**
   * 会话对应商品：只认会话明确声明的商品（meta 或已落库的 chat_meta）。
   * 不再根据买家历史订单 / 商品卡片猜测；买家侧会话直接判定为非本店。
   * 这里只做「本店会话」归属判断；AI 与自动发货还要过 managedChatItem / managesItem，
   * 确保卡券管理优先，且平台同步来的未配置商品不会被插件接管。
   */
  function resolveReplyContext(cid, meta = {}, cached = {}) {
    const fallback = cached?.account_id === account() ? cached.item_id : ''
    const declared = String(meta?.itemId || meta?.item_id || fallback || '').trim()
    if (!declared) return { itemId: '', item: null, source: 'none' }
    if (!isOwnItemId(declared)) return { itemId: '', item: null, source: 'not-own' }
    return {
      itemId: declared,
      item: store.getItem(declared, account()) || null,
      source: 'declared',
    }
  }

  /** AI 自动回复的配置闸门：受管商品、实物、全局关闭、单商品关闭、未绑客服一律拒绝。 */
  function aiGateForItem(item) {
    // 卡券绑定优先于旧客服配置；平台同步来的未配置商品也不接管。
    if (item && typeof store.managesItem === 'function' && !store.managesItem(item.item_id, account())) {
      return { ok: false, reason: 'not-managed' }
    }
    const service = item && Number(item.service_id || 0) ? store.getService(item.service_id) : null
    const gate = aiEligibility({
      item, autoReply: aiAutoReplyOn(), runtimeReady: Boolean(ai.enabled), service,
    })
    return gate.ok ? { ...gate, service } : gate
  }

  async function notifyBuyerAwaiting(cid, { item, itemId, meta = {}, latest }) {
    try {
      return await notifier.emit('buyer_awaiting', {
        cid,
        itemTitle: String(meta?.item_title || item?.title || itemId || ''),
        buyerNick: String(latest?.nick || meta?.peer_nick || ''),
        detail: String(latest?.text || '').slice(0, 200),
      })
    } catch (err) {
      log(`notify buyer awaiting failed: ${err?.message || err}`)
      return null
    }
  }
  /** 这个商品的议价底线（0 = 没设）。 */
  function priceFloorOf(itemId) {
    try {
      const row = store.getItem(String(itemId || ''), account())
      return Math.max(0, Number(row?.min_price || 0))
    } catch {
      return 0
    }
  }

  /** 系统提示里的底线说明：只在设了底线时出现。 */
  function priceFloorHint(itemId) {
    const floor = priceFloorOf(itemId)
    return floor > 0 ? '本商品最低到手价 ¥' + floor + '，任何让价（改价 / 满减 / 赠品折现）都不得低于它。' : ''
  }

  /** sendRich 的返回值里挑出服务端拒收的原因。 */
  function sendRejectOf(sent) {
    const list = Array.isArray(sent?.results) ? sent.results : (sent ? [sent] : [])
    for (const item of list) {
      const ack = item?.ack || item
      if (!ack) continue
      if (ack.flow) return 'flow_controlled'
      if (ack.reject) return String(ack.reject)
      if (ack.code !== undefined && Number(ack.code) !== 200) return 'code_' + ack.code
    }
    return ''
  }

  function sendMessageIdOf(sent) {
    const list = Array.isArray(sent?.results) ? sent.results : []
    for (const item of list) {
      const id = item?.message_id || item?.messageId || ''
      if (id) return String(id)
    }
    return ''
  }
  // ---- AI 拿不准 / 卖家接管（O1-O5）----
  // 卖家求助：私信卖家 + 建待人工工单，节流键是 kind:cid（不同买家互不吞）。
  const ownerAsk = createOwnerAsk({
    account,
    store,
    notify: (kind, payload) => notifier.emit(kind, payload),
    im,
    logger: log,
  })

  /** 这个商品的议价底线（0 = 没设）。 */
  function priceFloorOf(itemId) {
    try {
      const row = store.getItem(String(itemId || ''), account())
      return Math.max(0, Number(row?.min_price || 0))
    } catch {
      return 0
    }
  }

  /** 系统提示里的底线说明：只在设了底线时出现。 */
  function priceFloorHint(itemId) {
    const floor = priceFloorOf(itemId)
    return floor > 0 ? '本商品最低到手价 ¥' + floor + '，任何让价（改价 / 满减 / 赠品折现）都不得低于它。' : ''
  }

  /** sendRich 的返回值里挑出服务端拒收的原因。 */
  function sendRejectOf(sent) {
    const list = Array.isArray(sent?.results) ? sent.results : (sent ? [sent] : [])
    for (const item of list) {
      const ack = item?.ack || item
      if (!ack) continue
      if (ack.flow) return 'flow_controlled'
      if (ack.reject) return String(ack.reject)
      if (ack.code !== undefined && Number(ack.code) !== 200) return 'code_' + ack.code
    }
    return ''
  }

  function sendMessageIdOf(sent) {
    const list = Array.isArray(sent?.results) ? sent.results : []
    for (const item of list) {
      const id = item?.message_id || item?.messageId || ''
      if (id) return String(id)
    }
    return ''
  }
  async function replyToBuyer(cid, question, history, meta = {}) {
    // 会话必须明确关联当前由本插件接管的商品；卡券管理绑定的商品优先归卡券。
    // 未配置或缺少商品上下文时不猜测，也不自动回复。
    const itemId = managedChatItem(store, account(), meta, store.getChatMeta(cid))
    if (!itemId) return false
    const item = store.getItem(itemId, account())

    // 硬闸：AI 只接入显式启用的虚拟商品，且必须绑定启用的客服。
    // 实物商品、全局关闭、单商品关闭、未绑定都在这里被拦下。
    const aiGate = aiGateForItem(item)
    const latest = latestBuyerText(history, { self: selfUserId })
    if (!aiGate.ok) {
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: `no-reply:ai-gate:${aiGate.reason}`,
      })
      return false
    }
    // 启动 / 开启 AI 之前的历史消息只作为上下文，不再追着回复。
    if (latest?.createdAt && latest.createdAt < aiFromTs()) {
      recordEvent({ cid, kind: 'text', itemId, action: 'no-reply:ai-baseline', text: question.slice(0, 40) })
      return false
    }

    // 卖家接管窗口内 AI 一律闭嘴。卖家最后一次发言之后 30 分钟自动恢复，
    // 不需要定时清理：manual_until 过了自然失效。
    const gate = manualGate(store.getChatControl(cid), Date.now())
    if (gate.blocked) {
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: 'no-reply:manual',
      })
      return false
    }

    // 进模型之前先过规则闸：退款/投诉/维权/律师这类话题不让大模型自由发挥。
    const intent = classifyBeforeAi(question, { keywords: ai.handoffKeywords })
    const logId = store.startReplyLog?.({ cid, accountId: account(), itemId, mode: 'reply', question })
    const startedAt = Date.now()
    const finishLog = (patch) => {
      try {
        store.finishReplyLog?.(logId, { ...patch, ms: Date.now() - startedAt })
      } catch (err) {
        log(`reply log failed: ${err?.message || err}`)
      }
    }
    if (intent.action === 'handoff') {
      // 规则命中：私信卖家 + 建工单；只要通道可用，顺带给买家一句中性话术。
      // 这句话不走 AI，固定文案，不承诺任何结果——买家至少知道有人在看。
      const holdOk = await ownerAsk.ask({
        cid, itemId,
        buyerNick: String(meta.send_user_name || ''),
        question, reason: intent.reason,
        holdingReply: true,
      })
      // 安抚话术发没发出去也要留痕：这决定了「AI 没回」是故意的还是通道坏了。
      const holdState = holdOk?.holdingReplySent ? 'holding-sent' : 'holding-skipped'
      finishLog({ state: 'ask_owner', mode: 'rule-handoff', answer: '', error: `${intent.reason} (${holdState})`, model: 'rule' })
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: 'no-reply:ask_owner',
      })
      return false
    }

    // 卖家刚说过话就直接带上这条事实；之后每轮都让模型看得见。
    const ownerNotes = store.getChatControl(cid)?.manual_reason ? '' : (typeof ai.takeOwnerNotes === 'function' ? ai.takeOwnerNotes(cid) : '')
    const result = await ai.reply({
      cid, itemId, text: question, history, selfUserId,
      accountId: account(), buyerNick: String(meta.send_user_name || ''),
      ownerNotes,
      priceHint: priceFloorHint(itemId),
      // 试运行是人工点一次问一句：不受冷却与次数上限限制，
      // 否则连问两句第二句会返回 cooldown，看起来像坏了。
      skipCooldown: true,
    })

    // 模型明确表示「这轮不回」或「我拿不准，问卖家」：这是结论，不是失败。
    if (result?.mode === 'silent') {
      finishLog({ state: 'silent', mode: 'silent', error: String(result.reason || '') })
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: 'no-reply:silent',
      })
      return false
    }
    if (result?.mode === 'ask_owner') {
      // 'log' 策略：只留痕，不打扰卖家。卖家人手紧的时候可以把这里关掉。
      if (ai.askOwnerPolicy !== 'log') {
        await ownerAsk.ask({
          cid, itemId,
          buyerNick: String(meta.send_user_name || ''),
          question: result.question || question,
          reason: result.reason || 'AI 拿不准',
          holdingReply: ai.askOwnerHoldingReply !== false,
        })
      }
      finishLog({ state: 'ask_owner', mode: 'ask_owner', error: String(result.reason || '') })
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: ai.askOwnerPolicy === 'log' ? 'no-reply:ask_owner-log' : 'no-reply:ask_owner',
      })
      return false
    }

    const answer = result?.text || ''
    if (!answer) {
      finishLog({ state: 'failed', error: String(result?.reason || 'unknown') })
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: `no-reply:${result?.reason || 'unknown'}`,
      })
      return false
    }

    // 输出侧的价格底线：prompt 里写「别低于底线」没有约束力，模型照样会自作主张让价。
    const floor = priceFloorOf(itemId)
    const verdict = checkPriceFloor(answer, { minPrice: floor })
    if (!verdict.ok) {
      log(`price floor blocked: ${answer.slice(0, 60)}`)
      await ownerAsk.ask({
        cid, itemId,
        buyerNick: String(meta.send_user_name || ''),
        question,
        reason: `AI 报价击穿底线 ¥${floor}：${answer.slice(0, 80)}`,
        holdingReply: ai.askOwnerHoldingReply !== false,
      })
      finishLog({ state: 'blocked', mode: 'price-floor', answer, error: 'price_floor' })
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: 'blocked:price-floor',
      })
      return false
    }

    try {
      // 必须带 cid：这是「回到哪个会话」的唯一凭据。
      // 只给 toid+itemId 时，worker 会走 create_chat 新建会话，
      // 平台若按 (买家,商品) 命中了别的会话，回复就落到了不相干的地方。
      const sent = await im.sendRich({ cid: String(cid), toid: String(meta.send_user_id), itemId, text: answer })
      // 服务端拒收（限流/风控）时 ack 里带原因：这时候消息其实没发出去，
      // 不能当成成功，也不 markHandled，下一轮还能重试。
      const reject = sendRejectOf(sent)
      if (reject) {
        guard.recordFailure?.()
        finishLog({ state: 'failed', answer, error: reject })
        recordEvent({
          cid, kind: 'text', itemId,
          from: String(meta.send_user_name || meta.send_user_id || ''),
          text: question.slice(0, 40),
          action: `send-failed:${reject}`,
        })
        return false
      }
      guard.recordSuccess?.()
      // 发完立刻落库，否则聊天记录要等下一轮同步才看得到。
      await recordOutbound(cid, String(meta.send_user_id), itemId, answer)
      finishLog({ state: 'sent', answer, messageId: sendMessageIdOf(sent) })
      log(`ai replied to ${meta.send_user_name || meta.send_user_id}`)
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: 'replied',
      })
      return true
    } catch (err) {
      guard.recordFailure?.()
      log(`ai reply send failed: ${err?.message || err}`)
      finishLog({ state: 'failed', answer, error: String(err?.message || err) })
      recordEvent({
        cid, kind: 'text', itemId,
        from: String(meta.send_user_name || meta.send_user_id || ''),
        text: question.slice(0, 40),
        action: `send-failed:${err?.message || err}`,
      })
      return false
    }
  }

  async function handleImEvent(evt) {
    if (!evt || evt.event === 'error' || evt.event === 'read' || !evt.cid) return
    const cid = String(evt.cid)
    const now = Date.now()

    const messageText = String(evt.send_message || '').trim()
    // 文本消息：contentType=1，或 101（custom 包装）但解析出了文字。
    const isText = Boolean(messageText) && (evt.content_type === 1 || evt.content_type === 101)

    if (isText) {
      const fromSelf =
        String(evt.send_user_id || '') !== '' && String(evt.send_user_id) === selfUserId
      if (fromSelf) {
        recordEvent({ cid, kind: 'text', action: 'skip-self', text: messageText.slice(0, 40) })
        // 卖家亲自回了买家：会话进入人工模式，AI 退场 30 分钟（每次卖家发言都续期）。
        // 以前这里只记一条日志就 return，AI 完全不知道卖家刚说了什么，
        // 下一轮还会接着答，于是「我刚说不退款，AI 接着答应了」。
        try {
          const control = nextControl({ now, current: store.getChatControl(cid), ownerSpoke: true })
          store.setChatControl(cid, {
            accountId: account(),
            mode: control.mode,
            manualUntil: control.manualUntil,
            manualAt: control.manualAt,
            manualReason: control.manualReason,
          })
          await ai.feedOwnerMessage(cid, messageText)
          recordEvent({ cid, kind: 'text', action: 'manual-takeover', text: messageText.slice(0, 40) })
        } catch (err) {
          log(`manual takeover failed: ${err?.message || err}`)
        }
        return
      }
      if (!ai.enabled) {
        recordEvent({ cid, kind: 'text', action: 'skip-ai-disabled', text: messageText.slice(0, 40) })
        return
      }
      if ((eventCooldown.get(cid) || 0) > now - 3000) {
        recordEvent({ cid, kind: 'text', action: 'skip-cooldown', text: messageText.slice(0, 40) })
        return
      }
      eventCooldown.set(cid, now)

      let history = []
      try {
        history = await im.history(cid, 10)
      } catch {
        // 历史拿不到也能回，只是少了上下文
      }
      // 与轮询路径共用同一把锁，避免同一条买家消息被回两次。
      const hit = latestBuyerText(history, { self: selfUserId })
      const lockKey = hit?.id ? `msg:${hit.id}` : `cid:${cid}`
      if (inFlightKeys.has(lockKey)) return
      inFlightKeys.add(lockKey)
      try {
        await replyToBuyer(cid, messageText, history, evt)
      } finally {
        inFlightKeys.delete(lockKey)
      }
      return
    }

    // 无正文事件：new_msg 轻量通知（只有 msg_id）、卡片、系统提示。
    if ((eventCooldown.get(cid) || 0) > now - 3000) return
    eventCooldown.set(cid, now)

    let history = []
    try {
      history = await im.history(cid, 6)
    } catch (err) {
      log(`history failed: ${err?.message || err}`)
      return
    }
    await handleConversation(cid, history, evt)
  }

  // 拉到的历史统一处理：有订单号就发货，否则回复最新一条买家提问。
  // 轮询和 watch 都走这里，保证两条路径行为一致。
  async function handleConversation(cid, history, meta = {}) {
    // 同一个买家消息只允许一个处理流程在跑。
    //
    // 事件推送（watch → replyToBuyer）和轮询（pollChats → handleConversation）
    // 是两条独立路径，它们可能在几秒内同时拿到同一条买家消息。
    // 以前只有「发送成功后 markHandled」，两个流程都还没标记就都发出去了，
    // 买家会连着收到两条一模一样的回复（现场 6 个会话全部重复 2 次）。
    // 这里用内存锁把握手期挡住，shutdown 后靠 handled_events 兜底。
    const pendingMsg = latestBuyerText(history, { self: selfUserId })
    const lockKey = pendingMsg?.id ? `msg:${pendingMsg.id}` : `cid:${cid}`
    if (inFlightKeys.has(lockKey)) return
    inFlightKeys.add(lockKey)
    try {
      await handleConversationInner(cid, history, meta)
    } finally {
      inFlightKeys.delete(lockKey)
    }
  }

  async function handleConversationInner(cid, history, meta = {}) {
    // 消息镜像落库：面板回放、断线补扫都靠它，重启后不丢上下文。
    try {
      for (const m of history || []) {
        const messageId = String(m.message_id || '')
        if (!messageId) continue
        store.upsertMessage({
          cid,
          messageId,
          accountId: account(),
          sendUserId: String(m.send_user_id || ''),
          sendUserName: String(m.send_user_name || ''),
          contentType: Number(m?.message?.contentType ?? 0),
          text: String(m?.message?.text?.text || ''),
          createdAt: Number(m.created_at) || 0,
          raw: JSON.stringify(m?.message || {}),
        })
      }
      // 顺手把会话元信息刷新到最新：即使会话列表因流控拉不到这条买家会话，
      // 有真实消息就等于有会话，面板列表也应当能看到（并带正确的最后一条/时间）。
      const last = (history || []).reduce((acc, m) => (
        !acc || Number(m.created_at) > Number(acc.created_at) ? m : acc
      ), null)
      // 昵称修正：会话列表接口返回的是平台脱敏后的淘宝昵称（如「历***蛋」），
      // 完整昵称只在消息记录里。同一个 uid 在库里可能显示成两个「历***蛋」，
      // 根本分不出是谁。这里用消息里出现过的完整昵称覆盖掉打码名。
      const fullNick = pickFullNick(history, selfUserId)
      if (last) {
        store.upsertChatMeta({
          cid,
          accountId: account(),
          // 优先用消息里的完整昵称；退回到 meta 里的（可能已被平台打码）。
          peerNick: String(fullNick || meta.peer_nick || meta.send_user_name || last.send_user_name || ''),
          peerUserId: String(meta.peer_user_id || last.send_user_id || ''),
          itemId: String(meta.item_id || meta.itemId || store.getChatMeta(cid)?.item_id || ''),
          itemTitle: String(meta.item_title || ''),
          sessionType: Number(meta.session_type) || 0,
          unread: 0,
          ts: Number(last.created_at) || Date.now(),
          lastMsg: String(last?.message?.text?.text || meta.last_msg || '').slice(0, 60),
        })
      }
    } catch (err) {
      log(`mirror messages failed: ${err?.message || err}`)
    }

    const orderNo = findOrderId(history)
    const state = store.getChatState(cid)
    const lastOrder = String(state?.last_order_no || '')
    if (orderNo && orderNo !== lastOrder) {
      const result = await dispatcher.reconcile(orderNo)
      if (result) store.setChatState(cid, { lastOrderNo: orderNo })
      recordEvent({ cid, kind: 'card', orderNo, action: result ? (result.state || result.skip) : 'no-result' })
      if (result) log(`realtime delivery ${orderNo}: ${result.state || result.skip}`)
      // 不 return：同一轮里买家可能还问了话，下面继续走回复。
    }

    const latest = latestBuyerText(history, { self: selfUserId })
    if (!latest || !latest.text) return
    // 去重改持久化：同一个 message_id 只处理一次，重启也不会重答。
    if (latest.id && store.isHandled('message', latest.id)) return

    const metaWithLatest = { ...meta, send_user_id: latest.userId, send_user_name: latest.nick }
    const ctx = resolveReplyContext(cid, metaWithLatest, store.getChatMeta(cid))
    const gate = aiGateForItem(ctx.item)
    const createdAt = Number(latest.createdAt) || 0
    const aiWillHandle = gate.ok && (!createdAt || createdAt >= aiFromTs())

    // 人工优先：只要 AI 不会处理这条（实物、AI 关闭、单商品关闭、未绑客服、
    // 买家侧会话、历史消息），就由卖家人工看。只对「本店商品 + 开启后的新消息」
    // 发提醒，不拿历史会话和买家侧会话轰炸卖家。
    if (!aiWillHandle) {
      const ownMessage = ctx.source !== 'not-own' && ctx.itemId && isOwnItemId(ctx.itemId)
      if (ownMessage && createdAt >= notifyFromTs()) {
        await notifyBuyerAwaiting(cid, { item: ctx.item, itemId: ctx.itemId, meta: metaWithLatest, latest })
      }
      recordEvent({
        cid, kind: 'text', itemId: ctx.itemId || '',
        from: String(metaWithLatest.send_user_name || metaWithLatest.send_user_id || ''),
        text: latest.text.slice(0, 40),
        action: gate.ok ? 'no-reply:ai-baseline' : `no-reply:ai-gate:${gate.reason}`,
      })
      if (latest.id) store.markHandled('message', latest.id, { cid, action: 'awaiting-manual' })
      return
    }

    // 关键：**发出去之后**才标记已处理。
    // 以前是先 markHandled 再尝试回复，只要这一轮失败（模型报错、被流控、发送失败），
    // 这条买家消息就永久变成「已处理」，之后再也不会被扫到——买家眼里就是「老客户发消息没人理」。
    // 现场数据：17 条标记里 10 条一条回复都没发出去。
    const replied = await replyToBuyer(cid, latest.text, history, {
      ...metaWithLatest, itemId: ctx.itemId,
    })
    if (replied && latest.id) store.markHandled('message', latest.id, { cid, action: 'replied' })
  }

  // 轮询会话：首次全量、之后增量，全部落库（见 lib/chat-sync.js）。
  // 以前是「每次拉前 60 条再逐条拉历史」，两个问题：
  //   1. 买家会被 100 多个公众号未读挤出前 60 条，永远收不到回复；
  //   2. 面板每次切页都开一条新 IM 连接，和常驻通道互踢（no close frame received or sent）。
  const chatSync = createChatSync({
    store, im, cli, account, log,
    handleConversation,
  })

  /**
   * 只管入库、绝不回复的闸门。
   * 试运行 / 手动刷新期间打开它，后台轮询就只同步消息，不会替 AI 发话。
   * 之前没有这道闸，试运行期间轮询照样在回复，结果测试消息真的发给了买家。
   */
  let replySuspended = false
  // 正在处理中的买家消息（按 message_id，退化到 cid）。
  // 事件推送与轮询是两条独立路径，靠它避免同一条消息被回复两次。
  const inFlightKeys = new Set()

  /**
   * 从一段历史里挑出买家的「完整昵称」。
   *
   * 会话列表接口给的是平台脱敏后的淘宝昵称（例如「历***蛋」），同一个 uid
   * 可能在列表里出现成两个一模一样的打码名，根本分不清是谁。完整昵称只在
   * 消息记录里，所以这里优先取不含 '*' 的那个，且只认买家自己发的
   * （排除「交易消息」「等待你发货」这类系统占位名）。
   */
  function pickFullNick(history, selfId) {
    const self = String(selfId || '')
    const BAD = /^(交易消息|等待你发货|买家已拍下|快给ta|我已付款|你有一条新消息|我完成|对方|未知)/
    const candidates = (history || [])
      .filter((m) => String(m.send_user_id || '') !== self)
      .map((m) => String(m.send_user_name || '').trim())
      .filter((n) => n && !n.includes('*') && !BAD.test(n))
    // 取最后一次出现的：昵称可能改过，最近的才是现名。
    return candidates.length ? candidates[candidates.length - 1] : ''
  }

  async function pollChats({ force = false } = {}) {
    // 登录失效/已退出时不轮询：没有有效 cookie 时任何 IM 调用都只会报错。
    // （以前只判 valid===false，但 worker 永远回 valid:true，这条从没生效过。）
    if (!canReachPlatform()) return { scanned: 0, replied: 0, total: 0 }
    try {
      // 分页保持保守（60）：fetch-num 越大越容易被闲鱼流控。
      // reply 受闸门控制：试运行/手动刷新期间只入库不回复。
      const stats = await chatSync.sync({ reply: !replySuspended, limit: 60, historyLimit: 30, force })
      if (stats.flowControlled) log('chat poll: 被流控，本轮跳过，冷却后重试')
      else if (stats.degraded) {
        // 会话列表走了备用路径：不报错（仍能拿到买家会话），但要让人知道可能不全。
        log(`chat poll: 会话列表降级（${String(stats.fallbackReason || '').slice(0, 80)}），本轮 ${stats.total} 个会话`)
        lastChatDegraded = { at: new Date().toISOString(), reason: String(stats.fallbackReason || ''), total: stats.total }
      } else if (stats.full) log(`chat full sync: ${stats.total} sessions`)
      if (!stats.degraded) lastChatDegraded = null
      // 顺手补几条没有真名的会话（限流保护在 enrichChatNicks 里）。
      if (stats.total) void enrichChatNicks({ limit: 3 }).catch(() => {})
      return stats
    } catch (err) {
      log(`chat poll failed: ${err?.message || err}`)
      return { scanned: 0, replied: 0, total: 0 }
    }
  }

  /** 面板读库：会话列表与消息都从 SQLite 拿，秒开且不占 IM 连接。 */
  function listChatsFromDb(limit = 200) {
    const rows = store.listChatsFromDb(account(), Number(limit) || 200)
    const ownIds = ownItemIdSet()
    return {
      // label 是给人看的名字：真实昵称 / 系统会话的类型名 / 「闲鱼买家」。
      // 以前前端拿 peer_nick 兜底成「买家 1500」，那是一串谁都认不出的 ID。
      sessions: rows.map((row) => {
        const cid = String(row.session_id || '')
        const ownItem = Boolean(row.item_id) && ownIds.has(String(row.item_id))
        const system = Number(row.system) === 1
        // 「谁在等回复」是客服最关心的状态，但列表里没有这个字段。
        // 用最后一条消息的发送方判断：买家最后说话 = 待回复。
        let awaiting = false
        let lastFromMe = false
        try {
          const last = store.messagesAscending(cid, 1, account()).pop()
          if (last) {
            lastFromMe = String(last.send_user_id || '') === String(selfUserId || '')
            // 只有「本店商品会话里，买家最后发来文字」才叫等我回复。
            // 我去问别家（买家侧会话）和平台系统通知不算，否则每天都会被一片红标骗。
            awaiting = Boolean(last.send_user_id) && !lastFromMe && Number(last.content_type) === 1
              && ownItem && !system
          }
        } catch { /* 读不到就当未知 */ }
        // 用户手动「忽略」过的会话不再算待回复（对话已收尾）。
        const ignored = store.isHandled('ignore', cid)
        if (ignored) awaiting = false
        return {
          ...row,
          label: chatLabel(row),
          awaiting,
          lastFromMe,
          ignored,
          // 本店商品会话（排除「我去问别人」的买家侧会话与系统通知）。
          ownItem,
        }
      }),
      source: 'db',
      // 会话列表走了备用通道时告诉前端：消息可能不全，别让人以为是丢消息。
      degraded: Boolean(lastChatDegraded),
      degradedReason: String(lastChatDegraded?.reason || ''),
    }
  }

  // 会话昵称补全：库里没有可信名字时，用 IM 的 user.query 取真实昵称。
  // 同一个会话 30 分钟最多问一次——闲鱼对 user.query 也有限流，
  // 登录刚恢复时一次问一堆会直接把自己问进冷却。
  const nickTriedAt = new Map()
  async function enrichChatNicks({ limit = 6 } = {}) {
    if (!canReachPlatform()) return 0
    const max = Math.max(1, Number(limit) || 6)
    let fixed = 0
    let rows = []
    try {
      rows = chatSync.needNick(max * 3)
    } catch (err) {
      log(`列出待补昵称的会话失败：${err?.message || err}`)
      return 0
    }
    const now = Date.now()
    for (const row of rows) {
      if (fixed >= max) break
      const cid = String(row.session_id || '')
      if (!cid) continue
      if (now - Number(nickTriedAt.get(cid) || 0) < 30 * 60 * 1000) continue
      nickTriedAt.set(cid, now)
      try {
        const info = await cli.userInfo(cid)
        if (chatSync.setNick(cid, info?.nick)) fixed += 1
      } catch (err) {
        log(`补昵称失败 ${cid}：${err?.message || err}`)
      }
      await new Promise((resolve) => setTimeout(resolve, 800))
    }
    if (fixed) log(`会话昵称补全：${fixed} 条`)
    return fixed
  }

  // 装插件即装技能：把 builtin-skills 同步到 ~/.dsh/skills/，让外部 Agent / CLI 也能发现。
  // 只覆盖带本插件标记的目录；用户自己装或市场装的官方版本一律不动。
  ctx.effect(() => {
    try {
      const result = installBuiltinSkills({
        builtinDir: fileURLToPath(new URL('./builtin-skills', import.meta.url)),
        targetDir: join(homedir(), '.dsh', 'skills'),
        version: String(pluginVersion),
        log,
      })
      store.setSetting('skills.installed', JSON.stringify({
        at: new Date().toISOString(),
        version: String(pluginVersion),
        ...result,
      }))
    } catch (err) {
      log(`内置技能安装失败：${err?.message || err}`)
    }
  }, 'xianyu-delivery.skills-install')

  // 一次性清掉 `ai.enabled` 这条历史脏键：它曾经能独立于配置生效，现在配置是唯一真源，
  // 留着只会让面板/排障误以为是「面板开着但配置关着」的矛盾状态。
  ctx.effect(() => {
    if (store.getSetting('ai.enabled.retired') === '1') return
    try {
      const stale = store.getSetting('ai.enabled')
      if (stale !== '') {
        log(`清理历史脏键 ai.enabled='${stale}'（已忽略；AI 开关以配置 ai.enabled=${cfg.ai?.enabled === true} 为准）`)
      }
      store.setSetting('ai.enabled', '')
      store.setSetting('ai.enabled.retired', '1')
    } catch (err) {
      log(`清理 ai.enabled 失败：${err?.message || err}`)
    }
  }, 'xianyu-delivery.settings-migrate')

  // 一次性把 generate 卡券接到网盘来源上：老版本保存网盘路径时不回填 cards.source_id，
  // 于是面板写着「已配置」、发货永远 path_required。这里补一次，之后每次保存也会自动补。
  ctx.effect(() => {
    if (store.getSetting('cards.sourceLinked') === 'v1') return
    try {
      const linked = store.backfillCardSources?.(account()) || 0
      store.setSetting('cards.sourceLinked', 'v1')
      if (linked) log(`已把 ${linked} 张 generate 卡券关联到网盘路径（此前发货会报 path_required）`)
    } catch (err) {
      log(`卡券网盘关联修复失败：${err?.message || err}`)
    }
  }, 'xianyu-delivery.card-source-link')

  // 一次性修复「幽灵已处理」：旧逻辑先 markHandled 再尝试回复，回复一失败这条买家消息
  // 就永久判死，之后再也不会被扫描到（老客户发消息没人理就是这么来的）。
  // 这里把「标了已处理、但自己从来没回过」的标记删掉，让轮询重新扫到它们去补回答。
  ctx.effect(() => {
    if (store.getSetting('chats.ghostFix') === 'v1') return
    try {
      const ghosts = store.ghostHandledMessages?.(selfUserId) || []
      let cleared = 0
      for (const g of ghosts) {
        if (!g?.kind || !g?.ref) continue
        cleared += Number(store.unmarkHandled(g.kind, g.ref)) || 0
      }
      store.setSetting('chats.ghostFix', 'v1')
      if (cleared) {
        log(`已释放 ${cleared} 条「标了处理但从没回过」的买家消息，下一轮轮询会重新回答`)
      }
    } catch (err) {
      log(`幽灵已处理清理失败：${err?.message || err}`)
    }
  }, 'xianyu-delivery.ghost-handled-fix')

  // 一次性修复历史脏数据：平台曾把系统文案/商品类目写进 peer_nick（「快给ta一个评价吧～」
  // 「软件/网站开发」），导致聊天列表显示错误昵称。用已存消息重建，每个版本只跑一次
  // （v2 = 2026-12-03：把类目名、以及只挂在订单卡片上的真名一起修掉）。
  ctx.effect(() => {
    if (store.getSetting('chats.metaRepaired') === 'v2') return
    try {
      const fixed = chatSync.repair()
      store.setSetting('chats.metaRepaired', 'v2')
      log(`会话昵称修复完成：${fixed} 条`)
    } catch (err) {
      log(`会话昵称修复失败：${err?.message || err}`)
    }
  }, 'xianyu-delivery.chat-repair')

  /**
   * 只生成、不发送的演练。调用期间 replySuspended=true，
   * 后台 pollChats 也会跳过回复，避免「演练顺手把消息发出去」。
   */
  async function runAiDryRun(body = {}) {
    const cid = String(body.cid || '')
    let itemId = String(body.itemId || '')
    let question = String(body.text || '')
    let history = []
    if (cid) {
      history = store.messagesAscending(cid, 30, account()).map((m) => {
        let parsed = {}
        try { parsed = JSON.parse(m.raw || '{}') } catch { parsed = {} }
        return {
          send_user_id: m.send_user_id,
          send_user_name: m.send_user_name,
          message: { ...parsed, contentType: parsed.contentType ?? m.content_type },
          created_at: m.created_at,
        }
      })
      if (!question) question = latestBuyerText(history, { self: selfUserId, notBefore: 0 })?.text || ''
      if (!itemId) {
        itemId = managedChatItem(store, account(), {}, store.getChatMeta(cid))
      }
    }
    if (!question) return { ok: false, reason: 'empty-question' }
    if (!itemId) return { ok: false, reason: 'no-item-context' }
    const dryItem = store.getItem(itemId, account())
    if (!dryItem || !isVirtualItem(dryItem)) {
      return { ok: false, reason: 'not-virtual', detail: 'AI 客服只接入虚拟商品；实物商品由人工回复。', itemId, question }
    }
    if (!Number(dryItem.service_id || 0)) {
      return { ok: false, reason: 'no-service', detail: '先在商品页给这个虚拟商品绑定客服。', itemId, question }
    }
    const result = await ai.reply({
      cid: cid || 'dry-run', itemId, text: question, history, selfUserId,
      accountId: account(), buyerNick: String(body.buyerNick || 'dry-run'),
    })
    return {
      ok: Boolean(result?.text),
      reason: result?.reason || '',
      detail: result?.detail || '',
      itemId,
      question,
      historyCount: history.length,
      answer: result?.text || '',
      missingSkills: result?.missingSkills || [],
    }
  }

  /** 面板「刷新」按钮：触发一次增量同步，把新消息写进库后再读。 */
  async function refreshChats(limit = 200) {
    try {
      // reply: false —— 手动刷新只同步入库，绝不代替 AI 发消息。
      // 以前这里用的参数让刷新顺带回复，测试期间就出现过「只是想看看最新数据，
      // 结果真的给买家发了消息」。
      await chatSync.sync({ reply: false, limit: 60, historyLimit: 50, force: true })
    } catch (err) {
      log(`manual chat refresh failed: ${err?.message || err}`)
    }
    // 手动刷新是用户明确要求「让我看看最新样子」：顺手把缺名字的会话补上。
    try {
      await enrichChatNicks({ limit: 6 })
    } catch (err) {
      log(`manual nick enrich failed: ${err?.message || err}`)
    }
    return listChatsFromDb(limit)
  }

  // Windows: uv 启动的 python 是子进程，只 kill 父 PID 会留下孤儿继续占着
  // 同一个 IM 连接。taskkill /T 连进程树一起结束。
  function killTree(child) {
    if (!child || child.exitCode !== null) return
    try {
      if (process.platform === 'win32') {
        execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {})
      } else {
        child.kill('SIGTERM')
      }
    } catch {
      try { child.kill() } catch { /* 已退出 */ }
    }
  }

// 常驻 IM 通道负责收消息：serve 进程本身就是监听，推送事件直接进 handleImEvent。
  // 「实时」开关只决定要不要处理这些事件，通道本身始终保留（列表和发送都要用）。
  let watchEnabled = (store.getSetting('watch.enabled') ?? '1') !== '0'
  let imNeedsRecovery = false
  const recoverAuth = createAuthRecovery({
    current: () => authCache,
    suspended: () => Boolean(loginProc),
    check: () => authSnapshot({ force: true }),
    renew: () => cli.recoverExpired(),
    reconnect: async () => {
      imNeedsRecovery = false
      await rm(join(cliHome, 'im_token.json'), { force: true }).catch(() => {})
      await restartIm()
    },
  })

  // 旧版本会另外起 worker.py watch 进程；升级后统一清扫一次，避免两条连接互踢。
  let legacySwept = false
  function sweepLegacyWatchers() {
    if (legacySwept) return
    legacySwept = true
    // 以前只认 `Name='python.exe'` + 命令行含 `worker.py watch|serve`。
    // 但插件自己的 serve 也是这个命令行！DSH 正常重启时残留的 serve 会被
    // 连带杀掉，于是：
    //   1. 新实例抢到槽、旧实例被误杀 → 空档期平台那边看到连接抖动；
    //   2. uv 启动的是**孙进程**，进程名不一定叫 python.exe → 漏杀，
    //      现场看到 5 个 worker 进程同时用一份 cookie 打闲鱼（2026-12-10），
    //      这正是 cookie2 被平台作废的主因之一。
    // 现在的策略：
    //   - legacy 的 `watch` 进程一律清掉（新架构已不用 watch，留着只会互踢）；
    //   - `serve` 不在这里杀：serve 有自己的单例锁与心跳，_claim_serve_slot
    //     会按「心跳过期」接管，误杀反而会制造空档。
    //   - 匹配范围从 python.exe 扩大到全部常驻解释器 + uv.exe。
    const killer = process.platform === 'win32'
      ? "Get-CimInstance Win32_Process | Where-Object { $_.CommandLine -and $_.CommandLine -like '*worker.py watch*' } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }"
      : "pkill -f 'worker.py watch' || true"
    const cmd = process.platform === 'win32' ? 'powershell' : 'sh'
    const args = process.platform === 'win32'
      ? ['-NoProfile', '-NonInteractive', '-Command', killer]
      : ['-c', killer]
    try {
      execFileSync(cmd, args, { timeout: 8000, windowsHide: true })
    } catch {
      // 清扫失败不影响使用
    }
  }

  ctx.effect(() => {
    sweepLegacyWatchers()
    const offEvent = im.onEvent((evt) => {
      if (!watchEnabled) return
      if (evt.event === 'read' || evt.event === 'ready') return
      handleImEvent(evt).catch((err) => log(`im event: ${err?.message || err}`))
    })
    const offDown = im.onDown(() => log('IM 通道断开，等待自动重连'))
    // 通道频繁掉线 / 登录失效：这两种自己恢复不了，必须叫醒卖家。
    const offUnstable = im.onUnstable?.((info) => {
      log('IM 通道 5 次短命连接，已暂停重连 15 分钟')
      void notifier.emit('channel_unstable', {
        detail: `5 分钟内连续掉线 ${info?.recent?.length || 0} 次，已暂停重连，请检查网络或账号。`,
      }).catch(() => {})
    })
    const offAuth = im.onAuthFailed?.(() => {
      log('IM 连续鉴权失败，等待保活检查登录态并重连')
      imNeedsRecovery = true
    })
    void im.ensure().catch((err) => log(`IM 启动失败：${err?.message || err}`))
    return () => {
      offEvent()
      offDown()
      offUnstable?.()
      offAuth?.()
      void dshAgent.disposeAll()
      im.dispose()
    }
  }, 'xianyu-delivery.im')

  // 会话轮询：不依赖长连接，watch 被踢也能在一轮内补上。
  // 用 setInterval + 并发锁，不用链式 setTimeout——后者只要有一次卡住，
  // arm() 就永远不会再被调用，整个轮询会静默停摆（2026-11-27 晚就是这么停了 8 小时）。

  ctx.effect(() => {
    let running = false
    let stopped = false
    const runOnce = async () => {
      if (stopped || running) return
      running = true
      const startedAt = Date.now()
      try {
        await Promise.race([
          pollChats(),
          new Promise((_, reject) => setTimeout(() => reject(new Error('poll timeout')), 90 * 1000)),
        ])
      } catch (err) {
        log(`chat poll failed: ${err?.message || err}`)
      } finally {
        running = false
        // 单轮耗时过长说明在撞限流，把下一轮往后推一点。
        if (Date.now() - startedAt > 30 * 1000) log(`chat poll slow: ${Math.round((Date.now() - startedAt) / 1000)}s`)
      }
    }
    const timer = setInterval(runOnce, cfg.chatPollSeconds * 1000)
    const first = setTimeout(runOnce, 3000)
    return () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(first)
    }
  }, 'xianyu-delivery.chat-poll')

  // 日常保活只走 HTTP，worker 会按闲鱼网页的节奏用长期凭证静默续登。
  // 状态不明时继续复查，确认会话过期后才尝试无头续期。
  ctx.effect(() => {
    let stopped = false
    let running = false
    let seenRotation = Date.now()
    const tick = async () => {
      if (stopped || running) return
      if (authCache.loading || loginProc || authCache.state === 'logged_out') return
      running = true
      try {
        if (!authCache.valid || imNeedsRecovery) {
          await recoverAuth()
          if (authCache.valid) seenRotation = Date.now()
          return
        }
        const probe = await cli.keepalive()
        if (!probe?.ok) {
          log(`登录保活失败（${String(probe?.skipped || 'unknown')}）：${String(probe?.reason || '').slice(0, 160)}`)
          // 这里才是「过期」被发现的地方：面板不开，authSnapshot 就不会跑。
          // session 层失效说明 token 续不上了，立刻强制复查一次登录态，
          // 让 authCache 落到 expired，面板变色 + 推送 login_expired。
          if (probe?.skipped === 'session' || probe?.skipped === 'token') await recoverAuth()
          if (probe?.skipped === 'no_cookie') await authSnapshot({ force: true })
        } else if (probe.unb && probe.unb !== authCache.unb) {
          await recoverAuth()
        } else if (Number(probe.rotatedAt || 0) > seenRotation) {
          // 静默续登换了会话，常驻 IM 连接还拿着旧会话，需要重连。
          seenRotation = Number(probe.rotatedAt)
          log('闲鱼登录已静默续期，重连 IM')
          await recoverAuth()
          seenRotation = Math.max(seenRotation, Date.now())
        }
      } catch (err) {
        log(`登录保活异常：${err?.message || err}`)
      } finally {
        running = false
      }
    }
    const timer = setInterval(tick, cfg.authKeepaliveSeconds * 1000)
    const first = setTimeout(tick, 20000)
    return () => {
      stopped = true
      clearInterval(timer)
      clearTimeout(first)
    }
  }, 'xianyu-delivery.auth-keepalive')

  const status = () => ({
    config: {
      pollSeconds: cfg.pollSeconds,
      mode: cfg.mode,
      blockRefund: cfg.blockRefund,
      blockZeroAmount: cfg.blockZeroAmount,
      sendIntervalMs: cfg.sendIntervalMs,
    },
    cards: store.availableCards(),
    ai: ai.enabled,
    autoReply: aiAutoReplyOn(),
    watch: Boolean(im.ready) && watchEnabled,
    watchEnabled,
    recentOrders: store.recentOrders(20),
  })

  // 定时轮询。首次延迟一个周期，避免插件加载时把启动拖慢。
  ctx.effect(() => {
    let timer = null
    const arm = () => {
      timer = setTimeout(async () => {
        try {
          if (!canReachPlatform()) {
            arm()
            return
          }
          await dispatcher.tick()
        } catch (err) {
          log(`xianyu-delivery tick failed: ${err?.message || err}`)
        }
        arm()
      }, cfg.pollSeconds * 1000)
    }
    arm()
    return () => {
      if (timer) clearTimeout(timer)
    }
  }, 'xianyu-delivery.poll')

  ctx.inject(['webServer'], (owner) => {
    owner.effect(
      () =>
        owner.webServer.register({
          kind: 'exact',
          path: '/api/xianyu-delivery/rpc',
          handler: async (req, res) => {
            let payload
            try {
              const body = await readJson(req)
              payload = { ok: true, data: await dispatch(body) }
            } catch (err) {
              payload = { ok: false, error: friendlyError(err) }
            }
            res.writeHead(200, {
              'content-type': 'application/json; charset=utf-8',
              'cache-control': 'no-store',
            })
            res.end(JSON.stringify(payload))
          },
        }),
      'xianyu-delivery.route',
    )
    owner.effect(
      () =>
        owner.webServer.register({
          kind: 'exact',
          path: '/api/xianyu-delivery/image',
          handler: imageCache.handle,
        }),
      'xianyu-delivery.image-route',
    )
  })

  // 把底层的英文/错误码翻成面板能照着做的提示。
  function friendlyError(err) {
    const raw = String(err?.message || err || '')
    if (/FAIL_SYS_TOKEN_EXOIRED|FAIL_SYS_TOKEN_EMPTY|令牌过期/i.test(raw)) {
      return '登录已过期：令牌失效，请点顶部的「扫码登录」重新授权'
    }
    if (/FAIL_SYS_SESSION_EXPIRED|未登录|AuthRequired|请先登录/i.test(raw)) {
      return '未登录：请点顶部的「扫码登录」'
    }
    if (/has no provider\/model/i.test(raw)) {
      return '没有可用模型：请在 DSH 设置里选择一个默认模型，或在客服配置里指定 provider:model'
    }
    if (/generate|网盘/i.test(raw) && /empty-reply|agent-unavailable/.test(raw)) {
      return `生成失败：${raw}`
    }
    return raw
  }

  const dispatch = async (body) => {
    switch (String(body.op || '')) {
      case 'status':
        return status()
      case 'orders':
        // 带 page 就走分页（返回 { rows, total, page, pageSize }），否则保持旧的数组返回。
        return body.page ? store.pageOrders(Number(body.page), Number(body.pageSize) || 20, account())
          : store.recentOrders(Number(body.limit) || 50, account())
      case 'deliveries': {
        const limit = Number(body.limit) || 100
        const page = body.page ? store.pageDeliveries(Number(body.page), Number(body.pageSize) || 20, account())
          : null
        const rows = page ? page.rows : store.recentDeliveries(limit, account())
        // 买家/商品/金额来自 orders 表。老记录或平台订单还没落库时这几列是空的，
        // 界面上就是「买家 商品 金额都没有值」。这里补一次兜底：
        // 空着的订单号去平台查一遍并落库，再回填到这一页的行上。
        const missing = [...new Set(rows.filter((r) => !r.buyer_id && r.order_no).map((r) => String(r.order_no)))]
        if (missing.length) {
          const filled = new Map()
          for (const orderNo of missing.slice(0, 20)) {
            try {
              const detail = await cli.orderDetail(orderNo)
              const o = detail?.order || detail
              if (o && (o.buyer_id || o.buyerId)) {
                store.upsertPlatformOrder({
                  order_no: orderNo,
                  item_id: o.item_id || o.itemId || '',
                  buyer_id: o.buyer_id || o.buyerId || '',
                  buyer_nick: o.buyer_nick || o.buyerNick || '',
                  amount: o.amount || o.soldPrice || o.total_amount || '',
                  quantity: o.quantity || 1,
                  status: o.status || o.order_status || '',
                }, account())
                filled.set(orderNo, true)
              } else {
                // 没法补：至少把平台给的买家昵称挂上，别让整列空着。
                if (o?.buyer_nick || o?.buyerNick) filled.set(orderNo, { buyerNick: o.buyer_nick || o.buyerNick })
              }
            } catch (err) {
              log(`delivery backfill ${orderNo} failed: ${err?.message || err}`)
            }
          }
          if (filled.size) {
            const fresh = page ? store.pageDeliveries(Number(body.page), Number(body.pageSize) || 20, account())
              : { rows: store.recentDeliveries(limit, account()) }
            if (page) page.rows = fresh.rows
            else rows = fresh.rows
          }
        }
        return page || rows
      }
      case 'cards':
        return store.listCards(account())
      case 'updateCard':
        store.updateCard(Number(body.id), {
          name: body.name,
          content: body.content,
          template: body.template,
          specName: body.specName,
          specValue: body.specValue,
          enabled: body.enabled,
          mode: body.mode,
        })
        return { ok: true }
      case 'deleteCard':
        store.deleteCard(Number(body.id))
        return { ok: true }
      case 'addCard':
        return {
          id: store.addCard({
            accountId: account(),
            itemId: String(body.itemId || ''),
            specName: String(body.specName || ''),
            specValue: String(body.specValue || ''),
            name: String(body.name || 'default'),
            type: String(body.type || 'data'),
            content: String(body.content || ''),
            template: String(body.template || ''),
            delaySeconds: Number(body.delaySeconds) || 0,
            mode: ['pool', 'reuse', 'generate'].includes(String(body.mode)) ? String(body.mode) : 'pool',
          }),
        }
      case 'tick':
        return dispatcher.tick()
      case 'setWatch': {
        watchEnabled = Boolean(body.enabled)
        store.setSetting('watch.enabled', watchEnabled ? '1' : '0')
        if (watchEnabled) void im.ensure().catch((err) => log(`IM 启动失败：${err?.message || err}`))
        return { watch: Boolean(im.ready) && watchEnabled, watchEnabled }
      }
      case 'login-start':
        return startLogin(Number(body.timeout) || 180)
      case 'login-status':
        return loginState
      case 'login-cancel':
        return cancelLogin()
      case 'itemLinks':
        return store.listItems(account())
      case 'setItem':
        {
          const itemId = String(body.itemId || '')
          const current = store.getItem(itemId, account()) || null
          if (body.aiEnabled && normalizeGoodsType(current?.goods_type) !== 'virtual') {
            throw new Error('AI 客服只支持虚拟商品，请先在商品详情把商品类型设为虚拟')
          }
        store.setItem({
          accountId: account(),
          itemId,
          title: String(body.title || ''),
          knowledge: String(body.knowledge || ''),
          skills: String(body.skills || ''),
          aiEnabled: body.aiEnabled ? 1 : 0,
          goodsType: body.goodsType,
          // 议价底线：面板传 null 表示「不设」，0 表示明确设成 0（等于不校验）。
          minPrice: body.minPrice === undefined || body.minPrice === null ? null : Number(body.minPrice) || 0,
          maxDiscount: body.maxDiscount === undefined || body.maxDiscount === null ? null : Number(body.maxDiscount) || 0,
        })
        return { ok: true }
        }
      case 'ai-status':
        return { enabled: ai.enabled, model: cfg.ai?.model || '', watch: Boolean(im.ready) && watchEnabled }
      // 排查用：读回 agent 每一轮真正走过的岔路（句柄形状、是否有 ctx/followup、
      // 回复工具是否在场上、槽位长度）。这些是运行时真实值，不是推断。
      case 'agentDiag':
        return { entries: readAgentDiag(Number(body.limit) || 50) }
      // 模型诊断：AGENT 回空时最常问「到底拿到哪个模型了」。
      // 以前只能靠 agentDiag 里的 route=none 猜，这里把每一层都摊开。
      case 'modelDiag': {
        const svc = getService('agentDefaultModel')
        let selection = null
        let err = ''
        try {
          selection = svc?.currentSelection?.() ?? null
        } catch (e) {
          err = String(e?.message || e)
        }
        const llm = getService('llm')
        return {
          hasService: Boolean(svc),
          serviceType: typeof svc,
          hasCurrentSelection: typeof svc?.currentSelection === 'function',
          selection: selection ? { provider: selection.provider, model: selection.model } : null,
          error: err,
          hasLlm: Boolean(llm),
          // 客服里空字符串表示「跟随宿主」，非空则是指定模型。
          services: store.listServices().map((s) => ({
            id: s.id, name: s.name, model: s.model || '(跟随宿主)',
          })),
        }
      }
      case 'agentDiagClear':
        clearAgentDiag()
        return { ok: true }
      // 标记/取消忽略某个会话：对话收尾了（「谢谢」「好的」这种）不该一直算待回复。
      // 用 handled_events 存（kind=ignore），不新增表也不动聊天记录。
      case 'ignoreChat': {
        const cid = String(body.cid || '').trim()
        if (!cid) throw new Error('缺少 cid')
        const ignore = body.ignore !== false
        if (ignore) {
          store.markHandled('ignore', cid, { cid, action: 'ignored' })
        } else {
          store.unmarkHandled('ignore', cid)
        }
        return { ok: true, cid, ignored: ignore }
      }
      // 客服的对话记录：面板里点某个客服 →「对话记录」看它处理过的买家会话。
      // 数据全在自己库里（chat_meta + chat_messages），不依赖 DSH 会话，
      // 因为 agent 循环被 pre-step 拦掉后，DSH 那边其实没有对话内容。
      case 'serviceChats': {
        const serviceId = Number(body.serviceId) || 0
        if (!serviceId) throw new Error('缺少 serviceId')
        // 该客服接管的商品 → 这些商品的会话就是它处理过的。
        const items = store.listItems(account()).filter((it) => Number(it.service_id) === serviceId)
        const itemIds = new Set(items.map((it) => String(it.item_id)))
        const all = store.listChatsFromDb(account(), 200)
        const mine = all.filter((c) => itemIds.has(String(c.item_id || '')))
        const rows = mine.map((c) => {
          const cid = String(c.session_id || '')
          let awaiting = false
          let msgCount = 0
          let lastAt = 0
          try {
            const msgs = store.messagesAscending(cid, 500, account())
            msgCount = msgs.length
            const last = msgs[msgs.length - 1]
            if (last) {
              lastAt = Number(last.created_at) || 0
              awaiting = String(last.send_user_id || '') !== String(selfUserId || '')
                && Number(last.content_type) === 1
            }
          } catch { /* 读不到就留空 */ }
          return {
            session_id: cid,
            label: chatLabel(c),
            item_id: String(c.item_id || ''),
            item_title: String(c.item_title || ''),
            last_msg: String(c.last_msg || ''),
            ts: Number(c.ts) || lastAt,
            msgCount,
            awaiting,
          }
        }).sort((a, b) => (b.ts || 0) - (a.ts || 0))
        return {
          serviceId,
          items: items.map((it) => ({ itemId: String(it.item_id), title: String(it.title || '') })),
          chats: rows,
          awaiting: rows.filter((r) => r.awaiting).length,
        }
      }
      // 某个买家会话的完整对话（客服页里点开看）。
      case 'serviceChatMessages': {
        const cid = String(body.cid || '').trim()
        if (!cid) throw new Error('缺少 cid')
        const raw = store.messagesAscending(cid, 500, account())
        /**
         * 同一条消息会被落库两次：
         *   发送时先用本地临时 id（local-<毫秒>-<随机>）写一次，正文是完整的；
         *   平台历史回读后又按真实 id（<数字>.PNM）写一次，有时正文反而不全（空）。
         * 两者 message_id 不同、created_at 差几十毫秒。
         *
         * 去重策略：把「同一发送方、时间相邻」的消息聚成一组，组内只留一条，
         * **优先留正文最完整的那条**（正文长度优先，其次平台 id，最后取较新）。
         * 不能只按正文分组——空正文和完整正文会变成两个不同的 key。
         */
        const WINDOW_MS = 5000
        const sorted = [...raw].sort((a, b) => (Number(a.created_at) || 0) - (Number(b.created_at) || 0))
        const clusters = []
        for (const m of sorted) {
          const at = Number(m.created_at) || 0
          const from = String(m.send_user_id || '')
          const body = String(m.text || '').trim()
          const last = clusters[clusters.length - 1]
          // 归到同一簇的条件：同一发送方 + 时间在窗口内 + **正文相同或是空的**。
          // 正文不同必须另起一簇——买家连发三句不同的话，不能被合成一条；
          // 而「空正文 + 有正文」是同一句的两次落库，必须合。
          const sameBody = last && (body === '' || last.body === '' || body === last.body)
          if (last && last.from === from && sameBody && at - last.to <= WINDOW_MS) {
            last.items.push(m)
            last.to = at
            if (!last.body && body) last.body = body
          } else {
            clusters.push({ from, to: at, body, items: [m] })
          }
        }
        const score = (m) => {
          const len = String(m.text || '').trim().length
          const isLocal = String(m.message_id || '').startsWith('local-')
          // 正文越长越好；平台 id 比本地临时 id 好；时间新的略优。
          return len * 1000 + (isLocal ? 0 : 100) + (Number(m.created_at) || 0) / 1e13
        }
        const keep = clusters.map((c) => c.items.reduce((a, b) => (score(b) > score(a) ? b : a)))
        const messages = keep.map((m) => ({
          send_user_id: String(m.send_user_id || ''),
          send_user_name: String(m.send_user_name || ''),
          text: String(m.text || ''),
          content_type: Number(m.content_type) || 0,
          created_at: Number(m.created_at) || 0,
          mine: String(m.send_user_id || '') === String(selfUserId || ''),
        }))
        return { cid, messages }
      }
      case 'exportConfig':
        // 导出当前账号的可搬迁配置（卡券/客服/网盘路径/商品绑定/发货记录）。
        return store.exportBundle({ accountId: account() })
      // 把客服对话导出成单文件 HTML。
      // DSH 的侧边栏渲染崩了（React #300）时，插件面板也可能打不开；
      // 而对话数据在库里是完整的，缺的只是「能看」。这条路不依赖任何 UI。
      case 'exportTranscript': {
        const outPath = String(body.path || join(homedir(), '.dsh', 'xianyu-delivery', 'transcript.html'))
        const { spawnSync } = await import('node:child_process')
        const script = fileURLToPath(new URL('./scripts/export-transcript.mjs', import.meta.url))
        const dbFile = join(homedir(), '.dsh', 'xianyu-delivery', 'data.sqlite')
        const r = spawnSync(process.execPath, [script, dbFile, outPath], { timeout: 60000, windowsHide: true, encoding: 'utf8' })
        if (r.status !== 0) {
          throw new Error(`导出失败：${String(r.stderr || r.stdout || '').slice(0, 200)}`)
        }
        return { ok: true, path: outPath, output: String(r.stdout || '').trim() }
      }
      case 'importConfig': {
        const bundle = body.bundle ?? body.data
        if (!bundle || typeof bundle !== 'object') throw new Error('导入内容为空或格式不对')
        const result = store.importBundle(bundle, {
          accountId: account(),
          mode: body.mode === 'replace' ? 'replace' : 'merge',
        })
        // 导入进来的 generate 卡券同样要接上网盘来源，否则「导入成功但要发货就报 path_required」。
        const linked = store.backfillCardSources?.(account()) || 0
        if (linked) log(`导入后已关联 ${linked} 张 generate 卡券到网盘路径`)
        log(`import config: ${JSON.stringify(result)}`)
        return { ok: true, ...result, linkedCards: linked }
      }
      case 'auth':
        // force=true 越过 30 秒缓存：扫码刚完成/刚退出时，缓存还是旧值，
        // 不越过就会出现「扫码成功了但面板还显示过期」。
        return authSnapshot({ force: Boolean(body && body.force) })
      case 'accounts':
        return accountList()
      case 'switchAccount':
        return switchAccount(String(body.unb || ''))
      case 'logout':
        return logout()
      case 'shopItems':
        {
          const page = await cli.items(Number(body.limit) || 50)
          const local = new Map(store.listItems(account()).map((it) => [String(it.item_id), it]))
          const rows = Array.isArray(page) ? page : (page?.items || [])
          return {
            ...(Array.isArray(page) ? {} : page),
            items: rows.map((it) => ({
              ...it,
              goods_type: normalizeGoodsType(local.get(String(it.item_id || ''))?.goods_type),
            })),
          }
        }
      case 'remoteOrders': {
        const page = await cli.soldList(1, String(body.queryCode || 'ALL'))
        const platform = page.orders || []
        // 关键：把平台订单落库，而不是只在内存里合并展示。
        // 以前每次进订单页现拉一遍、用完即弃，库里永远只有「插件处理过的」
        // 那几条，看着像丢数据。
        let synced = 0
        for (const o of platform) {
          try {
            if (store.upsertPlatformOrder(o, account())) synced += 1
          } catch (err) {
            log(`upsert platform order ${o?.order_no} failed: ${err?.message || err}`)
          }
        }
        if (synced) log(`平台订单已落库 ${synced} 条`)
        // 落库后直接从库里读回来（这样本地独有的 local_state 之类天然带上）。
        const local = new Map(store.recentOrders(500, account()).map((o) => [o.order_no, o]))
        return {
          total: page.total,
          synced,
          orders: platform.map((o) => {
            const l = local.get(o.order_no)
            return {
              ...o,
              local_state: l ? l.state : '',
              delivered: l ? l.delivered : 0,
              fail_reason: l ? l.fail_reason : '',
              updated_at: l ? l.updated_at : '',
            }
          }),
        }
      }
      case 'chats':
        // 面板列表只读库，秒开；要拉新数据走 refreshChats。
        return body.refresh ? refreshChats(Number(body.fetchNum) || 200) : listChatsFromDb(Number(body.fetchNum) || 200)
      case 'userInfo': {
        const cid = String(body.cid || '')
        const info = await cli.userInfo(cid, Boolean(body.owner))
        // user.query 的 nick 是平台认为的真人昵称：顺手补进库，
        // 面板下一次读库就能把「买家 1234」换成真名字。
        if (!body.owner && info?.nick) {
          try {
            chatSync.setNick(cid, info.nick)
          } catch (err) {
            log(`保存昵称失败：${err?.message || err}`)
          }
        }
        return info
      }
      case 'itemDetail':
        return cli.itemDetail(String(body.itemId || ''))
      case 'orderDetail': {
        const orderNo = String(body.orderId || '')
        // 和聊天一样：点开先读库，秒开。
        // 平台原始 components 结构只在需要时才拉，而且拿到后落库缓存一份，
        // 下次再点同一个订单直接命中本地，不再打接口。
        const local = store.getOrder(orderNo)
        const cachedRow = store.getOrderDetailCache?.(orderNo) || null
        if (!body.refresh && cachedRow?.payload) {
          try {
            return { ...JSON.parse(cachedRow.payload), source: 'db', local }
          } catch {
            // 缓存坏了就当没缓存，落到下面去拉
          }
        }
        // 没有缓存、或用户点了「刷新平台数据」才走接口。
        const fresh = await cli.orderDetail(orderNo)
        try {
          store.saveOrderDetailCache?.({
            orderNo,
            accountId: account(),
            payload: JSON.stringify(fresh || {}),
          })
        } catch (err) {
          log(`订单详情缓存失败：${err?.message || err}`)
        }
        return { ...(fresh || {}), source: 'platform', local }
      }
      case 'history': {
        const cid = String(body.cid || '')
        const limit = Number(body.limit) || 200
        // 退出登录后连本地正文也不给：否则拿着旧 cid 就能读出上一个账号的聊天。
        if (!account()) return { messages: [], source: 'db' }
        // 实时推送只镜像了「最近几条」，所以库里有缓存不代表完整。
        // 打开会话时：缓存足够多就直接回；缓存偏少（或用户点刷新）就拉远程补全，
        // 否则买家会以为这个会话只有 6 条历史。
        const cached = store.messagesAscending(cid, limit, account())
        const needsFull = body.refresh || cached.length < Math.min(limit, 20)
        if (!needsFull) {
          return { messages: dedupeMessages(cached.map((m) => ({ ...m, fromDb: true }))), source: 'db' }
        }
        let remote = []
        try {
          remote = await im.history(cid, limit)
        } catch (err) {
          log(`history refresh failed: ${err?.message || err}`)
        }
        if (remote.length) {
          // 先清掉与平台消息重复的本地占位，再把平台历史写库。
          for (const m of remote) dropLocalPlaceholder(cid, m)
          chatSync.saveMessages(cid, remote)
          return { messages: dedupeMessages(remote), source: 'im' }
        }
        return { messages: dedupeMessages(cached.map((m) => ({ ...m, fromDb: true }))), source: 'db', stale: true }
      }
      case 'sendMessage': {
        const res = await cli.send({
          cid: String(body.cid || '0'),
          toid: String(body.toid || ''),
          itemId: String(body.itemId || ''),
          text: String(body.text || ''),
        })
        // 手动回复也要立刻出现在聊天记录里，不用等下一轮同步或重新登录。
        await recordOutbound(String(body.cid || '0'), String(body.toid || ''), String(body.itemId || ''), String(body.text || ''))
        return { ok: true, result: res }
      }
      case 'skills':
        return listSkills()
      case 'agents':
        return listAgents()

      // ---- 闲鱼管家 ----
      // 管家会话由**宿主半**建：浏览器的 ISessions.create 会把 agentPreset 静默丢掉，
      // 客户端建不出「按闲鱼管家预设跑」的会话（StudyMate 的 lib/ask/session.ts 同一个原因）。
      case 'butlerState': {
        // 面板打开浮窗时先问一次：有没有保存过的会话、预设装没装上、能用哪些模型。
        const acc = account()
        const saved = acc ? String(store.getSetting(`butler.session.${acc}`) || '') : ''
        const agentPresets = getService('agentPresets')
        let presetOk = false
        let presetReason = ''
        let availablePresets = []
        if (!agentPresets?.resolve) {
          presetReason = '这个宿主没有预设注册表（需要 DSH 0.2.2+）'
        } else {
          try {
            const got = await agentPresets.resolve(BUTLER_PRESET_ID)
            presetOk = true
            // 预设能读到但它自己坏了（某一行起不来）也要如实说，
            // 不然管家会在「显示可用」之后建出一条没有工具的空会话。
            if (got?.broken !== undefined) {
              presetOk = false
              presetReason = `「闲鱼管家」预设加载失败：${typeof got.broken === 'string' ? got.broken : JSON.stringify(got.broken).slice(0, 300)}`
            }
          } catch (err) {
            presetReason = String(err?.message || err?.code || err)
            const list = err?.data?.available
            if (Array.isArray(list)) availablePresets = list.map(String)
            // Remote 那条路可能被压缩成一句话（实测拿到的是 "not found"）。
            // 再直读注册表的 definitions，把「实际有哪些」和「我们注册进去没有」分开说。
            try {
              const table = agentPresets.definitions
              if (table && typeof table.keys === 'function') {
                const keys = [...table.keys()].map(String)
                if (keys.length) availablePresets = keys
                if (keys.includes(BUTLER_PRESET_ID)) {
                  presetReason = `预设已注册但 resolve 读不到（${presetReason}）。这是 Remote 层的问题，不是没注册`
                }
              }
            } catch {
              // 读不到内部状态就算了，前面那条已经够定位
            }
          }
        }
        // 注册那一侧如果抛过错，它比「找不到预设」更根本：先说它。
        if (butlerRegisterError) {
          presetOk = false
          presetReason = `「闲鱼管家」预设注册失败：${butlerRegisterError}`
        }
        let models = []
        try {
          const llm = getService('llm')
          if (llm?.listProviders) {
            for (const p of llm.listProviders()) {
              for (const m of (await llm.listModels(p.id).catch(() => []))) {
                models.push({ provider: p.id, model: m.id, name: m.name || m.id })
              }
            }
          }
        } catch {
          models = []
        }
        return {
          ok: true,
          available: presetOk,
          reason: presetReason,
          availablePresets,
          sessionId: saved,
          title: butlerTitle(),
          model: String(store.getSetting('butler.model') || ''),
          models,
        }
      }
      case 'butlerSession': {
        // 建一条新会话。`model` 空 = 跟随宿主当前默认模型；
        // 给了 `provider:model` 就是卖家为了隐私数据显式选的本地模型。
        const acc = account()
        if (!acc) throw new Error('没有登录账号，管家会话要绑定账号')
        // 一条会话一个标题：沿用同一个标题，侧栏里就认得出来是哪条。
        // 但要能区分新旧——同一账号第二次开会话会撞名，所以带上时间。
        const title = butlerTitle({ withTime: true })
        const result = await openButlerSession({
          agentPresets: getService('agentPresets'),
          agents: getService('agents'),
          agentDefaultModel: getService('agentDefaultModel'),
          // 开场白注入：inject 优先，拿不到 agent 时退回 prompt。
          sessionController: getService('sessionController'),
          // 没开 ai.useDshWorkspace 时的兜底工作目录。空 cwd 会让会话落进 `_no-cwd`，
          // 那次「打开浮窗显示的是我最近的对话」就是从这个空目录开始的。
          fallbackCwd: () => {
            try {
              mkdirSync(butlerHome, { recursive: true })
            } catch { /* 建不出来就让 openButlerSession 走空 cwd 的老路 */ }
            return butlerHome
          },
          rename: async (id, t) => {
            const controller = getService('sessionController')
            if (!controller?.rename) return false
            return await controller.rename({ sessionId: id, title: t })
          },
        }, {
          title,
          cwd: useDshWorkspace ? csWorkspace : '',
          model: String(body.model || ''),
        })
        if (result.ok) {
          store.setSetting(`butler.session.${acc}`, result.sessionId)
          rememberButlerSession(result.sessionId)
          if (body.model !== undefined) store.setSetting('butler.model', String(body.model || ''))
          log(`闲鱼管家会话已建：${result.sessionId}（${result.model}）`)
        }
        return result
      }
      case 'butlerSessions': {
        const acc = account()
        const current = acc ? String(store.getSetting(`butler.session.${acc}`) || '') : ''
        let items
        try {
          items = await butlerSessionsOnHost()
        } catch (err) {
          return { ok: false, current, items: [], reason: String(err?.message || err) }
        }
        const known = new Set(butlerHistoryIds())
        const rows = items
          .filter((x) => {
            if (x.preset === BUTLER_PRESET_ID || known.has(x.sessionId)) return true
            if (x.sessionId.startsWith('agent-team-')) return false
            return /^闲鱼管家(?: · \d{2}:\d{2})?$/.test(x.title)
          })
          .sort((a, b) => b.updatedAt - a.updatedAt)
          .slice(0, 50)
          .map((x) => ({ ...x, current: x.sessionId === current }))
        return { ok: true, current, items: rows }
      }
      case 'butlerUse': {
        const acc = account()
        if (!acc) throw new Error('没有登录账号，管家会话要绑定账号')
        const sessionId = String(body.sessionId || '').trim()
        if (!sessionId) throw new Error('缺少会话 id')
        const items = await butlerSessionsOnHost()
        const hit = items.find((x) => x.sessionId === sessionId)
        if (!hit) throw new Error('没有找到这条会话，可能已被删除')
        store.setSetting(`butler.session.${acc}`, sessionId)
        rememberButlerSession(sessionId)
        return { ok: true, sessionId, title: hit.title }
      }
      case 'butlerForget': {
        // 只让面板忘掉这段会话，不删：它是一段真对话，用户可能还想在侧栏里回去。
        const acc = account()
        if (acc) store.setSetting(`butler.session.${acc}`, '')
        return { ok: true }
      }
      case 'butlerAsk': {
        // 浮窗里那张「能问什么」的卡片点了以后，把示例原话送进管家会话。
        //
        // 走 sessionController.prompt —— 这是宿主自己发**用户发言**的那条路（Web 输入框
        // 也走它）。不走 agents.get(...).followup：那条路是「系统投递」，消息会带
        // 别的 source，模型看到的身份和你亲手打的不一样。
        //
        // 这里不建会话、不改标题：会话由 butlerSession 建好并存在库里，这里只负责说话。
        const acc = account()
        const sessionId = acc ? String(store.getSetting(`butler.session.${acc}`) || '') : ''
        if (!sessionId) return { ok: false, reason: '还没有管家会话' }
        const text = String(body.text || '').trim()
        if (!text) return { ok: false, reason: '内容是空的' }
        const controller = getService('sessionController')
        if (!controller?.prompt) return { ok: false, reason: '这个宿主没有 sessionController.prompt' }
        try {
          await controller.prompt({
            requestId: `xianyu-butler-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
            sessionId,
            mode: 'queue',
            content: [{ type: 'text', text }],
          }, new AbortController().signal)
        } catch (err) {
          return { ok: false, reason: String(err?.message || err) }
        }
        return { ok: true, sessionId }
      }
      case 'openSkillDir': {
        const name = String(body.name || '')
        const hit = (await listSkills()).find((s) => s.name === name)
        if (!hit || !hit.path) throw new Error('技能不存在')
        // explorer 直接 spawn 在部分环境里不会弹窗；md 文件用 /select 定位，
        // 目录用 cmd start 打开，两者都经过 shell 解析。
        if (hit.path.endsWith('.md')) {
          spawn('explorer', [`/select,${hit.path}`], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
        } else {
          spawn('cmd', ['/c', 'start', '', hit.path], { detached: true, stdio: 'ignore', windowsHide: true }).unref()
        }
        return { ok: true }
      }
      case 'services':
        return store.listServices()
      case 'saveService':
        return { id: store.saveService({
          id: Number(body.id) || 0,
          name: String(body.name || '未命名客服'),
          systemPrompt: String(body.systemPrompt || ''),
          skills: String(body.skills || ''),
          model: String(body.model || ''),
          autoDeliver: body.autoDeliver !== false,
          deliverTemplate: String(body.deliverTemplate || ''),
          tools: String(body.tools || ''),
          enabled: body.enabled !== false,
        }) }
      case 'deleteService':
        store.deleteService(Number(body.id))
        return { ok: true }
      case 'setItemService':
        store.setItemService(String(body.itemId || ''), Number(body.serviceId) || 0, account())
        return { ok: true }
      case 'models': {
        const llm = typeof ctx.get === 'function' ? ctx.get('llm') : undefined
        if (!llm?.listProviders) return []
        const out = []
        for (const providerInfo of llm.listProviders()) {
          try {
            const models = await llm.listModels(providerInfo.id)
            for (const model of models) {
              out.push({
                provider: providerInfo.id,
                id: model.id,
                name: model.name || model.id,
                description: model.description || '',
              })
            }
          } catch {
            // 单个 provider 读不到就跳过
          }
        }
        return out
      }
      case 'events':
        return eventLog
      case 'manualControl': {
        // 聊天页的「AI 开关」：看当前是不是被卖家接管了，以及能不能立刻恢复。
        const cid = String(body.cid || '')
        if (!cid) return { mode: 'auto', manualUntil: 0, manualReason: '', bargainCount: 0 }
        const row = store.getChatControl(cid)
        return {
          mode: row?.mode || 'auto',
          manualUntil: Number(row?.manual_until || 0),
          manualReason: row?.manual_reason || '',
          bargainCount: Number(row?.bargain_count || 0),
          blocked: manualGate(row, Date.now()).blocked,
        }
      }
      case 'releaseManual': {
        const cid = String(body.cid || '')
        if (!cid) throw new Error('缺少 cid')
        const control = nextControl({ now: Date.now(), current: store.getChatControl(cid), released: true })
        store.setChatControl(cid, {
          accountId: account(),
          mode: control.mode,
          manualUntil: control.manualUntil,
          manualAt: control.manualAt,
          manualReason: control.manualReason,
        })
        return { mode: control.mode }
      }
      case 'replyLog': {
        // 回复审计：pending → sent/failed/silent/ask_owner/blocked 的完整链路。
        // 面板靠它回答「AI 这轮到底说了什么、发出去没有、为什么没发」。
        const cid = String(body.cid || '')
        const limit = Math.min(200, Math.max(1, Number(body.limit) || 20))
        return cid ? store.recentReplyLog(cid, limit) : []
      }
      case 'setItemFloor': {
        // 保留为 updateItem 的薄封装：老的 tool/脚本还在调。
        const itemId = String(body.itemId || '')
        if (!itemId) throw new Error('缺少 itemId')
        const minPrice = Math.max(0, Math.trunc(Number(body.minPrice) || 0))
        const maxDiscount = Math.max(0, Math.trunc(Number(body.maxDiscount) || 0))
        if (maxDiscount && minPrice && maxDiscount >= minPrice) {
          throw new Error('最大让价必须小于最低到手价')
        }
        store.updateItem({ itemId, accountId: account(), patch: { minPrice, maxDiscount } })
        return { ok: true, itemId, minPrice, maxDiscount }
      }
      // ---- 商品：合并视图 / 详情 / 唯一配置写入口 ----
      case 'products': {
        // 一次回答三件事：平台是什么样、本地配齐没有、要不要处理。
        // 以前面板靠内存 join 拼，孤儿商品（本地有平台没有）会静默消失。
        const acc = account()
        if (!acc) return { items: [], counts: {}, platformOk: false, platformError: '未登录' }
        const local = store.listItems(acc)
        const drafts = store.listDrafts({ accountId: acc })
        // 商品页每次打开都去拉平台（uv + Playwright，2-5 秒）。
        // 这里做 60 秒缓存：切页签、来回点都用缓存；点「同步平台」才强制刷新。
        let platform = []
        let platformError = ''
        const cacheKey = `products.platform.${acc}`
        const cached = body.refresh ? null : (() => {
          try {
            const raw = store.getSetting(cacheKey)
            if (!raw) return null
            const parsed = JSON.parse(raw)
            if (!parsed || Date.now() - Number(parsed.at || 0) > 60 * 1000) return null
            return parsed
          } catch { return null }
        })()
        if (cached) {
          platform = cached.items || []
        } else {
          try {
            const page = await cli.items(100)
            platform = Array.isArray(page?.items) ? page.items : (Array.isArray(page) ? page : [])
            store.setSetting(cacheKey, JSON.stringify({ at: Date.now(), items: platform }))
          } catch (err) {
            platformError = String(err?.message || err)
            // 拉失败但有旧缓存（过期也行）就先给旧的，总比空列表好。
            try {
              const raw = store.getSetting(cacheKey)
              if (raw) platform = JSON.parse(raw).items || []
            } catch { /* ignore */ }
          }
        }
        const byId = new Map(local.map((it) => [String(it.item_id), it]))
        const rows = []
        const seen = new Set()

        for (const it of platform) {
          const itemId = String(it.item_id || it.itemId || '')
          if (!itemId) continue
          seen.add(itemId)
          rows.push(productsRow({ itemId, platform: it, config: byId.get(itemId) || null, store, acc }))
        }
        // 本地有、平台没有：不再丢掉，标出来让用户决定清不清本地记录。
        for (const it of local) {
          const itemId = String(it.item_id)
          if (seen.has(itemId)) continue
          rows.push(productsRow({ itemId, platform: null, config: it, store, acc, orphan: true }))
        }
        for (const d of drafts) {
          // 草稿的图存的是本地路径，浏览器不能直接显示——读首图转成 dataURL 当封面。
          // 之前这里写死空串，草稿卡片永远只有一个「稿」字。
          let cover = ''
          try {
            const first = (JSON.parse(d.images || '[]') || [])[0]
            if (first && typeof first === 'string' && existsSync(first)) {
              const mime = /\.png$/i.test(first) ? 'image/png'
                : /\.(jpe?g)$/i.test(first) ? 'image/jpeg'
                  : /\.webp$/i.test(first) ? 'image/webp'
                    : /\.gif$/i.test(first) ? 'image/gif' : ''
              if (mime) {
                // 缩略图不需要原图：超过 400KB 就不塞（卡片会用占位）
                const buf = readFileSync(first)
                if (buf.length <= 400 * 1024) cover = `data:${mime};base64,${buf.toString('base64')}`
              }
            }
          } catch { cover = '' }
          rows.push({
            key: `draft:${d.id}`,
            kind: 'draft',
            itemId: String(d.item_id || ''),
            draftId: d.id,
            title: String(d.title || '(未命名草稿)'),
            image: cover,
            price: String(d.price || ''),
            statusText: DRAFT_STATUS_TEXT[d.status] || d.status,
            status: d.status,
            error: String(d.error || ''),
            health: null,
            meta: String(d.updated_at || ''),
          })
        }
        // 状态口径只在 lib/product-filter.js 里维护一份：平台 item list 只给中文
        // status、没有 status_code，之前服务端计数用中文状态兜底、前端筛选只看
        // statusCode，导致「在售 8」点进去是空列表。这里把每行的 filters 一并
        // 下发，chips 计数也由同一份函数算出，前端不再自己判状态。
        for (const row of rows) {
          // 封面统一走本地图片缓存；草稿封面是 dataURL，会被原样保留。
          if (row.kind === 'item' && row.image) row.image = productImageSrc(row.image)
          row.filters = productFilters(row)
        }
        const counts = productCounts(rows)
        return { items: rows, counts, platformOk: !platformError, platformError }
      }
      case 'productDetail': {
        // 详情页一次拿全：平台数据（可缓存）、本地配置、健康、发布记录。
        const itemId = String(body.itemId || '')
        const acc = account()
        if (!itemId) throw new Error('缺少 itemId')
        const config = store.getItem(itemId, acc) || null
        let detail = null
        let detailSource = 'none'
        if (!body.refresh) {
          const cached = store.getItemDetail(itemId)
          if (cached) { detail = cached; detailSource = 'cache' }
        }
        if (!detail) {
          try {
            const raw = await cli.itemDetail(itemId)
            detail = summarizeItemDetail(raw)
            detailSource = 'platform'
            try {
              store.saveItemDetail({ itemId, accountId: acc, payload: JSON.stringify(detail) })
            } catch (err) {
              log(`商品详情缓存失败：${err?.message || err}`)
            }
          } catch (err) {
            return {
              ok: false,
              itemId,
              config,
              detail: null,
              error: String(err?.message || err),
              health: precheckItem({ store, itemId, accountId: acc }),
              drafts: store.draftsOfItem(itemId, acc),
            }
          }
        } else {
          store.saveItemDetail({ itemId, accountId: acc, payload: JSON.stringify(detail) })
        }
        return {
          ok: true,
          itemId,
          config,
          // 详情图同样走本地缓存；缓存里仍保存远程 URL，方便以后重新签名。
          detail: detail
            ? { ...detail, images: (detail.images || []).map((u) => productImageSrc(u)) }
            : null,
          detailSource,
          health: precheckItem({ store, itemId, accountId: acc }),
          drafts: store.draftsOfItem(itemId, acc),
        }
      }
      case 'updateItem': {
        // 唯一的商品配置写入口。取代 setItemFloor / setItemService / setItemNetdisk 三处分散写入。
        const itemId = String(body.itemId || '')
        if (!itemId) throw new Error('缺少 itemId')
        const patch = body.patch && typeof body.patch === 'object' ? body.patch : {}
        const expectVersion = body.expectVersion === undefined || body.expectVersion === null
          ? null
          : Number(body.expectVersion)
        const current = store.getItem(itemId, account()) || {}
        const nextType = patch.goodsType !== undefined
          ? normalizeGoodsType(patch.goodsType)
          : normalizeGoodsType(current.goods_type)
        if (patch.aiEnabled && nextType !== 'virtual') {
          throw new Error('AI 自动回复只支持虚拟商品')
        }
        if (patch.goodsType !== undefined && nextType === 'physical') {
          const hasCards = store.listCards(account()).some((c) => String(c.item_id) === itemId)
          const hasSources = store.listCardSourcesForItem(itemId, account(), '').length > 0
          if (hasCards || hasSources) {
            throw new Error('该商品已配置卡券或网盘映射，请先在卡券/网盘里移除，再改为实物商品')
          }
        }
        if (patch.maxDiscount !== undefined || patch.minPrice !== undefined) {
          const cur = store.getItem(itemId, account()) || {}
          const minPrice = Math.max(0, Math.trunc(Number(patch.minPrice ?? cur.min_price) || 0))
          const maxDiscount = Math.max(0, Math.trunc(Number(patch.maxDiscount ?? cur.max_discount) || 0))
          if (maxDiscount && minPrice && maxDiscount >= minPrice) {
            throw new Error('最大让价必须小于最低到手价')
          }
        }
        const r = store.updateItem({ itemId, accountId: account(), patch, expectVersion })
        return { ok: true, ...r }
      }
      case 'draftSave': {
        const r = store.saveDraft({ accountId: account(), ...(body.fields || {}), id: body.id })
        return { ok: true, ...r }
      }
      case 'draftList':
        return store.listDrafts({ accountId: account(), status: String(body.status || ''), limit: body.limit })
      case 'draftDetail': {
        // 点草稿卡片继续编辑时要拿到**全部**字段：列表行只带标题/价格/状态，
        // 拿它去填发布表单会丢图、丢分类、丢描述。
        //
        // 账号校验必须在这里做：store.getDraft 按 id 直查，不校验归属，
        // 少了这一句，退出登录后拿着 id 就能读到别人草稿里的正文。
        const row = store.getDraft(Number(body.id))
        if (!row) throw new Error('草稿不存在')
        if (!account() || String(row.account_id || '') !== String(account())) throw new Error('草稿不存在')
        return {
          ok: true,
          id: Number(row.id),
          status: String(row.status || ''),
          itemId: String(row.item_id || ''),
          error: String(row.error || ''),
          // 发布表单认识的字段，一个不落。images 存的是 JSON 字符串，这里解回数组。
          fields: {
            title: String(row.title || ''),
            desc: String(row.desc || ''),
            images: (() => {
              try {
                const list = JSON.parse(row.images || '[]')
                return Array.isArray(list) ? list.map(String) : []
              } catch { return [] }
            })(),
            price: String(row.price ?? ''),
            original_price: String(row.original_price ?? ''),
            delivery: String(row.delivery || '无需邮寄'),
            post_price: String(row.post_price ?? ''),
            cat_id: String(row.cat_id || ''),
            cat_name: String(row.cat_name || ''),
            channel_cat_id: String(row.channel_cat_id || ''),
            tb_cat_id: String(row.tb_cat_id || ''),
          },
          // 发布前的预检也用得上，省一次往返。
          preflight: draftPreflightOf(row),
        }
      }
      case 'draftPreflight': {
        const draft = store.getDraft(body.id)
        if (!draft) throw new Error('草稿不存在')
        return draftPreflightOf(draft)
      }
      case 'draftPublish': {
        const draft = store.getDraft(body.id)
        if (!draft) throw new Error('草稿不存在')
        return publishDraft(draft, { confirmWarnings: Boolean(body.confirmWarnings) })
      }
      case 'draftResolve': {
        // 结果未知时的人工裁决。绝不做「猜它成功了就重发」。
        const draft = store.getDraft(body.id)
        if (!draft) throw new Error('草稿不存在')
        if (draft.status !== 'unknown') throw new Error('只有「结果未知」的草稿可以手动裁决')
        if (body.via === 'failed') {
          store.markDraftFailed(draft.id, { code: 'MANUAL', message: '人工确认：没有发出去' })
        } else {
          store.resolveDraftUnknown(draft.id, { itemId: String(body.itemId || '') })
        }
        return { ok: true, id: draft.id }
      }
      case 'draftArchive':
        store.archiveDraft(body.id)
        return { ok: true }
      case 'draftDelete':
        return { ok: store.deleteDraft(body.id) }
      case 'categoryRecommend': {
        const title = String(body.title || '')
        if (!title) throw new Error('缺少标题')
        const r = await cli.categoryRecommend(title, JSON.stringify(body.images || []))
        return {
          ok: true,
          catId: String(r?.cat_id || ''),
          catName: String(r?.cat_name || ''),
          channelCatId: String(r?.channel_cat_id || ''),
          tbCatId: String(r?.tb_cat_id || ''),
          confidence: typeof r?.confidence === 'number' ? r.confidence : null,
        }
      }
      case 'mediaUpload': {
        const receipts = []
        for (const path of (Array.isArray(body.paths) ? body.paths : [body.path])) {
          if (!path) continue
          const r = await cli.mediaUpload(String(path))
          receipts.push({ path: String(path), url: String(r?.url || ''), width: Number(r?.width) || 0, height: Number(r?.height) || 0 })
        }
        return { ok: true, receipts }
      }
      // 面板选图：浏览器里拿不到文件路径，只能传 dataURL。
      // 这里落成真实文件（worker 的 media upload 只吃本地路径）。
      case 'saveImage': {
        const dataUrl = String(body.dataUrl || '')
        const m = dataUrl.match(/^data:image\/([a-z0-9+.-]+);base64,(.+)$/i)
        if (!m) throw new Error('不是有效的图片数据')
        const extMap = { png: 'png', jpeg: 'jpg', jpg: 'jpg', webp: 'webp', gif: 'gif' }
        const ext = extMap[m[1].toLowerCase()] || 'png'
        const buf = Buffer.from(m[2], 'base64')
        if (!buf.length) throw new Error('图片是空的')
        if (buf.length > 12 * 1024 * 1024) throw new Error('图片超过 12MB')
        const safeName = String(body.name || `img-${Date.now()}`).replace(/[^\w.-]/g, '_').slice(0, 60)
        const dir = join(homedir(), '.dsh', 'xianyu-delivery', 'uploads')
        await mkdir(dir, { recursive: true })
        const file = join(dir, `${Date.now().toString(36)}-${safeName.replace(/\.[^.]+$/, '')}.${ext}`)
        await writeFile(file, buf)
        return { ok: true, path: file, bytes: buf.length }
      }
      case 'imagePreview': {
        // 商品图存的是本地路径（worker 要拿路径去上传），浏览器不能直接把它放进 <img src>。
        // 这里读成 dataURL 回给面板——只读、只给已登录的账号用。
        //
        // 能读任意路径，但**只读图片**：
        //
        // 草稿里的图可以是用户从任何目录选的（比如素材文件夹），不只在上传目录里，
        // 所以不能像最初那样限定 uploads。代价是这个接口成了「读本机任意图片」的能力，
        // 边界靠三层挡：必须已登录（RPC 全局鉴权）、只认图片扩展名、12MB 上限。
        // 读不到 .ssh / .env / .sqlite 这类文件，因为它们的扩展名不在白名单里。
        //
        // shortcut: 理论上能读到本机任意一张 PNG。要更严就把路径限定到草稿/商品
        //           实际引用过的那些，那需要每次查库，现在不值得。
        const raw = String(body.path || '').trim()
        if (!raw) throw new Error('缺少图片路径')
        const abs = resolve(raw)
        const ext = (abs.match(/\.([a-z0-9]+)$/i) || [])[1]?.toLowerCase() || 'png'
        const mime = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif' }[ext]
        if (!mime) throw new Error('不支持的图片格式')
        const buf = readFileSync(abs)
        // 12MB 上限和 saveImage 一致：太大就别往面板里塞了。
        if (buf.length > 12 * 1024 * 1024) throw new Error('图片超过 12MB')
        return { ok: true, dataUrl: `data:${mime};base64,${buf.toString('base64')}` }
      }
      case 'itemUpdate': {
        const itemId = String(body.itemId || '')
        if (!itemId) throw new Error('缺少 itemId')
        const r = await cli.itemUpdate(itemId, body.patch || {})
        // 改完清缓存，下次打开详情拉新的。
        store.pruneItemDetail(itemId)
        return { ok: true, result: r }
      }
      case 'itemDelist': {
        const itemId = String(body.itemId || '')
        if (!itemId) throw new Error('缺少 itemId')
        // 下架走 batch.offline：商品还在，能在 App 里重新上架。
        // 以前这里是 cli.itemDelete（com.taobao.idle.item.delete），点一下商品就没了。
        const r = await cli.itemOffline(itemId)
        store.pruneItemDetail(itemId)
        return { ok: true, result: r }
      }
      case 'itemPolish': {
        const itemId = String(body.itemId || '')
        if (!itemId) throw new Error('缺少 itemId')
        return { ok: true, result: await cli.itemPolish(itemId) }
      }
      case 'precheck': {
        // 商品现在缺什么：没卡券 / 没绑客服 / 没设底线。面板「开始使用」用它。
        const itemId = String(body.itemId || '')
        if (!itemId) return { ok: false, missing: [], checks: {} }
        return precheckItem({ store, itemId, accountId: account() })
      }
      case 'health':
        return {
          im: im.health || null,
          selfCheck: (() => { try { return JSON.parse(store.getSetting(`${SELFCHECK_SETTING}.result`) || 'null') } catch { return null } })(),
          selfCheckAt: store.getSetting(SELFCHECK_SETTING) || null,
        }
      case 'replyLogStats':
        return store.replyLogStats(Number(body.hours) || 24)
      case 'checklist': {
        const services = store.listServices().filter((s) => s.enabled === 1)
        const items = store.listItems(account())
        const bound = items.filter((it) => Number(it.service_id) > 0)
        const cards = store.listCards(account()).filter((c) => c.enabled === 1)
        const shop = precheckShop({ store, accountId: account() })
        return {
          loggedIn: Boolean(authCache.valid),
          authState: String(authCache.state || ''),
          authError: String(authCache.error || ''),
          account: String(authCache.tracknick || authCache.unb || ''),
          floorCount: shop.floorCount,
          skillReady: shop.skillReady,
          imHealth: im.health || null,
          serviceCount: services.length,
          boundCount: bound.length,
          cardCount: cards.length,
          imReady: Boolean(im.ready),
          watchOn: Boolean(watchEnabled),
          aiOn: ai.enabled && aiAutoReplyOn(),
          aiRuntime: ai.enabled,
          autoReply: aiAutoReplyOn(),
          handoffCount: store.countHandoffTasks(account()),
          // 上一次自检的结论：面板要能把「AI 其实回不了话」摆在脸上，
          // 而不是等买家投诉才发现。
          selfCheck: (() => {
            try {
              return JSON.parse(store.getSetting(`${SELFCHECK_SETTING}.result`) || 'null')
            } catch {
              return null
            }
          })(),
          selfCheckAt: store.getSetting(SELFCHECK_SETTING) || null,
        }
      }
      case 'quickSetup': {
        // 一键配置：建客服（没有就建）→ 绑定商品 → 建/更新卡券。
        const itemId = String(body.itemId || '').trim()
        if (!itemId) throw new Error('请先选择商品')
        const shop = await cli.items(100).catch(() => null)
        const title = String(
          body.title || (shop?.items || []).find((it) => String(it.item_id) === itemId)?.title || '',
        )

        let service = store.listServices().find((s) => s.enabled === 1)
        let serviceId = service?.id
        if (!serviceId) {
          serviceId = store.saveService({
            name: String(body.serviceName || '闲鱼客服'),
            systemPrompt: String(body.systemPrompt || ''),
            skills: String(body.skills || 'xianyu-customer-service'),
            model: '',
            autoDeliver: 1,
            deliverTemplate: '',
            tools: '',
            enabled: 1,
          })
        }
        store.setItemService(itemId, serviceId, account(), title)

        const mode = ['pool', 'reuse', 'generate'].includes(String(body.mode)) ? String(body.mode) : 'reuse'
        const content = String(body.content || '').trim()
        if (mode !== 'generate' && !content) throw new Error('请粘贴网盘链接或卡券内容')

        const existing = store.listCards(account()).find((c) => String(c.item_id) === itemId && c.enabled === 1)
        let cardId
        if (existing) {
          store.updateCard(existing.id, { content, mode })
          cardId = existing.id
        } else {
          cardId = store.addCard({
            accountId: account(), itemId, specName: '', specValue: '',
            name: title || itemId, type: 'data', content, template: '', mode,
          })
        }
        return { serviceId, cardId, itemId, title, mode }
      }
      case 'settings':
        return {
          agentPreset: store.getSetting('ai.agentPreset') || String(cfg.ai?.agentPreset || '') || 'builtin',
          aiEnabled: ai.enabled,
          autoReply: aiAutoReplyOn(),
          showCards: store.getSetting('ui.showCards') === '1',
          aiMode: String(cfg.ai?.mode || (dshAgent.available ? 'dsh' : 'api')),
          // ai.enabled 已统一以配置为唯一真源：面板要能把「配置文件说关」这件事说出来，
          // 否则买家消息会被静默跳过，而面板上看到的仍是旧状态。
          aiConfigured: cfg.ai?.enabled === true,
          aiEnvReady: Boolean(dshAgent.available) || Boolean(cfg.ai?.baseUrl && cfg.ai?.apiKey && cfg.ai?.model),
          agentAvailable: dshAgent.available,
          builtin: dshAgent.builtin,
          tools: xianyuTools.map((tool) => ({ name: tool.name, description: tool.description })),
          // 规则闸的两条配置：拿不准时怎么处理、哪些词直接转人工。
          askOwnerPolicy: ai.askOwnerPolicy,
          askOwnerHoldingReply: ai.askOwnerHoldingReply,
          handoffKeywords: store.getSetting('ai.handoffKeywords') || String(cfg.ai?.handoffKeywords || ''),
        }
      case 'setAutoReply': {
        const enabled = Boolean(body.enabled)
        store.setSetting('ai.autoReply', enabled ? '1' : '0')
        // 重新开启 AI 时从此刻开始看新消息，不追着关闭期间堆积的历史对话回复。
        if (enabled) store.setSetting('ai.fromTs', String(Date.now()))
        return {
          ok: true,
          enabled: aiAutoReplyOn(),
          runtime: ai.enabled,
          note: 'AI 自动回复仅对已标记为虚拟、绑定客服并单独开启 AI 的商品生效。',
        }
      }
      case 'setSetting': {
        // `ai.enabled` 曾经同时存在「config 里写死」和「DB 里可改」两套真源，
        // 结果 DB 留了 '1'、config 是 false，代码只读 cfg → 回复链路按关走，
        // 面板却显示已开启。现在配置是唯一真源，这条键只做清理写入，不再被读取。
        store.setSetting(String(body.key || ''), String(body.value ?? ''))
        // 这两条改了要立刻生效：ai 层每次调用都现读，不能只在启动时缓存。
        if (String(body.key || '') === 'ai.askOwnerPolicy') ai.setAskOwnerPolicy?.(String(body.value || ''))
        if (String(body.key || '') === 'ai.handoffKeywords') ai.setHandoffKeywords?.(String(body.value || ''))
        return {
          ok: true,
          ...(String(body.key || '') === 'ai.enabled'
            ? { applied: false, note: 'AI 开关以插件配置 ai.enabled 为准；这里只记录到库中，不改变实际行为' }
            : {}),
        }
      }

      // ---- 网盘 ----
      case 'netdiskStatus': {
        // 面板要能一次看到「两个网盘各自登录到哪一步」，所以这里把所有
        // provider 的状态都跑一遍，并把当前选中的那个标出来。
        const wanted = String(body.provider || defaultProvider || 'quark')
        const inst = resolveNetdisk(wanted)
        const [probe, auth] = await Promise.all([
          inst.probe().catch((err) => ({ ok: false, error: String(err?.message || err) })),
          inst.authState().catch((err) => ({ state: 'unknown', hint: String(err?.message || err) })),
        ])
        const providers = []
        for (const pid of NETDISK_PROVIDERS) {
          let state = 'unknown'
          let ok = false
          try {
            const p = resolveNetdisk(pid)
            const a = await p.authState()
            state = String(a?.state || 'unknown')
            // 夸克与百度统一用 'authorized'；'ok' 是历史写法，两个都认。
            ok = state === 'authorized' || state === 'ok'
          } catch (err) {
            state = `error:${String(err?.message || err).slice(0, 60)}`
          }
          providers.push({ id: pid, label: PROVIDER_LABELS[pid] || pid, state, ok, selected: pid === inst.id })
        }
        return {
          provider: inst.id,
          label: inst.label || PROVIDER_LABELS[inst.id] || inst.id,
          defaultProvider: inst.id,
          providers,
          unsupported: Boolean(inst.unsupported),
          probe,
          auth,
          // 凭证按 CLI 进程的 cwd 解析，面板要把「到底连的是哪个位置」显示清楚。
          credentials: (() => {
            try {
              const info = inst.info?.()
              return info?.credentials || []
            } catch {
              return []
            }
          })(),
          sources: store.listCardSources(account()),
        }
      }
      // 切换当前使用的网盘（面板网盘菜单里的那个下拉）。
      case 'selectNetdisk': {
        const pid = String(body.provider || '')
        if (!NETDISK_PROVIDERS.includes(pid)) throw new Error(`未知网盘：${pid}`)
        defaultProvider = pid
        store.setSetting('netdisk.default', pid)
        return { ok: true, provider: pid, label: PROVIDER_LABELS[pid] || pid }
      }
      case 'netdiskAuth': {
        // 按 provider 授权：面板在哪个网盘页点登录，就登哪个。
        // authConfirmed 只由用户在面板上勾选安全须知后才为 true，绝不代替用户同意。
        const inst = resolveNetdisk(String(body.provider || defaultProvider))
        return inst.login({
          authCode: String(body.authCode || ''),
          authConfirmed: Boolean(body.authConfirmed),
        })
      }
      case 'netdiskBrowse': {
        // 目录浏览只用来帮用户填路径；里面的「关键词搜索」结果永远不进发货内容。
        const parentFid = String(body.parentFid || '0')
        const entries = await netdisk.list(parentFid)
        return { parentFid, entries }
      }
      // 网盘虚拟商品列表：真正列网盘目录，并把每条目录/文件与当前的网盘映射对齐。
      // 面板据此展示「网盘里有哪些虚拟商品、哪些已映射到闲鱼商品」。
      case 'netdiskVirtualList': {
        const provider = String(body.provider || defaultProvider || 'quark')
        if (!NETDISK_PROVIDERS.includes(provider)) throw new Error(`未知网盘：${provider}`)
        const inst = resolveNetdisk(provider)
        const out = await inst.browsePath(normalizeRelPath(body.path || ''))
        const sources = store.listCardSources(account()).filter((s) => String(s.provider) === provider)
        const byPath = new Map(sources.map((s) => [String(s.path), s]))
        const local = new Map(store.listItems(account()).map((it) => [String(it.item_id), it]))
        const entries = (out.entries || []).map((e) => {
          const src = byPath.get(String(e.path))
          const item = src ? local.get(String(src.item_id)) : null
          return {
            ...e,
            mapped: src ? {
              itemId: String(src.item_id),
              itemTitle: String(item?.title || ''),
              provider: String(src.provider),
              path: String(src.path),
            } : null,
          }
        })
        return { provider, path: out.path || '', entries }
      }
      // 把网盘里的一个目录/文件映射成闲鱼虚拟商品：登记来源 + 自动建生成型卡券。
      // 这是「网盘 → 虚拟商品 → 自动发货」的唯一映射写入口。
      case 'mapVirtualAsset': {
        const provider = String(body.provider || defaultProvider || 'quark')
        if (!NETDISK_PROVIDERS.includes(provider)) throw new Error(`未知网盘：${provider}`)
        const path = normalizeRelPath(body.path || '')
        const itemId = String(body.itemId || '').trim()
        if (!path) throw new Error('请选择网盘里的目录或文件')
        if (!itemId) throw new Error('请选择要映射的闲鱼商品')
        const inst = resolveNetdisk(provider)
        const resolved = await inst.resolve(path)
        let title = String(body.title || '').trim()
        if (!title) {
          try {
            const cached = JSON.parse(store.getSetting(`products.platform.${account()}`) || '{}')
            title = String((cached.items || []).find((it) => String(it.item_id || it.itemId || '') === itemId)?.title || '')
          } catch { title = '' }
        }
        return mapVirtualAsset({
          store, accountId: account(), provider, path,
          fid: String(resolved?.fid || body.fid || ''), itemId,
          specValue: String(body.specValue || ''), title,
          strategy: body.strategy, expireDays: body.expireDays,
        })
      }
      // 解除一条网盘映射：删除来源，并停用由它驱动的生成型卡券，避免继续发旧链接。
      case 'unmapVirtualAsset':
        return unmapVirtualAsset({
          store, accountId: account(), provider: String(body.provider || '').trim(),
          path: normalizeRelPath(body.path || ''), itemId: String(body.itemId || '').trim(),
        })
      case 'netdiskTestShare': {
        // 配置期测试：真的生成一条链接给用户确认，不写订单、不发给买家。
        const path = String(body.path || '').trim()
        if (!path) throw new Error('请先填写网盘路径')
        const expireDays = Number(body.expireDays) || 7
        // 在哪个网盘页点测试就测哪个，不要一律落到默认网盘。
        const provider = String(body.provider || defaultProvider || 'quark')
        const out = await links.obtain({
          itemId: `test-${Date.now()}`, path, provider, strategy: 'fresh', expireDays,
        })
        return { text: out.text, share: out.share, provider }
      }
      case 'cardSources':
        return store.listCardSources(account())
      case 'setCardSource': {
        const itemId = String(body.itemId || '').trim()
        if (!itemId) throw new Error('请选择商品')
        const specValue = String(body.specValue || '')
        // 保存到哪家网盘由面板当前选中的那家决定，不能一律落到默认网盘，
        // 否则在百度页保存会把百度路径写成夸克的记录。
        const provider = String(body.provider || defaultProvider || 'quark')
        const inst = resolveNetdisk(provider)
        const path = String(body.path || '').trim()
        // 保存前先解析一次：路径不存在就不让存，避免配置期看起来正常、发货时才失败。
        // 但路径没变时直接复用已解析的 fid，省掉几秒的 CLI 往返。
        let fid = ''
        if (path) {
          const existing = store.getCardSource(itemId, specValue, account(), provider)
          if (existing && existing.path === path && existing.fid) {
            fid = existing.fid
          } else {
            try {
              const hit = await inst.resolve(path)
              fid = hit.fid
            } catch (err) {
              throw new Error(`网盘路径无法解析：${err?.message || err}`)
            }
          }
        }
        const row = store.upsertCardSource({
          accountId: account(),
          itemId,
          specValue,
          provider,
          path,
          fid,
          strategy: body.strategy === 'fresh' ? 'fresh' : 'reuse',
          expireDays: Number(body.expireDays) || 7,
        })
        // 网盘页只写 card_sources，不会回填 cards.source_id；不在这里补上，
        // 面板会显示「已配置」，发货却一直 path_required。
        const linked = store.backfillCardSources?.(account()) || 0
        if (linked) log(`网盘路径已关联 ${linked} 张 generate 卡券`)
        return { ...row, provider, linkedCards: linked }
      }
      // 删除一条网盘来源。按 (商品,规格,网盘) 定位，避免删错别人的记录。
      case 'deleteCardSource': {
        const itemId = String(body.itemId || '').trim()
        const provider = String(body.provider || '').trim()
        if (!itemId || !provider) throw new Error('缺少商品或网盘')
        const removed = store.deleteCardSource(itemId, String(body.specValue || ''), account(), provider)
        return { ok: true, removed }
      }
      // ---- 通知 ----
      case 'notifyStatus': {
        const imApi = typeof ctx.get === 'function' ? ctx.get('dshIm') : undefined
        let bots = []
        let accountNames = {}
        const suggestions = {}
        const targets = {}
        if (imApi?.listBots) {
          try {
            bots = await imApi.listBots()
          } catch (err) {
            log(`listBots failed: ${err?.message || err}`)
          }
        }
        for (const bot of bots || []) {
          const id = String(bot?.botId || bot?.id || '')
          if (!id) continue
          // 机器人只有 botId/channel，去拿一个人类可读的账号名，下拉框才看得懂。
          try {
            const desc = imApi?.describeBot ? await imApi.describeBot(id) : null
            const acc = desc?.account || {}
            accountNames[id] = String(acc.nickname || acc.name || acc.title || acc.userName || acc.id || '')
          } catch (err) {
            log(`describeBot ${id} failed: ${err?.message || err}`)
          }
          // 已建好的投递目标
          try {
            const list = imApi?.listTargets ? await imApi.listTargets(id) : []
            targets[id] = Array.isArray(list) ? list : []
          } catch (err) {
            targets[id] = []
            log(`listTargets ${id} failed: ${err?.message || err}`)
          }
          // 没建过目标时，从已有会话里推荐（微信 = 最近聊过的人）。
          if (!targets[id].length) {
            try {
              const sug = await imApi?.listSuggestions?.(id)
              const list = Array.isArray(sug) ? sug : (sug?.suggestions || [])
              suggestions[id] = list
                .filter((s) => s && String(s.targetId || s.id || s.address || ''))
                .map((s) => ({
                  targetId: String(s.targetId || s.id || s.address || ''),
                  label: String(s.name || s.label || s.title || s.address || s.targetId || s.id || ''),
                  kind: String(s.kind || 'private'),
                  source: 'conversation',
                }))
            } catch (err) {
              log(`listSuggestions ${id} failed: ${err?.message || err}`)
            }
          }
        }
        const channels = store.listChannels()
        return {
          available: Boolean(imApi?.send),
          canCreateTarget: Boolean(imApi?.createTarget),
          bots: (bots || []).map((b) => ({
            ...b,
            name: accountNames[String(b.botId || b.id || '')] || '',
          })),
          targets,
          suggestions,
          // 历史会话兜底：没建过目标时的可用选项（含 source: 'history'）。
          options: mergeTargets({ bots: bots || [], targets, suggestions }),
          channels,
          rules: notifier.rules,
          unsent: store.unsentNotifyCount(),
          recent: store.recentNotify(50),
          kinds: KIND_TEXT,
        }
      }
      case 'bindTarget': {
        // 把一条历史会话/目标建进 dsh-im（如果还不是正式目标），再存成本插件的通知出口。
        const botId = String(body.botId || '').trim()
        const targetId = String(body.targetId || '').trim()
        const label = String(body.label || '').trim()
        if (!botId || !targetId) throw new Error('请选择机器人和目标')
        const imApi = typeof ctx.get === 'function' ? ctx.get('dshIm') : undefined
        let created = false
        let warning = ''
        if (imApi?.createTarget) {
          const channel = String(body.channel || (imApi.listBots
            ? ((await imApi.listBots()) || []).find((b) => String(b.botId || b.id) === botId)?.channel
            : '') || '')
          const payload = buildTargetPayload({ channel, targetId, label })
          try {
            // kind 与 route 字段必须符合该通道的规范，否则 dsh-im 会直接拒绝。
            await imApi.createTarget(botId, payload)
            created = true
          } catch (err) {
            const text = String(err?.message || err)
            // 目标已存在时 createTarget 会拒绝。以前这里把它当普通失败吞掉，
            // 于是「用新名字重新绑定」等于什么都没做，界面上永远显示第一次那个名字
            // （2026-12-14 现场：飞书目标名卡在 ??? 改不掉）。
            // 已存在就走 updateTarget，把 name/kind/route 覆盖成这次的。
            if (/already exists/i.test(text) && imApi.updateTarget) {
              try {
                const { targetId: _drop, ...rest } = payload
                await imApi.updateTarget(botId, targetId, rest)
                created = false
              } catch (updErr) {
                warning = String(updErr?.message || updErr)
                log(`updateTarget ${botId}/${targetId} failed: ${warning}`)
              }
            } else {
              // 建目标失败不阻塞：先存本插件的出口，发送时再报具体错误。
              warning = text
              log(`createTarget ${botId}/${targetId} failed: ${warning}`)
            }
          }
        } else {
          warning = 'dsh-im 不支持自动创建目标，已直接保存'
        }
        const row = store.addChannel({
          botId, targetId,
          channel: String(body.channel || ''),
          label: label || targetId,
        })
        return { ok: true, created, warning, channel: row }
      }
      case 'addChannel': {
        const botId = String(body.botId || '').trim()
        const targetId = String(body.targetId || '').trim()
        if (!botId || !targetId) throw new Error('请选择机器人和目标')
        return store.addChannel({
          botId, targetId,
          channel: String(body.channel || ''),
          label: String(body.label || ''),
        })
      }
      case 'toggleChannel':
        store.setChannelEnabled(Number(body.id), Boolean(body.enabled))
        return { ok: true }
      case 'removeChannel':
        store.removeChannel(Number(body.id))
        return { ok: true }
      case 'testNotify':
        return notifier.test()
      case 'setNotifyRule':
        notifier.setRule(String(body.kind || ''), Boolean(body.enabled))
        store.setSetting(`notify.rule.${String(body.kind || '')}`, body.enabled ? '1' : '0')
        return { ok: true }

      // ---- 待人工 ----
      case 'handoffTasks':
        return store.listHandoffTasks(account(), Number(body.limit) || 200)
      case 'pendingTasks':
        return store.listPendingTasks(String(body.state || 'open'), Number(body.limit) || 200)
      case 'resolvePending':
        store.resolvePendingTask(Number(body.id), String(body.state || 'resolved'))
        return { ok: true }
      case 'retryPending': {
        // 重新生成链接：清掉旧的待人工记录，让下一轮把它当新单处理。
        const task = store.listPendingTasks('open', 500).find((t) => t.id === Number(body.id))
        if (!task) throw new Error('待人工记录不存在')
        if (task.order_no) {
          // 已经发过货的订单绝不能被重置成可重发——那会让买家收到两份卡券。
          if (!store.canRetryOrder(task.order_no)) {
            store.resolvePendingTask(Number(body.id), 'resolved')
            return {
              ok: true, message: '该订单已发出过内容，不重新生成；已关闭这条待人工记录',
              skipped: 'already_delivered',
            }
          }
          store.finishOrder(task.order_no, 'blocked', { failReason: 'generate_retry', delivered: 0 })
        }
        store.resolvePendingTask(Number(body.id), 'resolved')
        return { ok: true, message: '已加入重试队列，下一轮轮询会重新生成' }
      }
      case 'catchUp':
        return catchUpAfterLogin(String(body.unb || ''))
      // 试运行：用真实会话跑一遍 AI 回复链路，但不发送。
      // 客服「发消息没人理」时，这是唯一能看到具体失败原因（no-service / agent-unavailable …）的入口。
      case 'aiDryRun': {
        // 这是一次「只生成不发送」的演练：全程不得触达任何会发消息的路径。
        // 之前出过事故——dry-run 期间后台 pollChats 照样在跑并真的回复了买家，
        // 原因就是它和轮询共用 reply 开关。这里用实例级的闸门彻底断掉。
        const previous = replySuspended
        replySuspended = true
        try {
          return await runAiDryRun(body)
        } finally {
          replySuspended = previous
        }
      }
      // ---- 内置技能安装 ----
      case 'skillsStatus': {
        const raw = store.getSetting('skills.installed')
        let last = null
        try { last = raw ? JSON.parse(raw) : null } catch { last = null }
        return {
          version: String(pluginVersion),
          targetDir: join(homedir(), '.dsh', 'skills'),
          builtin: await listSkills(),
          last,
        }
      }
      case 'installSkills': {
        const result = installBuiltinSkills({
          builtinDir: fileURLToPath(new URL('./builtin-skills', import.meta.url)),
          targetDir: join(homedir(), '.dsh', 'skills'),
          version: String(pluginVersion),
          log,
        })
        store.setSetting('skills.installed', JSON.stringify({ at: new Date().toISOString(), version: String(pluginVersion), ...result }))
        return result
      }
      case 'uninstallSkills':
        return { removed: uninstallBuiltinSkills({ targetDir: join(homedir(), '.dsh', 'skills'), log }) }
      case 'lastCatchup': {
        const raw = store.getSetting('last.catchup')
        try {
          return raw ? JSON.parse(raw) : null
        } catch {
          return null
        }
      }
      default:
        throw new Error(`unknown operation "${body.op}"`)
    }
  }
}
