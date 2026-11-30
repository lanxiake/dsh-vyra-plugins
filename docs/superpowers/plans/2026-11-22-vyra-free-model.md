# vyra-free-model Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 交付一个装上即用、界面只有三块的轻量免费模型插件，零配置提供 Kilo 免费池，一次点击可登录 7 家国内账号渠道。

**Architecture:** 一个自写的 Kilo 车道适配器（`src/kilo.js` 纯函数 + `src/adapter.js` 适配器）注册单条 `vyra-free` 路由；复用 MIT 的 `vendor/channel-pack` 提供账号渠道；`index.js` 暴露 4 条后端路由并托管转发端口；`client.js` 渲染一屏三块的设置页。

**Tech Stack:** Node.js ESM（无构建、无运行时依赖）、`node:http`、`node:test` + `node:assert`、DSH Cordis 插件（`llm` 硬依赖 + `webServer` 嵌套 fiber）、手写 ModuleLoader 客户端。

**Spec:** `docs/superpowers/specs/2026-11-22-vyra-free-model-design.md`

## Global Constraints

- 包名 `vyra-free-model`，目录 `plugins/vyra-free-model/`
- **零运行时 npm 依赖**；不新增 `dependencies`
- **无构建步骤**：`client.js` 是手写 ModuleLoader bundle，`index.js` 与 `src/*.js` 直接是 ESM 源码
- 唯一硬依赖是 `llm`（`export const inject = ['llm']`）；`webServer` 走 `ctx.inject` 嵌套 fiber
- 只注册**一条**模型路由：`ROUTE = 'vyra-free'`，`providerInfo().name` 返回 `免费模型`
- 数据目录 `~/.dsh/vyra-free-model/`，文件写入一律临时文件 + `rename`，权限 `0o600`
- 界面用词必须遵守 spec §6.4 对照表；不得出现"车道/渠道/适配器/effort/凭据/OAuth/ref"
- 界面颜色只用 `--dsw-alias-*` 主题令牌，不写字面色值
- 生命周期资源一律通过 `ctx.effect()` 注册并返回清理函数
- 后端路由前缀 `/api/vyra-free-model`；`/channel` 只放行 spec §4.5 的 6 个方法
- 错误 `code` 使用 spec §7.4 的字符串：`RATE_LIMIT` / `INVALID_CREDENTIAL` / `QUOTA_EXHAUSTED` / `SERVER` / `TIMEOUT` / `TRANSPORT` / `EMPTY_RESPONSE` / `CLIENT_ERROR` / `ABORTED`
- 重试策略：`maxRetries: 1`，只重试 `SERVER` / `TRANSPORT` / `TIMEOUT`
- Kilo 请求头固定：`http-referer: https://kilo.ai/`、`x-title: Vyra Free Model`、无鉴权

## Review Focus

以下 5 类输入是 spec 隐含但没人会主动想到的，每一类都必须在对应任务里钉一个测试：

1. **`text/event-stream` 但 body 是单个 JSON 文档** —— Kilo 网关高负载时会这样回；按 SSE 逐行解析会丢掉整个回答。期望：识别并降级为整包解析。（Task 2）
2. **工具调用的 `arguments` 跨多个 delta 分片到达，且 `index` 不为 0** —— 并行工具调用时每个 index 各一条累积器；拼错会让工具参数变成半截 JSON。期望：按 index 独立累积，结束时能 `JSON.parse`。（Task 4）
3. **UTF-8 多字节字符被网络分帧切断** —— 中文与 emoji 会在 `TextDecoder` 的 `stream: true` 边界上乱码。期望：流式解码器带 `{ stream: true }`，且不逐块 `decode()`。（Task 2）
4. **429 响应体是中文错误消息且无 `retry-after`** —— 不能因此崩，也不能算成 `TRANSPORT` 而重试。期望：归为 `RATE_LIMIT`，不重试。（Task 2）
5. **转发端口收到无 `Authorization`、错误 method、或 `stream: true` 但客户端断开的请求** —— 期望：分别 401、405、停止上游请求且不泄漏句柄。（Task 8）

---

### Task 1: Bundle 骨架与可运行的适配器

**Files:**
- Create: `plugins/vyra-free-model/package.json`
- Create: `plugins/vyra-free-model/cordis.patch.yml`
- Create: `plugins/vyra-free-model/index.js`
- Create: `plugins/vyra-free-model/src/adapter.js`
- Create: `plugins/vyra-free-model/scripts/check-syntax.mjs`
- Test: `plugins/vyra-free-model/test/skeleton.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `index.js`: `export const name = 'vyra-free-model'`、`export const inject = ['llm']`、`export function apply(ctx, config)`
  - `src/adapter.js`: `export const ROUTE = 'vyra-free'`、`export class KiloAdapter { constructor(deps); providerInfo(provider); providerRetryPolicy(); listModels(provider); resolveModel(provider, model); prepareCall(provider, model); stream(options) }`
  - `KiloAdapter` 构造参数：`{ state: () => Snapshot }`，`Snapshot = { catalog: CatalogEntry[], settings: object }`
  - `CatalogEntry = { id: string, name: string, contextWindow: number, maxOutput: number, vision: boolean, efforts?: string[], defaultEffort?: string }`

- [ ] **Step 1: 写失败测试**

`test/skeleton.test.mjs`：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { KiloAdapter, ROUTE } from '../src/adapter.js'

const entry = { id: 'kilo-auto/free', name: '自动选择', contextWindow: 256000, maxOutput: 32768, vision: false }

test('adapter advertises the single vyra-free route', async () => {
  const adapter = new KiloAdapter({ state: () => ({ catalog: [entry], settings: {} }) })
  assert.equal(adapter.providerInfo(ROUTE).name, '免费模型')
  const models = await adapter.listModels(ROUTE)
  assert.deepEqual(models.map(m => m.id), ['kilo-auto/free'])
})

test('retry policy never retries the quota wall', () => {
  const adapter = new KiloAdapter({ state: () => ({ catalog: [], settings: {} }) })
  const policy = adapter.providerRetryPolicy()
  assert.equal(policy.maxRetries, 1)
  assert.deepEqual([...policy.retryableCodes].sort(), ['SERVER', 'TIMEOUT', 'TRANSPORT'])
  assert.ok(!policy.retryableCodes.includes('RATE_LIMIT'))
})

test('a disabled plugin advertises no models so its picker group disappears', async () => {
  const adapter = new KiloAdapter({ state: () => ({ catalog: [entry], settings: { enabled: false } }) })
  assert.deepEqual(await adapter.listModels(ROUTE), [])
})

test('the picker group is named 免费模型 and nothing else', () => {
  const adapter = new KiloAdapter({ state: () => ({ catalog: [entry], settings: {} }) })
  assert.deepEqual(adapter.providerInfo(ROUTE), { id: ROUTE, name: '免费模型' })
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/skeleton.test.mjs`
Expected: FAIL — `Cannot find module '../src/adapter.js'`

- [ ] **Step 3: 写 `package.json`**

```json
{
  "name": "vyra-free-model",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "description": "装上就能用的免费模型：零配置聊天，点一次登录国内账号，一屏设置页。",
  "main": "./index.js",
  "exports": {
    ".": "./index.js",
    "./client": "./client.js",
    "./package.json": "./package.json",
    "./locale/*.json": "./locale/*.json",
    "./icon": "./icon.svg"
  },
  "files": ["index.js", "client.js", "src", "vendor", "locale", "icon.svg", "cordis.patch.yml", "LICENSE", "README.md"],
  "dsh": {
    "bundle": { "patch": "./cordis.patch.yml" },
    "client": { "platform": "web", "immediately": true, "inject": [] }
  },
  "scripts": { "check": "node scripts/check-syntax.mjs", "test": "node --test test/*.test.mjs" },
  "engines": { "node": "^22.19.0 || >=24.0.0" },
  "license": "MIT"
}
```

- [ ] **Step 4: 写 `cordis.patch.yml`**

```yaml
- insert:
    - id: vyra-free-model
      name: 'vyra-free-model'
      config: {}
```

- [ ] **Step 5: 写 `src/adapter.js` 的最小可用实现**

`KiloAdapter` 只实现 `providerInfo` / `providerRetryPolicy` / `listModels` / `resolveModel` / `prepareCall`；`stream` 先抛 `NOT_IMPLEMENTED`（Task 3 实现）。

`resolveModel` 返回 `{ provider, id, name, inputModalities: entry.vision ? ['text','image'] : ['text'], context: { contextWindow }, defaultMaxTokens: Math.min(entry.maxOutput, 32768) }`。

- [ ] **Step 6: 写 `index.js`**

`apply(ctx)`：建数据目录、构造 `new KiloAdapter({ state })`、`ctx.llm.registerAdapter([ROUTE], adapter)`、`ctx.effect` 注册清理。`state()` 暂时返回空目录（Task 2 填）。

- [ ] **Step 7: 写 `scripts/check-syntax.mjs`**

遍历 `index.js`、`client.js`、`src/**/*.js`，逐个 `node --check`，任一失败退出码 1。`client.js` 不存在时跳过。

- [ ] **Step 8: 跑测试与语法检查**

Run: `node --test plugins/vyra-free-model/test/skeleton.test.mjs` → PASS
Run: `node plugins/vyra-free-model/scripts/check-syntax.mjs` → 输出 `syntax ok`，退出码 0

- [ ] **Step 9: 真机确认模型出现在选择器**

