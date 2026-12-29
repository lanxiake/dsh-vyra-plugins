// 商品合并视图：平台在售 + 本地配置 + 草稿，一次给全。
// 钉的是老实现丢东西的地方：孤儿商品（本地有平台没有）会被内存 join 静默丢掉。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { createStore } from '../lib/db.js'
import { productCounts } from '../lib/product-filter.js'

const ROOT = fileURLToPath(new URL('../', import.meta.url))
const indexSrc = readFileSync(`${ROOT}index.js`, 'utf8')
const clientSrc = readFileSync(`${ROOT}client.js`, 'utf8')

// ---- 结构断言：这几个 op 必须真的存在，且真的被面板调用 ----

test('RPC 里存在 商品 / 发布 相关的 op', () => {
  const ops = [
    'products', 'productDetail', 'updateItem',
    'draftSave', 'draftList', 'draftPreflight', 'draftPublish', 'draftResolve', 'draftArchive', 'draftDelete',
    'categoryRecommend', 'mediaUpload', 'itemUpdate', 'itemDelist', 'itemPolish',
  ]
  for (const op of ops) {
    assert.ok(indexSrc.includes(`case '${op}'`), `缺少 op: ${op}`)
  }
})

test('setItemNetdisk 已删除（合并进 updateItem）', () => {
  assert.ok(!indexSrc.includes("case 'setItemNetdisk'"), 'setItemNetdisk 应该已经删掉')
})

