# 闲鱼自动客服：通知 / 网盘发货 / 持久化 实施计划

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让闲鱼插件的每一次发货都有确定性的内容校验、可追溯的本地数据、失败时推送到卖家的 IM，并在扫码登录后自动补处理未读与待发货。

**Architecture:** 在现有 `dispatcher → im/cli` 流程中插入三个可单测的纯层：`validate.js`（内容闸门）、`link.js`（复用/新链策略）、`notify.js`（事件→出口）。网盘能力抽成 `lib/netdisk/` 适配器，只调用本机 `quark-drive.cjs`，不经过 LLM。持久化统一由 `db.js` 负责，内存去重表改为 SQLite 表。

**Tech Stack:** Node 24（`node:sqlite`、`node --test`）、Cordis 插件（DSH）、Python `vendor/worker.py`、`@xmanrui/dsh-im` 提供的 `ctx.get('dshIm')`。

**Spec:** `docs/superpowers/specs/2026-11-27-xianyu-notify-netdisk-design.md`

## Global Constraints

- 包名保持 `dsh-vyra-xianyu-delivery`，插件 id 保持 `xianyu-delivery`。
- 插件不 import DSH 内部包；服务一律 `ctx.get(name)` 现取。
- 所有新增表写入 `~/.dsh/xianyu-delivery/data.sqlite`；迁移只增表/加列，不重建、不删数据。
- 发货内容校验失败时：**不发送、不确认发货、不写 `completed`**。
- 通知正文不得包含收货地址、手机号等隐私字段。
- 评论文案不得出现「红包」「返现」「返利」「好评返」等利益承诺。
- 链接策略默认 `reuse`；`fresh` 仅作为单商品选项。
- 夸克路径解析使用目录直查，禁止使用关键词搜索的结果生成发货内容。
- 测试统一用 `node --test`（`node:test` + `node:assert/strict`），文件放 `test/`，命名 `*.test.mjs`。

## Review Focus

- 买家消息里出现类似链接的文本（如「链接：xxx 提取码：yyyy」但对方是买家）时，不能被误判为发货内容、也不能触发重发。
- 网盘脚本超时（默认 60s）时订单必须进入 `pending_tasks` 而不是卡在 `sent`。
- 同一订单在轮询与 IM 推送两条路径同时命中时，只允许发送一次。
- `chat_messages` 里含 HTML/`<a>` 的消息（如「蚂蚁森林能量」提示）渲染不能注入脚本。
- `im_channels` 为空（用户没配目标）时，失败事件写入 `notify_events` 并显示未送达计数，不能静默丢弃。

---

### Task 1: 内容闸门 `validate.js`

**Files:**
- Create: `plugins/vyra-xianyu-delivery/lib/validate.js`
- Test: `plugins/vyra-xianyu-delivery/test/validate.test.mjs`

**Interfaces:**
- Produces: `validateDelivery(text, { provider = 'quark', expireDays = 7 }) -> { ok: boolean, errors: string[] }`；`PLACEHOLDER_WORDS`、`AD_WORDS` 常量数组。

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { validateDelivery } from '../lib/validate.js'

test('accepts a real quark share', () => {
  const r = validateDelivery('链接：https://pan.quark.cn/s/508e39403427\n提取码：GT3Q\n有效期 7 天', { expireDays: 7 })
  assert.equal(r.ok, true)
  assert.deepEqual(r.errors, [])
})

test('rejects the placeholder text that shipped on 2026-11-27', () => {
  const r = validateDelivery('链接：暂无法生成（分享链接生成工具未就绪，稍后补发）\n提取码：无\n有效期 7 天', { expireDays: 7 })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some((e) => e.startsWith('placeholder:')))
})

test('rejects a URL-shaped placeholder', () => {
  const r = validateDelivery('链接：https://pan.quark.cn/s/待生成\n提取码：待生成', { expireDays: 7 })
  assert.equal(r.ok, false)
})

test('rejects missing passcode when url has no pwd', () => {
  const r = validateDelivery('链接：https://pan.quark.cn/s/508e39403427', { expireDays: 7 })
  assert.equal(r.ok, false)
  assert.ok(r.errors.includes('passcode:missing'))
})

test('accepts pwd embedded in url', () => {
  const r = validateDelivery('https://pan.quark.cn/s/abc123def?pwd=gt3q', { expireDays: 7 })
  assert.equal(r.ok, true)
})

