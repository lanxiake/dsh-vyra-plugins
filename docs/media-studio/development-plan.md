# 自媒体生产系统 · 开发计划（前端先行 · 切片闭环）

> 分支 `feat/media-studio` · 2026-12-06 · v2（重排：前端先行，每个切片独立可验收）
> 配套：[requirements.md](requirements.md) · [design.md](design.md) · [prototype/index.html](prototype/index.html)

---

## 0. 调整说明

原计划按「后端能力分层」推进（P0 地基 → P1 输入 → …），问题在于：
**每个阶段结束时前端都是残的，看不到完整效果，也没法真实验收。**

新计划改为 **垂直切片**：每个切片 = **一页前端 + 它需要的后端接口 + 单测**，
切片结束就能在 DSH 里真实操作这一整块功能。

```
切片 1  账号与资产   ──► 能建账号、建受众/角度/钩子/系列
切片 2  发现         ──► 能搜/粘线索，开拆解
切片 3  拆解         ──► 五层拆完，生成结构模型与多条选题
切片 4  选题         ──► 三格校验、搜索筛选、批量
切片 5  工单         ──► 状态机、钩子、派工回收
切片 6  发布与排产   ──► 发布前检查、两轮数据、周视图
切片 7  复盘归因     ──► 漏斗、三条回写、评论洞察
切片 8  今日与设置   ──► 概览、回收站、导入导出、Agent 协同
```

**每个切片的完成定义（DoD）**：
1. 前端页面在 DSH 里可操作，行为与原型一致
2. 它需要的接口全部实现，并有单测
3. 数据落进 SQLite，重启 DSH 后仍在
4. 在隔离 `DSH_HOME` 沙箱里手动走通该切片
5. 单独一个提交

---

## 1. 技术前提（已核实）

| 事项 | 结论 | 依据 |
|---|---|---|
| SQLite | **`node:sqlite` 内置可用**（Node 24.21 / Electron 44.7），零依赖零编译 | 在 DSH 运行时实跑 `DatabaseSync` 通过 |
| 存储后端契约 | `StorageBackend.kv.open(descriptor) → KvUnit`，六方法 | `dsh-storage/src/backend.ts` |
| 表名规则 | `^[a-z][a-z0-9_]*$` | `UNIT_NAME_RE` |
| **前端主面板注册** | `ctx.slots.inject('main', () => ctx.slots.register({ name:'main', key:<id> }, Comp))` | `vyra-media-desk/dist/client.js:862` |
| **侧栏入口注册** | `ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({ name:'sidebar.panellist', id, order, label }, Icon))` | 同上 |
| 插件路由 | `webServer.register` 的 `prefix` handler 收到完整 pathname | `workbench/lib/routes.mjs` |
| Agent Reach | CLI + Skill，`agent-reach <渠道> <动作>` | 官方 README |

这两行前端注册代码**直接抄 media-desk**，是全仓库唯一经过验证的可运行写法：

```js
// client/index.jsx 的 apply
const KEY = 'media-studio'
ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: KEY }, MediaStudioPage))
ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
  { name: 'sidebar.panellist', id: KEY, order: 6, label: () => t('自媒体工作台') },
  Icon,
))
```

---

## 2. 存储：优先挂宿主枢纽，失败自动降级

```js
// lib/backend/index.js
export function openBackend(ctx) {
  const file = join(dshHome(), 'storages', 'media_studio.db')
  const sqlite = createSqliteBackend({ file })
  // 优先：挂到宿主存储枢纽，让领域层按名字找到它
  try {
    const unmount = ctx.storage?.mount?.('sqlite', sqlite)
    if (typeof unmount === 'function') return { backend: sqlite, mounted: true, unmount }
  } catch (err) {
    ctx.logger?.info?.('media-studio: storage.mount 不可用，改为自持后端', err)
  }
  // 降级：自己持有实例，领域层拿到的仍是同一个 KvUnit 接口
  return { backend: sqlite, mounted: false }
}
```