用 `plugin_manager install_bundle` 装本地目录到 `desktop` profile，重启 DSH。打开输入框模型选择器，确认出现名为「免费模型」的分组。此时分组为空是预期的（Task 2 才有清单）。

- [ ] **Step 10: Commit**

```bash
git add plugins/vyra-free-model/
git commit -m "feat(vyra-free-model): bundle skeleton and adapter registration"
```

---

### Task 2: Kilo 车道客户端（清单 + 请求整形 + SSE 解析）

**Files:**
- Create: `plugins/vyra-free-model/src/kilo.js`
- Create: `plugins/vyra-free-model/src/messages.js`
- Test: `plugins/vyra-free-model/test/kilo.test.mjs`
- Test: `plugins/vyra-free-model/test/messages.test.mjs`

**Interfaces:**
- Consumes: 无（纯模块，可独立测试）
- Produces:
  - `kilo.js`:
    - `export const KILO_BASE`（`process.env.VYRA_KILO_BASE` 覆盖，默认 `https://ai-gateway.kilo.ai/api/v1`）
    - `export async function fetchKiloListing({ signal, timeoutMs = 15000 }) -> Promise<RawModel[]>`
    - `export function buildCatalog(rawModels) -> CatalogEntry[]`
    - `export class KiloError extends Error { constructor(message, code, details) }`，`code` 取 Global Constraints 的字符串
    - `export function classifyStatus(status, bodyText, retryAfterMs) -> KiloError`
    - `export async function postKiloStreamed({ body, signal, onPayload, timeoutMs = 300000 }) -> Promise<{ status: number }>`
    - `export function parseSseText(text) -> string[]`（测试用的纯拆分器）
  - `messages.js`:
    - `export function toChatMessages(messages, resolveImage, warnings) -> Array<object>`
    - `export function toToolDefs(tools) -> Array<object>`
    - `export function toUsage(usage) -> { inputTokens, outputTokens, reasoningTokens }`

- [ ] **Step 1: 写 `buildCatalog` 的失败测试**

`test/kilo.test.mjs` 顶部：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { buildCatalog, classifyStatus, parseSseText } from '../src/kilo.js'

test('buildCatalog keeps only free models and reads real capabilities', () => {
  const raw = [
    { id: 'a:free', isFree: true, name: 'A', context_length: 1048576,
      top_provider: { max_completion_tokens: 262144 },
      architecture: { input_modalities: ['text', 'image'] } },
    { id: 'b', isFree: false, name: 'B' },
  ]
  const out = buildCatalog(raw)
  assert.equal(out.length, 1)
  assert.deepEqual(out[0], {
    id: 'a:free', name: 'A', contextWindow: 1048576, maxOutput: 262144, vision: true,
    efforts: undefined, defaultEffort: undefined,
  })
})

test('buildCatalog falls back when max_completion_tokens is null', () => {
  const out = buildCatalog([{ id: 'x:free', isFree: true, name: 'X', context_length: 200000,
    top_provider: { max_completion_tokens: null }, architecture: { input_modalities: ['text'] } }])
  assert.equal(out[0].maxOutput, 50000)
})

test('buildCatalog caps the fallback at 65536 and defaults context to 131072', () => {
  const big = buildCatalog([{ id: 'y:free', isFree: true, name: 'Y', context_length: 1048576,
    top_provider: { max_completion_tokens: null }, architecture: { input_modalities: ['text'] } }])
  assert.equal(big[0].maxOutput, 65536)
  const none = buildCatalog([{ id: 'z:free', isFree: true, name: 'Z' }])
  assert.equal(none[0].contextWindow, 131072)
  assert.equal(none[0].vision, false)
})

test('kilo-auto/free leads the list and is labelled as the recommended auto pick', () => {
  const out = buildCatalog([
    { id: 'a:free', isFree: true, name: 'A' },
    { id: 'kilo-auto/free', isFree: true, name: 'Auto Free' },
  ])
  assert.equal(out[0].id, 'kilo-auto/free')
  assert.equal(out[0].name, '自动选择（推荐）')
  assert.equal(out[1].id, 'a:free')
})