test('rejects vendor ads leaking into delivery', () => {
  const r = validateDelivery('链接：https://pan.quark.cn/s/508e39403427\n提取码：GT3Q\n开通 SVIP+ 可享智能搜索', { expireDays: 7 })
  assert.equal(r.ok, false)
  assert.ok(r.errors.some((e) => e.startsWith('ad:')))
})

test('rejects wrong expiry promise', () => {
  const r = validateDelivery('链接：https://pan.quark.cn/s/508e39403427\n提取码：GT3Q\n有效期 30 天', { expireDays: 7 })
  assert.equal(r.ok, false)
  assert.ok(r.errors.includes('expiry:mismatch'))
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test plugins/vyra-xianyu-delivery/test/validate.test.mjs`
Expected: FAIL — `Cannot find module '../lib/validate.js'`

- [ ] **Step 3: Implement `validateDelivery` in `lib/validate.js`**

正则常量（值与 spec §5.1 一致）：
- `QUARK = /https:\/\/pan\.quark\.cn\/s\/[0-9a-zA-Z]{6,20}/g`
- `BAIDU = /https:\/\/pan\.baidu\.com\/s\/[0-9a-zA-Z_-]+/g`
- `PWD_IN_URL = /[?&]pwd=([0-9a-zA-Z]{4})/`
- `PASSCODE_TEXT = /提取码[：:]\s*([0-9a-zA-Z]{4})/`
- `PLACEHOLDER_WORDS = ['待生成','待补发','暂无法','无法生成','生成失败','稍后补发','提取码：无','提取码:无','未就绪']`
- `AD_WORDS = ['SVIP','开通','去升级','uptoken']`
- 有效期：`/(\d+)\s*天/` 取第一个匹配，与 `expireDays` 不等时 `expiry:mismatch`。
- 错误项格式：`placeholder:<词>`、`ad:<词>`、`link:missing`、`passcode:missing`、`expiry:mismatch`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test plugins/vyra-xianyu-delivery/test/validate.test.mjs`
Expected: PASS（7 tests）

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/validate.js plugins/vyra-xianyu-delivery/test/validate.test.mjs
git commit -m "feat(xianyu-delivery): reject placeholder and ad-laden delivery text"
```

---

### Task 2: 数据库新表与迁移

**Files:**
- Modify: `plugins/vyra-xianyu-delivery/lib/db.js`（SCHEMA 追加，新增 `migrateV2`）
- Test: `plugins/vyra-xianyu-delivery/test/db-v2.test.mjs`

**Interfaces:**
- Produces: `store.upsertMessage(row)`、`store.messages(cid, limit)`、`store.markHandled(kind, ref, { cid = '', action = '' })`、`store.isHandled(kind, ref) -> boolean`、`store.getChatState(cid)`、`store.setChatState(cid, patch)`、`store.pruneChatMessages(days = 30)`、`store.addPendingTask(row) -> id`、`store.listPendingTasks(state = 'open')`、`store.resolvePendingTask(id)`、`store.addShare(row) -> id`、`store.lastShare({ itemId, provider })`、`store.addChannel(row)`、`store.listChannels()`、`store.setChannelEnabled(id, enabled)`、`store.recordNotify(row)`、`store.listNotifyPending()`、`store.unsentNotifyCount()`。
- 表结构见 spec §4.2，字段名必须逐字一致。

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'

const file = join(mkdtempSync(join(tmpdir(), 'xianyu-v2-')), 'data.sqlite')

test('handled events survive a reopen', () => {
  const a = createStore(file)
  a.markHandled('message', 'M1', { cid: 'C1', action: 'replied' })
  const b = createStore(file)
  assert.equal(b.isHandled('message', 'M1'), true)
  assert.equal(b.isHandled('message', 'M2'), false)
})

test('chat messages are stored and pruned by age', () => {
  const s = createStore(file)
  s.upsertMessage({ cid: 'C1', messageId: 'M1', text: '你好', createdAt: Date.now() - 40 * 86400000 })
  s.upsertMessage({ cid: 'C1', messageId: 'M2', text: '在吗', createdAt: Date.now() })
  s.pruneChatMessages(30)
  const rows = s.messages('C1', 10)
  assert.deepEqual(rows.map((r) => r.message_id), ['M2'])
})

test('pending tasks round-trip', () => {
  const s = createStore(file)
  const id = s.addPendingTask({ kind: 'generate_failed', orderNo: 'O1', detail: 'no path' })
  assert.equal(s.listPendingTasks().length, 1)
  s.resolvePendingTask(id)
  assert.equal(s.listPendingTasks().length, 0)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test plugins/vyra-xianyu-delivery/test/db-v2.test.mjs`
Expected: FAIL — `s.markHandled is not a function`

- [ ] **Step 3: Implement**

在 `SCHEMA` 中追加 spec §4.2 的全部 `CREATE TABLE IF NOT EXISTS` 与索引；新增 `migrateV2(db)` 对 `cards` 执行 `ensureColumn(db,'cards','source_id','INTEGER NOT NULL DEFAULT 0')`，对 `items` 执行 `ensureColumn(db,'items','netdisk_path',"TEXT NOT NULL DEFAULT ''")`、`ensureColumn(db,'items','netdisk_provider',"TEXT NOT NULL DEFAULT ''")`；在 store 返回对象上实现上述方法（`pruneChatMessages` 用 `created_at < ?`，参数 `Date.now() - days*86400000`）。迁移与建表失败时抛错，由调用方决定只读启动。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test plugins/vyra-xianyu-delivery/test/db-v2.test.mjs`
Expected: PASS（3 tests）

- [ ] **Step 5: 确认旧库无损**

Run: `node -e "const {createStore}=await import('./plugins/vyra-xianyu-delivery/lib/db.js'); const s=createStore(process.env.USERPROFILE+'/.dsh/xianyu-delivery/data.sqlite'); console.log(s.recentOrders(50).length, s.listCards('2221917494599').length)" --input-type=module`
Expected: 输出订单数与卡券数与迁移前一致（当前为 4 与 1）。

- [ ] **Step 6: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/db.js plugins/vyra-xianyu-delivery/test/db-v2.test.mjs
git commit -m "feat(xianyu-delivery): persist messages, handled events, pending tasks and shares"
```

---

### Task 3: 网盘适配器 `lib/netdisk/`

**Files:**
- Create: `plugins/vyra-xianyu-delivery/lib/netdisk/quark.js`
- Create: `plugins/vyra-xianyu-delivery/lib/netdisk/index.js`
- Test: `plugins/vyra-xianyu-delivery/test/netdisk.test.mjs`

**Interfaces:**
- Consumes: 无（只依赖 `node:child_process` 与本机脚本路径）
- Produces:
  - `createQuark({ root, runner, timeoutMs = 60000 })` → `{ id, probe(), authState(), login({ authCode }), resolve(path), share({ fid, title, expireDays }), verify({ shareUrl, passcode }), list(parentFid) }`
  - `createNetdisk({ provider, ... })` 工厂：`provider === 'quark'` 返回夸克实现；`'baidu'` 返回 `{ id: 'baidu', unsupported: true }`
  - `quark.probe()` → `{ ok, version }`；`authState()` → `{ state: 'unauthorized'|'authorized', hint }`；`resolve()` → `{ fid, filename, size }`；`share()` → `{ share_url, passcode, url_type }`；`verify()` → `{ ok, status }`
- `runner(argv) -> Promise<{ stdout }>` 可注入，测试用假实现。

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { createQuark } from '../lib/netdisk/quark.js'

const fakeRunner = (answers) => async (argv) => ({ stdout: JSON.stringify(answers[argv[0]] ?? { code: -1, msg: 'no' }) })

test('resolve walks directories to a file fid', async () => {
  const q = createQuark({ runner: fakeRunner({
    login: { code: 0, data: { status: 'install_confirmed' } },
    browse: { code: 0, data: { file_list: [
      { filename: '开源项目资源', file_type: 0, fid: 'F-ROOT' },
      { filename: 'other', file_type: 0, fid: 'F-X' },
    ] } },
  }), validators: () => true })
  q.setFakeBrowse({ 'F-ROOT': [{ filename: '产品', file_type: 0, fid: 'F-PROD' }] })
  const hit = await q.resolve('开源项目资源')
  assert.equal(hit.fid, 'F-ROOT')
})

test('resolve throws path_not_found with the missing segment', async () => {
  const q = createQuark({ runner: fakeRunner({ browse: { code: 0, data: { file_list: [] } } }) })
  await assert.rejects(() => q.resolve('不存在/目录'), /path_not_found:不存在/)
})

test('share rejects when the CLI returns non-zero code', async () => {
  const q = createQuark({ runner: fakeRunner({ share: { code: -104, msg: '无法识别当前 Agent 环境' } }) })
  await assert.rejects(() => q.share({ fid: 'F1', title: 't', expireDays: 7 }), /share_failed:.*Agent/)
})

test('baidu is a declared placeholder', async () => {
  const { createNetdisk } = await import('../lib/netdisk/index.js')
  const b = createNetdisk({ provider: 'baidu' })
  assert.equal(b.unsupported, true)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test plugins/vyra-xianyu-delivery/test/netdisk.test.mjs`
Expected: FAIL — `Cannot find module '../lib/netdisk/quark.js'`

- [ ] **Step 3: Implement**

`quark.js`：默认 `root = ~/.quarkcd`，命令为 `node <root>/scripts/quark-drive.cjs <sub> <args...>`，注入 `env.DSH_HOME = <本机 .dsh 目录>` 与稳定的 `DSH_SESSION_ID = 'xianyu-delivery'`；`resolve(path)` 逐段 `browse --parent-fid`，找不到抛 `path_not_found:<段>`；`share` 用 `--url-type 2 --expired-type <map(expireDays)>`，`code !== 0` 抛 `share_failed:<msg>`；`verify` 用 `fetch(shareUrl, { redirect: 'manual' })`，非 2xx/3xx 抛 `verify_failed:<status>`；所有调用受 `timeoutMs` 控制，超时抛 `netdisk_timeout`。测试用的 `setFakeBrowse` 只在注入 `runner` 时可用（null-safe）。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test plugins/vyra-xianyu-delivery/test/netdisk.test.mjs`
Expected: PASS（4 tests）

- [ ] **Step 5: 真实探针（手动，不写自动化）**

Run: `node -e "const {createQuark}=await import('./plugins/vyra-xianyu-delivery/lib/netdisk/quark.js'); const q=createQuark({}); console.log(await q.probe(), await q.authState())" --input-type=module`
Expected: 打印 `{ ok: true, version }` 与授权状态；未授权时 `state: 'unauthorized'`。若 `probe` 失败，记录原因后再继续（不影响后续任务）。

- [ ] **Step 6: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/netdisk plugins/vyra-xianyu-delivery/test/netdisk.test.mjs
git commit -m "feat(xianyu-delivery): deterministic quark adapter for resolve/share/verify"
```

---

### Task 4: 链接策略 `lib/link.js`

**Files:**
- Create: `plugins/vyra-xianyu-delivery/lib/link.js`
- Test: `plugins/vyra-xianyu-delivery/test/link.test.mjs`

**Interfaces:**
- Consumes: `store.lastShare/addShare`（Task 2）、`netdisk.resolve/share/verify`（Task 3）
- Produces: `createLinkService({ store, netdisk, account, logger })` → `{ async obtain({ itemId, specValue, path, strategy, expireDays }) -> { text, share } }`；`text` 形如 `链接：<url>\n提取码：<code>\n有效期 <n> 天`。

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'
import { createLinkService } from '../lib/link.js'

const mk = () => {
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-link-')), 'd.sqlite'))
  let n = 0
  const netdisk = {
    resolve: async (p) => ({ fid: 'F:' + p }),
    share: async () => ({ share_url: `https://pan.quark.cn/s/share${++n}`, passcode: 'ABCD', url_type: 2 }),
    verify: async () => ({ ok: true, status: 200 }),
  }
  return { store, netdisk, svc: createLinkService({ store, netdisk, account: () => 'A1' }) }
}

test('reuse returns the same live share for the same item', async () => {
  const { svc } = mk()
  const a = await svc.obtain({ itemId: 'I1', path: 'p/weflow.zip', strategy: 'reuse', expireDays: 7 })
  const b = await svc.obtain({ itemId: 'I1', path: 'p/weflow.zip', strategy: 'reuse', expireDays: 7 })
  assert.equal(a.share.share_url, b.share.share_url)
})

test('fresh creates one share per call', async () => {
  const { svc } = mk()
  const a = await svc.obtain({ itemId: 'I1', path: 'p/weflow.zip', strategy: 'fresh', expireDays: 7 })
  const b = await svc.obtain({ itemId: 'I1', path: 'p/weflow.zip', strategy: 'fresh', expireDays: 7 })
  assert.notEqual(a.share.share_url, b.share.share_url)
})

test('text matches what the buyer should see', async () => {
  const { svc } = mk()
  const { text } = await svc.obtain({ itemId: 'I1', path: 'p/weflow.zip', strategy: 'fresh', expireDays: 7 })
  assert.match(text, /^链接：https:\/\/pan\.quark\.cn\/s\/share\d+\n提取码：ABCD\n有效期 7 天$/)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test plugins/vyra-xianyu-delivery/test/link.test.mjs`
Expected: FAIL — `Cannot find module '../lib/link.js'`

- [ ] **Step 3: Implement**

`obtain` 流程：`resolve(path)` → `strategy === 'reuse'` 时先查 `lastShare`（同 itemId/provider，`verified=1`，`expired_at` 未过）→ 命中直接拼 text；否则 `share()` → `verify()` → `addShare({ ..., verified: 1 })`。`verify` 失败抛 `verify_failed:<status>`。`expired_at` 用 `new Date(Date.now() + expireDays*86400000).toISOString()`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test plugins/vyra-xianyu-delivery/test/link.test.mjs`
Expected: PASS（3 tests）

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/link.js plugins/vyra-xianyu-delivery/test/link.test.mjs
git commit -m "feat(xianyu-delivery): reuse-or-fresh share strategy with ledger"
```

---

### Task 5: 发货状态机接入闸门与待人工

**Files:**
- Modify: `plugins/vyra-xianyu-delivery/lib/dispatch.js`
- Test: `plugins/vyra-xianyu-delivery/test/dispatch-v2.test.mjs`

**Interfaces:**
- Consumes: `validateDelivery`（T1）、`links.obtain`（T4）、`store.addPendingTask`（T2）
- Produces: `createDispatcher({ ..., links, notify })`；失败结果统一为 `{ order, state, reason }`，并保证 `addPendingTask` 被调用。

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'
import { createDispatcher } from '../lib/dispatch.js'
import { createGuard } from '../lib/guard.js'

const setup = (links, card) => {
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-d2-')), 'd.sqlite'))
  if (card) store.addCard(card)
  const sent = []
  const cli = {
    soldList: async () => ({ orders: [{ order_no: 'O1', item_id: 'I1', buyer_id: 'B1', amount: '1.99', quantity: 1 }] }),
    confirm: async () => ({ ok: true }),
    send: async (m) => { sent.push(m.text); return { ok: true } },
  }
  const d = createDispatcher({ store, cli, links, notify: () => {}, guard: createGuard({ minIntervalMs: 0 }), config: {} })
  return { store, sent, d }
}

test('placeholder generated text is never sent and lands in pending tasks', async () => {
  const links = { obtain: async () => ({ text: '链接：暂无法生成\n提取码：无\n有效期 7 天', share: {} }) }
  const { store, sent, d } = setup(links, { itemId: 'I1', name: 'g', mode: 'generate', content: '' })
  const r = await d.tick()
  assert.equal(sent.length, 0)
  assert.equal(r.results[0].state, 'blocked')
  assert.match(r.results[0].reason, /^invalid_content:/)
  assert.equal(store.listPendingTasks().length, 1)
})

test('link service failure marks blocked and notifies', async () => {
  const links = { obtain: async () => { throw new Error('path_not_found:weflow.zip') } }
  const { sent, d } = setup(links, { itemId: 'I1', name: 'g', mode: 'generate', content: '' })
  const r = await d.tick()
  assert.equal(sent.length, 0)
  assert.match(r.results[0].reason, /generate_failed:path_not_found/)
})

test('a passing generated text is sent once and confirmed', async () => {
  const links = { obtain: async () => ({ text: '链接：https://pan.quark.cn/s/abc12345\n提取码：GT3Q\n有效期 7 天', share: {} }) }
  const { sent, d } = setup(links, { itemId: 'I1', name: 'g', mode: 'generate', content: '' })
  const r = await d.tick()
  assert.equal(sent.length, 1)
  assert.equal(r.results[0].state, 'completed')
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test plugins/vyra-xianyu-delivery/test/dispatch-v2.test.mjs`
Expected: FAIL — placeholder text is sent (assert `sent.length === 0` fails)

- [ ] **Step 3: Implement**

在 `handleOrder` 的 `card.mode === 'generate'` 分支改为调用 `links.obtain({ itemId, specValue, path: card.source_path, strategy: card.strategy, expireDays: card.expire_days })`；随后对 `content` 调用 `validateDelivery(content, { provider: card.provider ?? 'quark', expireDays })`，失败走 `fail(order, 'invalid_content:' + errors.join('|'))` 并 `store.addPendingTask({ kind: 'generate_failed', ... })`；捕获 `obtain` 异常为 `generate_failed:<message>`。`cardExhausted` 统一为 `card_exhausted` 且 `break` 后不再进入发送分支。移除 `generateLink` 函数注入，改为 `links` 对象。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test plugins/vyra-xianyu-delivery/test/dispatch-v2.test.mjs`
Expected: PASS（3 tests）

- [ ] **Step 5: 回归旧用例**

Run: `node plugins/vyra-xianyu-delivery/test/self-check.mjs`
Expected: 全部通过（若有因 `generateLink` 改名而失败的用例，同步改为 `links` 注入）。

- [ ] **Step 6: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/dispatch.js plugins/vyra-xianyu-delivery/test/dispatch-v2.test.mjs plugins/vyra-xianyu-delivery/test/self-check.mjs
git commit -m "fix(xianyu-delivery): gate delivery content and never mark failures as sent"
```

---

### Task 6: 通知 `lib/notify.js` 与 dsh-im 出口

**Files:**
- Create: `plugins/vyra-xianyu-delivery/lib/notify.js`
- Test: `plugins/vyra-xianyu-delivery/test/notify.test.mjs`

**Interfaces:**
- Consumes: `store.addChannel/listChannels/recordNotify/unsentNotifyCount`（T2）
- Produces: `createNotifier({ store, getDshIm, logger, now })` → `{ async emit(kind, payload) -> { state, sent, suppressed } , rules }`；`rules` 形如 `{ generate_failed: true, send_failed: true, invalid_content: true, verify_failed: true, card_exhausted: true, login_expired: true, pending_new: true, daily_digest: false, test: true }`。

- [ ] **Step 1: Write the failing test**

```js
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createStore } from '../lib/db.js'
import { createNotifier } from '../lib/notify.js'

const mk = (sendImpl) => {
  const store = createStore(join(mkdtempSync(join(tmpdir(), 'xianyu-ntf-')), 'd.sqlite'))
  store.addChannel({ botId: 'B', targetId: 'T', channel: 'weixin', label: '我' })
  const sent = []
  const notifier = createNotifier({ store, getDshIm: () => ({ send: sendImpl ?? (async (b, t, text) => { sent.push(text); return { sent: true } }) }), logger: () => {} })
  return { store, sent, notifier }
}

test('failure event is pushed to the configured channel', async () => {
  const { notifier, sent } = mk()
  await notifier.emit('generate_failed', { orderNo: 'O1', itemTitle: 'weflow', buyerNick: '买家', detail: 'path_not_found' })
  assert.equal(sent.length, 1)
  assert.match(sent[0], /O1/)
  assert.doesNotMatch(sent[0], /收货地址/)
})

test('daily_digest is off by default', async () => {
  const { notifier, sent } = mk()
  const r = await notifier.emit('daily_digest', {})
  assert.equal(r.suppressed, true)
  assert.equal(sent.length, 0)
})

test('same kind within 10 minutes is suppressed', async () => {
  const { notifier, sent } = mk()
  await notifier.emit('send_failed', { orderNo: 'O1' })
  await notifier.emit('send_failed', { orderNo: 'O2' })
  assert.equal(sent.length, 1)
})

test('a failing dsh-im records a failed notification', async () => {
  const { store, notifier } = mk(async () => { throw new Error('bot-not-connected') })
  await notifier.emit('send_failed', { orderNo: 'O3' })
  assert.equal(store.unsentNotifyCount(), 1)
})
```

- [ ] **Step 2: Run test to verify it fails**

Run: `node --test plugins/vyra-xianyu-delivery/test/notify.test.mjs`
Expected: FAIL — `Cannot find module '../lib/notify.js'`

- [ ] **Step 3: Implement**

`emit(kind, payload)`：规则关闭 → `recordNotify({ state: 'suppressed' })` 返回 `{ suppressed: true }`；同 kind 在 600000ms 内已 `sent` → suppressed；遍历 `listChannels()` 中 enabled=1 的通道调用 `getDshIm()?.send(botId, targetId, text)`；全部成功 `state: 'sent'`，否则 `failed` 并 `logger`。文案模板：`【闲鱼】${kindText}\n订单：${orderNo}\n商品：${itemTitle}\n买家：${buyerNick}\n原因：${detail}`，`kindText` 取 `generate_failed → 发货内容生成失败`、`send_failed → 卡片已发出但发送失败`、`invalid_content → 发货内容被拦截`、`verify_failed → 分享链接校验失败`、`card_exhausted → 卡密/库存耗尽`、`login_expired → 闲鱼登录失效`、`pending_new → 有待人工订单`。

- [ ] **Step 4: Run test to verify it passes**

Run: `node --test plugins/vyra-xianyu-delivery/test/notify.test.mjs`
Expected: PASS（4 tests）

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/notify.js plugins/vyra-xianyu-delivery/test/notify.test.mjs
git commit -m "feat(xianyu-delivery): notify the seller through connected dsh-im bots"
```

---

### Task 7: 接线 `index.js`（链接服务、通知、持久化水位、登录自愈）

**Files:**
- Modify: `plugins/vyra-xianyu-delivery/index.js`

**Interfaces:**
- Consumes: 前述全部模块
- Produces: RPC 新增 `netdiskStatus`、`netdiskAuth`、`netdiskBrowse`、`netdiskTestShare`、`channels`、`addChannel`、`toggleChannel`、`testNotify`、`notifyPending`、`pendingTasks`、`resolvePending`、`setCardSource`、`cardSources`

- [ ] **Step 1: 替换生成注入**

删除 `generateLinkImpl` 与 `dispatch.js` 的 `generateLink`；改为 `const netdisk = createNetdisk({ provider: 'quark' })`、`const links = createLinkService({ store, netdisk, account, logger: log })`、`const notifier = createNotifier({ store, getDshIm: () => getService('dshIm'), logger: log })`，并把 `links`、`notify: (k, p) => void notifier.emit(k, p)` 传给 `createDispatcher`。

- [ ] **Step 2: 内存表换持久表**

`handledMsg`/`handledOrders`/`lastChatTs` 全部删除，改用 `store.isHandled/markHandled/getChatState/setChatState`；`pollChats` 首次不再 `continue` 跳过，而是用 `chat_state.last_ts` 作为真实水位（值为 0 时按「登录后补扫」处理所有会话）。

- [ ] **Step 3: 登录自愈**

`loginState === 'done'` 后执行 `await restartIm(); await pollChats({ force: true }); await dispatcher.tick();` 并把结果写入 `store.setSetting('last.catchup', JSON)`。

- [ ] **Step 4: 运行既有检查**

Run: `node plugins/vyra-xianyu-delivery/test/boot-check.mjs`
Expected: PASS（假 ctx 能 apply 并走完 RPC）

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/index.js
git commit -m "feat(xianyu-delivery): wire link service, notifier and durable chat state"
```

---

### Task 8: 面板三个新页面

**Files:**
- Modify: `plugins/vyra-xianyu-delivery/client.js`
- Test: `plugins/vyra-xianyu-delivery/test/render-smoke.mjs`（追加场景）

**Interfaces:**
- Consumes: Task 7 的 RPC
- Produces: 标签页 `netdisk`（网盘）、`notify`（通知）、`pending`（待人工）

- [ ] **Step 1: 追加渲染场景**

在 `render-smoke.mjs` 增加三个场景：`netdisk`（未授权状态）、`notify`（无 bot / 无目标两种空态）、`pending`（1 条待人工），断言渲染不抛错且出现指定文案（`粘贴授权码`、`还差目标配置`、`重新生成链接`）。

- [ ] **Step 2: 运行确认失败**

Run: `node plugins/vyra-xianyu-delivery/test/render-smoke.mjs`
Expected: FAIL — 找不到 `netdisk` 标签

- [ ] **Step 3: 实现页面**

网盘页：夸克卡片（状态、授权码输入、「保存并自检」、「浏览目录」、「测试生成」→ 展示真实链接与提取码）；百度卡片显示「未接入」。通知页：bot 下拉（`dshIm.listBots()`）→ 目标下拉（`listTargets(botId)`，为空时提示「还差目标配置」并给跳转）、事件开关、发送测试、未送达计数。待人工页：`pending_tasks` 列表 + 「重新生成链接」按钮（调用 `resolvePending` 触发该单重跑）。

- [ ] **Step 4: 运行确认通过**

Run: `node plugins/vyra-xianyu-delivery/test/render-smoke.mjs`
Expected: PASS（含三新场景）

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/client.js plugins/vyra-xianyu-delivery/test/render-smoke.mjs
git commit -m "feat(xianyu-delivery): netdisk, notification and pending-task panels"
```

---

### Task 9: 内置网盘技能改为脚本形态

**Files:**
- Modify: `plugins/vyra-xianyu-delivery/builtin-skills/quarkclouddrive/SKILL.md`
- Create: `plugins/vyra-xianyu-delivery/builtin-skills/baidu-drive/SKILL.md`（改为占位说明）

**Interfaces:**
- Produces: SKILL.md 中声明的命令必须与 `lib/netdisk/quark.js` 实际一致

- [ ] **Step 1: 写断言测试**

在 `test/netdisk.test.mjs` 追加：读取 `builtin-skills/quarkclouddrive/SKILL.md`，断言其中包含 `quark.cjs` 且**不包含**已废弃的 `quark share`、`quark ls` 命令字样。

- [ ] **Step 2: 运行确认失败**

Run: `node --test plugins/vyra-xianyu-delivery/test/netdisk.test.mjs`
Expected: FAIL — SKILL.md 仍写着 `quark share`

- [ ] **Step 3: 改写 SKILL.md**

说明用途、授权（授权码）、目录直查（禁用关键词搜索）、分享参数、失败原因对照表；明确「发货内容由插件的确定性脚本生成，Agent 不要自行拼链接」。

- [ ] **Step 4: 运行确认通过**

Run: `node --test plugins/vyra-xianyu-delivery/test/netdisk.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/builtin-skills plugins/vyra-xianyu-delivery/test/netdisk.test.mjs
git commit -m "docs(xianyu-delivery): make the builtin netdisk skill match the real CLI"
```

---

### Task 10: 好评能力探测与实现（按 A/B/C 分支）

**Files:**
- Create: `plugins/vyra-xianyu-delivery/lib/review.js`
- Test: `plugins/vyra-xianyu-delivery/test/review.test.mjs`
- Modify: `plugins/vyra-xianyu-delivery/client.js`（「通知」页下方「售后」区块：开关 + 文案模板）

**Interfaces:**
- Produces: `createReviewer({ store, cli, im, logger })` → `{ async sweep() -> Array<{ orderNo, action }> , guard(details) -> boolean }`

- [ ] **Step 1: 只读探测（人工，先做）**

Run: `node plugins/vyra-xianyu-delivery/test/dump-history.mjs` 与一次 `orderDetail` 调用，检查返回 JSON 中是否存在评价相关 `actionCode`（如 `RATE_SELLER`、`COMMENT`）。把结论写入 `review.js` 顶部注释：`A`（有自动好评接口）/`B`（仅能发消息）/`C`（都不行）。

- [ ] **Step 2: 写失败测试（按探测结论选择）**

B 路线：`guard()` 对「状态=交易成功 且 无退款」返回 true，对「已退款」返回 false；`sweep()` 对已好评订单不重复发送。C 路线：`sweep()` 只产生待人工任务，不发送任何消息。

- [ ] **Step 3: 实现**

`sweep()` 每分钟检查 `orders` 中 `state=completed` 且平台状态为交易成功的订单，未处理过的调用 `im.sendRich` 发邀请话术（B），或调用探测到的接口（A），或 `addPendingTask({ kind: 'review_reminder' })`（C）；处理结果写 `handled_events('review', orderNo)`。默认 `settings['review.enabled'] = '0'`。

- [ ] **Step 4: 运行确认通过**

Run: `node --test plugins/vyra-xianyu-delivery/test/review.test.mjs`
Expected: PASS

- [ ] **Step 5: Commit**

```bash
git add plugins/vyra-xianyu-delivery/lib/review.js plugins/vyra-xianyu-delivery/test/review.test.mjs plugins/vyra-xianyu-delivery/client.js
git commit -m "feat(xianyu-delivery): post-sale review invitation behind an opt-in switch"
```

---

### Task 11: 文档与版本

**Files:**
- Modify: `plugins/vyra-xianyu-delivery/README.md`、`plugins/vyra-xianyu-delivery/package.json`（版本 +0.1）

- [ ] **Step 1:** README 增加「网盘」「通知」「待人工」三节，写明授权码流程、复用/新链策略、通知默认事件与节流规则、30 天消息保留。
- [ ] **Step 2:** `package.json` 版本号递增，`files` 无需变更（`lib`、`builtin-skills` 已包含）。
- [ ] **Step 3: 全量测试**

Run: `node --test plugins/vyra-xianyu-delivery/test/`
Expected: 全部 PASS

- [ ] **Step 4: Commit**

```bash
git add plugins/vyra-xianyu-delivery/README.md plugins/vyra-xianyu-delivery/package.json
git commit -m "docs(xianyu-delivery): document netdisk, notifications and pending tasks"
```

## 验收清单

- [ ] 占位文案在单测中原样复现并被拦截（Task 5）。
- [ ] 旧库迁移后订单、卡券、客服、绑定记录数量与迁移前一致（Task 2 Step 5）。
- [ ] 扫码成功后 1 分钟内完成补扫并把结果写入 `last.catchup`（Task 7）。
- [ ] 未配置通知目标时，失败事件出现在「通知」页未送达计数中（Task 6/8）。
- [ ] `weflow.zip` 能在「网盘」页测试生成一条可访问链接（Task 3/8，人工确认）。
