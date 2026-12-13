# 开发契约（团队共用）

> 所有子代理按此契约并行编码，**不要改契约、不要改别人负责的文件**。
> 语言：Node ESM（`"type": "module"`），**零外部依赖**（只用 node: 内置模块）。
> 仓库根：`C:/Users/75791/.dsh/闲鱼客服/plugins/vyra-xianyu-hunter/`

## 0. 文件归属（谁写哪个文件）

| 文件 | 负责人 | 说明 |
|---|---|---|
| `package.json` `cordis.patch.yml` `icon.svg` `locale/*` `docs/DETAIL.md` `lib/store.js` `index.js` | lead | 不分配 |
| `lib/metrics.js` `lib/subject.js` `lib/plan.js` | **A 组（指标）** | 纯函数，禁止 IO |
| `lib/watch.js` `lib/ai.js` `lib/collect.js` | **B 组（运行时）** | 允许 IO / 子进程 / 调服务 |
| `client.js` | **C 组（UI）** | React，注册两个 slot |
| `tests/*.test.mjs` | **D 组（测试）** | node --test |

**禁止**：跨组改文件；改动契约；引入 npm 依赖；写死绝对路径（全部从 config 读）。

## 1. 数据形状

### Subject

```js
{
  id: 'kw-xhs' | 'item-<itemId>' | 'seller-<sellerId>',
  type: 'keyword' | 'item' | 'seller',
  name: '小红书下载',
  cadence: 'manual' | 'daily' | '6h',
  note: '',
  tags: ['虚拟商品'],        // 可选，用于侧栏过滤
  pinned: false,
  params: { keyword?: string, itemId?: string, sellerId?: string },
  createdAt: '2026-12-09T10:00:00+08:00'
}
```

### Snapshot（每天一条）

```js
{
  subjectId, day: '2026-12-09', capturedAt, sortBy: 'latest',
  supply: 5818,            // 仅 keyword；item/seller 为 null
  sampled: 30,
  items: [
    { itemId, title, price, want, seller, region, url }
  ],
  source: 'goofish-cli'
}
```

### Summary / Report（metrics 产出）

```js
// summarizeSnapshot(snapshot) →
{
  day, supply, sampled,
  priceMin, priceP25, priceMedian, priceP75, priceMax,
  wantSamples, wantTotal, wantDensity,   // wantDensity = wantTotal / wantSamples
  sortBy
}

// buildReport(summaries, inventory) →
{
  subjectId, days, latest: Summary|null, previous: Summary|null,
  trend: Summary[],                       // 按 day 升序
  changes: { supply, priceMedian, wantDensity },   // 百分比或 null
  opportunity: { score, partial, breakdown: [{key,label,value,score,weight}] },
  dataQuality: { trendOk, minSampleOk, notes: [] }  // 见契约 3
}
```

### Plan（商品方案）

```js
{
  subjectId, keyword,
  evidence: [{ metric, value, label }],
  titles: ['标题1','标题2','标题3'],
  price: { entry, main, reason, anomaly: false },
  desc: '四段式正文',
  media: [{ slot: 'main'|'cover'|'flow'|'list'|'doc', title, note }],
  compliance: { redlineHits: [], licenseWarning: null },
  status: 'drafting' | 'awaiting_assets' | 'ready' | 'handed_off',
  draft: {   // 严格对齐发货插件 item_drafts
    title, desc, images: string[], price, original_price, delivery, post_price, cat_id
  },
  missingAssets: string[]    // status==='awaiting_assets' 时列出缺什么
}
```

### Watch / Alert

```js
Watch = { id, subjectId, metric: 'supply'|'priceMedian'|'wantDensity'|'wantTotal'|'score',
          op: '>='|'<='|'>'|'<'|'==', threshold, channels: ['panel'|'im'],
          note, enabled: true, lastFiredAt: '', }
Alert = { id, watchId, subjectId, level: 'info'|'warn'|'error',
          title, detail, channels: [], firedAt, readAt: null }
```

## 2. 导出签名（必须精确一致）

### lib/metrics.js   （纯函数，A 组）

```js
export function parsePrice(v): number|null          // "¥1.99" → 1.99
export function parseWant(item): number|null        // extra/labels 里 "N人想要"
export function percentile(values, ratio): number|null
export function median(values): number|null
export function summarizeSnapshot(snapshot): Summary
export function sortSnapshots(snapshots): Summary[]  // 按 day 升序，过滤 sortBy 不一致的
export function changeRate(cur, prev): number|null   // 百分比，保留 1 位
export function scoreOpportunity({wantDensity, supply, priceChangePercent, inventoryStrength}): Opportunity
export function buildReport(subjectId, snapshots, inventory): Report
export const WEIGHTS = { demand: 45, supply: 30, price: 15, inventory: 10 }
```

### lib/subject.js   （纯函数，A 组）

```js
export function normalizeSubject(input): Subject        // 补默认值、校验 type
export function defaultParams(type, name): Object       // keyword→{keyword:name} 等
export function metricsFor(type): string[]              // 该类型可算的指标键
export function subjectDataQuality(report): { trendOk, minSampleOk, notes[] }
export const TYPES = ['keyword','item','seller']
export const MIN_SAMPLE = { trendDays: 2, perDay: 10, sellerItems: 5 }
```

### lib/plan.js   （纯函数，A 组）

```js
export const RED_WORDS = ['破解','无水印','爬虫','批量搬运','多开矩阵','自动私聊']
export function computePrice(p25, p50, p75): {entry, main, reason, anomaly}
export function buildPlan({ subject, report, inventory, titles?, images? }): Plan
export function validateDraft(plan, existsFn): { ok, issues[], status }
// existsFn(path) → boolean，由调用方注入（便于测试）
```