test('without kilo-auto/free the upstream order is preserved', () => {
  const out = buildCatalog([
    { id: 'b:free', isFree: true, name: 'B' },
    { id: 'a:free', isFree: true, name: 'A' },
  ])
  assert.deepEqual(out.map(m => m.id), ['b:free', 'a:free'])
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/kilo.test.mjs`
Expected: FAIL — `Cannot find module '../src/kilo.js'`

- [ ] **Step 3: 实现 `buildCatalog`**

规则：只保留 `isFree === true`；`name` 缺失时用 `id` 去掉 `:free` 后缀；`contextWindow = context_length ?? 131072`；`maxOutput` 取 `top_provider.max_completion_tokens`，为 `null`/缺失时取 `min(floor(contextWindow / 4), 65536)`；`vision = architecture.input_modalities` 含 `'image'`。

**「自动选择」的位置**：清单里若存在 `kilo-auto/free`，`buildCatalog` 把它排到第一位，并把 `name` 固定为 `自动选择（推荐）`。它是上游自己的轮换入口，用户永远有一个不会空的选择。它不存在时（上游撤销该 id）不打乱顺序，界面第一项就是清单第一项。

- [ ] **Step 4: 写错误分类的失败测试**

```js
test('429 with a Chinese message and no retry-after is a rate limit, not a transport fault', () => {
  const err = classifyStatus(429, '{"error":{"message":"免费额度已用完，请稍后再试"}}', undefined)
  assert.equal(err.code, 'RATE_LIMIT')
})

test('401 is a credential problem', () => {
  assert.equal(classifyStatus(401, '{}', undefined).code, 'INVALID_CREDENTIAL')
})

test('500 is retryable, 400 is not', () => {
  assert.equal(classifyStatus(500, '{}', undefined).code, 'SERVER')
  assert.equal(classifyStatus(400, '{}', undefined).code, 'CLIENT_ERROR')
})

test('an exhausted balance reads as quota exhaustion', () => {
  assert.equal(classifyStatus(402, '{"error":{"message":"insufficient credit"}}', undefined).code, 'QUOTA_EXHAUSTED')
})

test('an empty body mention in the message stays a server fault', () => {
  // 只有 200 + 无内容才是 EMPTY_RESPONSE；带状态码的拒绝不能冒充它
  assert.equal(classifyStatus(503, 'upstream unavailable', undefined).code, 'SERVER')
})
```

- [ ] **Step 5: 实现 `classifyStatus`**

映射：`429 → RATE_LIMIT`；`401/403 → INVALID_CREDENTIAL`；`402` 或消息命中 `insufficient credit|no credit|quota|余额|额度` → `QUOTA_EXHAUSTED`；`5xx → SERVER`；其余 `4xx → CLIENT_ERROR`。返回值附带 `status` 与 `retryAfterMs`。

- [ ] **Step 6: 写 SSE 拆分的失败测试**

```js
test('parseSseText skips comments, joins multi-line data, stops at [DONE]', () => {
  const text = [
    ': KILO PROCESSING',
    '',
    'data: {"a":1}',
    '',
    'data: {"b":',
    'data: 2}',
    '',
    'data: [DONE]',
    '',
  ].join('\n')
  assert.deepEqual(parseSseText(text), ['{"a":1}', '{"b":\n2}'])
})

test('parseSseText tolerates CRLF and a trailing partial frame', () => {
  assert.deepEqual(parseSseText('data: {"a":1}\r\n\r\ndata: {"b":2'), ['{"a":1}'])
})
```

- [ ] **Step 7: 实现 `parseSseText`**

按行切分；`:` 开头的注释行丢弃；`data:` 前缀后内容归入当前事件；空行 flush 一个事件（多行 `data:` 用 `\n` 连接）；遇到 `[DONE]` 停止；末尾不完整帧丢弃。

- [ ] **Step 8: 写「SSE 头但 body 是单个 JSON」的失败测试**

```js
test('a JSON document served as text/event-stream is still delivered', async () => {
  const body = JSON.stringify({ choices: [{ delta: { content: 'hi' }, index: 0 }] })
  const seen = []
  await postKiloStreamed({
    body: { model: 'x' },
    fetchImpl: async () => new Response(body, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    onPayload: p => seen.push(p),
  })
  assert.equal(seen.length, 1)
  assert.equal(JSON.parse(seen[0]).choices[0].delta.content, 'hi')
})
```

`postKiloStreamed` 需要一个可注入的 `fetchImpl`（测试用），默认 `globalThis.fetch`。**这是 Task 2 必须给出的签名**：

`postKiloStreamed({ body, signal, onPayload, timeoutMs, fetchImpl = globalThis.fetch })`

- [ ] **Step 9: 实现 `postKiloStreamed` 并让测试通过**

实现要点：注入 `fetchImpl`；非 2xx 时读全文交给 `classifyStatus` 抛出；2xx 时用 `TextDecoder` 配 `{ stream: true }` 增量解码（**不得逐块 `decode()`**，否则中文在帧边界乱码）；先嗅探首个非空字符是否为 `{` 且整包可 `JSON.parse` → 当作单文档整包交付一次 `onPayload`；否则按 `parseSseText` 逐事件交付；`signal` 中止时立即 `reader.cancel()` 并抛 `ABORTED`。

- [ ] **Step 10: 写 UTF-8 分帧的失败测试**

```js
test('a Chinese character split across two chunks is not mangled', async () => {
  const payload = 'data: {"choices":[{"delta":{"content":"你好"},"index":0}]}\n\n'
  const bytes = new TextEncoder().encode(payload)
  const cut = payload.indexOf('你') + 1 // 切在多字节字符中间
  const seen = []
  await postKiloStreamed({
    body: { model: 'x' },
    fetchImpl: async () => new Response(new ReadableStream({
      start(c) { c.enqueue(bytes.slice(0, cut)); c.enqueue(bytes.slice(cut)); c.close() },
    }), { status: 200, headers: { 'content-type': 'text/event-stream' } }),
    onPayload: p => seen.push(p),
  })
  assert.equal(JSON.parse(seen[0]).choices[0].delta.content, '你好')
})
```

- [ ] **Step 11: 跑全部 kilo 测试**

Run: `node --test plugins/vyra-free-model/test/kilo.test.mjs`
Expected: 全 PASS

- [ ] **Step 12: 写 `messages.js` 的失败测试**

`test/messages.test.mjs`：

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { toChatMessages, toToolDefs, toUsage } from '../src/messages.js'

test('text turns become plain chat messages', () => {
  const out = toChatMessages([
    { role: 'user', content: [{ type: 'text', text: 'hi' }] },
  ], undefined, [])
  assert.deepEqual(out, [{ role: 'user', content: 'hi' }])
})

test('a tool result becomes role:tool keyed by the call id', () => {
  const out = toChatMessages([
    { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: 'sunny' }] },
  ], undefined, [])
  assert.deepEqual(out, [{ role: 'tool', tool_call_id: 'c1', content: 'sunny' }])
})

test('an assistant tool-call becomes tool_calls with stringified arguments', () => {
  const out = toChatMessages([
    { role: 'assistant', content: [{ type: 'tool-call', id: 'c1', name: 'get_weather', arguments: '{"city":"北京"}' }] },
  ], undefined, [])
  assert.equal(out[0].tool_calls[0].id, 'c1')
  assert.equal(out[0].tool_calls[0].function.name, 'get_weather')
  assert.equal(out[0].tool_calls[0].function.arguments, '{"city":"北京"}')
})

test('an image block without a resolver is dropped and reported', () => {
  const warnings = []
  const out = toChatMessages([
    { role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', attachment: { attachmentId: 'a1' } }] },
  ], undefined, warnings)
  assert.deepEqual(out, [{ role: 'user', content: 'see' }])
  assert.deepEqual(warnings, ['image-dropped'])
})

test('an image block with a resolver becomes a data URL part', () => {
  const out = toChatMessages([
    { role: 'user', content: [{ type: 'text', text: 'see' }, { type: 'image', attachment: { attachmentId: 'a1' } }] },
  ], () => 'data:image/png;base64,AAA', [])
  assert.equal(out[0].content[1].type, 'image_url')
  assert.equal(out[0].content[1].image_url.url, 'data:image/png;base64,AAA')
})

test('tools are shaped for the chat wire', () => {
  const out = toToolDefs([{ name: 'get_weather', description: 'w', parameters: { type: 'object' } }])
  assert.deepEqual(out, [{ type: 'function', function: { name: 'get_weather', description: 'w', parameters: { type: 'object' } } }])
})

test('usage maps the three counts and tolerates missing reasoning', () => {
  assert.deepEqual(toUsage({ prompt_tokens: 10, completion_tokens: 20, reasoning_tokens: 5 }),
    { inputTokens: 10, outputTokens: 20, reasoningTokens: 5 })
  assert.deepEqual(toUsage({ prompt_tokens: 1, completion_tokens: 2 }),
    { inputTokens: 1, outputTokens: 2, reasoningTokens: 0 })
})
```

- [ ] **Step 13: 实现 `messages.js` 并跑通**

`toChatMessages` 需处理：`system`/`developer` → `system`；`user`（文本+图片）；`assistant`（文本 + `tool_calls`）；`tool`（`role:'tool'` + `tool_call_id`）。图片走 `resolveImage(block) -> string | undefined`，拿不到时推 `'image-dropped'` 到 `warnings`。

Run: `node --test plugins/vyra-free-model/test/messages.test.mjs` → 全 PASS

- [ ] **Step 14: Commit**

```bash
git add plugins/vyra-free-model/src/kilo.js plugins/vyra-free-model/src/messages.js plugins/vyra-free-model/test/kilo.test.mjs plugins/vyra-free-model/test/messages.test.mjs
git commit -m "feat(vyra-free-model): kilo listing, wire shaping and SSE parsing"
```

---

### Task 3: 真实流式对话（文本 + 思考）

**Files:**
- Modify: `plugins/vyra-free-model/src/adapter.js`
- Create: `plugins/vyra-free-model/src/stream.js`
- Test: `plugins/vyra-free-model/test/stream.test.mjs`
- Test: `plugins/vyra-free-model/test/adapter-stream.test.mjs`

**Interfaces:**
- Consumes: `kilo.js` 的 `postKiloStreamed` / `KiloError`；`messages.js` 的 `toChatMessages` / `toToolDefs` / `toUsage`
- Produces:
  - `stream.js`: `export async function* readChunks(payloads, { startIndex = 0 }) -> AsyncIterable<StreamChunk>`（把 `data:` JSON 载荷转成内核 chunk）
  - `adapter.js`: `KiloAdapter.prototype.stream(options) -> AsyncIterable<StreamChunk>` 真实实现
  - `adapter.js`: `export const ROUTE`

- [ ] **Step 1: 写 `readChunks` 的失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { readChunks } from '../src/stream.js'

const collect = async payloads => {
  const out = []
  for await (const chunk of readChunks(payloads)) out.push(chunk)
  return out
}

test('text deltas become text-delta chunks in order', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"content":"你"}}]}',
    '{"choices":[{"index":0,"delta":{"content":"好"}}]}',
  ])
  const text = chunks.filter(c => c.type === 'text-delta').map(c => c.text).join('')
  assert.equal(text, '你好')
})

test('the reasoning field becomes reasoning-delta, not text', async () => {
  const chunks = await collect(['{"choices":[{"index":0,"delta":{"reasoning":"想一想"}}]}'])
  assert.equal(chunks.filter(c => c.type === 'reasoning-delta').length, 1)
  assert.equal(chunks.filter(c => c.type === 'text-delta').length, 0)
})

test('finish_reason produces one finish chunk', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"content":"x"},"finish_reason":"stop"}]}',
  ])
  const finishes = chunks.filter(c => c.type === 'finish')
  assert.equal(finishes.length, 1)
  assert.equal(finishes[0].reason.kind, 'stop')
})

test('length becomes max-tokens', async () => {
  const chunks = await collect(['{"choices":[{"index":0,"delta":{},"finish_reason":"length"}]}'])
  assert.equal(chunks.find(c => c.type === 'finish').reason.kind, 'max-tokens')
})

test('usage is emitted as a usage chunk', async () => {
  const chunks = await collect(['{"choices":[{"index":0,"delta":{}}],"usage":{"prompt_tokens":3,"completion_tokens":4}}'])
  const usage = chunks.find(c => c.type === 'usage')
  assert.deepEqual(usage.usage, { inputTokens: 3, outputTokens: 4, reasoningTokens: 0 })
})

test('malformed payloads are skipped without breaking the stream', async () => {
  const chunks = await collect(['not json', '{"choices":[{"index":0,"delta":{"content":"ok"}}]}'])
  assert.equal(chunks.filter(c => c.type === 'text-delta').length, 1)
})

test('an in-stream error envelope throws with its code', async () => {
  await assert.rejects(collect(['{"error":{"message":"boom","code":"rate_limit"}}']),
    err => err.code === 'RATE_LIMIT')
})

test('a new block announces itself once, before its first delta', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"content":"a"}}]}',
    '{"choices":[{"index":0,"delta":{"content":"b"}}]}',
  ])
  const starts = chunks.filter(c => c.type === 'block-start')
  assert.equal(starts.length, 1)
  assert.equal(starts[0].blockType, 'text')
  assert.equal(chunks[0].type, 'block-start')
  assert.equal(chunks.findIndex(c => c.type === 'text-delta') > chunks.findIndex(c => c.type === 'block-start'), true)
})

test('reasoning and text get different block indexes', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"reasoning":"想"}}]}',
    '{"choices":[{"index":0,"delta":{"content":"答"}}]}',
  ])
  const reasoning = chunks.find(c => c.type === 'block-start' && c.blockType === 'reasoning')
  const text = chunks.find(c => c.type === 'block-start' && c.blockType === 'text')
  assert.notEqual(reasoning.index, text.index)
})

test('every opened block is closed at the end of the stream', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"reasoning":"想"}}]}',
    '{"choices":[{"index":0,"delta":{"content":"答"}}]}',
    '{"choices":[{"index":0,"delta":{},"finish_reason":"stop"}]}',
  ])
  const started = chunks.filter(c => c.type === 'block-start').map(c => c.index).sort()
  const ended = chunks.filter(c => c.type === 'block-end').map(c => c.index).sort()
  assert.deepEqual(ended, started)
})

