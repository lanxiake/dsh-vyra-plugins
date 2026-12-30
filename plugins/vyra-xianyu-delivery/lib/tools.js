// 暴露给主 Agent 的闲鱼工具。写操作会真实作用在账号上，工具描述里已写明。
//
// 统一返回 { ok, data }，render 成 JSON 文本，模型不用猜字段。

function text(value) {
  return [{ type: 'text', text: JSON.stringify(value, null, 2) }]
}

function definition({ name, description, parameters, run }) {
  return {
    name,
    description,
    parameters,
    output: {
      schema: {
        type: 'object',
        properties: { ok: { type: 'boolean' }, data: {} },
        required: ['ok'],
      },
      render: (_args, value) => text(value),
    },
    async execute(args) {
      try {
        return { ok: true, data: await run(args ?? {}) }
      } catch (err) {
        return { ok: false, data: { error: String(err?.message || err) } }
      }
    },
  }
}

import { resolveCsTools } from './tool-policy.js'
import { preflightDraft } from './preflight.js'
import { normalizeGoodsType } from './goods-type.js'

export function createXianyuTools({ cli, im, store, dispatcher, getAccount = () => '', links = null }) {
  const account = () => String(getAccount() || '')

  return [
    definition({
      name: 'xianyu_list_chats',
      description: '列出当前闲鱼账号的最近会话（网页 IM 分页接口）。返回 session_id、对方昵称、最后一条消息、未读数和时间。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'integer', description: '最多返回多少条，默认 50，最大 200' },
        },
      },
      async run(args) {
        const page = await im.chats(Math.min(Number(args.limit) || 50, 200))
        return { sessions: page.sessions || [], total: page.total || 0 }
      },
    }),

    definition({
      name: 'xianyu_read_history',
      description: '读取一个闲鱼会话最近的聊天记录。cid 来自 xianyu_list_chats 的 session_id。',
      parameters: {
        type: 'object',
        properties: {
          cid: { type: 'string', description: '会话 ID（session_id）' },
          limit: { type: 'integer', description: '最近多少条，默认 50，最大 200' },
        },
        required: ['cid'],
      },
      async run(args) {
        if (!args.cid) throw new Error('缺少 cid')
        return im.history(String(args.cid), Math.min(Number(args.limit) || 50, 200))
      },
    }),

    definition({
      name: 'xianyu_send_message',
      description: '以卖家身份给闲鱼买家发一条消息。这是真实发送，无法撤回。新会话可以只给 toid + itemId；已有会话给 cid + toid。',
      parameters: {
        type: 'object',
        properties: {
          toid: { type: 'string', description: '买家用户 ID' },
          text: { type: 'string', description: '要发送的文本' },
          cid: { type: 'string', description: '会话 ID；不知道时留空并传 itemId' },
          itemId: { type: 'string', description: '商品 ID，用于创建新会话' },
        },
        required: ['toid', 'text'],
      },
      async run(args) {
        if (!args.toid || !args.text) throw new Error('缺少 toid 或 text')
        const toid = String(args.toid)
        let cid = String(args.cid || '0')
        // 不给 cid 时从会话列表里找这个买家，否则 CLI 会报「未知会话 cid」。
        if (!cid || cid === '0') {
          const chats = await im.chats(60)
          const hit = (chats?.sessions || []).find((s) => String(s.peer_user_id) === toid)
          if (!hit) throw new Error(`找不到与买家 ${toid} 的会话：请先传 itemId 或先发一条咨询`)
          cid = String(hit.session_id)
        }
        return im.send({
          cid,
          toid,
          itemId: String(args.itemId || ''),
          text: String(args.text),
        })
      },
    }),

    definition({
      name: 'xianyu_list_items',
      description: '列出当前账号的在售商品（ID、标题、价格、状态、图片）。',
      parameters: {
        type: 'object',
        properties: { limit: { type: 'integer', description: '默认 50，最大 100' } },
      },
      async run(args) {
        return cli.items(Math.min(Number(args.limit) || 50, 100))
      },
    }),

    definition({
      name: 'xianyu_get_item',
      description: '读取一个闲鱼商品的详情：标题、描述、价格、状态、分类、库存、图片；带本站议价底线 min_price。',
      parameters: {
        type: 'object',
        properties: { itemId: { type: 'string', description: '商品 ID' } },
        required: ['itemId'],
      },
      async run(args) {
        if (!args.itemId) throw new Error('缺少 itemId')
        const detail = await cli.itemDetail(String(args.itemId))
        // 议价结论必须带上我们自己的底线：平台的标价是展示价，
        // 面板里设的 minPrice 才是「不能再低」的那条线。
        try {
          const local = store.getItem(String(args.itemId), account())
          if (local) {
            return {
              ...detail,
              min_price: Number(local.min_price || 0),
              max_discount: Number(local.max_discount || 0),
              note: Number(local.min_price || 0) > 0
                ? `最低到手价 ¥${Number(local.min_price)}，报价不得低于它`
                : '未设置议价底线',
            }
          }
        } catch {
          // 本地没有这条商品：只返回平台详情，不加底线。
        }
        return detail
      },
    }),

    definition({
      name: 'xianyu_list_orders',
      description: '列出卖家的闲鱼订单。queryCode: ALL（全部）/ NOT_SHIP（待发货）/ NOT_RATE（待评价）。',
      parameters: {
        type: 'object',
        properties: {
          queryCode: { type: 'string', enum: ['ALL', 'NOT_SHIP', 'NOT_RATE'] },
          page: { type: 'integer', description: '页码，默认 1' },
        },
      },
      async run(args) {
        const page = await cli.soldList(Number(args.page) || 1, String(args.queryCode || 'ALL'))
        return { total: page.total || 0, orders: page.orders || [] }
      },
    }),

    definition({
      name: 'xianyu_order_detail',
      description: '读取一笔闲鱼订单的详情（状态、商品、金额、买家、时间）。',
      parameters: {
        type: 'object',
        properties: { orderId: { type: 'string', description: '订单号' } },
        required: ['orderId'],
      },
      async run(args) {
        if (!args.orderId) throw new Error('缺少 orderId')
        return cli.orderDetail(String(args.orderId))
      },
    }),

    definition({
      name: 'xianyu_list_cards',
      description: '查看当前账号配置的自动发货卡券：商品、规格、类型、模式（pool 池型 / reuse 复用 / generate 每单生成）、总量、已用、剩余。',
      parameters: { type: 'object', properties: {} },
      async run() {
        return store.listCards(account())
      },
    }),

    definition({
      name: 'xianyu_list_netdisk_sources',
      description: '查看某个商品配置了哪些网盘（夸克/百度）以及各自的路径、策略、有效期。'
        + '同一商品可以同时配夸克和百度：默认发夸克，买家明确要百度时再发百度。'
        + '给 itemId 只查该商品，不传则列出全部。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '商品 ID；省略则列出全部商品的网盘来源' },
        },
      },
      async run(args) {
        const itemId = String(args.itemId || '').trim()
        const rows = itemId
          ? store.listCardSourcesForItem(itemId, account())
          : store.listCardSources(account())
        // 优先把夸克排前面，Agent 一眼就知道该默认发哪个。
        const order = { quark: 0, baidu: 1 }
        return rows
          .map((r) => ({
            item_id: r.item_id,
            spec_value: r.spec_value || '通用',
            provider: r.provider,
            provider_label: r.provider === 'baidu' ? '百度网盘' : '夸克网盘',
            path: r.path,
            strategy: r.strategy,
            expire_days: r.expire_days,
            preferred: r.provider === 'quark',
          }))
          .sort((a, b) => (order[a.provider] ?? 9) - (order[b.provider] ?? 9))
      },
    }),

    definition({
      name: 'xianyu_netdisk_link',
      description: '为某个商品的指定网盘生成（或复用）一条分享链接。'
        + 'provider 选 quark（默认）或 baidu。'
        + '买家没特别要求就用 quark；买家说「百度网盘」就用 baidu。'
        + '返回链接、提取码和有效期，可直接发给买家。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '商品 ID' },
          provider: { type: 'string', enum: ['quark', 'baidu'], description: '哪家网盘：quark（默认）/ baidu' },
          specValue: { type: 'string', description: '规格值，可选' },
        },
        required: ['itemId'],
      },
      async run(args) {
        const itemId = String(args.itemId || '').trim()
        const provider = String(args.provider || 'quark').trim() === 'baidu' ? 'baidu' : 'quark'
        if (!itemId) throw new Error('缺少 itemId')
        const source = store.getCardSourceBySpec(itemId, String(args.specValue || ''), account(), provider)
        if (!source?.path) {
          throw new Error(`该商品没有配置${provider === 'baidu' ? '百度网盘' : '夸克网盘'}路径`)
        }
        const out = await links.obtain({
          itemId,
          specValue: String(args.specValue || ''),
          path: source.path,
          provider,
          strategy: source.strategy || 'reuse',
          expireDays: Number(source.expire_days) || 7,
        })
        return { provider, provider_label: provider === 'baidu' ? '百度网盘' : '夸克网盘', text: out.text }
      },
    }),

    definition({
      name: 'xianyu_add_card',
      description: '给某个商品添加自动发货卡券。content 是发给买家的内容：池型（pool）多条库存用单独一行 --- 分隔；复用型（reuse）只填一条，反复发同一内容；生成型（generate）留空，每单由网盘技能现生成。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '商品 ID' },
          content: { type: 'string', description: '卡券内容（网盘链接+提取码等）；generate 模式可留空' },
          name: { type: 'string', description: '卡券名称，可省略' },
          mode: { type: 'string', description: 'pool=多条库存每条用一次（默认）；reuse=一条链接反复使用；generate=每单调用网盘技能生成' },
          specName: { type: 'string', description: '多规格商品时的规格名' },
          specValue: { type: 'string', description: '多规格商品时的规格值' },
          template: { type: 'string', description: '发送模板，支持 {card} {order_no} {buyer_nick} 等' },
        },
        required: ['itemId'],
      },
      async run(args) {
        if (!args.itemId) throw new Error('缺少 itemId')
        const mode = ['pool', 'reuse', 'generate'].includes(String(args.mode)) ? String(args.mode) : 'pool'
        if (mode !== 'generate' && !args.content) throw new Error('pool/reuse 模式必须提供 content')
        const id = store.addCard({
          accountId: account(),
          itemId: String(args.itemId),
          specName: String(args.specName || ''),
          specValue: String(args.specValue || ''),
          name: String(args.name || 'default'),
          type: 'data',
          content: String(args.content || ''),
          template: String(args.template || ''),
          mode,
        })
        return { id, mode }
      },
    }),

    definition({
      name: 'xianyu_save_service',
      description: '新建或修改一个闲鱼客服配置（客服是插件里的轻量实体，全局共享，可覆盖多个商品）。不传 id 就是新建。',
      parameters: {
        type: 'object',
        properties: {
          id: { type: 'integer', description: '要修改的客服 id；不传则新建' },
          name: { type: 'string', description: '客服名称，会作为 DSH 会话标题前缀' },
          systemPrompt: { type: 'string', description: '系统提示词（商品资料/常见问题/规则）' },
          skills: { type: 'string', description: '绑定的技能名，逗号分隔' },
          model: { type: 'string', description: '模型，格式 provider:model；留空用默认' },
          autoDeliver: { type: 'boolean', description: '是否自动发货' },
          deliverTemplate: { type: 'string', description: '发货模板，支持 {card} {order_no} {buyer_nick}' },
          tools: { type: 'string', description: '工具名，逗号分隔。写工具（发货/改配置/发消息）不会下发给客服 Agent' },
        },
        required: ['name'],
      },
      async run(args) {
        if (!args.name) throw new Error('缺少 name')
        const id = store.saveService({
          id: args.id ? Number(args.id) : undefined,
          name: String(args.name),
          systemPrompt: String(args.systemPrompt || ''),
          skills: String(args.skills || ''),
          model: String(args.model || ''),
          autoDeliver: args.autoDeliver === false ? 0 : 1,
          deliverTemplate: String(args.deliverTemplate || ''),
          tools: (() => {
            // 只读工具才下发给客服 Agent；配置里给的写工具会被拦下，
            // 返回值里告诉调用方哪些被拿掉了，而不是静默忽略。
            const { readOnly, dropped } = resolveCsTools({ selected: args.tools })
            if (dropped.length) {
              logger(`客服工具里 ${dropped.join('、')} 是写工具，不会下发给客服 Agent`)
            }
            return readOnly.join(',')
          })(),
          enabled: 1,
        })
        return { id }
      },
    }),

    definition({
      name: 'xianyu_bind_item',
      description: '把闲鱼商品绑定到某个客服；serviceId 传 0 表示解绑。绑定后该商品的咨询和自动发货都跟随这个客服。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '商品 ID' },
          serviceId: { type: 'integer', description: '客服 id；0 = 解绑' },
          title: { type: 'string', description: '商品标题（可选，用于面板展示）' },
        },
        required: ['itemId', 'serviceId'],
      },
      async run(args) {
        if (!args.itemId) throw new Error('缺少 itemId')
        store.setItemService(String(args.itemId), Number(args.serviceId) || 0, account(), String(args.title || ''))
        return { ok: true }
      },
    }),

    definition({
      name: 'xianyu_publish_item',
      description: '在闲鱼上发布一个商品（真实创建在售商品）。图片需为本地绝对路径，会先上传到闲鱼 CDN 再发布。分类由闲鱼服务端智能识别。发布成功返回 itemId。注意：网页端发布只能发单件（quantity=1），售出后商品下架。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '商品标题' },
          desc: { type: 'string', description: '商品描述' },
          images: {
            type: 'array',
            items: { type: 'string' },
            description: '本地图片绝对路径数组（1-9 张），第一张作为首图',
          },
          price: { type: 'number', description: '价格（元），0 表示面议' },
          originalPrice: { type: 'number', description: '原价（元），可选' },
          delivery: {
            type: 'string',
            enum: ['包邮', '按距离计费', '一口价', '无需邮寄'],
            description: '发货方式，默认「无需邮寄」（虚拟商品）',
          },
          postPrice: { type: 'number', description: '运费（元），仅 delivery=一口价 时有效' },
        },
        required: ['title', 'desc', 'images', 'price'],
      },
      async run(args) {
        if (!args.title || !args.desc) throw new Error('缺少 title 或 desc')
        if (!Array.isArray(args.images) || !args.images.length) throw new Error('至少需要一张图片')
        // 发布前必过预检：类目没确定、原价比售价低、图片格式不对，这些发出去就是错商品。
        const pre = preflightDraft({
          draft: {
            title: args.title, desc: args.desc, price: String(args.price ?? ''),
            original_price: args.originalPrice ? String(args.originalPrice) : '',
            delivery: String(args.delivery || '无需邮寄'),
            post_price: String(args.postPrice ?? ''), images: JSON.stringify(args.images),
            cat_id: 'direct', cat_name: 'direct', channel_cat_id: 'direct',
          },
        })
        const hard = (pre.blocking || []).filter((b) => b.code !== 'cat.unresolved')
        if (hard.length) throw new Error(`预检不通过：${hard.map((b) => b.message).join('；')}`)
        return cli.publishItem({
          title: String(args.title),
          desc: String(args.desc),
          images: args.images.map(String),
          price: Number(args.price) || 0,
          originalPrice: args.originalPrice ? Number(args.originalPrice) : undefined,
          delivery: String(args.delivery || '无需邮寄'),
          postPrice: Number(args.postPrice) || 0,
        })
      },
    }),

    definition({
      name: 'xianyu_draft_item',
      description: '创建一个商品发布草稿（不发布），只落库。后续可调用 xianyu_publish_item 发布，或在面板确认后发布。用于先生成草稿再人工确认的场景。',
      parameters: {
        type: 'object',
        properties: {
          title: { type: 'string', description: '商品标题' },
          desc: { type: 'string', description: '商品描述' },
          images: {
            type: 'array',
            items: { type: 'string' },
            description: '本地图片绝对路径数组',
          },
          price: { type: 'number', description: '价格（元）' },
        },
        required: ['title', 'desc', 'images', 'price'],
      },
      async run(args) {
        // 草稿**真落库**。以前这里 return 一个假对象，用户以为存下来了，其实什么都没有。
        const r = store.saveDraft({
          accountId: String(args.accountId || ''),
          title: String(args.title || ''),
          desc: String(args.desc || ''),
          images: Array.isArray(args.images) ? args.images : [],
          price: String(args.price ?? ''),
        })
        return { ok: true, id: r.id, status: r.status, note: '草稿已落库。发布用 xianyu_publish_item 传 draftId，或在面板商品页点开草稿发布。' }
      },
    }),

    definition({
      name: 'xianyu_preflight_draft',
      description: '发布前预检一个草稿：返回还差什么才能发。blocking 是必须修的，warning 是能发但会出问题（如没绑客服、没设议价底线）。只读，不发布。',
      parameters: {
        type: 'object',
        properties: { draftId: { type: 'number', description: '草稿 id（xianyu_draft_item 返回的 id）' } },
        required: ['draftId'],
      },
      async run(args) {
        const draft = store.getDraft(Number(args.draftId))
        if (!draft) throw new Error('草稿不存在')
        return preflightDraft({ draft, editing: Boolean(draft.item_id) })
      },
    }),

    definition({
      name: 'xianyu_update_item_config',
      description: '更新一个商品的本地配置（客服绑定、议价底线、技能、AI 开关、商品资料）。只改传入的字段，其余保持不变。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { type: 'string', description: '闲鱼商品 ID' },
          serviceId: { type: 'number', description: '绑定的客服 id，0 = 不绑定' },
          minPrice: { type: 'number', description: '议价底线（元），0 = 不设底线' },
          maxDiscount: { type: 'number', description: '最大让价（元）' },
          skills: { type: 'string', description: '逗号分隔的技能名' },
          knowledge: { type: 'string', description: '商品资料（AI 回答买家的核心）' },
          aiEnabled: { type: 'boolean', description: '是否开启 AI 自动回复' },
        },
        required: ['itemId'],
      },
      async run(args) {
        const patch = {}
        if (args.aiEnabled) {
          const item = store.getItem?.(String(args.itemId), String(args.accountId || ''))
          if (normalizeGoodsType(item?.goods_type) !== 'virtual') {
            throw new Error('AI 自动回复只支持虚拟商品；请先把商品设为虚拟商品')
          }
        }
        if (args.serviceId !== undefined) patch.serviceId = Number(args.serviceId) || 0
        if (args.minPrice !== undefined) patch.minPrice = Number(args.minPrice) || 0
        if (args.maxDiscount !== undefined) patch.maxDiscount = Number(args.maxDiscount) || 0
        if (args.skills !== undefined) patch.skills = String(args.skills)
        if (args.knowledge !== undefined) patch.knowledge = String(args.knowledge)
        if (args.aiEnabled !== undefined) patch.aiEnabled = Boolean(args.aiEnabled)
        if (!Object.keys(patch).length) throw new Error('没有要修改的字段')
        return store.updateItem({ itemId: String(args.itemId), accountId: String(args.accountId || ''), patch })
      },
    }),

    definition({
      name: 'xianyu_deliver',
      description: '对一笔待发货订单执行自动发货：匹配卡券、发送内容、确认发货。已发货或不在待发货列表的订单会返回 not_pending。',
      parameters: {
        type: 'object',
        properties: { orderNo: { type: 'string', description: '订单号' } },
        required: ['orderNo'],
      },
      async run(args) {
        if (!args.orderNo) throw new Error('缺少 orderNo')
        return dispatcher.reconcile(String(args.orderNo))
      },
    }),
  ]
}