### lib/watch.js   （B 组）

```js
export function evaluate(watch, report): boolean
export function dueAlerts(watches, reports, nowMs): Alert[]     // 含 6h 节流判断
export function formatImText(alert, subject): string            // 固定四段模板
export async function dispatch({ alerts, sendIm, nowMs }): { panel: number, im: number, failed: number }
```

### lib/ai.js   （B 组）

```js
export async function ask(ctx, { subject, report, question, history }): {
  ok: boolean, answer?: string, evidence?: [{metric,value}],
  degraded?: 'no_llm' | 'timeout' | 'invalid_evidence', raw?: string
}
export function buildMessages({ subject, report, question, history }): [{role, content}]
export function verifyEvidence(evidence, report): boolean
export const HISTORY_LIMIT = 4
export const CACHE_TTL_MS = 10 * 60 * 1000
```

AI 约束（必须实现）：
- 从 `ctx.get('llm')` 取服务；没有 → `degraded:'no_llm'`
- 模型路由从 profile 默认取，不硬编码
- 要求模型只输出 JSON：`{"verdict":"","body":"","evidence":[{"metric":"","value":0}]}`
- `verifyEvidence`：metric 必须在 `report.latest` 的键集合里，value 与本地值差 ≤ 0.01
- 校验失败 → 丢弃答案，`degraded:'invalid_evidence'`
- 15s 超时 → `degraded:'timeout'`

### lib/collect.js   （B 组）

```js
export async function runCollect({ subjects, config, onProgress }): {
  okCount, failCount, lines: string[], elapsedMs
}
export function cooldownLeftMs(stateFile, cooldownMinutes): number
export function healthOf(subjectState): { lastOkAt, lastError, consecutiveFailures }
```
约束：单例锁、30 分钟冷却、180s 超时、串行、每日 4 轮/对象、失败三次暂停。

### client.js   （C 组）

```js
window.__ModuleLoader__.load({
  id: 'vyra-xianyu-hunter',
  factory(require) { const React = require('react'); /* ... */ return { inject:['slots'], apply(ctx){...} } }
})
```
注册：
- `sidebar.panellist`：`{ name:'sidebar.panellist', id:'xianyu-hunter', order:62, label:()=>'闲鱼猎手' }`
- `main`：`{ name:'main', key:'xianyu-hunter' }`，组件必须容忍 `props` 为 undefined

## 3. 数据质量规则（A/B/C 共同遵守）

1. `days < 2` 或任一天 `sampled < MIN_SAMPLE.perDay` → 不出趋势线，`trendOk=false`
2. `type === 'seller'` 且样本商品数 `< MIN_SAMPLE.sellerItems` → `minSampleOk=false`
3. `minSampleOk === false` → `opportunity.partial = true`，**排序时置底**
4. 缺的指标不补 0：返回 `null`，UI 显示 `—`
5. `supply` 只有 keyword 有；item/seller 恒为 `null`
6. 机会分缺项不参与（权重和 <100 → partial）

## 4. RPC 契约（Host 实现，Client 调用）

`POST /api/xianyu-hunter/rpc`，body `{ action, ...payload }`，返回 `{ ok, data?, error? }`；仅接受回环地址，否则 403。

| action | payload | data |
|---|---|---|
| `subjects.list` | `{}` | `{ subjects: Subject[], counts: {keyword,item,seller} }` |
| `subjects.upsert` | `Subject` | `{ subject }` |
| `subjects.delete` | `{ id }` | `{ ok: true }` |
| `report` | `{ id }` | `Report & { subject, items? }` |
| `drill` | `{ id, metric }` | `{ formula, why, series:[{day,value}], sample:[] }` |
| `plan` | `{ id, title?, images? }` | `Plan` |
| `plan.export` | `{ id, format:'md'|'json' }` | `{ content, filename }` |
| `watch.list` | `{ id? }` | `{ rules: Watch[], alerts: Alert[] }` |
| `watch.upsert` / `watch.delete` | `Watch` / `{ id }` | `{ ok }` |
| `alerts.readAll` | `{ ids? }` | `{ ok }` |
| `ai.ask` | `{ id, question, history }` | `ai.ask` 结果 |
| `collect.run` | `{ ids[], reason? }` | 采集结果 |
| `health` | `{}` | `{ ok, subjectsWithErrors: [{id,name,lastError}], lastCollectAt }` |

## 5. UI 要求（C 组）

- 四个 Tab：调研 / 对比 / 洞察 / 出方案
- 指标卡 6 张，**均可下钻**（调 `drill`）；供给量下钻显示「匹配总数无明细」
- 所有数据可复制：卡片、表格整表（TSV）、商品行、洞察、方案 JSON
- 商品行点击 → 抽屉（标题/图位/介绍/链接）
- 告警：顶栏铃铛未读 + 侧栏红点 + 列表可跳到对象
- 内嵌问答：右下浮动，带证据 chip
- 方案页：`awaiting_assets` 时显示缺哪几张素材，交接按钮禁用
- 只用主题 token：`var(--dsw-alias-*)`，不写死颜色
- 1180px 以下右栏收起、指标卡 3 列

## 6. 测试要求（D 组）

- `node --test tests/`
- 覆盖：分位/异常值(¥699)/缺数据、机会分缺项、定价分位驱动、红线词、`validateDraft` 的图片校验、6h 节流、证据校验（正确/错误/超时）
- 每个文件 ≥ 8 个断言