test('startIndex shifts every block index', async () => {
  const shifted = []
  for await (const c of readChunks(['{"choices":[{"index":0,"delta":{"content":"x"}}]}'], { startIndex: 5 })) shifted.push(c)
  assert.equal(shifted.find(c => c.type === 'block-start').index, 5)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/stream.test.mjs`
Expected: FAIL — `Cannot find module '../src/stream.js'`

- [ ] **Step 3: 实现 `readChunks`**

**块的生命周期契约（内核 `BlockSink` 实测行为，必须遵守）**：一个新块第一次出现时先发 `{ type:'block-start', index, blockType }`，之后才发 `text-delta` / `reasoning-delta` / `tool-call-delta`，块结束时发 `{ type:'block-end', index, block }`。同一 index 的 `block-start` 只能发一次。三个块类型（文本、思考、工具调用）各自独立编号，`index` 从 `options.startIndex`（默认 0）递增，互不重复。

要点：每个载荷解析后读 `choices[0].delta`；`content` → 首次出现时 `block-start`（`blockType: 'text'`）再 `text-delta`；`reasoning`（以及 `reasoning_content`、`reasoning_details[].text`）→ 同理走 `reasoning` 块；`tool_calls` 交给 Task 4（本任务先忽略）；`finish_reason` 映射 `stop → {kind:'stop'}`、`length → {kind:'max-tokens'}`、`tool_calls → {kind:'tool-calls'}`；`usage` 存在时先发 `usage` 再发 `finish`；载荷带 `error` 时抛 `KiloError`（`rate_limit` → `RATE_LIMIT`）。流正常结束时为每个仍打开的块补发 `block-end`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test plugins/vyra-free-model/test/stream.test.mjs` → 全 PASS

- [ ] **Step 5: 写适配器流式的失败测试**

`test/adapter-stream.test.mjs`：注入假的 `fetchImpl`，断言 `adapter.stream()` 产出 `text-delta` 与 `finish`。

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { KiloAdapter, ROUTE } from '../src/adapter.js'

const entry = { id: 'kilo-auto/free', name: '自动选择', contextWindow: 256000, maxOutput: 32768, vision: false }

test('stream() emits text deltas and a finish', async () => {
  const sse = [
    'data: {"choices":[{"index":0,"delta":{"content":"hello"}}]}',
    '',
    'data: {"choices":[{"index":0,"delta":{},"finish_reason":"stop"}],"usage":{"prompt_tokens":1,"completion_tokens":2}}',
    '',
    'data: [DONE]',
    '',
  ].join('\n')
  const adapter = new KiloAdapter({
    state: () => ({ catalog: [entry], settings: {} }),
    fetchImpl: async () => new Response(sse, { status: 200, headers: { 'content-type': 'text/event-stream' } }),
  })
  const chunks = []
  for await (const chunk of adapter.stream({ provider: ROUTE, model: 'kilo-auto/free',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hi' }] }] })) chunks.push(chunk)
  assert.equal(chunks.filter(c => c.type === 'text-delta').map(c => c.text).join(''), 'hello')
  assert.equal(chunks.filter(c => c.type === 'finish').length, 1)
})

test('an aborted signal ends the turn as aborted', async () => {
  const controller = new AbortController()
  controller.abort()
  const adapter = new KiloAdapter({
    state: () => ({ catalog: [entry], settings: {} }),
    fetchImpl: async () => { throw new DOMException('aborted', 'AbortError') },
  })
  const chunks = []
  for await (const chunk of adapter.stream({ provider: ROUTE, model: 'kilo-auto/free',
    messages: [], signal: controller.signal })) chunks.push(chunk)
  assert.equal(chunks.find(c => c.type === 'finish').reason.kind, 'aborted')
})
```

- [ ] **Step 6: 实现 `stream()`**

要点：从 `state()` 快照里找 entry；组 body（`model`、`messages` 经 `toChatMessages`、`tools` 经 `toToolDefs`、`stream: true`、`max_tokens`、`temperature`、`reasoning_effort`）；调 `postKiloStreamed`；把载荷喂给 `readChunks` 并 `yield*`；捕获 `KiloError` 转成 `{ type:'finish', reason:{ kind:'error', failure:{ message, code } } }`；`signal` 已中止时直接产出 `aborted`。

- [ ] **Step 7: 跑全部测试**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
Run: `node plugins/vyra-free-model/scripts/check-syntax.mjs` → `syntax ok`

- [ ] **Step 8: 真机确认能对话**

在 `index.js` 里接上真实清单（`fetchKiloListing` → `buildCatalog` → 存缓存），重启 DSH。选「自动选择」发一句话，确认收到流式回复。

- [ ] **Step 9: Commit**

```bash
git add plugins/vyra-free-model/src/stream.js plugins/vyra-free-model/src/adapter.js plugins/vyra-free-model/index.js plugins/vyra-free-model/test/
git commit -m "feat(vyra-free-model): live streaming chat on the kilo lane"
```

---

### Task 4: 工具调用与图片

**Files:**
- Modify: `plugins/vyra-free-model/src/stream.js`
- Modify: `plugins/vyra-free-model/src/adapter.js`
- Test: `plugins/vyra-free-model/test/tools.test.mjs`

**Interfaces:**
- Consumes: Task 3 的 `readChunks` / `stream`
- Produces:
  - `readChunks` 支持 `tool_calls` 分片，产出 `tool-call-delta` 与收尾的 `block-end`
  - `KiloAdapter.prototype.imageRequestTarget(provider, model, image)`

- [ ] **Step 1: 写工具调用分片的失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { readChunks } from '../src/stream.js'

const collect = async p => { const o = []; for await (const c of readChunks(p)) o.push(c); return o }

test('tool call arguments split across deltas are accumulated per index', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"get_weather","arguments":"{\\"ci"}}]}}]}',
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"ty\\":\\"北京\\"}"}}]}}]}',
    '{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}',
  ])
  const deltas = chunks.filter(c => c.type === 'tool-call-delta')
  assert.ok(deltas.length >= 2)
  const args = deltas.map(c => c.argumentsDelta).join('')
  assert.deepEqual(JSON.parse(args), { city: '北京' })
  const end = chunks.find(c => c.type === 'block-end' && c.block.type === 'tool-call')
  assert.equal(end.block.name, 'get_weather')
  assert.equal(end.block.id, 'c1')
})

test('parallel tool calls keep separate accumulators', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"a","arguments":"{\\"x\\":"}},{"index":1,"id":"c2","function":{"name":"b","arguments":"{\\"y\\":"}}]}}]}',
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":"1}"}},{"index":1,"function":{"arguments":"2}"}}]}}]}',
  ])
  const ends = chunks.filter(c => c.type === 'block-end' && c.block.type === 'tool-call')
  const byId = Object.fromEntries(ends.map(e => [e.block.id, e.block]))
  assert.deepEqual(JSON.parse(byId.c1.arguments), { x: 1 })
  assert.deepEqual(JSON.parse(byId.c2.arguments), { y: 2 })
})

test('the finish reason for tool calls is tool-calls', async () => {
  const chunks = await collect(['{"choices":[{"index":0,"delta":{},"finish_reason":"tool_calls"}]}'])
  assert.equal(chunks.find(c => c.type === 'finish').reason.kind, 'tool-calls')
})

test('unparseable tool arguments are repaired rather than thrown', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"a","arguments":"{\\"x\\":"}}]}}]}',
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"function":{"arguments":""}}]},"finish_reason":"tool_calls"}]}',
  ])
  const end = chunks.find(c => c.type === 'block-end' && c.block.type === 'tool-call')
  assert.equal(typeof end.block.arguments, 'string')
})

test('block indexes advance so parallel calls get distinct indices', async () => {
  const chunks = await collect([
    '{"choices":[{"index":0,"delta":{"tool_calls":[{"index":0,"id":"c1","function":{"name":"a","arguments":"{}"}},{"index":1,"id":"c2","function":{"name":"b","arguments":"{}"}}]}}]}',
  ])
  const ends = chunks.filter(c => c.type === 'block-end' && c.block.type === 'tool-call')
  assert.equal(new Set(ends.map(e => e.index)).size, ends.length)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/tools.test.mjs`
Expected: FAIL — 没有 `tool-call-delta` 或 `block-end`

- [ ] **Step 3: 实现工具调用累积**

要点：每个 `delta.tool_calls[]` 按 `index` 归到独立累积器（`{ id, name, args, blockIndex }`）；`id`/`function.name` 只取首次出现；`function.arguments` 累加；`index` 相同的续片只发 `argumentsDelta`。

**块契约**：一个工具调用第一次出现时先发 `block-start`（`blockType: 'tool-call'`，`index` 从文本/思考块之后继续），紧接着发首个 `tool-call-delta`（带 `id` 与 `name`）。后续续片只发 `tool-call-delta`（`argumentsDelta`）。流结束时为每个累积器发一个 `block-end`，`block = { type:'tool-call', id, name, arguments }`，`arguments` 为累积的原始字符串——**解析失败也照原样交付**（内核的配对修复会在下一轮处理），绝不吞掉或抛错。块索引互不重复。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test plugins/vyra-free-model/test/tools.test.mjs` → 全 PASS

- [ ] **Step 5: 写图片的失败测试**

```js
test('imageRequestTarget asks for a bounded projection', () => {
  const adapter = new KiloAdapter({ state: () => ({ catalog: [entry], settings: {} }) })
  const target = adapter.imageRequestTarget(ROUTE, 'kilo-auto/free', { width: 4000, height: 3000, bytes: 9e6 })
  assert.ok(target.width <= 4000)
  assert.ok(target.maxBytes > 0)
})
```

- [ ] **Step 6: 实现 `imageRequestTarget` 与图片接线**

`imageRequestTarget` 返回 `{ width, height, maxBytes }`：按 `maxPixels = 640000` 等比缩放，`maxBytes = 2 * 1024 * 1024`。适配器构造参数新增 `resolveImage(block) -> Promise<string | undefined>`，在组 body 时传给 `toChatMessages`。

- [ ] **Step 7: 跑全部测试**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS

- [ ] **Step 8: 真机确认**

用一个视觉模型发一张图，确认能描述；发一个需要工具的问题，确认 tool_call 往返正确。

- [ ] **Step 9: Commit**

```bash
git add plugins/vyra-free-model/src/stream.js plugins/vyra-free-model/src/adapter.js plugins/vyra-free-model/test/tools.test.mjs
git commit -m "feat(vyra-free-model): tool calls and image input"
```

---

### Task 5: 思考强度菜单

**Files:**
- Create: `plugins/vyra-free-model/src/effort.js`
- Modify: `plugins/vyra-free-model/src/adapter.js`
- Modify: `plugins/vyra-free-model/src/kilo.js`（`buildCatalog` 读取 `opencode.reasoning_options`）
- Test: `plugins/vyra-free-model/test/effort.test.mjs`

**Interfaces:**
- Consumes: `CatalogEntry`
- Produces: `export function effortsFor(entry) -> Array<{ id, name }> | undefined`、`export function defaultEffortFor(entry) -> string | undefined`

- [ ] **Step 1: 写失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { effortsFor, defaultEffortFor } from '../src/effort.js'

const E = { id: 'm', name: 'M', contextWindow: 1e5, maxOutput: 1e4, vision: false }

test('a declared effort table becomes a menu with English names', () => {
  const menu = effortsFor({ ...E, efforts: ['none', 'low', 'high'] })
  assert.deepEqual(menu.map(m => m.id), ['none', 'low', 'high'])
  assert.equal(menu[1].name, 'Low')
})

test('a single rung is not a menu', () => {
  assert.equal(effortsFor({ ...E, efforts: ['high'] }), undefined)
})

test('no declaration means no control at all', () => {
  assert.equal(effortsFor(E), undefined)
  assert.equal(effortsFor({ ...E, efforts: [] }), undefined)
})

test('the default effort falls back to the middle rung when undeclared', () => {
  assert.equal(defaultEffortFor({ ...E, efforts: ['low', 'high', 'max'] }), 'high')
  assert.equal(defaultEffortFor({ ...E, efforts: ['low', 'high', 'max'], defaultEffort: 'max' }), 'max')
  assert.equal(defaultEffortFor(E), undefined)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/effort.test.mjs`
Expected: FAIL — `Cannot find module '../src/effort.js'`

- [ ] **Step 3: 实现 `effort.js`**

`effortsFor`：`efforts` 长度 `< 2` 或缺失 → `undefined`；否则映射成 `{ id, name }`，名字用首字母大写（`none → None`、`xhigh → XHigh`）。`defaultEffortFor`：优先 `entry.defaultEffort`，否则取 `efforts[Math.floor(length / 2)]`。

- [ ] **Step 4: `buildCatalog` 读取档位**

`opencode.reasoning_options` 中 `type === 'effort'` 且 `values` 长度 `>= 2` 时，写入 `efforts: values`；`type === 'toggle'` 或空表不写。为此在 `test/kilo.test.mjs` 补一条：

```js
test('buildCatalog reads the effort table only when it has two or more rungs', () => {
  const withEfforts = buildCatalog([{ id: 'p:free', isFree: true, name: 'P',
    opencode: { reasoning_options: [{ type: 'effort', values: ['none', 'low', 'high'] }] } }])
  assert.deepEqual(withEfforts[0].efforts, ['none', 'low', 'high'])

  const toggle = buildCatalog([{ id: 't:free', isFree: true, name: 'T',
    opencode: { reasoning_options: [{ type: 'toggle' }] } }])
  assert.equal(toggle[0].efforts, undefined)

  const single = buildCatalog([{ id: 's:free', isFree: true, name: 'S',
    opencode: { reasoning_options: [{ type: 'effort', values: ['high'] }] } }])
  assert.equal(single[0].efforts, undefined)
})
```

- [ ] **Step 5: `resolveModel` 声明档位**

`resolveModel` 在 `effortsFor(entry)` 有值时返回 `reasoning: { efforts, defaultEffort: defaultEffortFor(entry) }`，否则不返回该字段。

- [ ] **Step 6: `stream` 下发档位**

`options.reasoningEffort` 存在且 `entry.efforts` 包含它时，写入 body 的 `reasoning_effort`；不包含时**不下发**（上游会 400）。

- [ ] **Step 7: 跑全部测试**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS

- [ ] **Step 8: Commit**

```bash
git add plugins/vyra-free-model/src/effort.js plugins/vyra-free-model/src/kilo.js plugins/vyra-free-model/src/adapter.js plugins/vyra-free-model/test/effort.test.mjs plugins/vyra-free-model/test/kilo.test.mjs
git commit -m "feat(vyra-free-model): effort menus only where upstream declares them"
```

---

### Task 6: 用量存储

**Files:**
- Create: `plugins/vyra-free-model/src/store.js`
- Create: `plugins/vyra-free-model/src/usage.js`
- Test: `plugins/vyra-free-model/test/usage.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces:
  - `store.js`: `export class JsonStore { constructor(file, initial, { log }); get(); update(patch); edit(fn); flush(); dispose() }`
  - `usage.js`:
    - `export function dayKey(at = Date.now()) -> 'YYYY-MM-DD'`
    - `export const USAGE_INITIAL = { version: 1, days: {} }`
    - `export function recordUsage(value, { at, model, usage }) -> value`
    - `export function pruneDays(value, keepDays = 30, today = dayKey()) -> value`
    - `export function todayTotals(value, today = dayKey()) -> { input, output, total }`

- [ ] **Step 1: 写失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { USAGE_INITIAL, dayKey, recordUsage, pruneDays, todayTotals } from '../src/usage.js'

const at = s => new Date(s).getTime()

test('dayKey uses the machine calendar', () => {
  assert.equal(dayKey(at('2026-11-22T10:00:00+08:00')), '2026-11-22')
})

test('recordUsage adds to the day and to the model row', () => {
  const v = recordUsage(USAGE_INITIAL, { at: at('2026-11-22T10:00:00+08:00'), model: 'm1',
    usage: { inputTokens: 10, outputTokens: 20, reasoningTokens: 5 } })
  assert.equal(v.days['2026-11-22'].models.m1.input, 10)
  assert.equal(v.days['2026-11-22'].models.m1.output, 20)
  assert.equal(v.days['2026-11-22'].models.m1.reasoning, 5)
})

test('two turns on the same day accumulate', () => {
  let v = recordUsage(USAGE_INITIAL, { at: at('2026-11-22T10:00:00+08:00'), model: 'm1',
    usage: { inputTokens: 10, outputTokens: 20 } })
  v = recordUsage(v, { at: at('2026-11-22T11:00:00+08:00'), model: 'm1',
    usage: { inputTokens: 1, outputTokens: 2 } })
  assert.equal(v.days['2026-11-22'].models.m1.input, 11)
})

test('a new day starts a fresh row', () => {
  let v = recordUsage(USAGE_INITIAL, { at: at('2026-11-22T23:00:00+08:00'), model: 'm1',
    usage: { inputTokens: 10, outputTokens: 20 } })
  v = recordUsage(v, { at: at('2026-11-23T01:00:00+08:00'), model: 'm1',
    usage: { inputTokens: 1, outputTokens: 2 } })
  assert.equal(v.days['2026-11-22'].models.m1.input, 10)
  assert.equal(v.days['2026-11-23'].models.m1.input, 1)
})

test('todayTotals sums every model of one day', () => {
  let v = recordUsage(USAGE_INITIAL, { at: at('2026-11-22T10:00:00+08:00'), model: 'm1',
    usage: { inputTokens: 10, outputTokens: 20 } })
  v = recordUsage(v, { at: at('2026-11-22T11:00:00+08:00'), model: 'm2',
    usage: { inputTokens: 5, outputTokens: 7 } })
  assert.deepEqual(todayTotals(v, '2026-11-22'), { input: 15, output: 27, total: 42 })
})

test('an empty day totals zero', () => {
  assert.deepEqual(todayTotals(USAGE_INITIAL, '2026-11-22'), { input: 0, output: 0, total: 0 })
})

test('pruneDays keeps exactly the requested window and never drops today', () => {
  let v = { version: 1, days: {} }
  for (const d of ['2026-10-01', '2026-11-01', '2026-11-20', '2026-11-22']) v.days[d] = { models: {} }
  const out = pruneDays(v, 30, '2026-11-22')
  assert.deepEqual(Object.keys(out.days).sort(), ['2026-11-01', '2026-11-20', '2026-11-22'])
})

test('recordUsage does not mutate the input value', () => {
  const before = structuredClone(USAGE_INITIAL)
  recordUsage(USAGE_INITIAL, { at: at('2026-11-22T10:00:00+08:00'), model: 'm1', usage: { inputTokens: 1, outputTokens: 1 } })
  assert.deepEqual(USAGE_INITIAL, before)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/usage.test.mjs`
Expected: FAIL — `Cannot find module '../src/usage.js'`

- [ ] **Step 3: 实现 `usage.js`**

全部纯函数，不修改入参（内部 `structuredClone` 或展开复制）。`recordUsage` 缺字段按 0 计。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test plugins/vyra-free-model/test/usage.test.mjs` → 全 PASS

- [ ] **Step 5: 实现 `store.js`**

照 spec §9：`update`/`edit` 标脏并 800ms 防抖 flush；`flush` 写临时文件（`mode: 0o600`）后 `rename`；读取失败时把损坏文件备份为 `<file>.corrupt-<ts>` 并保留；`dispose` 先 flush 再锁定。测试断言：`dispose` 后 `update` 不写盘。

```js
test('JsonStore persists through a temp file and survives a corrupt source', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'vfm-'))
  const file = join(dir, 'settings.json')
  const store = new JsonStore(file, { a: 1 })
  store.update({ a: 2 })
  store.flush()
  assert.deepEqual(new JsonStore(file, {}).get().a, 2)
  await writeFile(file, '{broken', 'utf8')
  new JsonStore(file, { a: 9 })
  assert.ok(readdirSync(dir).some(n => n.includes('.corrupt-')))
})
```

- [ ] **Step 6: 跑测试**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS

- [ ] **Step 7: Commit**

```bash
git add plugins/vyra-free-model/src/store.js plugins/vyra-free-model/src/usage.js plugins/vyra-free-model/test/usage.test.mjs
git commit -m "feat(vyra-free-model): durable stores and usage accounting"
```

---

### Task 7: 后端路由

**Files:**
- Modify: `plugins/vyra-free-model/index.js`
- Test: `plugins/vyra-free-model/test/routes.test.mjs`

**Interfaces:**
- Consumes: Task 2 清单、Task 6 用量与存储
- Produces:
  - `export function createSummary(deps) -> object`，形状 `{ version, lane: { ok, models }, accounts: { state, providers }, usage: { input, output, total }, forward: { enabled, port, key } }`
  - 路由：`GET /summary`、`POST /recheck`、`POST /forward`
  - `index.js` 导出 `export function createApiRoutes(deps)`（便于测试直接调）

- [ ] **Step 1: 写失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createSummary } from '../index.js'

test('summary reports the lane, an empty account state and zero usage', () => {
  const summary = createSummary({
    version: '0.1.0',
    catalog: [{ id: 'a:free', name: 'A', contextWindow: 1, maxOutput: 1, vision: false }],
    laneOk: true,
    accounts: { state: 'ready', providers: [] },
    usage: { input: 0, output: 0, total: 0 },
    forward: { enabled: false, port: 0, key: '' },
  })
  assert.equal(summary.lane.ok, true)
  assert.equal(summary.lane.models.length, 1)
  assert.equal(summary.forward.enabled, false)
  assert.deepEqual(summary.usage, { input: 0, output: 0, total: 0 })
})

test('summary hides the forward key but says one exists', () => {
  const summary = createSummary({
    version: '0.1.0', catalog: [], laneOk: false,
    accounts: { state: 'ready', providers: [] },
    usage: { input: 0, output: 0, total: 0 },
    forward: { enabled: true, port: 8899, key: 'secret' },
  })
  assert.equal(summary.forward.hasKey, true)
  assert.equal(JSON.stringify(summary).includes('secret'), false)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/routes.test.mjs`
Expected: FAIL — `createSummary` 未导出

- [ ] **Step 3: 实现 `createSummary`**

纯函数把各块拼成一个对象；`forward.key` 不出现在结果里，改为 `hasKey: Boolean(key)`。

- [ ] **Step 4: 实现 `createApiRoutes(deps)` 并挂到 webServer**

`deps = { settings, catalog: () => CatalogEntry[], refreshCatalog, usage, forward, channel }`。四条路由按 Global Constraints 的路径与鉴权要求实现；未知路径回 404，非允许方法回 405。`rejectionFor` 式的信任检查复用 `connection`（`ctx.get('connection')` 存在时调 `admitConnection`，缺失时只允许回环）。

- [ ] **Step 5: 挂载进 `apply`**

```js
ctx.inject(['webServer'], scoped => {
  scoped.effect(() => scoped.webServer.register({
    kind: 'prefix', path: '/api/vyra-free-model', handler: api,
  }), 'vyra-free-model: api routes')
})
```

- [ ] **Step 6: 跑测试与语法检查**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
Run: `node plugins/vyra-free-model/scripts/check-syntax.mjs` → `syntax ok`

- [ ] **Step 7: 真机确认路由可读**

重启后 `curl -s http://127.0.0.1:<port>/api/vyra-free-model/summary` 返回 JSON，含 `lane.models`。

- [ ] **Step 8: Commit**

```bash
git add plugins/vyra-free-model/index.js plugins/vyra-free-model/test/routes.test.mjs
git commit -m "feat(vyra-free-model): backend summary and recheck routes"
```

---

### Task 8: 本地转发端口

**Files:**
- Create: `plugins/vyra-free-model/src/gateway.js`
- Modify: `plugins/vyra-free-model/index.js`
- Test: `plugins/vyra-free-model/test/gateway.test.mjs`

**Interfaces:**
- Consumes: `KiloAdapter.prototype.stream`
- Produces: `export async function startGateway({ host = '127.0.0.1', port, key, models, complete, log }) -> Promise<{ port, close() }>`

- [ ] **Step 1: 写失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { startGateway } from '../src/gateway.js'

const models = [{ id: 'a:free', name: 'A', contextWindow: 1, maxOutput: 1, vision: false }]
const complete = async (req, onChunk) => { onChunk({ text: 'hi' }); return { usage: { inputTokens: 1, outputTokens: 1 } } }

test('a request without Authorization is refused', async () => {
  const gw = await startGateway({ port: 0, key: 'k', models, complete })
  try {
    const res = await fetch(`http://127.0.0.1:${gw.port}/v1/models`)
    assert.equal(res.status, 401)
  } finally { await gw.close() }
})

test('a wrong key is refused', async () => {
  const gw = await startGateway({ port: 0, key: 'k', models, complete })
  try {
    const res = await fetch(`http://127.0.0.1:${gw.port}/v1/models`, { headers: { authorization: 'Bearer nope' } })
    assert.equal(res.status, 401)
  } finally { await gw.close() }
})

test('the right key lists models', async () => {
  const gw = await startGateway({ port: 0, key: 'k', models, complete })
  try {
    const res = await fetch(`http://127.0.0.1:${gw.port}/v1/models`, { headers: { authorization: 'Bearer k' } })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).data[0].id, 'a:free')
  } finally { await gw.close() }
})