两条路业务层零差异——`store.js` 只面对 `KvUnit`。

SQLite 后端实现见下（**P1 落地时直接采用**）：

```js
// lib/backend/sqlite.js
import { DatabaseSync } from 'node:sqlite'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'

export function createSqliteBackend({ file }) {
  mkdirSync(dirname(file), { recursive: true })
  const db = new DatabaseSync(file)
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = NORMAL')
  db.exec(`CREATE TABLE IF NOT EXISTS _unit (key TEXT PRIMARY KEY, value TEXT NOT NULL);
           CREATE TABLE IF NOT EXISTS records (tbl TEXT NOT NULL, key TEXT NOT NULL, body TEXT NOT NULL,
                                               PRIMARY KEY (tbl, key));
           CREATE INDEX IF NOT EXISTS idx_records_tbl ON records(tbl);`)
  let openUnit = null

  const api = {
    kv: {
      async open(descriptor) {
        if (openUnit === descriptor.name) throw new Error(`unit ${descriptor.name} already open`)
        const get = db.prepare('SELECT value FROM _unit WHERE key = ?')
        const put = db.prepare('INSERT INTO _unit (key,value) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
        const all = db.prepare('SELECT tbl,key,body FROM records')
        const one = db.prepare('SELECT body FROM records WHERE tbl = ? AND key = ?')
        const ins = db.prepare('INSERT INTO records (tbl,key,body) VALUES (?,?,?) ON CONFLICT(tbl,key) DO UPDATE SET body = excluded.body')
        const del = db.prepare('DELETE FROM records WHERE tbl = ? AND key = ?')

        const stamp = get.get('version')
        if (stamp === undefined) put.run('version', String(descriptor.version))
        else if (Number(stamp.value) !== descriptor.version
          && !(descriptor.compatibleVersions ?? []).includes(Number(stamp.value))) {
          const err = new Error(`version-mismatch:${stamp.value}->${descriptor.version}`)
          err.code = 'version-mismatch'
          throw err
        }

        openUnit = descriptor.name
        const guard = () => { if (openUnit !== descriptor.name) { const e = new Error('closed'); e.code = 'closed'; throw e } }

        return {
          async loadAll() {
            guard()
            const tables = {}
            for (const name of descriptor.tables) tables[name] = {}
            for (const row of all.all()) {
              if (!tables[row.tbl]) continue
              try { tables[row.tbl][row.key] = JSON.parse(row.body) } catch { /* 坏文档读作缺失 */ }
            }
            const g = one.get('_global', 'global')
            return { tables, global: g ? JSON.parse(g.body) : null }
          },
          async putRecord(table, key, value) {
            guard()
            if (!descriptor.tables.includes(table)) throw new Error(`unknown table ${table}`)
            ins.run(table, key, JSON.stringify(value))
          },
          async deleteRecord(table, key) { guard(); del.run(table, key) },
          async deleteRecords(table, keys) {
            guard()
            db.exec('BEGIN')
            try { for (const k of keys) del.run(table, k); db.exec('COMMIT') }
            catch (err) { db.exec('ROLLBACK'); throw err }
          },
          async setGlobal(value) {
            guard()
            if (!descriptor.hasGlobal) throw new Error('no global slot')
            ins.run('_global', 'global', JSON.stringify(value))
          },
          async close() { if (openUnit === descriptor.name) openUnit = null },
        }
      },
    },
    async close() {
      try { db.exec('PRAGMA wal_checkpoint(TRUNCATE)') } catch {}
      db.close()
    },
  }
  return api
}
```

**契约要点**（来自 `backend.ts` 注释，逐条对齐）：`loadAll` 返回每个声明表（可为空）、重复 open 拒绝、删除幂等、`deleteRecords` 单事务、关闭后报 `closed`、版本不符报 `version-mismatch`。

---

## 3. 切片清单（每片 = 前端 + 后端 + 测试）

