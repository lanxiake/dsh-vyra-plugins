// 超级鱼小铺：暴露给主 Agent 的工具集。
//
// 约定与闲鱼客服插件一致：统一返回 { ok, data }，render 成 JSON 文本。
// 写操作（改价/下架/删除/SKU）真实作用在账号上——readOnly 配置可整体关掉。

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

function needWrite(guard, action) {
  if (guard.readOnly) {
    throw new Error(`当前为只读模式（fishshop.readOnly=true），${action} 被拒绝。可在插件配置里关闭只读后重试。`)
  }
}

export function createFishshopTools({ cli, data, guard }) {
  const S = { type: 'string' }

  return [
    definition({
      name: 'fishshop_account',
      description: '探测当前闲鱼账号是否为鱼小铺（fishshop）账号：模式、是否支持 SKU、佣金费率、违规信息。所有鱼小铺操作前先调这个确认。',
      parameters: { type: 'object', properties: {} },
      async run() {
        return cli.run('account-mode')
      },
    }),

    definition({
      name: 'fishshop_item_detail',
      description: '读取一个商品的编辑快照（鱼小铺走 backend 链路，个人卖家走个人版）：标题、价格、描述、图片、规格、库存、类目等完整字段。改商品前必须先拿这个快照。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { ...S, description: '商品 ID' },
        },
        required: ['itemId'],
      },
      async run(args) {
        return cli.run('item-edit-detail', { itemId: String(args.itemId || '') })
      },
    }),

    definition({
      name: 'fishshop_item_update',
      description: '修改在售商品（真实写操作）：价格、标题、描述、图片。只传要改的字段，未传字段保持原样。已下架商品会被拒绝。建议先用 fishshop_item_detail 拿快照再改。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { ...S, description: '商品 ID' },
          patch: {
            type: 'object',
            description: '要修改的字段集合，如 { "price": "9.9", "title": "新标题", "desc": "新描述" }',
          },
        },
        required: ['itemId', 'patch'],
      },
      async run(args) {
        needWrite(guard, '修改商品')
        if (!args.itemId) throw new Error('缺少 itemId')
        if (!args.patch || typeof args.patch !== 'object') throw new Error('缺少 patch')
        return cli.run('item-update', { itemId: String(args.itemId), patch: args.patch })
      },
    }),

    definition({
      name: 'fishshop_sku_detail',
      description: '读取一个商品的多规格（SKU）明细：每个规格的 id、价格、库存。多规格商品改价/改库存前先调这个。',
      parameters: {
        type: 'object',
        properties: { itemId: { ...S, description: '商品 ID' } },
        required: ['itemId'],
      },
      async run(args) {
        return cli.run('item-sku-detail', { itemId: String(args.itemId || '') })
      },
    }),

    definition({
      name: 'fishshop_sku_update',
      description: '修改多规格商品的单个 SKU（真实写操作）：价格、库存。skuId 来自 fishshop_sku_detail。',
      parameters: {
        type: 'object',
        properties: {
          itemId: { ...S, description: '商品 ID' },
          updates: {
            type: 'array',
            description: 'SKU 更新列表，如 [{ "skuId": "123", "price": "9.9", "quantity": 5 }]',
            items: { type: 'object' },
          },
        },
        required: ['itemId', 'updates'],
      },
      async run(args) {
        needWrite(guard, '修改 SKU')
        if (!args.itemId || !Array.isArray(args.updates)) throw new Error('缺少 itemId 或 updates')
        return cli.run('item-sku-update', { itemId: String(args.itemId), updates: args.updates })
      },
    }),

    definition({
      name: 'fishshop_item_polish',
      description: '擦亮商品（真实写操作）：让商品在类目流里重新排前。同一商品短时间内反复擦亮会被平台限流，谨慎使用。',
      parameters: {
        type: 'object',
        properties: { itemId: { ...S, description: '商品 ID' } },
        required: ['itemId'],
      },
      async run(args) {
        needWrite(guard, '擦亮商品')
        return cli.run('item-polish', { itemId: String(args.itemId || '') })
      },
    }),

    definition({
      name: 'fishshop_item_offline',
      description: '下架商品（真实写操作）。下架后商品不再对外可见，但可重新上架。',
      parameters: {
        type: 'object',
        properties: { itemId: { ...S, description: '商品 ID' } },
        required: ['itemId'],
      },
      async run(args) {
        needWrite(guard, '下架商品')
        return cli.run('item-offline', { itemId: String(args.itemId || '') })
      },
    }),

    definition({
      name: 'fishshop_item_delete',
      description: '删除商品（真实写操作，不可恢复）。AI 应优先建议下架而非删除；删除需用户明确要求。',
      parameters: {
        type: 'object',
        properties: { itemId: { ...S, description: '商品 ID' } },
        required: ['itemId'],
      },
      async run(args) {
        needWrite(guard, '删除商品')
        return cli.run('item-delete', { itemId: String(args.itemId || '') })
      },
    }),

    definition({
      name: 'fishshop_category_recommend',
      description: '按标题和图片获取平台推荐的类目（发布前校验用）：返回推荐类目 id/名。配合 xianyu_draft_item / xianyu_publish_item 做辅助上架。',
      parameters: {
        type: 'object',
        properties: {
          title: { ...S, description: '商品标题' },
          imagesJson: { ...S, description: '图片 URL 数组的 JSON 字符串，如 ["http://..."]，可省略' },
        },
        required: ['title'],
      },
      async run(args) {
        return cli.run('category-recommend', {
          title: String(args.title || ''),
          imagesJson: String(args.imagesJson || '[]'),
        })
      },
    }),

    definition({
      name: 'fishshop_data_tables',
      description: '列出经营数据库的全部表：表名、列名、行数。数据来自闲鱼客服插件（订单/会话/消息/商品/发货/分享台账）。分析前先看这个。',
      parameters: { type: 'object', properties: {} },
      async run() {
        const r = data.tables()
        if (r) return r
        // 老版本 Node 退路：手查 sqlite_master。
        return data.query("select name from sqlite_master where type='table' and name not like 'sqlite_%' order by name")
      },
    }),

    definition({
      name: 'fishshop_data_query',
      description: '对经营数据库执行只读 SQL（SELECT/WITH），返回行。库里有：orders（订单）、chat_messages（30 天消息镜像）、chat_meta（会话）、items（商品配置）、deliveries（发货）、reply_log（AI 回复）、share_ledger（分享台账）。写操作关键字会被拒绝。不带 LIMIT 的查询自动补 LIMIT 200。',
      parameters: {
        type: 'object',
        properties: {
          sql: { ...S, description: 'SQL 查询语句，只读' },
          limit: { type: 'integer', description: '最多返回行数，默认 200，上限 5000' },
        },
        required: ['sql'],
      },
      async run(args) {
        return data.query(String(args.sql || ''), { limit: Number(args.limit) || 200 })
      },
    }),
  ]
}