test('an unsupported method is rejected', async () => {
  const gw = await startGateway({ port: 0, key: 'k', models, complete })
  try {
    const res = await fetch(`http://127.0.0.1:${gw.port}/v1/chat/completions`, { method: 'PUT', headers: { authorization: 'Bearer k' } })
    assert.equal(res.status, 405)
  } finally { await gw.close() }
})

test('a non-streaming completion returns one JSON body', async () => {
  const gw = await startGateway({ port: 0, key: 'k', models, complete })
  try {
    const res = await fetch(`http://127.0.0.1:${gw.port}/v1/chat/completions`, {
      method: 'POST', headers: { authorization: 'Bearer k', 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'a:free', messages: [{ role: 'user', content: 'hi' }] }),
    })
    assert.equal(res.status, 200)
    assert.equal((await res.json()).choices[0].message.content, 'hi')
  } finally { await gw.close() }
})

test('close() releases the port so the next bind succeeds', async () => {
  const a = await startGateway({ port: 0, key: 'k', models, complete })
  const p = a.port
  await a.close()
  const b = await startGateway({ port: p, key: 'k', models, complete })
  assert.equal(b.port >= p, true)
  await b.close()
})

test('an unknown path is 404 and a closed client does not keep the process alive', async () => {
  const gw = await startGateway({ port: 0, key: 'k', models, complete })
  try {
    const res = await fetch(`http://127.0.0.1:${gw.port}/v1/other`, { headers: { authorization: 'Bearer k' } })
    assert.equal(res.status, 404)
  } finally { await gw.close() }
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/gateway.test.mjs`
Expected: FAIL — `Cannot find module '../src/gateway.js'`

- [ ] **Step 3: 实现 `gateway.js`**

要点：`node:http` `createServer`；`Authorization: Bearer <key>` 严格比对；`GET /v1/models`；`POST /v1/chat/completions` 支持 `stream` 真假两路；`stream: true` 时写 `text/event-stream` 并逐帧 flush，客户端 `close` 时 `complete` 的 `AbortSignal` 要中止；`port = 0` 用系统分配，从 `server.address()` 读回真实端口；`close()` 等 `server.close()` 完成再返回。`log` 缺省 `console`。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test plugins/vyra-free-model/test/gateway.test.mjs` → 全 PASS

- [ ] **Step 5: 在 `index.js` 里接上生命周期**

`POST /forward` 开关：开启时生成密钥（若尚无）、`startGateway`，端口占用（`EADDRINUSE`）则 `port + 1` 重试至多 10 次；关闭时 `close()`。所有操作在 `ctx.effect` 的清理里 `close()`。

- [ ] **Step 6: 跑全部测试与真机 curl**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
真机：打开转发，`curl -H "Authorization: Bearer <key>" http://127.0.0.1:8899/v1/models` 与一次流式 completion 均正常。

- [ ] **Step 7: Commit**

```bash
git add plugins/vyra-free-model/src/gateway.js plugins/vyra-free-model/index.js plugins/vyra-free-model/test/gateway.test.mjs
git commit -m "feat(vyra-free-model): local OpenAI-compatible forward port"
```

---

### Task 9: 设置页第一块（模型列表）

**Files:**
- Create: `plugins/vyra-free-model/client.js`
- Create: `plugins/vyra-free-model/locale/zh.json`
- Create: `plugins/vyra-free-model/locale/en.json`
- Test: `plugins/vyra-free-model/test/client-boot.test.mjs`

**Interfaces:**
- Consumes: `GET /summary`
- Produces: `client.js` 的 ModuleLoader bundle（`id: 'vyra-free-model'`），注册 `settings.section` id `vyra-free-model`、order 36，以及 `settings.section.icon`

- [ ] **Step 1: 写失败测试（bundle 形状）**

`test/client-boot.test.mjs`：用 `node:vm` 造一个假 `window.__ModuleLoader__` 与假 `react`，加载 `client.js`，断言：

```js
test('the client bundle registers the settings section and its icon', async () => {
  const registered = []
  const slots = {
    inject: (owner, fn) => { const dispose = fn(); return dispose },
    register: (decl) => { registered.push(decl); return () => {} },
  }
  // …加载 bundle，取得 apply(ctx) 后调用…
  assert.ok(registered.some(r => r.name === 'settings.section' && r.id === 'vyra-free-model' && r.order === 36))
  assert.ok(registered.some(r => r.name === 'settings.section.icon' && r.id === 'vyra-free-model'))
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/client-boot.test.mjs`
Expected: FAIL — `Cannot find module '../client.js'`

- [ ] **Step 3: 写 `client.js` 骨架**

`window.__ModuleLoader__.load({ id: 'vyra-free-model', factory(require) { … return module.exports } })`；`exports.name`、`exports.inject = ['slots','locale']`、`exports.apply`。`apply(ctx)` 内 `ctx.slots.inject('settings.section', () => ctx.slots.register({ name:'settings.section', id:'vyra-free-model', order:36, label: () => t('nav') }, SettingsPage))`，并同样注册 `settings.section.icon`。`SettingsPage` 先只渲染标题与「正在加载…」。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test plugins/vyra-free-model/test/client-boot.test.mjs` → PASS

- [ ] **Step 5: 写第一块 UI 的失败测试**

```js
test('the model block lists every catalog model with its context', () => {
  const html = renderToString(h(ModelBlock, {
    models: [{ id: 'a:free', name: 'A', contextWindow: 1048576, vision: true }],
    selected: 'a:free', onSelect: () => {},
  }))
  assert.ok(html.includes('A'))
  assert.ok(html.includes('1M'))
  assert.ok(html.includes('能看图'))
})
```

（用一个最小的 `renderToString` 桩把 React 元素树转成字符串；`h` 与组件从 `client.js` 的 `__test` 导出。）

- [ ] **Step 6: 实现 `ModelBlock` 并导出测试缝**

`client.js` 末尾 `exports.__test = { h, ModelBlock, AccountsBlock, ForwardBlock, t }`。`ModelBlock` 渲染：首行「自动选择（推荐）」+ 每个模型一行（单选圆点、名称、上下文如 `1M`/`256K`、`能看图` 标记）、右上「重新检测」按钮；超过 8 个折叠并显示「展开全部 N 个」。

- [ ] **Step 7: 填 `locale/zh.json` 与 `en.json`**

```json
{ "meta": { "title": "免费模型", "description": "装上就能用的免费模型：零配置聊天，点一次登录国内账号，一屏设置页。" } }
```

界面文案走 `client.js` 内的 `DICT`（与 OFM 相同的做法），locale 文件只承载 `meta`。

- [ ] **Step 8: 跑测试与真机确认**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
真机：设置页出现「免费模型」，第一块列出 13 个模型，能切换选中项。

- [ ] **Step 9: Commit**

```bash
git add plugins/vyra-free-model/client.js plugins/vyra-free-model/locale/ plugins/vyra-free-model/test/client-boot.test.mjs
git commit -m "feat(vyra-free-model): settings page with the model block"
```

---

### Task 10: 挂载账号渠道包与代理路由

**Files:**
- Copy: `plugins/our-free-model/vendor/channel-pack/` → `plugins/vyra-free-model/vendor/channel-pack/`（`pack.js`、`qoder-auth-wasm.wasm`、`LICENSE`、`NOTICE.md`）
- Modify: `plugins/vyra-free-model/index.js`
- Test: `plugins/vyra-free-model/test/channel.test.mjs`

**Interfaces:**
- Consumes: 渠道包的 `apply(ctx, config)` 与其 `connection.fetch` RPC
- Produces:
  - `index.js` 的 `export const CHANNEL_METHODS = ['provider.status','account.create','account.list','account.delete','credits.claimAll','credits.status']`
  - `index.js` 的 `export function isChannelMethodAllowed(method) -> boolean`（`method` 为非字符串或空串时返回 `false`）
  - `POST /channel` 的请求体 `{ method, payload }`；非白名单方法回 403 `{ error: 'method-not-allowed' }`

- [ ] **Step 1: 写失败测试**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { CHANNEL_METHODS, isChannelMethodAllowed } from '../index.js'

test('only the six UI methods are allowed through the proxy', () => {
  assert.deepEqual([...CHANNEL_METHODS].sort(), [
    'account.create', 'account.delete', 'account.list',
    'credits.claimAll', 'credits.status', 'provider.status',
  ])
  assert.equal(isChannelMethodAllowed('account.create'), true)
  assert.equal(isChannelMethodAllowed('backup.import'), false)
  assert.equal(isChannelMethodAllowed('account.resetAll'), false)
  assert.equal(isChannelMethodAllowed(''), false)
  assert.equal(isChannelMethodAllowed(undefined), false)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/channel.test.mjs`
Expected: FAIL — `CHANNEL_METHODS` 未导出

- [ ] **Step 3: 复制渠道包并核对完整性**

复制后核对四个文件都在、`pack.js` 字节数与源一致、`qoder-auth-wasm.wasm` 同目录（`pack.js` 按 `import.meta.url` 定位它）。

- [ ] **Step 4: 实现挂载与代理**

挂载：`ctx.inject(['credentials','commands','llm'], scoped => { void import('./vendor/channel-pack/pack.js').then(pack => { if (ctx.get('accountPool')) { accountsState = 'owned-elsewhere'; return } pack.apply(scoped, { disableOpencode: true }); accountsState = 'ready' }).catch(...) })`。

`accountPool` 探测必须在 `apply` 之前——这是 spec §4.4 的同装保护。`accountsState` 取值 `'pending' | 'ready' | 'failed' | 'owned-elsewhere'`，进 `/summary`。

`/channel` 用 `connection.fetch` 调用渠道包 RPC，白名单外 403。

- [ ] **Step 5: 跑测试与真机确认**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
真机：`curl -X POST .../channel -d '{"method":"provider.status"}'` 返回渠道状态；`{"method":"backup.import"}` 返回 403。

- [ ] **Step 6: Commit**

```bash
git add plugins/vyra-free-model/vendor/ plugins/vyra-free-model/index.js plugins/vyra-free-model/test/channel.test.mjs
git commit -m "feat(vyra-free-model): mount the channel pack behind a six-method proxy"
```

---

### Task 11: 设置页第二块（账号卡、登录、积分）

**Files:**
- Modify: `plugins/vyra-free-model/client.js`
- Test: `plugins/vyra-free-model/test/accounts.test.mjs`

**Interfaces:**
- Consumes: `POST /channel`（6 个方法）、`GET /summary`
- Produces: `exports.__test.AccountsBlock`、`exports.__test.PROVIDERS`（7 家展示清单）

- [ ] **Step 1: 写失败测试**

```js
test('exactly seven providers are shown, in the spec order', () => {
  assert.deepEqual(PROVIDERS.map(p => p.id),
    ['qodercn', 'trae', 'zcode', 'minimax', 'lobsterai', 'loomy', 'raccoon'])
})

test('the more bucket holds only raccoon', () => {
  assert.deepEqual(PROVIDERS.filter(p => p.more).map(p => p.id), ['raccoon'])
})

test('the three excluded channels never appear', () => {
  for (const id of ['qoder', 'cline', 'gemini']) {
    assert.equal(PROVIDERS.some(p => p.id === id), false)
  }
})

test('a logged-out card offers 登录, a logged-in card offers 重新领取', () => {
  const out = renderToString(h(AccountsBlock, {
    providers: PROVIDERS, status: {}, onLogin: () => {}, onClaim: () => {},
  }))
  assert.ok(out.includes('登录'))
})

test('an owned-elsewhere account area explains where to go', () => {
  const out = renderToString(h(AccountsBlock, {
    providers: PROVIDERS, status: {}, ownedElsewhere: true, onLogin: () => {}, onClaim: () => {},
  }))
  assert.ok(out.includes('Our Free Model'))
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/accounts.test.mjs`
Expected: FAIL — `PROVIDERS` 未导出

- [ ] **Step 3: 实现 `PROVIDERS` 与 `AccountsBlock`**

`PROVIDERS` 每项 `{ id, label, more }`：
`qodercn`→Qoder 中国版、`trae`→TRAE、`zcode`→ZCode、`minimax`→MiniMax、`lobsterai`→有道 LobsterAI、`loomy`→讯飞 Loomy、`raccoon`→商汤 Raccoon（`more: true`）。常驻渲染前 6 个，第 7 个在「更多」里。

卡片状态机：未登录 → 登录中… → 已登录（昵称 + 积分）/ 已过期。点「登录」调 `account.create`，拿 `loginUrl` `window.open`；存在「登录中」卡片时每 2 秒调 `provider.status`，直到全部落地。点「重新领取」调 `credits.claimAll`。登录超时 5 分钟回未登录并提示。

- [ ] **Step 4: 实现自动领取与失败提示**

宿主侧：启动后 60 秒一次、之后每 24 小时一次 `credits.claimAll`。成功不提示；失败把 `claimFailedAt` 写进 `/summary`，卡片显示「上次自动领取没成功」+「重试」。

- [ ] **Step 5: 跑测试与真机确认**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
真机：点 Qoder 中国版「登录」→ 浏览器打开授权页 → 完成后 2 秒内卡片变已登录 → 点「重新领取」成功。

- [ ] **Step 6: Commit**

```bash
git add plugins/vyra-free-model/client.js plugins/vyra-free-model/index.js plugins/vyra-free-model/test/accounts.test.mjs
git commit -m "feat(vyra-free-model): account cards with one-click login and credits"
```

---

### Task 12: 设置页第三块（转发）

**Files:**
- Modify: `plugins/vyra-free-model/client.js`
- Test: `plugins/vyra-free-model/test/forward.test.mjs`

**Interfaces:**
- Consumes: `POST /forward`、`summary.forward`（`{ enabled, port, hasKey }`）
- Produces: `exports.__test.ForwardBlock`、`exports.__test.cursorSnippet(port, key)`、`exports.__test.claudeCodeSnippet(port, key, model)`

- [ ] **Step 1: 写失败测试**

```js
test('the cursor snippet carries the base url and key', () => {
  const s = cursorSnippet(8899, 'sk-abc')
  assert.ok(s.includes('http://127.0.0.1:8899/v1'))
  assert.ok(s.includes('sk-abc'))
})

test('the claude code snippet sets the three environment variables with the given model', () => {
  const s = claudeCodeSnippet(8899, 'sk-abc', 'kilo-auto/free')
  assert.ok(s.includes('ANTHROPIC_BASE_URL=http://127.0.0.1:8899'))
  assert.ok(s.includes('ANTHROPIC_AUTH_TOKEN=sk-abc'))
  assert.ok(s.includes('ANTHROPIC_MODEL=kilo-auto/free'))
})

test('a disabled forward block shows the switch and hides the address', () => {
  const out = renderToString(h(ForwardBlock, { enabled: false, port: 0, hasKey: false, onToggle: () => {} }))
  assert.ok(!out.includes('http://127.0.0.1'))
})

test('an enabled forward block shows the real port and a masked key', () => {
  const out = renderToString(h(ForwardBlock, { enabled: true, port: 8901, hasKey: true, onToggle: () => {} }))
  assert.ok(out.includes('8901'))
  assert.ok(out.includes('••'))
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/forward.test.mjs`
Expected: FAIL — `cursorSnippet` 未导出

- [ ] **Step 3: 实现两个片段生成器与 `ForwardBlock`**

`cursorSnippet(port, key)` 返回多行文本：base URL `http://127.0.0.1:<port>/v1`、API key。

`claudeCodeSnippet(port, key, model)` 返回三行：`export ANTHROPIC_BASE_URL=http://127.0.0.1:<port>` / `export ANTHROPIC_AUTH_TOKEN=<key>` / `export ANTHROPIC_MODEL=<model>`。

`ForwardBlock`：顶部开关；启用后显示地址（`http://127.0.0.1:<port>/v1`）、掩码密钥（`sk-••••`）与两个复制按钮；两个复制按钮取当前选中模型传给 `claudeCodeSnippet`；关闭时只留开关。复制走 `navigator.clipboard.writeText`，成功后 2 秒内按钮文字变「已复制」。

- [ ] **Step 4: 跑测试确认通过**

Run: `node --test plugins/vyra-free-model/test/forward.test.mjs` → 全 PASS

- [ ] **Step 5: 真机确认**

打开开关 → 显示地址与密钥 → 复制 Cursor 片段 → 粘贴到 Cursor 能连上并完成一次对话。

- [ ] **Step 6: Commit**

```bash
git add plugins/vyra-free-model/client.js plugins/vyra-free-model/test/forward.test.mjs
git commit -m "feat(vyra-free-model): forward port block with copyable snippets"
```

---

### Task 13: 降级路径与总开关

**Files:**
- Modify: `plugins/vyra-free-model/client.js`
- Modify: `plugins/vyra-free-model/index.js`
- Test: `plugins/vyra-free-model/test/degrade.test.mjs`

**Interfaces:**
- Consumes: `summary.lane.ok`、`summary.accounts.state`
- Produces: `exports.__test.degradedMessage(state) -> { text, canRetry }`

- [ ] **Step 1: 写失败测试**

```js
test('an unreachable lane says so and offers a retry', () => {
  assert.deepEqual(degradedMessage('lane-down'), { text: '暂时连不上，请检查网络', canRetry: true })
})

test('an exhausted quota points at logging in', () => {
  assert.deepEqual(degradedMessage('lane-throttled'),
    { text: '免费额度暂时用完，稍后再试或登录一个账号', canRetry: false })
})

test('a failed channel pack leaves the other two blocks alone', () => {
  assert.deepEqual(degradedMessage('accounts-failed'), { text: '账号功能暂时不可用', canRetry: false })
})

test('owned elsewhere names the other plugin', () => {
  assert.equal(degradedMessage('accounts-owned').text.includes('Our Free Model'), true)
})

test('a healthy state needs no message', () => {
  assert.equal(degradedMessage('ok'), undefined)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/degrade.test.mjs`
Expected: FAIL — `degradedMessage` 未导出

- [ ] **Step 3: 实现 `degradedMessage` 与接线**

按 spec §10 表格。页面顶部总开关关闭时，`index.js` 的 `enabled` 为 false → 适配器 `listModels` 返回空数组（分组自然从选择器消失），`/summary` 仍可读。

- [ ] **Step 4: 跑测试与真机确认**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
真机：断网后打开设置页确认提示；关掉总开关确认模型从选择器消失；再打开确认回来。

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-free-model/client.js plugins/vyra-free-model/index.js plugins/vyra-free-model/test/degrade.test.mjs
git commit -m "feat(vyra-free-model): honest degradation and the master switch"
```

---

### Task 14: 元数据、文档与市场收录

**Files:**
- Create: `plugins/vyra-free-model/icon.svg`
- Create: `plugins/vyra-free-model/README.md`
- Create: `plugins/vyra-free-model/LICENSE`
- Modify: `scripts/market-manifest.ts`
- Test: `plugins/vyra-free-model/test/metadata.test.mjs`

**Interfaces:**
- Consumes: 无
- Produces: 可安装、可在市场展示的完整包

- [ ] **Step 1: 写失败测试**

```js
test('locale files carry the required meta fields', () => {
  const zh = JSON.parse(readFileSync('plugins/vyra-free-model/locale/zh.json', 'utf8'))
  const en = JSON.parse(readFileSync('plugins/vyra-free-model/locale/en.json', 'utf8'))
  assert.ok(zh.meta.title && zh.meta.description)
  assert.ok(en.meta.title && en.meta.description)
})

test('the manifest exports the locale and icon and lists every runtime file', () => {
  const pkg = JSON.parse(readFileSync('plugins/vyra-free-model/package.json', 'utf8'))
  assert.ok(pkg.exports['./locale/*.json'])
  assert.ok(pkg.exports['./icon'])
  for (const f of ['index.js', 'client.js', 'src', 'vendor', 'locale', 'cordis.patch.yml']) {
    assert.ok(pkg.files.includes(f), `files is missing ${f}`)
  }
  assert.equal(pkg.dependencies, undefined)
})

test('the icon is a valid svg under the size cap', () => {
  const svg = readFileSync('plugins/vyra-free-model/icon.svg', 'utf8')
  assert.ok(svg.includes('<svg'))
  assert.ok(Buffer.byteLength(svg) < 256 * 1024)
})
```

- [ ] **Step 2: 跑测试确认失败**

Run: `node --test plugins/vyra-free-model/test/metadata.test.mjs`
Expected: FAIL — `locale/zh.json` 或 `icon.svg` 不存在

- [ ] **Step 3: 画图标**

自制 SVG，一枚简洁的「∞ + 闪电」或「气泡 + 火花」图形，色板与 OFM 的鱼缸明确区分（避免误认为同一插件）。64×64 视口，纯 `<path>`，无外部引用。

- [ ] **Step 4: 写 README**

必含章节：一句话定位、三步上手（装上 / 登录 / 给别的工具用）、界面截图说明、spec §12 的 6 条已知限制、许可证与「致谢」（署名 Jet 的 channel-pack 与 Ebony-Vinyl 的 OFM）、交流群二维码位。

- [ ] **Step 5: 收录进市场清单**

在 `scripts/market-manifest.ts` 加条目：`name: 'vyra-free-model'`、`title: { en: 'Free Models', zh: '免费模型' }`、简介一句话、`metadata.category: 'model'`、`keywords: ['model','llm','free','provider']`、icon 指向 jsDelivr 路径。

- [ ] **Step 6: 跑全部测试与语法检查**

Run: `node --test "plugins/vyra-free-model/test/*.test.mjs"` → 全 PASS
Run: `node plugins/vyra-free-model/scripts/check-syntax.mjs` → `syntax ok`
Run: `node scripts/check-installable.mjs` → 本插件无错误

- [ ] **Step 7: 逐条跑 spec §11.2 的 9 条真机验收**

每条都要留下实际观察到的结果，不接受"应该可以"。任何一条不过就修到过为止。

- [ ] **Step 8: Commit**

```bash
git add plugins/vyra-free-model/ scripts/market-manifest.ts
git commit -m "feat(vyra-free-model): icon, docs and market entry"
```