### 切片 1 · 账号与资产（4 人天）

**前端**
- `pages/account.jsx` 画像页：定位句三格、支柱（挂受众）、红线、事实列表
- `pages/assets.jsx` 资产库：受众 / 角度 / 钩子 / 系列 四个标签，各自 CRUD 与使用计数
- 壳：`client/index.jsx` 注册 `main` 与 `sidebar.panellist`，内部导航挂八个页签（其余先占位）

**后端**
- `backend/sqlite.js` + 单测（六个方法、版本、并发、关闭）
- `domain.js` 全量声明（12 表；先建表，未用的先空着）
- `rules/account.js`（定位句三格、支柱必须挂受众、红线 ≥1）
- `rules/assets.js`（四类资产校验 + 删除时清引用）
- 路由：`GET /state`、`/accounts*`、`/personas*`、`/angles*`、`/hooks*`、`/series*`
- `store.js` 基础方法 + `collectReferences`

**DoD**：建账号 → 定位句缺格被拒 → 建 4 类资产 → 关掉 DSH 重开，数据还在 → 打开 `.db` 能看到记录

---

### 切片 2 · 发现（3 人天）

**前端** `pages/discover.jsx`：搜索框、线索表（抓取失败原因可见）、开拆解、直接变选题、改删

**后端**
- `bridge/agent-reach.js`：`probe / search / read`，全部收敛成 `{ blocked }` 不抛
- `rules/`：URL 去重
- 路由：`/discoveries*`、`POST /discoveries/probe`、`POST /discoveries/:id/to-idea`

**DoD**：未装 Agent Reach 时给指引；装了能搜到并入库；同 URL 不重复；删线索时列出受影响的拆解

---

### 切片 3 · 拆解（4 人天）

**前端** `pages/teardown.jsx`：左侧五层导航（带完成态）、右侧表单、结构模型预览、按受众生成多条选题

**后端**
- `rules/teardown.js`：`missingLayers`、`buildStructureModel`
- 路由：`/teardowns*`、`POST /:id/complete`、`POST /:id/split`

**DoD**：五层不满时列出缺哪几处；完成后产出结构模型；多选受众生成多条选题且来源可点回

---

### 切片 4 · 选题（3 人天）

**前端** `pages/ideas.jsx`：搜索、按受众筛选、批量选择、七列表、三格校验红字

**后端**
- `rules/idea.js`：`validateIdea`、`nextIso`、`isDangling`
- 路由：`/ideas*`、`POST /ideas/bulk`

**DoD**：输入「职场人/效率低」被字段级拦截；批量转工单；删来源后选题标红

---

### 切片 5 · 工单（4 人天）

**前端** `pages/drafts.jsx`：五列看板、工单抽屉（钩子库/正文/系列/派工回收）

**后端**
- `rules/draft.js`：`canTransition`、`validateHook`
- `bridge/media-desk.js`：派工写 `tags: [..., 'studio:<id>']`，回收按该前缀匹配
- 路由：`/drafts*`、`POST /:id/dispatch`、`POST /:id/collect`

**DoD**：不能跳级；无钩子不能派工；派工后 media-desk 里能看到卡；回收幂等

---

### 切片 6 · 发布与排产（4 人天）

**前端** `pages/publish.jsx` + `pages/calendar.jsx`：六步清单、两轮数据录入、周视图 + 待排队列

**后端**
- `rules/publish.js` + `rules/sensitive.js`（**内置简表**）
- 路由：`/publishes*`、`POST /:id/check`

**DoD**：标题含「保证/100%/根治」被拦住；排到某天后落在对应天；改期生效

---

### 切片 7 · 复盘归因（4 人天）

**前端** `pages/review.jsx`：漏斗、两轮读数、评论洞察、三条回写复选框 + 回写记录 + 逐条撤销