test('setItemFloor 仍是 updateItem 的薄封装，不再直接写 setItem', () => {
  const at = indexSrc.indexOf("case 'setItemFloor'")
  assert.ok(at > 0)
  const body = indexSrc.slice(at, indexSrc.indexOf('case ', at + 10))
  assert.ok(body.includes('store.updateItem'), 'setItemFloor 必须走 updateItem')
  assert.ok(!/store\.setItem\(/.test(body), '不能再走老的四接口路径')
})

// ---- 合并视图的核心逻辑：用真实 store 跑一遍 ----

function makeRowHelper() {
  // 从 index.js 里抽出 productsRow，避免测试和实现各写一份。
  const at = indexSrc.indexOf('function productsRow(')
  assert.ok(at > 0, 'productsRow 必须存在于 index.js')
  const head = indexSrc.slice(at)
  const preflightAt = indexSrc.indexOf('import', 0)
  assert.ok(preflightAt >= 0)
  return head
}

test('productsRow 过滤掉 fishTags 里的图片 key，只留文字标签', () => {
  const src = makeRowHelper()
  assert.ok(src.includes("type === 'img'"), '必须过滤 type:img，否则界面会显示 24hsIcon 这种内部 key')
})

test('孤儿商品被标出来，而不是消失', () => {
  assert.ok(indexSrc.includes('orphan: true') || indexSrc.includes('orphan,'), '孤儿商品要有 orphan 标记')
  assert.ok(indexSrc.includes('平台上已找不到'), '孤儿商品要有可读的状态文案')
})

test('草稿计入合并视图，不是另一个页面', () => {
  assert.ok(indexSrc.includes('store.listDrafts({ accountId: acc })'), 'products 要读草稿')
  assert.ok(indexSrc.includes("kind: 'draft'"), '草稿行要有 kind 标记')
})

test('发布用草稿的 draft_key 当 uniqueCode（幂等）', () => {
  const draftSrc = readFileSync(`${ROOT}lib/draft.js`, 'utf8')
  assert.ok(draftSrc.includes('draft.draft_key'), 'uniqueCode 必须来自草稿，不能现生成')
})

test('发布先 claimDraft 落库再发请求', () => {
  const at = indexSrc.indexOf('async function publishDraft(')
  assert.ok(at > 0)
  const body = indexSrc.slice(at, at + 3000)
  const claimAt = body.indexOf('store.claimDraft(')
  const publishAt = body.indexOf('cli.publishItem(')
  assert.ok(claimAt > 0 && publishAt > 0)
  assert.ok(claimAt < publishAt, '必须先写库再发请求')
})

test('平台没返回 itemId 时标 unknown，不当失败', () => {
  const at = indexSrc.indexOf('async function publishDraft(')
  const body = indexSrc.slice(at, at + 3000)
  assert.ok(body.includes('markDraftUnknown'), '没拿到 itemId 时商品可能已经存在，标 unknown')
  assert.ok(!/!itemId[\s\S]{0,200}markDraftFailed/.test(body), '不能标 failed，否则用户会重发成两个商品')
})

test('超时/网络错标 unknown，明确失败才标 failed', () => {
  const at = indexSrc.indexOf('async function publishDraft(')
  const body = indexSrc.slice(at, at + 4000)
  assert.ok(/timeout|超时/.test(body) && body.includes('markDraftUnknown'))
  assert.ok(body.includes('markDraftFailed'))
  assert.ok(body.indexOf('markDraftUnknown') < body.indexOf('markDraftFailed'), '先判未知再判失败')
})

test('面板调用了这些新 op', () => {
  for (const op of ['products', 'productDetail', 'updateItem', 'draftPublish', 'draftPreflight']) {
    assert.ok(clientSrc.includes(`'${op}'`), `面板没有调用 ${op}`)
  }
})

// ---- 合并视图的数据契约 ----

test('counts 覆盖全部筛选态', () => {
  assert.deepEqual(
    Object.keys(productCounts([])).sort(),
    ['all', 'draft', 'failed', 'offline', 'online', 'risk'],
  )
})

test('store 层能承受 products 视图要的三类读取', () => {
  const store = createStore(':memory:')
  try {
    store.updateItem({ itemId: 'a', accountId: 'acc', patch: { serviceId: 1, minPrice: 100 } })
    store.saveDraft({ accountId: 'acc', title: '草稿', cat_id: '1', cat_name: 'X', channel_cat_id: '2' })
    store.saveItemDetail({ itemId: 'a', accountId: 'acc', payload: '{"title":"T"}' })
    assert.equal(store.listItems('acc').length, 1)
    assert.equal(store.listDrafts({ accountId: 'acc' }).length, 1)
    assert.equal(store.getItemDetail('a').title, 'T')
  } finally {
    store.db?.close?.()
  }
})

// 现场问题：改了卡片式之后图片全没了、「在售」永远是 0。
// 根因是 productsRow 按抓包猜字段名（image.url / item_status / fishTags），
// 而 goofish-cli 的 item list 实际给的是 image_url / status / tags。
test('productsRow 认 goofish-cli 的真实字段名', () => {
  const at = indexSrc.indexOf('function productsRow(')
  assert.ok(at > 0)
  const body = indexSrc.slice(at, indexSrc.indexOf('/** 草稿预检', at))
  assert.ok(body.includes('platform?.image_url'), '必须读 image_url，否则卡片没图')
  assert.ok(body.includes('platform?.status'), '必须读 status（中文「在售/已下架」）')
  assert.ok(/platform[?]?\.tags/.test(body), '必须读 tags 数组')
})

test('在售/已下架统一走 lib/product-filter.js，中文状态优先、status_code 兜底', () => {
  const filterSrc = readFileSync(`${ROOT}lib/product-filter.js`, 'utf8')
  assert.ok(filterSrc.includes("text === '在售'"), 'status_code 为空时靠中文状态判在售')
  assert.ok(filterSrc.includes("text === '已下架'"))
  assert.ok(filterSrc.includes("code === '0'"), 'status_code 只作兜底')
  assert.ok(indexSrc.includes("from './lib/product-filter.js'"), 'products 必须用统一判定')
})

test('risk 不把孤儿和草稿算进去', () => {
  const filterSrc = readFileSync(`${ROOT}lib/product-filter.js`, 'utf8')
  const at = filterSrc.indexOf('export function productFilters')
  const body = filterSrc.slice(at, filterSrc.indexOf('export function productCounts', at))
  assert.ok(body.includes("row.kind === 'item'"), '只有平台商品才谈「有风险」')
  assert.ok(body.includes('!row.orphan'), '孤儿商品不参与风险统计')
})

test('商品接口下发 filters，前端筛选与 chips 计数同源', () => {
  assert.ok(indexSrc.includes('row.filters = productFilters(row)'), '每行必须带 filters')
  assert.ok(indexSrc.includes('const counts = productCounts(rows)'), 'counts 必须用同一份函数')
  const body = clientSrc.slice(clientSrc.indexOf('function ProductsTab'), clientSrc.indexOf('function ProductDialog'))
  assert.ok(body.includes('r.filters[filter]'), '前端筛选必须用服务端下发的 filters')
  assert.ok(!/r\.statusCode === '[01]'/.test(body), '前端不能再看 statusCode 判状态')
  assert.ok(!/r\.statusText === '在售'/.test(body), '前端不能再自己用中文状态判在售')
})

test('health.missing 带人话标签，不只是 code', () => {
  const at = indexSrc.indexOf('function productsRow(')
  const body = indexSrc.slice(at, indexSrc.indexOf('/** 草稿预检', at))
  assert.ok(body.includes('PRECHECK_LABELS'), '缺项要能显示「没有绑定客服」这种话，不能只给 code')
})

test('卡片要显示图片，并且价格不重复拼 ¥', () => {
  const body = clientSrc.slice(clientSrc.indexOf('function ProductsTab'), clientSrc.indexOf('function ProductDialog'))
  assert.ok(body.includes('r.image'), '卡片必须渲染 r.image')
  assert.ok(body.includes('minmax(220px'), '卡片式栅格')
  assert.ok(indexSrc.includes('replace(/^¥'), '平台价格自带 ¥，不能再拼一个')
})