**后端**
- `rules/attribution.js`：`huntFunnel`、`planWriteBack`、`undoWriteBack`
- 路由：`/attributions*`、`POST /:id/writeback`

**DoD**：诊断出掉得最狠的一跳；勾两条回写后画像 +1 且两条选题 +2；撤销一条只回滚那一条且列表重排

---

### 切片 8 · 今日与设置（2 人天）

**前端** `pages/today.jsx` + `pages/trash.jsx`：六段流程计数、今日三件事、链路完整性、回收站

**后端**
- `prompt.js` 系统提示段、`tools.js` Agent 工具集、技能 `media-studio`
- 路由：`/trash*`、`/export`、`/import`

**DoD**：概览数字随数据变化；删除进回收站可恢复；导出再导入一致；Agent 能通过工具读写且被同一套校验约束

---

## 4. 参考代码索引

| 要写的东西 | 看哪里 | 抄什么 |
|---|---|---|
| 主面板 + 侧栏注册 | `vyra-media-desk/dist/client.js:862` | `slots.inject` + `slots.register` 两行 |
| 路由与围栏 | `workbench/lib/routes.mjs`、`fence.mjs` | 围栏先于读体、256 KiB 截断、错误信封、不返回栈 |
| 领域规则组织 | `workbench/lib/schema.rules.mjs` | 规则与 IO 分离、可单测 |
| 外部抓取与失败处理 | `media-desk/src/harvest.js` | 失败收敛、`blocked` 语义 |
| 交稿握手 | `media-desk/src/ops.js`（`applyOps`、`ITEM_FIELDS`）、`store.js`（mtime 比对） | 纯函数 ops + 回执；读盘前比对 mtime |
| 工具定义 | `workbench/lib/tools.mjs` | 返回 `{ ok, data, errors }` 不抛 |
| 插件清单与 locale | `workbench/package.json`、`locale/zh.json` | bundle patch + client 段 |

---

## 5. 前端实现约定

- **组件**：纯函数组件 + hooks，不引外部 UI 库；基础控件自写（`ms-` 前缀）
- **样式**：只用 `--dsw-alias-*` 主题令牌；不写死颜色，深色模式自动适配
- **状态**：页面内局部 state；跨页共享走一个轻量 context（当前账号、计数）
- **请求**：统一 `api(path, init)` 封装，自动带 `origin` 同源与错误信封解析
- **占位**：切片 1 时其余页签显示「本切片未实现」，逐个替换
- **资源**：所有定时器/监听在 `ctx.effect` 里注册并返回清理

---

## 6. 测试与验收

| 层级 | 内容 |
|---|---|
| 后端单测（每切片） | sqlite 六方法；该切片的 `rules/*` 全部边界与拒绝用例 |
| 路由单测 | 围栏四种拒绝、body 截断、未知路由 |
| 桥接单测 | Agent Reach 未装/超时/空壳；media-desk 找不到回链 |
| 前端验收 | 每个切片结束在沙箱 `DSH_HOME` 里手动点一遍该页 |
| 端到端（切片 8） | 线索 → 拆解 → 选题 → 工单 → 发布 → 归因 → 回写 → 撤销 |

---

## 7. 节奏

```
切片1  切片2  切片3  切片4  切片5  切片6  切片7  切片8
4d     3d     4d     3d     4d     4d     4d     2d     共 28 人天
 │      │      │      │      │      │      │      │
 账号    发现    拆解    选题    工单    发布    归因    收尾
 资产                            回收    排产
```

每个切片一个提交：`feat(media-studio): slice<n> <页面名>`。

**第 1 个切片就能看到真实界面**，而不是等 28 天后才看到第一屏。

---

## 8. 已确认的两个决定

1. **存储**：优先 `ctx.storage.mount('sqlite', ...)` 挂宿主枢纽，不可用时自动降级为自持实例（业务层零差异）
2. **交稿回链**：借道 media-desk 灵感卡的 `tags`，格式 `studio:<draftId>`，不改 media-desk 源码