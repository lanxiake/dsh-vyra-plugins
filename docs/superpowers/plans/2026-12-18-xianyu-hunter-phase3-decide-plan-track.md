# 闲鱼猎手第 3 期 · 决策、方案、跟踪 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 让一个课题走完七阶段：决策页给出机会分与只引用真实数字的 AI 草稿，用户选「做 / 观望 / 放弃」+ 理由后留档并自动调整复采频率；方案页按商品形态（资源 / 工具 / 代办服务 / 其他）出三套标题 + 介绍并逐项检查必答项与风险用语；跟踪页可改复采频率、建课题级告警规则、看决策当时 vs 现在的复盘表。定时自动采集改为按课题跑完整三步（含详情），交付方式支持按需 AI 归类。

**Architecture:** 新增 4 个纯函数模块——`lib/plan-forms.js`（形态规格、必答检查、模板方案）、`lib/decisions.js`（快照、决策记录、复盘对比、只追加的 `decisions.jsonl`）、`lib/decide-ai.js`（事实清单、草稿提示词与解析、可疑数字检测）、`lib/delivery-ai.js`（交付方式 AI 归类提示词与解析）；`watch.js` 增加课题级报告 `topicReport`，`topic-jobs.js` 增加 `pickAutoRun` 与 `onDone` 收尾钩子；`index.js` 只做接线与 8 个新 RPC。前端新增 `lib/ui/40-lifecycle.js`（`DecideStage` / `PlanStage` / `TrackStage`），旧的逐词方案与逐词监控收进开关。

**Tech Stack:** Node ≥ 22（ESM，`node:assert/strict` 自写测试，无测试框架）；前端为 `lib/ui/NN-*.js` 片段经 `scripts/build-client.mjs` 拼成 `lib/client.js`（React，`h = React.createElement`）；UI 冒烟用 jsdom（来自 `~/.dsh/profiles/desktop/node_modules`）；RPC 测试用 `tests/fixtures/fake-collect.mjs` 假采集器 + 假模型（`ctx.get('llm')`）。

## Global Constraints

- 插件目录：`plugins/dsh-vyra-xianyu-hunter`（下文路径都相对它，命令都在它下面执行，除非写明「仓库根」）。
- Shell 是 Windows PowerShell 5：不用 `&&` 串命令（用 `;` 或分行），不用 `\"` 转义；需要捕获原生命令 stderr 时用 `cmd /c "... 2>&1"`。
- 仓库里有大量其他插件的未提交改动：**只能按显式路径提交**，`git add -- <路径>` + `git commit -m "..." -- <路径>`；禁止 `git add -A`、`git add .`、`git commit -a`。
- 改了 `lib/ui/*.js` 必须跑 `node scripts/build-client.mjs` 重新生成 `lib/client.js`，并和片段一起提交；`npm test` 第一步是 `build-client.mjs --check`。
- 每个新函数写函数级注释（JSDoc）；注释只写代码看不出的约束。
- 不让模型编造：决策草稿只能引用事实清单里出现过的数字，草稿里出现清单外的数字（0–10 的小整数除外）要在界面上标「可能是模型编的」；交付方式 AI 归类给出的卖点原话必须能在商品文字里找到，否则丢弃。
- 模型不可用时任何一步都不阻断：草稿不出（只给分）、方案走模板、交付方式保持规则归类。
- 决策只追加，不改不删；`topics.json` 里的 `decision` 只存最新一条的引用。
- 版本号：本期结束时 `package.json` 为 `0.8.0`。

## 背景：第 2 期现状（写计划时核对过）

- 0.7.0 已上线：两步采集后台任务（`topics.collect` / `collectStatus`）、详情全字段、课题分析页（10 个指标 + 分布 + 头部卖家 + 环比 + 5 维机会分）、抽屉栈。
- 决策阶段页面只是把分析页再挂一遍；方案 / 跟踪阶段挂的是旧逐词页面（顶部切换搜索词）。
- 卖家的交付方式只有规则归类（`analysis.js` 的 `deliveryOf`）。
- 定时自动采集 `autoCollectTick` 只按研究对象搜索，不判定、不抓详情；告警 `evaluateAll` 只有逐词报告，而且是在搜索后立刻评估（判定和详情还没跑）。
- 现有缺陷：`evaluateAll` 保存规则时重新从磁盘读 `state.watches()`，`dueAlerts` 写在内存对象上的 `lastFiredAt` 被丢掉，节流失效——本期一并修掉（RPC 测试里第二次评估应产生 0 条告警）。
- `plan.js` 的方案只有「资源类」一种写法，必答项固定为「怎么买 / 多久到 / 给什么 / 能否退」，代办服务也被要求写「网盘」。
- 工作区里还有第 2 期验收后的**未提交**修正（Task 0 先提交）：详情空结果报错、分析 / 采集页细节、`topics-ui-check` 补充等 13 个文件，以及未跟踪的 `README.en.md` 和第 2 期计划文档。

## 已确认的设计决策

| 决策 | 取值 |
|---|---|
| 决策选项 | 做 / 观望 / 放弃 + 一句理由（≤ 200 字，必填）；记录带当时的指标快照、机会分、草稿原文 |
| 决策联动 | 做 → `cadence: daily`、`status: researching`、进「方案」；观望 → `every3d`、`watching`、进「跟踪」；放弃 → `off`、`dropped`、进「跟踪」；频率同步到课题下各搜索词的研究对象（`off` → `manual`） |
| AI 草稿 | 按需点「生成草稿」；只给事实清单；输出 `{suggest, summary, bullets, gaps}`；可疑数字列出来让用户核对；草稿的建议会预选决策按钮，但必须用户自己写理由才能保存 |
| 方案形态 | 取课题意图的 `form`：资源 / 工具 / 代办服务 / 其他；各形态有自己的必答项、风险用语、售后说法、素材槽位；服务类不写网盘、不许「包过」 |
| 方案来源 | 仿写样本取直接竞品里有详情正文的商品；定价参考直接竞品 P25 / P50 / P75；有模型走 AI，否则模板；结果缓存 `topic-plans.json`，`refresh: true` 重新生成 |
| 交给发布插件 | 仍在「逐词方案（旧）」里做，课题方案页只出文案与复制 Markdown |
| 复盘 | 最近一次决策的快照 vs 现在，9 个指标逐行对比，按「越高越好 / 越低越好」标变好 / 变差 / 持平（变化 < 5% 算持平），每行可点开口径抽屉 |
| 课题告警 | 规则挂 `topicId`，指标只能是直接竞品指标（`TOPIC_METRICS`）；每轮采集三步全部结束后（`onDone`）统一评估并推送 |
| 旧逐词规则 | 不改写成课题规则（指标口径不同），跟踪页只提示「另有 N 条逐词规则」，在「逐词监控（旧）」里管理 |
| 自动采集 | 每次 tick 最多跑一个到期课题的完整三步；不属于任何课题的旧研究对象仍按原方式逐词搜索 |
| 交付方式 AI 归类 | 分析页按钮按需触发，最多 20 个卖家，结果按课题缓存 `delivery-cache.json`，卖家卡标「AI 归类 / 规则归类」 |
| 盯梢对象 | 跟踪页只展示（最近一次采样的想要 / 价格），本期不做新增入口 |

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `lib/plan-forms.js` | 新 | `FORMS`、`FORM_SPECS`、`formOf`、`specOf`、`checkPlanText`、`formPrompt`、`templatePlans` |
| `lib/plan-ai.js` | 改 | `buildPlanMessages` 按形态写必答项与售后 |
| `lib/plan.js` | 改 | `buildPlan` / `buildTitles` / `buildDesc` / `validateDraft` 按形态 |
| `tests/plan-forms-test.mjs` | 新 | 形态规格、必答检查、模板、提示词 |
| `lib/decisions.js` | 新 | 快照、决策记录、复盘对比与总结、`createDecisionLog` |
| `lib/decide-ai.js` | 新 | `factsOf`、`buildDraftMessages`、`parseDraft`、`unverifiedNumbers`、`draftText` |
| `lib/delivery-ai.js` | 新 | `sellerTexts`、`buildDeliveryMessages`、`parseDelivery` |
| `lib/analysis.js` | 改 | `buildTopicAnalysis({ deliveryAi })`，卖家带 `deliverySource` |
| `lib/watch.js` | 改 | 课题指标标签、`TOPIC_METRICS`、`topicReport`；告警按 `topicId` 找报告 |
| `lib/topic-jobs.js` | 改 | `pickAutoRun`；`createTopicJobs({ onDone })` |
| `tests/decide-track-test.mjs` | 新 | 上面 6 个模块的纯函数测试 |
| `tests/topic-jobs-test.mjs` | 改 | 覆盖 `onDone` |
| `lib/store.js` | 改 | `delivery-cache.json`、`topic-plans.json` 读写 |
| `lib/index.js` | 改 | 接线；8 个新 RPC；自动采集按课题；`evaluateAll` 加课题报告并修节流 |
| `tests/topics-decide-rpc-test.mjs` | 新 | 假采集器 + 假模型端到端 |
| `package.json` | 改 | 版本 0.8.0、描述、登记 4 个新测试 |
| `lib/ui/00-head.js` | 改 | 决策按钮、方案卡、复盘色、规则表单样式 |
| `lib/ui/30-analysis.js` | 改 | `ScoreCard` 抽出共用；卖家卡标归类来源；「AI 归类交付方式」按钮 |
| `lib/ui/40-lifecycle.js` | 新 | `DecideStage`、`PlanStage`、`TrackStage` |
| `lib/ui/50-panel.js` | 改 | 决策 / 方案 / 跟踪挂新页面；`legacyView` 开关（分析 / 方案 / 跟踪各一个） |
| `tests/topics-ui-check.mjs` | 改 | 三个新阶段的点击走查 |
| `README.md`、`README.en.md`、设计文档 | 改 | 第 3 期功能、数据文件与口径 |

## 如何应用本计划里的补丁

修改已有文件的步骤给出的是统一 diff（路径相对仓库根）。做法：把代码块内容原样存成 `$env:TEMP\p3.patch`（UTF-8 无 BOM、LF 换行），在**仓库根**执行：

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
git apply --check --whitespace=nowarn $env:TEMP\p3.patch
git apply --whitespace=nowarn $env:TEMP\p3.patch
```

`--check` 不报错再正式应用。若因工作区又有新改动导致打不上，按 diff 的 `-`/`+` 行手工改，改完以该任务的测试为准。新建文件的步骤给出完整内容，直接写入。每个文件在整份计划里只出现一次补丁（`lib/index.js`、`package.json` 都集中在 Task 3）。

---

### Task 0: 提交第 2 期验收后的修正与文档

**Files:**
- Commit only（不改代码）：`README.md`、`lib/analysis.js`、`lib/client.js`、`lib/collect.js`、`lib/details.js`、`lib/ui/20-topics.js`、`lib/ui/30-analysis.js`、`lib/ui/50-panel.js`、`package.json`、`tests/analysis-test.mjs`、`tests/collect-details-test.py`、`tests/details-test.mjs`、`tests/topics-ui-check.mjs`；未跟踪的 `README.en.md`；仓库根的 `docs/superpowers/plans/2026-12-18-xianyu-hunter-phase2-collect-analyze.md` 与本计划 `docs/superpowers/plans/2026-12-18-xianyu-hunter-phase3-decide-plan-track.md`

**Interfaces:**
- Produces：后续所有补丁都以这次提交后的文件为基准。

- [ ] **Step 1: 确认待提交范围**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
git status --short -- plugins/dsh-vyra-xianyu-hunter docs/superpowers/plans
```

Expected：上面列出的 13 个 `M`，加 `?? plugins/dsh-vyra-xianyu-hunter/README.en.md` 、`?? docs/superpowers/plans/2026-12-18-xianyu-hunter-phase2-collect-analyze.md` 与本计划文件（`rendered-panel.html` 已被 `.gitignore` 忽略）。注意工作区里的 `package.json` 改动是把 `"README.en.md"` 从 `files` 数组里删掉；若这不是你想要的，提交前先把那一行加回去（不影响后续补丁，Task 3 的补丁不碰 `files`）。若这些文件已被提交（状态为空），跳到 Step 4。

- [ ] **Step 2: 跑基线**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-xianyu-hunter
npm test
node tests/ui-check.mjs
node tests/topics-ui-check.mjs
```

Expected：`npm test` 退出码 0；ui-check 以「UI 检查全部通过」结束；topics-ui-check 36 项全部 `✓`，最后一项「✓ 无 React 报错」。

- [ ] **Step 3: 按显式路径提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$code = @('README.md','lib/analysis.js','lib/client.js','lib/collect.js','lib/details.js','lib/ui/20-topics.js','lib/ui/30-analysis.js','lib/ui/50-panel.js','package.json','tests/analysis-test.mjs','tests/collect-details-test.py','tests/details-test.mjs','tests/topics-ui-check.mjs') | ForEach-Object { "$P/$_" }
git add -- $code
git commit -m "fix(hunter): 第 2 期验收后的修正（详情空结果报错、分析与采集页细节）" -- $code
$docs = @("$P/README.en.md",'docs/superpowers/plans/2026-12-18-xianyu-hunter-phase2-collect-analyze.md','docs/superpowers/plans/2026-12-18-xianyu-hunter-phase3-decide-plan-track.md')
git add -- $docs
git commit -m "docs(hunter): 英文 README 与第 2、3 期实施计划" -- $docs
```

- [ ] **Step 4: 确认干净**

```powershell
git status --short -- plugins/dsh-vyra-xianyu-hunter docs/superpowers/plans
```

Expected：没有输出。

---

### Task 1: 按商品形态出方案

**Files:**
- Create: `lib/plan-forms.js`、`tests/plan-forms-test.mjs`
- Modify: `lib/plan-ai.js`、`lib/plan.js`

**Interfaces:**
- Produces：
  - `FORMS = ['resource','tool','service','other']`；`FORM_SPECS[form] = { label, must: [{key, label, re}], risky: [{label, re}], license: boolean, afterSale, titleSuffixes: string[], slots: [{title, note}] }`
  - `formOf(form) -> form`（未知回落 `'other'`）；`specOf(form) -> spec`
  - `checkPlanText(text, form) -> { answers: [{key, label, ok}], missing: string[], risks: string[] }`（`risks` 只查该形态的 `risky`）
  - `formPrompt(form) -> { must: '必须回答：…。', afterSale, extra: string[] }`
  - `templatePlans({ name, form, price }) -> [{ key: 'A'|'B'|'C', angle, title, desc }]`（三套都通过该形态的必答检查、没有风险用语）
  - `buildPlanMessages({ ..., form = 'resource' })`、`buildPlan({ ..., form = 'resource' })` 返回值带 `form`；`validateDraft` 的必答项按 `source.form`

- [ ] **Step 1: 写失败的测试**

写入 `tests/plan-forms-test.mjs`：

````js
// 第 3 期：按形态出方案——必答项、服务类「包过」风险、模板三套、plan.js 形态分支、提示词随形态变。
import assert from 'node:assert/strict'
import { FORMS, checkPlanText, formOf, formPrompt, specOf, templatePlans } from '../lib/plan-forms.js'
import { buildPlan, validateDraft } from '../lib/plan.js'
import { buildPlanMessages } from '../lib/plan-ai.js'

/* 1. 形态兜底 */
assert.deepEqual(FORMS, ['resource', 'tool', 'service', 'other'])
assert.equal(formOf('service'), 'service')
assert.equal(formOf('奇怪'), 'other')
assert.equal(formOf(undefined), 'other')

/* 2. 必答项：资料 4 项、软件多「运行环境」、服务换成流程类 4 项 */
assert.deepEqual(specOf('resource').must.map((m) => m.label), ['怎么买', '多久到', '给什么', '能否退'])
assert.deepEqual(specOf('tool').must.map((m) => m.label), ['怎么买', '多久到', '给什么', '能否退', '运行环境'])
assert.deepEqual(specOf('service').must.map((m) => m.label), ['服务流程', '交付周期', '买家需提供什么', '不成功怎么办'])
assert.deepEqual(specOf('other').must.map((m) => m.label), ['怎么买', '给什么', '售后'])
assert.deepEqual(specOf('service').slots.map((s) => s.title), ['服务流程图', '案例截图', '价格表'])

const resourceText = '标价 9.9 可以直接拍。拍下后发网盘链接，看到就发，当天内给你。虚拟内容不退不换。'
const r = checkPlanText(resourceText, 'resource')
assert.deepEqual(r.missing, [])
assert.deepEqual(r.risks, [])
assert.deepEqual(checkPlanText(resourceText, 'tool').missing, ['运行环境'])

/* 3. 服务类：缺项逐条指出；「包过」「100% 过审」被标风险，资料类不标 */
const serviceBad = '小程序代上架，包过！100%过审，拍下就行。'
const s = checkPlanText(serviceBad, 'service')
assert.deepEqual(s.missing, ['服务流程', '交付周期', '买家需提供什么', '不成功怎么办'])
assert.equal(s.risks.length, 1)
assert.match(s.risks[0], /包过/)
assert.deepEqual(checkPlanText(serviceBad, 'resource').risks, [])
const serviceOk = '服务流程：① 发需求 ② 准备资料。交付周期 3 个工作日。你需要提供营业执照。被拒免费改到通过。'
assert.deepEqual(checkPlanText(serviceOk, 'service').missing, [])

/* 4. 模板三套：角度固定、每套都答全本形态必答项、服务类不出现网盘 */
for (const form of FORMS) {
  const plans = templatePlans({ name: '微信小程序代上架', form, price: { entry: 89, main: 99 } })
  assert.deepEqual(plans.map((p) => [p.key, p.theme]), [['A', '功能流'], ['B', '痛点流'], ['C', '价格流']])
  for (const p of plans) {
    const c = checkPlanText(`${p.title}\n${p.desc}`, form)
    assert.deepEqual(c.missing, [], `${form} ${p.key} 缺 ${c.missing.join('、')}`)
    assert.deepEqual(c.risks, [], `${form} ${p.key} 有风险`)
    assert.ok([...p.title].length <= 30, p.title)
  }
  if (form === 'service') assert.ok(plans.every((p) => !/网盘/.test(p.title + p.desc)), '服务类不写网盘')
}
assert.match(templatePlans({ name: 'x', form: 'resource', price: { entry: 4.5 } })[2].title, /^4\.5元/)
assert.ok(!templatePlans({ name: 'x', form: 'resource', price: null })[2].title.includes('null'))

/* 5. plan.js：默认（旧逐词方案）仍是资料口径；服务形态不写网盘、不查许可，交接校验按服务必答项 */
const report = { latest: { priceP25: 80, priceMedian: 99, priceP75: 150, sampled: 20 } }
const legacy = buildPlan({ subject: { id: 'k1', type: 'keyword', name: '小红书下载' }, report, inventory: [] })
assert.equal(legacy.form, 'resource')
assert.ok(legacy.titles.some((t) => t.includes('拍下发网盘')))
assert.match(legacy.compliance.licenseWarning, /许可/)
const svc = buildPlan({ subject: { id: 'k2', type: 'keyword', name: '小程序代上架' }, report, inventory: [], form: 'service' })
assert.equal(svc.form, 'service')
assert.ok(!svc.titles.some((t) => t.includes('网盘')), svc.titles.join(' | '))
assert.ok(!svc.desc.includes('网盘'))
assert.equal(svc.compliance.licenseWarning, null)
const svcCheck = validateDraft({ ...svc, draft: { ...svc.draft, images: ['C:/a.png'] } }, () => true)
assert.equal(svcCheck.ok, true, svcCheck.issues.join('；'))
const svcBad = validateDraft({ ...svc, draft: { ...svc.draft, desc: '包过，拍下就行', images: ['C:/a.png'] } }, () => true)
assert.equal(svcBad.ok, false)
assert.ok(svcBad.issues.some((i) => i.includes('服务流程')))
assert.ok(svcBad.issues.some((i) => i.includes('包过')))

/* 6. 提示词随形态变 */
const fp = formPrompt('service')
assert.equal(fp.must, '必须回答：服务流程、交付周期、买家需提供什么、不成功怎么办。')
const msgs = buildPlanMessages({ keyword: '小程序代上架', samples: [{ title: 't', want: 1, price: 99 }], price: { entry: 89, main: 99 }, form: 'service' })
assert.ok(msgs.system.includes('必须回答：服务流程'))
assert.ok(msgs.system.includes('「包过」'))
assert.ok(!msgs.user.includes('不退不换'))
assert.ok(msgs.user.includes('商品形态：代办服务'))
const def = buildPlanMessages({ keyword: '闲鱼客服', samples: [{ title: 't', want: 1, price: 5 }], price: {} })
assert.ok(def.system.includes('必须回答：怎么买、多久到、给什么、能否退'))
assert.ok(def.user.includes('不退不换'))

console.log('plan-forms-test ok')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/plan-forms-test.mjs
```

Expected：`Error [ERR_MODULE_NOT_FOUND]: Cannot find module` 指向 `lib/plan-forms.js`。

- [ ] **Step 3: 新建 `lib/plan-forms.js`**

写入 `lib/plan-forms.js`：

````js
// 本文件是纯函数，禁止 IO、不 import 其它 lib（plan.js 会 import 它）。
// 责任：按商品形态（虚拟资料 / 工具软件 / 代办服务 / 其他）给出方案的必答项、合规规则、素材槽位与模板文案。
//
// 为什么要分形态：「拍下发网盘」「虚拟内容不退不换」只对资料、软件成立；
// 代办服务买家关心的是流程、周期、要提供什么、没办成怎么办，而且绝不能写「包过」。

export const FORMS = Object.freeze(['resource', 'tool', 'service', 'other'])

/** 资料 / 软件共用的四个必答项（正则沿用 plan.js 交接校验的口径） */
const GOODS_MUST = [
  { key: 'how', label: '怎么买', re: /直接拍|可以直接拍|立即购买|拍下|下单/ },
  { key: 'when', label: '多久到', re: /当天|小时|分钟|看到就发|尽快|秒发|自动发/ },
  { key: 'what', label: '给什么', re: /发你|发交付|网盘|文件|说明|教程|安装包|资料/ },
  { key: 'refund', label: '能否退', re: /不退|退换|退款/ },
]

/** 服务类专属风险：承诺结果 */
const PASS_RISK = { label: '承诺结果（「包过」「100% 过审」，服务类不能保证结果）', re: /包过|100\s*%\s*过|百分百过|保证通过|必过|稳过/ }

export const FORM_SPECS = Object.freeze({
  resource: {
    label: '虚拟资料',
    must: GOODS_MUST,
    risky: [],
    license: true,
    afterSale: '虚拟内容，发出后不退不换（不可改写成可退）',
    titleSuffixes: [' 拍下发网盘 说明写得很细 照着做就行', ' 拍下发网盘 附说明', ' 拍下发网盘'],
    slots: [
      { title: '封面图', note: '把资料名写大，配一张真实内页截图' },
      { title: '资料目录截图', note: '目录或文件列表，让买家知道拿到什么' },
      { title: '交付示意', note: '拍下后怎么收到（网盘 / 自动发货）一张图说清' },
    ],
  },
  tool: {
    label: '工具软件',
    must: [...GOODS_MUST, { key: 'env', label: '运行环境', re: /Windows|Win|Mac|安卓|Android|苹果|iOS|电脑|手机|浏览器|系统/ }],
    risky: [],
    license: true,
    afterSale: '虚拟内容，发出后不退不换（不可改写成可退）',
    titleSuffixes: [' 电脑端可用 双击运行 附使用说明', ' 电脑端可用 附说明', ' 电脑端可用'],
    slots: [
      { title: '封面图', note: '软件主界面截图，标出核心功能' },
      { title: '运行截图', note: '3–5 步操作截图，箭头标顺序' },
      { title: '功能清单', note: '逐条列出能做什么、支持什么系统' },
    ],
  },
  service: {
    label: '代办服务',
    must: [
      { key: 'flow', label: '服务流程', re: /流程|步骤|第一步|①|1[.、]/ },
      { key: 'cycle', label: '交付周期', re: /工作日|天内|小时内|周期|当天|几天/ },
      { key: 'need', label: '买家需提供什么', re: /提供|准备|需要你|资料|材料|账号|证件/ },
      { key: 'fail', label: '不成功怎么办', re: /不成功|未通过|没通过|被拒|驳回|退款|免费改|重新提交/ },
    ],
    risky: [PASS_RISK],
    license: false,
    afterSale: '服务类：按约定流程交付；没办成按事先写明的规则处理（免费改 / 退部分费用），不承诺结果',
    titleSuffixes: [' 流程透明 进度随时同步 被拒免费改', ' 流程透明 被拒免费改', ' 流程透明'],
    slots: [
      { title: '服务流程图', note: '从下单到交付的 4–6 步，每步写清谁做什么' },
      { title: '案例截图', note: '成功案例（打码），证明做过' },
      { title: '价格表', note: '不同档位分别包含什么、多久交付' },
    ],
  },
  other: {
    label: '其他',
    must: [
      { key: 'how', label: '怎么买', re: /直接拍|可以直接拍|立即购买|拍下|下单/ },
      { key: 'what', label: '给什么', re: /发你|发交付|提供|包含|给你|交付/ },
      { key: 'after', label: '售后', re: /售后|不退|退款|退换|有问题/ },
    ],
    risky: [],
    license: false,
    afterSale: '按商品实际情况写清售后（能不能退、出问题找谁）',
    titleSuffixes: [' 说明写得很细 拍前可问', ' 附说明', ' 可直接拍'],
    slots: [
      { title: '封面图', note: '真实图，别用拼图' },
      { title: '细节图', note: '交付物或服务过程的细节' },
    ],
  },
})

/** 未知形态一律按 other */
export function formOf(form) {
  return FORMS.includes(form) ? form : 'other'
}

/** 形态规格 */
export function specOf(form) {
  return FORM_SPECS[formOf(form)]
}

/**
 * 检查一套方案文案：必答项逐条判断 + 形态专属风险。
 * @param {string} text 标题 + 介绍
 * @param {string} form
 * @returns {{answers: Array<{key:string,label:string,ok:boolean}>, missing: string[], risks: string[]}}
 */
export function checkPlanText(text, form) {
  const s = String(text || '')
  const spec = specOf(form)
  const answers = spec.must.map((m) => ({ key: m.key, label: m.label, ok: m.re.test(s) }))
  return {
    answers,
    missing: answers.filter((a) => !a.ok).map((a) => a.label),
    risks: spec.risky.filter((r) => r.re.test(s)).map((r) => r.label),
  }
}

/**
 * 提示词里随形态变化的几行：必答项、售后口径、服务类禁止承诺结果。
 * @param {string} form
 * @returns {{must: string, afterSale: string, extra: string[]}}
 */
export function formPrompt(form) {
  const spec = specOf(form)
  const extra = []
  if (formOf(form) === 'service') {
    extra.push('这是代办服务，不是发文件：不要写「拍下发网盘」「发安装包」，要写流程、周期、买家要准备什么。')
    extra.push('绝对不能写「包过」「100% 过审」「保证通过」这类结果承诺，只能写没通过时怎么处理。')
  }
  if (formOf(form) === 'tool') extra.push('要写清运行环境（电脑 / 手机、什么系统）。')
  return {
    must: `必须回答：${spec.must.map((m) => m.label).join('、')}。`,
    afterSale: spec.afterSale,
    extra,
  }
}

/** 价格展示：两位小数去尾零；缺值返回 null */
function priceText(price) {
  const v = price && (price.entry ?? price.main)
  if (typeof v !== 'number' || !Number.isFinite(v)) return null
  return String(Math.round(v * 100) / 100)
}

/** 各形态的模板正文行（模型不可用时用；只写确定的事，不编功能） */
function templateLines(form, name, p) {
  const buy = p ? `标价 ${p}，可以直接拍，不用先问在不在。` : '可以直接拍，拍下我会尽快回复。'
  if (form === 'service') {
    return [
      `${name}，${buy}`,
      '服务流程：① 拍下后发我需求 ② 我列出需要你准备的资料 ③ 资料齐了开始办理 ④ 每个节点同步进度 ⑤ 办完把结果截图发你。',
      '交付周期：资料齐全后一般 3–7 个工作日，具体看平台审核速度，拍前可以问。',
      '你需要提供：账号或主体资料、要上架的内容；缺什么我会一次列清楚。',
      '没通过怎么办：按驳回意见免费改到通过为止；确实办不了的，按拍前约定退部分费用。',
      '不承诺结果（审核在平台手里），只承诺流程和响应。',
    ]
  }
  if (form === 'other') {
    return [
      `${name}，${buy}`,
      '拍下后按说明交付，交付内容拍前可以先问清楚。',
      '售后：有问题直接找我，能补的补；介意的拍前先问。',
    ]
  }
  return [
    `${name}，${buy}`,
    form === 'tool' ? '拍下后发安装包 + 图文说明，电脑端可用，运行环境拍前可问。' : '拍下后发网盘链接 + 图文说明，链接失效随时找我补。',
    '看到就发，一般当天内给你。',
    '虚拟内容，发出后不退不换。拿不准的拍前先问清楚，介意勿拍。',
  ]
}

/**
 * 模板三套方案（功能流 / 痛点流 / 价格流）：模型不可用时兜底，界面上标「模板生成」。
 * @param {{name:string, form:string, price?:{entry?:number|null, main?:number|null}}} input
 */
export function templatePlans({ name, form, price }) {
  const f = formOf(form)
  const spec = FORM_SPECS[f]
  const subject = String(name || '这个商品').trim().slice(0, 18)
  const p = priceText(price)
  const lines = templateLines(f, subject, p)
  const pain = f === 'service' ? `自己弄${subject}老被驳回？交给我按流程办。` : `还在到处找${subject}？这里整理好了。`
  return [
    { key: 'A', theme: '功能流', title: `${subject}${spec.titleSuffixes[1]}`.slice(0, 30), desc: lines.join('\n\n') },
    { key: 'B', theme: '痛点流', title: `${subject} ${f === 'service' ? '不会弄就交给我' : '不用自己找'}`.slice(0, 30), desc: [pain, ...lines].join('\n\n') },
    { key: 'C', theme: '价格流', title: `${p ? `${p}元 ` : ''}${subject}${spec.titleSuffixes[2]}`.slice(0, 30), desc: [p ? `到手 ${p}，${lines[0]}` : lines[0], ...lines.slice(1)].join('\n\n') },
  ]
}
````

- [ ] **Step 4: 改 `lib/plan-ai.js`（提示词按形态）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/plan-ai.js b/plugins/dsh-vyra-xianyu-hunter/lib/plan-ai.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/plan-ai.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/plan-ai.js
@@ -17,6 +17,7 @@
 
 import { renderCorpus } from './corpus.js'
 import { titleTokens } from './intent.js'
+import { formPrompt, specOf } from './plan-forms.js'
 
 /** 从标题里取想要数 */
 function wantOf(item) {
@@ -90,8 +91,10 @@ export function pickSamples(items, keyword, topN = 6) {
  *   - 开头直接说怎么买/怎么用，不要先讲价值
  *   - 短句、命令式，别用「省掉…的时间」这类修辞
  *   - 三套的角度必须不同：功能流 / 痛点流 / 价格流
+ *   - 必答项与售后口径随商品形态（form）变，见 plan-forms.js；不传按虚拟资料
  */
-export function buildPlanMessages({ keyword, samples, price, type, corpus }) {
+export function buildPlanMessages({ keyword, samples, price, type, corpus, form = 'resource' }) {
+  const fp = formPrompt(form)
   const system = [
     '你是闲鱼文案写手。我要你**仿写**，不是创作。',
     '',
@@ -109,7 +112,8 @@ export function buildPlanMessages({ keyword, samples, price, type, corpus }) {
     '4. 短句、命令式。写「可以直接拍！需要请直接拍！」而不是「为您省去沟通成本」。',
     '5. 禁用：赋能、闭环、一站式、省掉…的时间、价值主张、解决方案、助力。',
     '6. 也不要写「官方」「永久」「包更新」「保证」这类无法自证的承诺。',
-    '7. 必须回答：怎么买、多久到手、给什么、能不能退。',
+    `7. ${fp.must}`,
+    ...fp.extra.map((line) => `   ${line}`),
     '',
     '【绝对不能抄的东西——这条最容易犯】',
     '8. 样本里的品牌名、竞品名、软件名（阿奇索、鱼小铺、掌柜管家、各大模型名等）',
@@ -169,8 +173,9 @@ export function buildPlanMessages({ keyword, samples, price, type, corpus }) {
   const user = [
     `关键词：${keyword}`,
     `对象类型：${type || 'keyword'}`,
+    `商品形态：${specOf(form).label}`,
     `定价：${priceHint}`,
-    '售后：虚拟内容，发出后不退不换（不可改写成可退）',
+    `售后：${fp.afterSale}`,
     '',
     '======= 素材（从真实样本提取，照着用）=======',
     renderCorpus(corpus),
````

- [ ] **Step 5: 改 `lib/plan.js`（标题、介绍、检查按形态）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/plan.js b/plugins/dsh-vyra-xianyu-hunter/lib/plan.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/plan.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/plan.js
@@ -1,10 +1,15 @@
-// 本文件是纯函数，禁止 IO：不读文件、不写文件、不发网络、不 import 其它 lib。
+// 本文件是纯函数，禁止 IO：不读文件、不写文件、不发网络；只 import 同为纯函数的 plan-forms.js。
 // 责任：把「市场报告 + 手里的包」变成一份可交接的商品方案（标题/定价/正文/素材/合规/草稿）。
 //
 // 三条硬规则：
 // 1. 定价只由价格分位驱动，不写死任何价格（不存在「永远 1.99」这种常量）。
-// 2. 平台红线词一个都不能留在标题与正文里；许可不清的包必须给警告。
+// 2. 平台红线词一个都不能留在标题与正文里；资料 / 软件形态许可不清的包必须给警告。
 // 3. 图片没到位就老实标 awaiting_assets，宁可不让交接，也不让买家看到占位图。
+//
+// 形态（form）：resource / tool 沿用「拍下发网盘 + 不退不换 + 许可校验」；
+// service / other 换成各自的必答项与模板正文，不查许可（见 plan-forms.js）。
+
+import { formOf, specOf, templatePlans } from './plan-forms.js'
 
 /** 闲鱼红线词：出现即违规/高风险，标题与正文都要扫 */
 export const RED_WORDS = Object.freeze(['破解', '无水印', '爬虫', '批量搬运', '多开矩阵', '自动私聊'])
@@ -192,11 +197,15 @@ function composeTitle(name, variants) {
  * 闲鱼上卖得动的标题是「闲鱼自动回复 自动发货 无人值守」这种功能词并列，
  * 或者「4.5元拿…」这种价格锚点，不是形容词堆砌。
  */
-function buildTitles({ provided, name }) {
+function buildTitles({ provided, name, form }) {
+  const goods = form === 'resource' || form === 'tool'
   const generated = [
     composeTitle(name, [' 整理好可直接用 附图文步骤', ' 整理好直接用 附步骤', ' 整理版 附步骤']),
-    composeTitle(name, [' 电脑端可用 双击运行 扫码登录即可', ' 电脑端可用 双击运行', ' 电脑端可用']),
-    composeTitle(name, [' 拍下发网盘 说明写得很细 照着做就行', ' 拍下发网盘 附说明', ' 拍下发网盘']),
+    goods
+      ? composeTitle(name, [' 电脑端可用 双击运行 扫码登录即可', ' 电脑端可用 双击运行', ' 电脑端可用'])
+      : composeTitle(name, [' 拍前可问 说明写得很细', ' 拍前可问 附说明', ' 拍前可问']),
+    // 软件也常走网盘交付，第三个标题与资料共用「拍下发网盘」
+    composeTitle(name, specOf(goods ? 'resource' : form).titleSuffixes),
   ]
 
   const out = []
@@ -222,8 +231,10 @@ function buildTitles({ provided, name }) {
  * 以前的版本写的是「拿到…全套可用文件，省掉自己满网找、试错的时间」
  * 这种营销腔，读起来像 SaaS 官网，跟闲鱼详情页完全不搭。
  */
-function buildDesc({ name, type, keyword, latest, price }) {
+function buildDesc({ name, type, keyword, latest, price, form }) {
   const subjectName = name || keyword || '这份资源'
+  // 服务 / 其他形态不发文件，正文换成该形态的模板（流程、周期、要准备什么、没办成怎么办）
+  if (form !== 'resource' && form !== 'tool') return templatePlans({ name: subjectName, form, price })[0].desc
   const priceText = isNum(price?.entry) ? fmtPrice(price.entry) : isNum(price?.main) ? fmtPrice(price.main) : null
 
   const lines = []
@@ -319,7 +330,8 @@ function buildEvidence(report) {
  * - 有数但图片为空/含占位符 → awaiting_assets：交接按钮必须禁用
  * - 有数且图片齐 → ready（handed_off 由调用方在真正交接后推进，纯函数不自己宣称已交接）
  */
-export function buildPlan({ subject, report, inventory, titles, images } = {}) {
+export function buildPlan({ subject, report, inventory, titles, images, form = 'resource' } = {}) {
+  const shape = formOf(form)
   const latest = report?.latest || null
   const type = subject?.type || (String(subject?.id || '').startsWith('seller-') ? 'seller' : 'keyword')
   const keyword = String(subject?.params?.keyword || subject?.name || '')
@@ -332,8 +344,8 @@ export function buildPlan({ subject, report, inventory, titles, images } = {}) {
   const stripped = RED_WORDS.reduce((text, word) => text.split(word).join(''), rawName)
   const safeName = [...stripped.trim()].length >= 2 ? stripped.trim() : '这份资源'
 
-  const titleList = buildTitles({ provided: titles, name: safeName })
-  const desc = buildDesc({ name: safeName, type, keyword, latest, price })
+  const titleList = buildTitles({ provided: titles, name: safeName, form: shape })
+  const desc = buildDesc({ name: safeName, type, keyword, latest, price, form: shape })
   const media = buildMedia()
 
   const mediaDone = Array.isArray(images)
@@ -342,7 +354,7 @@ export function buildPlan({ subject, report, inventory, titles, images } = {}) {
   const missingAssets = media.filter((_, index) => !mediaDone[index]).map((item) => item.title)
 
   const redlineHits = scanRedline([...titleList, desc, rawName, keyword])
-  const licenseWarning = checkLicense(packages)
+  const licenseWarning = specOf(shape).license ? checkLicense(packages) : null
 
   const status = !latest ? 'drafting' : missingAssets.length ? 'awaiting_assets' : 'ready'
 
@@ -368,6 +380,7 @@ export function buildPlan({ subject, report, inventory, titles, images } = {}) {
   return {
     subjectId: String(subject?.id || report?.subjectId || ''),
     keyword,
+    form: shape,
     evidence: buildEvidence(report),
     titles: titleList,
     price,
@@ -410,16 +423,12 @@ export function validateDraft(plan, existsFn) {
   if (!desc.trim()) issues.push('没有正文：正文为空，无法交接。')
   else {
     // 不再卡「四段式」标题——真实闲鱼详情页不这么分段。
-    // 改查买家下单前必须被告知的四件事，缺哪件就指出来：
-    //   怎么买、多久到手、能不能退、给什么
-    const need = [
-      ['怎么买', /直接拍|可以直接拍|立即购买|拍下/],
-      ['多久到手', /当天|小时|分钟|看到就发|尽快/],
-      ['退换规则', /不退|退换|退款/],
-      ['交付内容', /发你|发交付|网盘|文件|说明/],
-    ]
-    const lost = need.filter(([, re]) => !re.test(desc)).map(([label]) => label)
+    // 改查买家下单前必须被告知的几件事（随形态变，见 plan-forms.js），缺哪件就指出来
+    const spec = specOf(source.form || 'resource')
+    const lost = spec.must.filter((m) => !m.re.test(desc)).map((m) => m.label)
     if (lost.length) issues.push(`正文没说清：${lost.join('、')}。买家下单前一定会问这几件事。`)
+    const formRisks = spec.risky.filter((r) => r.re.test(`${title}\n${desc}`))
+    if (formRisks.length) issues.push(`文案有风险：${formRisks.map((r) => r.label).join('、')}，必须改写。`)
   }
 
   if (!isNum(price) || price <= 0) issues.push('主推价缺失或不大于 0：先补齐价格分位样本再定价。')
````

- [ ] **Step 6: 运行，确认通过**

```powershell
node tests/plan-forms-test.mjs
node tests/plan-ai-test.mjs
node tests/smoke.mjs
```

Expected：`plan-forms-test ok`；`plan-ai-test ok`；smoke 以「全部通过」结束（资源类方案行为不变）。

- [ ] **Step 7: 提交**

新测试在 Task 3 统一登记进 `npm test`。

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/plan-forms.js','lib/plan-ai.js','lib/plan.js','tests/plan-forms-test.mjs') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 方案按商品形态出必答项、风险用语与模板（资源 / 工具 / 代办服务 / 其他）" -- $files
```

---

### Task 2: 决策、草稿、交付方式 AI 归类与课题告警的纯函数

**Files:**
- Create: `lib/decisions.js`、`lib/decide-ai.js`、`lib/delivery-ai.js`、`tests/decide-track-test.mjs`
- Modify: `lib/analysis.js`、`lib/watch.js`、`lib/topic-jobs.js`、`tests/topic-jobs-test.mjs`

**Interfaces:**
- Consumes：第 2 期 `buildTopicAnalysis` 的返回形状（`kpis`、`trend.changes`、`score.breakdown`、`sellers`、`quality`）。
- Produces：
  - `decisions.js`：`VERDICTS`、`VERDICT_LABELS`、`CADENCE_OF`、`STATUS_OF`、`NEXT_STAGE_OF`、`MAX_REASON = 200`、`REVIEW_METRICS`（9 个：dailyWant、wantTotal、conv、sellers、top3、newSellers、price、wantDelta、score，各带 `better: 'up'|'down'`）、`FLAT_RATIO = 0.05`
    - `snapshotOf(analysis) -> { day, counts, kpis: {key: value}, score, partial, breakdown }`
    - `makeDecision({ topicId, verdict, reason, analysis, draft?, now? }) -> { id, topicId, verdict, reason, draft, at, score, snapshot }`（决策不合法抛「做 / 观望 / 放弃」，理由为空抛「理由」相关错误）
    - `decisionRef(record) -> { id, verdict, reason, at, score }`
    - `compareSnapshots(then, now) -> [{ key, label, unit, then, now, delta, ratio, trend, tone: 'better'|'worse'|'same'|null, note }]`
    - `reviewSummary(rows, verdict) -> { better, worse, same, missing, holds: boolean|null, text }`
    - `createDecisionLog({ file }) -> { file, all(), append(record), forTopic(topicId)（新的在前）, latest(topicId) }`
  - `decide-ai.js`：`factsOf(topic, analysis) -> string[]`；`buildDraftMessages(topic, facts) -> messages`；`parseDraft(raw) -> { suggest, summary, bullets, gaps }|null`；`unverifiedNumbers(draft, facts) -> string[]`；`draftText(draft) -> string`
  - `delivery-ai.js`：`DELIVERY_LABELS`、`MAX_SELLERS = 20`；`sellerTexts(sellers, items) -> [{name, text}]`；`buildDeliveryMessages(list)`；`parseDelivery(raw, list) -> { [name]: { delivery, pitch } }`
  - `analysis.js`：`buildTopicAnalysis({ ..., deliveryAi = {} })`，卖家多 `deliverySource: 'ai'|'rule'`
  - `watch.js`：`TOPIC_METRICS: string[]`；`topicReport(topic, analysis) -> { subjectId, topicId, subject, peers, latest, changes, dataQuality }`；`dueAlerts` 对带 `topicId` 的规则按 `topicId` 找报告，告警带 `topicId`
  - `topic-jobs.js`：`pickAutoRun(due, topics) -> { topic|null, loose: subject[] }`；`createTopicJobs({ ..., onDone(job, topic) })`，任务结束（成功或失败）后调用一次，它抛错只在 `lines` 记「收尾失败：…」

- [ ] **Step 1: 写失败的测试**

写入 `tests/decide-track-test.mjs`：

````js
// 第 3 期纯函数：决策留档 / 复盘对比 / 结论草稿 / 交付方式 AI 归类 / 课题级告警 / 自动采集选课题。
import assert from 'node:assert/strict'
import { mkdtempSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  CADENCE_OF, NEXT_STAGE_OF, STATUS_OF, compareSnapshots, createDecisionLog, decisionRef, makeDecision, reviewSummary, snapshotOf,
} from '../lib/decisions.js'
import { buildDraftMessages, draftText, factsOf, parseDraft, unverifiedNumbers } from '../lib/decide-ai.js'
import { DELIVERY_LABELS, buildDeliveryMessages, parseDelivery, sellerTexts } from '../lib/delivery-ai.js'
import { buildTopicAnalysis } from '../lib/analysis.js'
import { TOPIC_METRICS, dueAlerts, metricLabel, topicReport } from '../lib/watch.js'
import { pickAutoRun } from '../lib/topic-jobs.js'

/** 造一份课题分析（只关心 kpis / score / trend / counts） */
function analysis(values, extra = {}) {
  const kpis = {}
  for (const [key, value] of Object.entries(values)) kpis[key] = { key, value, sub: key === 'price' ? 'P25 80 · P75 150' : '' }
  return {
    counts: { direct: 24, alternative: 3, detail: 18 },
    kpis,
    score: { score: values.score ?? 62, partial: false, breakdown: [{ key: 'demand', label: '需求强度', weight: 30, score: 70, evidence: '日均想要中位 1.2' }] },
    trend: { latest: { day: '2026-12-18' }, days: 2, changes: { sellers: 12.5, priceMedian: -18.2, wantTotal: 8 } },
    quality: { partial: false, notes: [] },
    sellers: [{ name: '码上上架', count: 3, share: 0.31, delivery: '远程代操作', itemIds: ['1', '2'] }],
    ...extra,
  }
}

/* 1. 快照与决策记录 */
const then = analysis({ sellers: 40, dailyWant: 1.2, top3: 0.42, price: 99, wantTotal: 800, conv: 0.05, newSellers: 6, wantDelta: 3 })
const snap = snapshotOf(then)
assert.equal(snap.day, '2026-12-18')
assert.equal(snap.kpis.sellers, 40)
assert.equal(snap.score, 62)
assert.deepEqual(snap.breakdown, [{ key: 'demand', label: '需求强度', score: 70 }])
assert.throws(() => makeDecision({ topicId: 't1', verdict: 'maybe', reason: 'x', analysis: then }), /做 \/ 观望 \/ 放弃/)
assert.throws(() => makeDecision({ topicId: 't1', verdict: 'go', reason: '  ', analysis: then }), /理由/)
const rec = makeDecision({ topicId: 't1', verdict: 'go', reason: ' 需求稳、头部不垄断 ', analysis: then, draft: '建议做', now: Date.parse('2026-12-18T10:00:00Z') })
assert.equal(rec.reason, '需求稳、头部不垄断')
assert.equal(rec.at, '2026-12-18T10:00:00.000Z')
assert.equal(rec.score, 62)
assert.equal(rec.draft, '建议做')
assert.deepEqual(Object.keys(decisionRef(rec)), ['id', 'verdict', 'reason', 'at', 'score'])
assert.deepEqual([CADENCE_OF.go, CADENCE_OF.watch, CADENCE_OF.drop], ['daily', 'every3d', 'off'])
assert.deepEqual([STATUS_OF.go, STATUS_OF.watch, STATUS_OF.drop], ['researching', 'watching', 'dropped'])
assert.deepEqual([NEXT_STAGE_OF.go, NEXT_STAGE_OF.drop], ['plan', 'track'])

/* 2. 留档文件只追加，坏行跳过，最新在前 */
const dir = mkdtempSync(join(tmpdir(), 'xh-decisions-'))
const log = createDecisionLog({ file: join(dir, 'decisions.jsonl') })
assert.deepEqual(log.forTopic('t1'), [])
assert.equal(log.latest('t1'), null)
log.append(rec)
appendFileSync(log.file, '{坏行\n')
const rec2 = makeDecision({ topicId: 't1', verdict: 'watch', reason: '等第二轮', analysis: then, now: Date.parse('2026-12-19T10:00:00Z') })
log.append(rec2)
log.append(makeDecision({ topicId: 't2', verdict: 'drop', reason: '别的课题', analysis: then }))
assert.deepEqual(log.forTopic('t1').map((r) => r.verdict), ['watch', 'go'])
assert.equal(log.latest('t1').id, rec2.id)
assert.equal(log.all().length, 3)

/* 3. 复盘：卖家变多 = 变差，日均想要上升 = 变好，变化 < 5% = 持平，缺数据单列 */
const now = analysis({ sellers: 52, dailyWant: 1.5, top3: 0.43, price: 79, wantTotal: 790, conv: null, newSellers: 11, wantDelta: 3 }, { score: { score: 58, partial: false, breakdown: [] } })
const rows = compareSnapshots(snap, snapshotOf(now))
const row = (key) => rows.find((r) => r.key === key)
assert.deepEqual([row('sellers').then, row('sellers').now, row('sellers').delta, row('sellers').trend, row('sellers').tone], [40, 52, 12, 'up', 'worse'])
assert.equal(row('sellers').note, '卖家变多，竞争在加剧')
assert.equal(row('dailyWant').tone, 'better')
assert.equal(row('top3').tone, 'same', '0.42 → 0.43 不到 5%')
assert.equal(row('price').note, '价格在下探')
assert.equal(row('conv').tone, null)
assert.equal(row('conv').note, '缺数据，没法比')
assert.equal(row('score').tone, 'worse')
const sum = reviewSummary(rows, 'go')
assert.deepEqual([sum.better, sum.worse, sum.missing], [1, 4, 1])
assert.equal(sum.holds, false)
assert.match(sum.text, /当初「做」的依据在松动/)
assert.equal(reviewSummary(rows, 'drop').holds, true, '放弃后指标变差 → 放弃仍成立')
assert.equal(reviewSummary(compareSnapshots(snap, null), 'go').holds, null)

/* 4. 结论草稿：事实清单带数；解析校验建议值；清单外的数字被挑出来 */
const topic = { id: 't1', need: '微信小程序、APP、网站代发布', intent: { form: 'service' } }
const facts = factsOf(topic, then)
assert.ok(facts.includes('去重卖家 40 个'))
assert.ok(facts.includes('头部 3 家占全部想要的 42%'))
assert.ok(facts.some((f) => f.startsWith('价格中位 99 元')))
assert.ok(facts.some((f) => f.includes('卖家数 +12.5%') && f.includes('价格中位 -18.2%')))
assert.ok(facts.some((f) => f.includes('码上上架')))
assert.ok(!facts.some((f) => f.includes('null')), '缺数据的指标不进清单')
const msgs = buildDraftMessages(topic, facts)
assert.ok(msgs.system.includes('只能引用事实清单里出现过的数字'))
assert.ok(msgs.user.includes('去重卖家 40 个'))
assert.equal(parseDraft('胡说'), null)
assert.equal(parseDraft('{"建议":"maybe","结论":"x"}'), null)
const draft = parseDraft('```json\n{"建议":"go","结论":"需求稳，可以做","依据":["40 个卖家，头部占 42%","价格中位 99 元，有 35 元利润"],"缺口":["没有退款率"]}\n```')
assert.equal(draft.suggest, 'go')
assert.deepEqual(draft.gaps, ['没有退款率'])
assert.deepEqual(unverifiedNumbers(draft, facts), ['35'], '35 元利润是编的')
assert.equal(draftText(draft), '需求稳，可以做\n- 40 个卖家，头部占 42%\n- 价格中位 99 元，有 35 元利润')

/* 5. 交付方式 AI 归类：选项外改「其他」，卖点必须是原文；分析里 AI 结果优先 */
const items = [
  { itemId: '1', title: '小程序代上架', class: 'direct', seller: '码上上架', want: 30, price: 99, detail: { description: '资料齐当天提交，被拒免费改' } },
  { itemId: '2', title: '上架教程', class: 'direct', seller: '教程铺', want: 10, price: 9.9, detail: null },
]
const base = buildTopicAnalysis({ items, now: Date.parse('2026-12-18T00:00:00Z') })
const list = sellerTexts(base.sellers, base.items)
assert.equal(list.length, 2)
assert.ok(list[0].text.includes('被拒免费改'))
assert.ok(buildDeliveryMessages(list).system.includes(DELIVERY_LABELS.join(' / ')))
const parsed = parseDelivery(JSON.stringify({ 卖家: [
  { 名: '码上上架', 交付方式: '远程代操作', 卖点: ['被拒免费改', '编出来的卖点'] },
  { 名: '教程铺', 交付方式: '直播带教' },
  { 名: '不存在的卖家', 交付方式: '其他' },
] }), list)
assert.deepEqual(parsed, { 码上上架: { delivery: '远程代操作', pitch: ['被拒免费改'] }, 教程铺: { delivery: '其他', pitch: [] } })
assert.equal(parseDelivery('{}', list), null)
const withAi = buildTopicAnalysis({ items, now: Date.parse('2026-12-18T00:00:00Z'), deliveryAi: parsed })
const s1 = withAi.sellers.find((s) => s.name === '码上上架')
assert.deepEqual([s1.delivery, s1.deliverySource, s1.pitch], ['远程代操作', 'ai', ['被拒免费改']])
assert.equal(base.sellers.find((s) => s.name === '教程铺').deliverySource, 'rule')

/* 6. 课题级告警：按 topicId 找课题 report；环比指标是百分数；旧逐词规则不受影响 */
const rep = topicReport(topic, now)
assert.equal(rep.subjectId, 't1')
assert.deepEqual([rep.latest.sellers, rep.latest.priceMedian, rep.latest.priceMedianChange, rep.latest.score], [52, 79, -18.2, 58])
assert.ok(TOPIC_METRICS.every((m) => metricLabel(m) !== m), '每个课题指标都有中文名')
const watches = [
  { id: 'w1', topicId: 't1', metric: 'sellersChange', op: '>=', threshold: 10, level: 'warn', channels: ['panel', 'im'] },
  { id: 'w2', topicId: 't1', metric: 'priceMedianChange', op: '<', threshold: -15, level: 'error' },
  { id: 'w3', topicId: 't1', metric: 'dailyWant', op: '<', threshold: 1 },
  { id: 'w4', subjectId: 'kw-1', metric: 'supply', op: '>=', threshold: 100 },
]
const fired = dueAlerts(watches, new Map([['t1', rep], ['kw-1', { subjectId: 'kw-1', latest: { supply: 120 } }]]), Date.parse('2026-12-18T12:00:00Z'))
assert.deepEqual(fired.map((a) => a.watchId), ['w1', 'w2', 'w4'])
assert.equal(fired[0].topicId, 't1')
assert.equal(fired[0].subjectName, topic.need)
assert.match(fired[0].title, /卖家数环比 % 12\.5 >= 10/)
assert.match(fired[0].detail, /卖家数 52/)
assert.match(fired[0].detail, /环比 价格 -18\.2%、卖家 \+12\.5%/)
assert.equal(fired[2].topicId, null)

/* 7. 自动采集：到期词属于课题 → 跑课题；停采课题不跑；不属于课题的词走旧逐词采集 */
const topics = [
  { id: 'off', cadence: 'off', keywords: [{ subjectId: 'kw-a' }] },
  { id: 'daily', cadence: 'daily', keywords: [{ subjectId: 'kw-b' }, { subjectId: 'kw-c' }] },
]
const due = [{ id: 'kw-a' }, { id: 'kw-x' }, { id: 'kw-c' }]
const plan = pickAutoRun(due, topics)
assert.equal(plan.topic.id, 'daily')
assert.deepEqual(plan.loose.map((s) => s.id), ['kw-x'])
assert.deepEqual(pickAutoRun([{ id: 'kw-a' }], topics), { topic: null, loose: [] })

console.log('decide-track-test ok')
````

`tests/topic-jobs-test.mjs` 补丁（新增第 5 节 `onDone`）：

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/tests/topic-jobs-test.mjs b/plugins/dsh-vyra-xianyu-hunter/tests/topic-jobs-test.mjs
--- a/plugins/dsh-vyra-xianyu-hunter/tests/topic-jobs-test.mjs
+++ b/plugins/dsh-vyra-xianyu-hunter/tests/topic-jobs-test.mjs
@@ -68,4 +68,21 @@ assert.equal(q.status, 'ok')
 assert.equal(q.detail.planned, 0)
 assert.equal(quiet.get('nope'), null)
 
+/* 5. onDone：成功、失败都在任务结束后调用一次；它抛错只记一行，不改任务结果 */
+const finished = []
+const hooked = createTopicJobs({
+  search: async () => ({ results: [{ status: 'fail' }] }),
+  judge: async () => ({ mode: 'cache', items: [], counts: {} }),
+  pickTargets: () => ({ round: 'incremental', itemIds: [], fresh: [], recheck: [] }),
+  fetchDetails: async () => ({ fetched: [], failed: [], lines: [], error: null }),
+  onDone: (job, t) => {
+    finished.push([job.status, t.id])
+    throw new Error('IM 不可用')
+  },
+})
+const h1 = await hooked.wait(hooked.start(topic).id)
+assert.deepEqual(finished, [['error', 't1']])
+assert.equal(h1.status, 'error')
+assert.ok(h1.lines.includes('收尾失败：IM 不可用'))
+
 console.log('topic-jobs-test ok')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/decide-track-test.mjs
node tests/topic-jobs-test.mjs
```

Expected：第一条 `ERR_MODULE_NOT_FOUND` 指向 `lib/decisions.js`；第二条在第 5 节断言失败（`onDone` 没被调用）。

- [ ] **Step 3: 新建 `lib/decisions.js`**

写入 `lib/decisions.js`：

````js
// 决策留档与复盘（第 3 期）。
//
// - decisions.jsonl 只追加不改写：每次「做 / 观望 / 放弃」都留一条，带当时的指标快照，复盘时拿来跟现在比。
// - topics.json 的 decision 只放最近一条的引用（verdict / reason / at / score），列表筛选用。
// - 决策顺带定复采频率：做 = 每天，观望 = 每 3 天，放弃 = 停采。
// 本文件除 createDecisionLog 外都是纯函数。

import { appendFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const VERDICTS = Object.freeze(['go', 'watch', 'drop'])
export const VERDICT_LABELS = Object.freeze({ go: '做', watch: '观望', drop: '放弃' })
export const CADENCE_OF = Object.freeze({ go: 'daily', watch: 'every3d', drop: 'off' })
export const STATUS_OF = Object.freeze({ go: 'researching', watch: 'watching', drop: 'dropped' })
/** 决策后建议去的阶段：做 → 出方案；观望 / 放弃 → 跟踪 */
export const NEXT_STAGE_OF = Object.freeze({ go: 'plan', watch: 'track', drop: 'track' })
export const MAX_REASON = 200

/**
 * 复盘对比的指标。better = 'up' 表示数值变大对卖家是好事，'down' 表示变小是好事。
 * key 对应 analysis.kpis 的键；score 单独从 analysis.score 取。
 */
export const REVIEW_METRICS = Object.freeze([
  { key: 'dailyWant', label: '日均想要中位', unit: 'num', better: 'up', up: '需求在升温', down: '需求在降温' },
  { key: 'wantTotal', label: '想要合计', unit: 'int', better: 'up', up: '总需求在涨', down: '总需求在缩' },
  { key: 'conv', label: '转化率中位', unit: 'pct', better: 'up', up: '看了更愿意要', down: '看的多要的少' },
  { key: 'sellers', label: '卖家数', unit: 'int', better: 'down', up: '卖家变多，竞争在加剧', down: '卖家变少' },
  { key: 'top3', label: '头部 3 家集中度', unit: 'pct', better: 'down', up: '头部更集中，新人更难分流', down: '头部在被分流' },
  { key: 'newSellers', label: '近 30 天新进场卖家', unit: 'int', better: 'down', up: '新卖家进场加速', down: '进场放缓' },
  { key: 'price', label: '价格中位', unit: 'money', better: 'up', up: '价格在涨', down: '价格在下探' },
  { key: 'wantDelta', label: '单品想要增量', unit: 'num', better: 'up', up: '单品还在涨想要', down: '单品想要涨得慢了' },
  { key: 'score', label: '机会分', unit: 'int', better: 'up', up: '机会分上升', down: '机会分下降' },
])

/** 相对变化小于 5% 视为持平 */
export const FLAT_RATIO = 0.05

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)

/**
 * 从课题分析里截一份决策快照（只存数，不存商品列表）。
 * @param {object} analysis analysisOf(topic) 的返回
 * @returns {{day:string|null, counts:object, kpis:Record<string, number|null>, score:number|null, partial:boolean, breakdown:Array<{key:string,label:string,score:number}>}}
 */
export function snapshotOf(analysis) {
  const a = analysis || {}
  const kpis = {}
  for (const [key, k] of Object.entries(a.kpis || {})) kpis[key] = k && isNum(k.value) ? k.value : null
  const score = a.score || {}
  return {
    day: (a.trend && a.trend.latest && a.trend.latest.day) || null,
    counts: { ...(a.counts || {}) },
    kpis,
    score: isNum(score.score) ? score.score : null,
    partial: Boolean(score.partial),
    breakdown: (score.breakdown || []).map((b) => ({ key: b.key, label: b.label, score: b.score })),
  }
}

/**
 * 生成一条决策记录（不落盘）。
 * @param {{topicId:string, verdict:string, reason:string, analysis:object, draft?:string|null, now?:number}} input
 * @throws verdict 不认识 / 理由为空
 */
export function makeDecision({ topicId, verdict, reason, analysis, draft = null, now = Date.now() }) {
  if (!VERDICTS.includes(verdict)) throw new Error(`决策只能是 做 / 观望 / 放弃（收到 ${verdict}）`)
  const text = String(reason || '').trim()
  if (!text) throw new Error('写一句理由再保存，复盘时要看当时为什么这么判')
  const snapshot = snapshotOf(analysis)
  return {
    id: `d-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    topicId: String(topicId || ''),
    verdict,
    reason: text.slice(0, MAX_REASON),
    at: new Date(now).toISOString(),
    score: snapshot.score,
    partial: snapshot.partial,
    snapshot,
    draft: draft ? String(draft).slice(0, 2000) : null,
  }
}

/** topics.json 里只存最近一条决策的引用 */
export function decisionRef(record) {
  return { id: record.id, verdict: record.verdict, reason: record.reason, at: record.at, score: record.score }
}

/** 快照里取某个指标的值 */
function metricValue(snapshot, key) {
  if (!snapshot) return null
  if (key === 'score') return isNum(snapshot.score) ? snapshot.score : null
  const v = snapshot.kpis && snapshot.kpis[key]
  return isNum(v) ? v : null
}

/**
 * 决策时 vs 现在，逐指标对比并解读。
 * @returns {Array<{key:string,label:string,unit:string,then:number|null,now:number|null,delta:number|null,ratio:number|null,trend:'up'|'down'|'flat'|null,tone:'better'|'worse'|'same'|null,note:string}>}
 */
export function compareSnapshots(then, now) {
  return REVIEW_METRICS.map((m) => {
    const a = metricValue(then, m.key)
    const b = metricValue(now, m.key)
    const base = { key: m.key, label: m.label, unit: m.unit, then: a, now: b }
    if (a === null || b === null) return { ...base, delta: null, ratio: null, trend: null, tone: null, note: '缺数据，没法比' }
    const delta = Number((b - a).toFixed(4))
    const ratio = a !== 0 ? Number((delta / Math.abs(a)).toFixed(4)) : null
    const flat = ratio !== null ? Math.abs(ratio) < FLAT_RATIO : delta === 0
    if (flat) return { ...base, delta, ratio, trend: 'flat', tone: 'same', note: '基本持平' }
    const trend = delta > 0 ? 'up' : 'down'
    return { ...base, delta, ratio, trend, tone: trend === m.better ? 'better' : 'worse', note: m[trend] }
  })
}

/**
 * 当初的判断还成立吗：数变好 / 变差的指标个数，结合当时的决策给一句提示。
 * @param {Array} rows compareSnapshots 的结果
 * @param {string} verdict 当时的决策
 * @returns {{better:number, worse:number, same:number, missing:number, holds:boolean|null, text:string}}
 */
export function reviewSummary(rows, verdict) {
  const count = (tone) => rows.filter((r) => r.tone === tone).length
  const better = count('better')
  const worse = count('worse')
  const same = count('same')
  const missing = rows.filter((r) => r.tone === null).length
  const base = { better, worse, same, missing }
  if (better + worse + same === 0) return { ...base, holds: null, text: '决策后还没有可比的数据，等下一轮采集。' }
  if (verdict === 'drop') {
    return better > worse
      ? { ...base, holds: false, text: `${better} 项指标好转、${worse} 项变差：放弃的理由可能不成立了，值得重新看一眼。` }
      : { ...base, holds: true, text: `${better} 项好转、${worse} 项变差：放弃的判断仍然成立。` }
  }
  if (worse > better) {
    return { ...base, holds: false, text: `${worse} 项指标变差、${better} 项好转：当初「${VERDICT_LABELS[verdict] || '决策'}」的依据在松动，建议重新评估。` }
  }
  return { ...base, holds: true, text: `${better} 项好转、${worse} 项变差、${same} 项持平：当初的判断仍然成立。` }
}

/**
 * decisions.jsonl 读写。一行一条，坏行跳过；只追加。
 * @param {{file:string}} opts
 */
export function createDecisionLog({ file }) {
  /** 全部记录（文件顺序 = 时间顺序） */
  function all() {
    if (!existsSync(file)) return []
    const out = []
    for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
      if (!line.trim()) continue
      try {
        const rec = JSON.parse(line)
        if (rec && rec.topicId && VERDICTS.includes(rec.verdict)) out.push(rec)
      } catch {
        /* 坏行跳过 */
      }
    }
    return out
  }
  return {
    file,
    all,
    /** 追加一条 */
    append(record) {
      mkdirSync(dirname(file), { recursive: true })
      appendFileSync(file, `${JSON.stringify(record)}\n`, 'utf8')
      return record
    },
    /** 某课题的决策历史，最新在前 */
    forTopic(topicId) {
      return all().filter((r) => r.topicId === topicId).reverse()
    },
    /** 某课题最近一条决策；没有返回 null */
    latest(topicId) {
      return this.forTopic(topicId)[0] || null
    },
  }
}
````

- [ ] **Step 4: 新建 `lib/decide-ai.js`**

写入 `lib/decide-ai.js`：

````js
// AI 结论草稿（第 3 期）：把课题分析里的数整理成「事实清单」交给模型，让它写一段决策建议。
//
// 硬约束：草稿只能引用事实清单里的数。模型照样可能编数，所以 unverifiedNumbers 再过一遍，
// 把清单里没有的数字挑出来给人看（不悄悄删）。没有模型时不出草稿，只给机会分。

import { VERDICTS } from './decisions.js'

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const fmt = (v, d = 2) => (isNum(v) ? String(Number(v.toFixed(d))) : null)
const pctText = (v) => (isNum(v) ? `${fmt(v * 100, 1)}%` : null)

/**
 * 课题分析 → 事实清单（每条一句，带数）。缺数据的指标不进清单。
 * @param {{need:string, intent?:{form?:string}}} topic
 * @param {object} analysis analysisOf 的返回
 * @returns {string[]}
 */
export function factsOf(topic, analysis) {
  const a = analysis || {}
  const k = a.kpis || {}
  const v = (key) => (k[key] && isNum(k[key].value) ? k[key].value : null)
  const facts = []
  const push = (text, ok) => { if (ok) facts.push(text) }
  const counts = a.counts || {}
  push(`直接竞品 ${counts.direct} 条，抓过详情 ${counts.detail} 条，替代形态 ${counts.alternative} 条`, isNum(counts.direct))
  push(`想要合计 ${v('wantTotal')}`, v('wantTotal') !== null)
  push(`日均想要中位 ${fmt(v('dailyWant'))}`, v('dailyWant') !== null)
  push(`想要转化率中位 ${pctText(v('conv'))}`, v('conv') !== null)
  push(`去重卖家 ${v('sellers')} 个`, v('sellers') !== null)
  push(`头部 3 家占全部想要的 ${pctText(v('top3'))}`, v('top3') !== null)
  push(`价格中位 ${fmt(v('price'))} 元（${(k.price && k.price.sub) || ''}）`, v('price') !== null)
  push(`近 30 天新进场卖家 ${v('newSellers')} 个`, v('newSellers') !== null)
  push(`近 30 天上架 ${v('newItems')} 条`, v('newItems') !== null)
  push(`单品想要增量中位 ${fmt(v('wantDelta'))}`, v('wantDelta') !== null)
  const score = a.score || {}
  push(`机会分 ${score.score}（满分 100，口径待校准${score.partial ? '，部分维度数据不足' : ''}）`, isNum(score.score))
  for (const b of score.breakdown || []) facts.push(`${b.label} ${b.score} 分（权重 ${b.weight}）：${b.evidence}`)
  const ch = a.trend && a.trend.changes
  if (ch) {
    const moves = [['sellers', '卖家数'], ['priceMedian', '价格中位'], ['wantTotal', '想要合计']]
      .filter(([key]) => isNum(ch[key]))
      .map(([key, label]) => `${label} ${ch[key] > 0 ? '+' : ''}${ch[key]}%`)
    push(`最近两次采集环比：${moves.join('、')}`, moves.length > 0)
  }
  for (const s of (a.sellers || []).slice(0, 3)) {
    facts.push(`头部卖家「${s.name}」：${s.count} 条商品，想要占 ${pctText(s.share) || '—'}，交付方式 ${s.delivery || '未知'}`)
  }
  for (const n of (a.quality && a.quality.notes) || []) facts.push(`数据提示：${n}`)
  return facts
}

/**
 * 结论草稿提示词。
 * @param {object} topic
 * @param {string[]} facts factsOf 的结果
 */
export function buildDraftMessages(topic, facts) {
  const system = [
    '你是闲鱼卖家的选品顾问。根据下面的「事实清单」，给出做 / 观望 / 放弃的建议。',
    '',
    '【硬性要求】',
    '1. 只能引用事实清单里出现过的数字，不许估算、换算或编造任何新数字。',
    '2. 清单里没有的信息，写进「缺口」，不要猜。',
    '3. 依据 2–4 条，每条一句话，必须带清单里的数。',
    '4. 结论一句话，说清建议和最主要的理由。',
    '5. 机会分的公式还没校准，不能只凭机会分下结论。',
    '',
    '只输出 JSON：{"建议":"go|watch|drop","结论":"...","依据":["..."],"缺口":["..."]}',
  ].join('\n')
  const user = [
    `需求：${topic && topic.need}`,
    `商品形态：${(topic && topic.intent && topic.intent.form) || 'other'}`,
    '',
    '======= 事实清单 =======',
    ...facts.map((f, i) => `${i + 1}. ${f}`),
  ].join('\n')
  return { system, user }
}

/**
 * 解析模型输出；不合规返回 null。
 * @returns {{suggest:string, summary:string, bullets:string[], gaps:string[]}|null}
 */
export function parseDraft(raw) {
  const text = String(raw || '').replace(/```json|```/g, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try {
    obj = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const suggest = String(obj.建议 || obj.suggest || '').trim()
  const summary = String(obj.结论 || obj.summary || '').trim()
  if (!VERDICTS.includes(suggest) || !summary) return null
  const list = (v) => (Array.isArray(v) ? v.map((x) => String(x).trim()).filter(Boolean).slice(0, 6) : [])
  return { suggest, summary, bullets: list(obj.依据 || obj.bullets), gaps: list(obj.缺口 || obj.gaps) }
}

/** 文本里的数字（去掉千分位逗号）；0–10 的整数太常见（「3 家」「第 2 次」），不检查 */
function numbersIn(text) {
  return [...String(text || '').replace(/(\d),(\d{3})/g, '$1$2').matchAll(/\d+(?:\.\d+)?/g)]
    .map((m) => m[0])
    .filter((n) => n.includes('.') || Number(n) > 10)
}

/**
 * 草稿里出现、但事实清单里没有的数字。
 * @param {{summary:string, bullets:string[], gaps:string[]}} draft
 * @param {string[]} facts
 * @returns {string[]} 去重后的可疑数字
 */
export function unverifiedNumbers(draft, facts) {
  const allowed = new Set(numbersIn(facts.join('\n')).map((n) => String(Number(n))))
  const text = [draft.summary, ...(draft.bullets || []), ...(draft.gaps || [])].join('\n')
  return [...new Set(numbersIn(text).map((n) => String(Number(n))))].filter((n) => !allowed.has(n))
}

/** 草稿 → 留档用的纯文本 */
export function draftText(draft) {
  if (!draft) return ''
  return [draft.summary, ...draft.bullets.map((b) => `- ${b}`)].join('\n')
}
````

- [ ] **Step 5: 新建 `lib/delivery-ai.js`**

写入 `lib/delivery-ai.js`：

````js
// 交付方式 / 卖点的 AI 归类（第 3 期，第 2 期是规则归类）。
//
// 每个卖家给模型看「标题 + 详情正文」的拼接，让它从固定选项里挑一个交付方式、摘最多 3 条卖点原句。
// 结果按 课题 → 卖家 缓存；分析时有 AI 结果用 AI 的（界面标「AI 归类」），没有回落规则。

export const DELIVERY_LABELS = Object.freeze(['远程代操作', '提供账号资质', '教程指导', '发文件 / 网盘', '自动发货', '其他'])
/** 一次最多送多少个卖家，控制提示词长度 */
export const MAX_SELLERS = 20
const TEXT_LIMIT = 400

/**
 * 每个卖家的归类素材：最多 3 条商品，标题 + 正文前 TEXT_LIMIT 字。
 * @param {Array<{name:string, itemIds:string[]}>} sellers analysis.sellers
 * @param {Array<{itemId:string, title?:string, detail?:{description?:string}|null}>} items analysis.items
 * @returns {Array<{name:string, text:string}>}
 */
export function sellerTexts(sellers, items) {
  const byId = new Map((items || []).map((it) => [it.itemId, it]))
  return (sellers || []).slice(0, MAX_SELLERS).map((s) => ({
    name: s.name,
    text: (s.itemIds || [])
      .slice(0, 3)
      .map((id) => byId.get(id))
      .filter(Boolean)
      .map((it) => `${it.title || ''}\n${((it.detail && it.detail.description) || '').slice(0, TEXT_LIMIT)}`)
      .join('\n---\n'),
  })).filter((s) => s.text.trim())
}

/** 归类提示词 */
export function buildDeliveryMessages(list) {
  const system = [
    '你在帮闲鱼卖家分析竞品。下面每个卖家给了几条商品的标题和正文。',
    `为每个卖家判断交付方式，只能从这几个里选一个：${DELIVERY_LABELS.join(' / ')}。`,
    '再摘最多 3 条卖点原句（必须是正文或标题里原样出现的短句，8–20 字，不许改写）。',
    '只输出 JSON：{"卖家":[{"名":"...","交付方式":"...","卖点":["..."]}]}',
  ].join('\n')
  const user = list.map((s, i) => `### ${i + 1}. ${s.name}\n${s.text}`).join('\n\n')
  return { system, user }
}

/**
 * 解析模型输出：交付方式不在选项里的改成「其他」，卖点必须在原文里出现过（防编造）。
 * @param {string} raw
 * @param {Array<{name:string, text:string}>} list 送去归类的素材
 * @returns {Record<string, {delivery:string, pitch:string[]}>|null}
 */
export function parseDelivery(raw, list) {
  const text = String(raw || '').replace(/```json|```/g, '')
  const start = text.indexOf('{')
  const end = text.lastIndexOf('}')
  if (start < 0 || end <= start) return null
  let obj
  try {
    obj = JSON.parse(text.slice(start, end + 1))
  } catch {
    return null
  }
  const rows = Array.isArray(obj.卖家 || obj.sellers) ? (obj.卖家 || obj.sellers) : []
  const source = new Map(list.map((s) => [s.name, s.text]))
  const out = {}
  for (const r of rows) {
    const name = String(r.名 || r.name || '').trim()
    if (!source.has(name)) continue
    const label = String(r.交付方式 || r.delivery || '').trim()
    const pitch = (Array.isArray(r.卖点 || r.pitch) ? (r.卖点 || r.pitch) : [])
      .map((p) => String(p).trim())
      .filter((p) => p && source.get(name).includes(p))
      .slice(0, 3)
    out[name] = { delivery: DELIVERY_LABELS.includes(label) ? label : '其他', pitch }
  }
  return Object.keys(out).length ? out : null
}
````

- [ ] **Step 6: 改 `lib/analysis.js`（卖家交付方式优先用 AI 归类）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/analysis.js b/plugins/dsh-vyra-xianyu-hunter/lib/analysis.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/analysis.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/analysis.js
@@ -85,7 +85,7 @@ export function deriveItem(item, now) {
   }
 }
 
-/** 规则归类交付方式（AI 归类留到第 3 期结论草稿一起做） */
+/** 规则归类交付方式（AI 归类见 delivery-ai.js，有 AI 结果时优先用） */
 export function deliveryOf(text) {
   const t = String(text || '')
   if (/远程|代操作|代提交|代上架|代发布|代上线|代部署|代办|代做|帮你/.test(t)) return '远程代操作'
@@ -110,8 +110,11 @@ function wantSum(items) {
   return sum(items.map((it) => toNum(it.want)).filter(isNum))
 }
 
-/** 按卖家昵称分组（空昵称不计）→ 按想要合计降序的卖家列表 */
-function groupSellers(direct, totalWant, now) {
+/**
+ * 按卖家昵称分组（空昵称不计）→ 按想要合计降序的卖家列表
+ * @param {Record<string, {delivery:string, pitch:string[]}>} deliveryAi 卖家名 → AI 归类结果
+ */
+function groupSellers(direct, totalWant, now, deliveryAi = {}) {
   const map = new Map()
   for (const it of direct) {
     const name = String(it.seller || '').trim()
@@ -130,6 +133,7 @@ function groupSellers(direct, totalWant, now) {
     const stock = profile ? toNum(profile.sellerItemCount) : null
     const texts = items.map((it) => `${it.title || ''}\n${(it.detail && it.detail.description) || ''}`).join('\n')
     const ws = wantSum(items)
+    const ai = deliveryAi[name] || null
     return {
       name,
       itemIds: ids(items),
@@ -148,8 +152,9 @@ function groupSellers(direct, totalWant, now) {
       rating: soldBest ? String(soldBest.detail.rating || '') : '',
       firstPublishedAt: published.length ? new Date(Math.min(...published)).toISOString().slice(0, 10) : '',
       isNew: published.length ? now - Math.min(...published) <= 30 * DAY_MS : null,
-      delivery: deliveryOf(texts),
-      pitch: pitchOf(texts),
+      delivery: ai ? ai.delivery : deliveryOf(texts),
+      deliverySource: ai ? 'ai' : 'rule',
+      pitch: ai && ai.pitch.length ? ai.pitch : pitchOf(texts),
       topTitle: String(([...items].sort((a, b) => (toNum(b.want) || 0) - (toNum(a.want) || 0))[0] || {}).title || ''),
     }
   })
@@ -247,8 +252,9 @@ export function scoreTopic(m) {
  * @param {Map<string, Array<{day:string, want:number|null}>>} input.history itemId → 按天升序的想要数
  * @param {Array<{day:string, items:Array}>} input.days 课题级每日直接竞品（环比用）
  * @param {number} input.now 毫秒时间戳
+ * @param {Record<string, {delivery:string, pitch:string[]}>} [input.deliveryAi] 卖家名 → AI 归类的交付方式与卖点
  */
-export function buildTopicAnalysis({ items = [], keywords = [], history = new Map(), days = [], now = Date.now() } = {}) {
+export function buildTopicAnalysis({ items = [], keywords = [], history = new Map(), days = [], now = Date.now(), deliveryAi = {} } = {}) {
   const all = items.map((it) => ({ ...it, ...deriveItem(it, now) }))
   const direct = all.filter((it) => it.class === 'direct')
   const alternative = all.filter((it) => it.class === 'alternative')
@@ -258,7 +264,7 @@ export function buildTopicAnalysis({ items = [], keywords = [], history = new Ma
   const withPrice = direct.filter((it) => isNum(toNum(it.price)))
   const withConv = direct.filter((it) => isNum(it.conv))
   const totalWant = wantSum(direct)
-  const sellers = groupSellers(direct, totalWant, now)
+  const sellers = groupSellers(direct, totalWant, now, deliveryAi)
   const top3 = sellers.slice(0, 3)
   const top3Share = totalWant > 0 && top3.length ? round(sum(top3.map((s) => s.wantSum)) / totalWant, 4) : null
   const prices = withPrice.map((it) => toNum(it.price))
````

- [ ] **Step 7: 改 `lib/watch.js`（课题级报告与告警）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/watch.js b/plugins/dsh-vyra-xianyu-hunter/lib/watch.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/watch.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/watch.js
@@ -14,11 +14,30 @@ export const METRIC_LABELS = Object.freeze({
   wantDensity: '想要密度',
   wantTotal: '想要总数',
   score: '机会分',
+  // 课题级（第 3 期）：口径同课题分析 5.4，环比是百分数
+  direct: '直接竞品数',
+  sellers: '卖家数',
+  dailyWant: '日均想要中位',
+  conv: '转化率中位',
+  top3: '头部 3 家集中度',
+  newSellers: '近 30 天新进场卖家',
+  newItems: '近 30 天上架',
+  wantDelta: '单品想要增量',
+  sellersChange: '卖家数环比 %',
+  priceMedianChange: '价格中位环比 %',
+  wantTotalChange: '想要合计环比 %',
 })
 
+/** 课题级规则可选的指标（面板下拉用，顺序即展示顺序） */
+export const TOPIC_METRICS = Object.freeze([
+  'sellers', 'sellersChange', 'newSellers', 'dailyWant', 'wantTotal', 'wantTotalChange', 'wantDelta',
+  'priceMedian', 'priceMedianChange', 'top3', 'conv', 'direct', 'newItems', 'score',
+])
+
 const OPERATORS = new Set(['>=', '<=', '>', '<', '=='])
 const CHANNELS = new Set(['panel', 'im'])
 const PEER_METRICS = ['supply', 'priceMedian', 'wantDensity', 'wantTotal', 'score']
+const TOPIC_PEERS = ['direct', 'sellers', 'dailyWant', 'priceMedian', 'wantTotal', 'score']
 
 /** 数字或数字字符串 → 有限数；null/undefined/''/NaN/Infinity 一律 null。 */
 function toFinite(value) {
@@ -95,6 +114,46 @@ function lastFiredMs(value) {
   return Number.isFinite(parsed) ? parsed : null
 }
 
+/**
+ * 课题分析 → 告警用的 report 形状（latest / changes / dataQuality），键是课题 id。
+ * 课题规则带 topicId，求值时按 topicId 找这份 report；指标口径与分析页一致。
+ * @param {{id:string, need:string}} topic
+ * @param {object} analysis analysisOf(topic) 的返回
+ */
+export function topicReport(topic, analysis) {
+  const a = analysis || {}
+  const k = a.kpis || {}
+  const v = (key) => toFinite(k[key] && k[key].value)
+  const trend = a.trend || {}
+  const ch = trend.changes || {}
+  return {
+    subjectId: topic.id,
+    topicId: topic.id,
+    subject: { name: topic.need },
+    peers: TOPIC_PEERS,
+    latest: {
+      day: (trend.latest && trend.latest.day) || null,
+      sampled: toFinite(a.counts && a.counts.direct),
+      direct: toFinite(a.counts && a.counts.direct),
+      sellers: v('sellers'),
+      dailyWant: v('dailyWant'),
+      conv: v('conv'),
+      top3: v('top3'),
+      priceMedian: v('price'),
+      wantTotal: v('wantTotal'),
+      newSellers: v('newSellers'),
+      newItems: v('newItems'),
+      wantDelta: v('wantDelta'),
+      score: toFinite(a.score && a.score.score),
+      sellersChange: toFinite(ch.sellers),
+      priceMedianChange: toFinite(ch.priceMedian),
+      wantTotalChange: toFinite(ch.wantTotal),
+    },
+    changes: { priceMedian: toFinite(ch.priceMedian), sellers: toFinite(ch.sellers), wantTotal: toFinite(ch.wantTotal) },
+    dataQuality: { trendOk: (trend.days || 0) >= 2, minSampleOk: !(a.quality && a.quality.partial) },
+  }
+}
+
 /** reports 可以是 Map、以 subjectId 为键的对象、数组，或单个 report。 */
 function findReport(reports, subjectId) {
   if (!reports || !subjectId) return null
@@ -127,7 +186,7 @@ function describeDetail(watch, report) {
   if (sampled !== null) bits.push(`样本 ${fmtNumber(sampled)} 条`)
 
   const peers = []
-  for (const key of PEER_METRICS) {
+  for (const key of report?.peers || PEER_METRICS) {
     if (key === watch?.metric) continue
     const value = toFinite(latest[key] ?? (key === 'score' ? report?.opportunity?.score : null))
     if (value === null) continue
@@ -140,6 +199,8 @@ function describeDetail(watch, report) {
   if (toFinite(changes.supply) !== null) moves.push(`供给 ${signedPct(changes.supply)}`)
   if (toFinite(changes.priceMedian) !== null) moves.push(`价格 ${signedPct(changes.priceMedian)}`)
   if (toFinite(changes.wantDensity) !== null) moves.push(`想要密度 ${signedPct(changes.wantDensity)}`)
+  if (toFinite(changes.sellers) !== null) moves.push(`卖家 ${signedPct(changes.sellers)}`)
+  if (toFinite(changes.wantTotal) !== null) moves.push(`想要合计 ${signedPct(changes.wantTotal)}`)
   if (moves.length) bits.push(`环比 ${moves.join('、')}`)
 
   const quality = report?.dataQuality
@@ -167,6 +228,7 @@ function makeAlert(watch, report, nowMs, seq) {
     id: `alert-${watch.id || 'watch'}-${nowMs}-${seq}`,
     watchId: watch.id ?? null,
     subjectId: watch.subjectId ?? null,
+    topicId: watch.topicId ?? null,
     level: watch.level === 'info' || watch.level === 'error' ? watch.level : 'warn',
     title: `${name}｜${label} ${fmtNumber(value)} ${op} ${fmtNumber(threshold)}`,
     detail: describeDetail(watch, report),
@@ -197,7 +259,8 @@ export function dueAlerts(watches, reports, nowMs, throttleMinutes = 360) {
   for (const watch of list) {
     if (!watch || typeof watch !== 'object') continue
     if (watch.enabled === false) continue
-    const report = findReport(reports, watch.subjectId)
+    // 课题规则按 topicId 找课题 report；旧的逐词规则按 subjectId
+    const report = findReport(reports, watch.topicId || watch.subjectId)
     if (!report) continue
     if (!evaluate(watch, report)) continue
     const lastFired = lastFiredMs(watch.lastFiredAt)
````

- [ ] **Step 8: 改 `lib/topic-jobs.js`（`pickAutoRun` 与 `onDone`）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/topic-jobs.js b/plugins/dsh-vyra-xianyu-hunter/lib/topic-jobs.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/topic-jobs.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/topic-jobs.js
@@ -8,15 +8,40 @@
 
 export const MAX_JOBS = 20
 
+/**
+ * 自动采集这一轮跑什么：到期的搜索词属于某个课题 → 跑这个课题的完整任务（搜索 + 判定 + 详情）；
+ * 不属于任何课题的旧对象（loose）沿用逐词采集。一轮最多一个课题（采集串行，还有冷却）。
+ * @param {Array<{id:string}>} due dueSubjects 的结果（最久没采的在前）
+ * @param {Array<{id:string, keywords:Array<{subjectId?:string, enabled?:boolean}>}>} topics
+ * @returns {{topic: object|null, loose: Array}}
+ */
+export function pickAutoRun(due, topics) {
+  const ownerOf = new Map()
+  for (const t of topics || []) {
+    for (const k of t.keywords || []) {
+      if (k.subjectId && !ownerOf.has(k.subjectId)) ownerOf.set(k.subjectId, t)
+    }
+  }
+  const first = (due || []).find((s) => {
+    const t = ownerOf.get(s.id)
+    return t && t.cadence !== 'off'
+  })
+  return {
+    topic: first ? ownerOf.get(first.id) : null,
+    loose: (due || []).filter((s) => !ownerOf.has(s.id)),
+  }
+}
+
 /**
  * @param {object} deps
  * @param {(topic) => Promise<{results?: Array<{status:string}>, okCount?: number, failCount?: number}>} deps.search 搜索课题内启用的词
  * @param {(topic) => Promise<{mode:string, items:Array, counts:object}>} deps.judge 三分类
  * @param {(topic, items:Array) => {round:string, itemIds:string[], fresh:string[], recheck:string[]}} deps.pickTargets 选详情
  * @param {(itemIds:string[], onProgress:Function) => Promise<{fetched:string[], failed:Array, lines:string[], error:string|null}>} deps.fetchDetails 抓详情
+ * @param {(job:object, topic:object) => Promise<void>|void} [deps.onDone] 任务结束后（成功或失败）调用，如求值告警；抛错只记日志行
  * @param {() => number} [deps.now]
  */
-export function createTopicJobs({ search, judge, pickTargets, fetchDetails, now = () => Date.now() }) {
+export function createTopicJobs({ search, judge, pickTargets, fetchDetails, onDone = () => {}, now = () => Date.now() }) {
   const jobs = new Map()
   let seq = 0
   let active = null
@@ -60,6 +85,11 @@ export function createTopicJobs({ search, judge, pickTargets, fetchDetails, now
     } finally {
       job.finishedAt = iso()
     }
+    try {
+      await onDone(view({ ...job, done: undefined }), topic)
+    } catch (err) {
+      job.lines.push(`收尾失败：${String(err?.message || err)}`)
+    }
   }
 
   return {
````

- [ ] **Step 9: 运行，确认通过**

```powershell
node tests/decide-track-test.mjs
node tests/topic-jobs-test.mjs
node tests/analysis-test.mjs
node tests/smoke.mjs
```

Expected：`decide-track-test ok`；`topic-jobs-test ok`；`analysis-test ok`；smoke「全部通过」。

- [ ] **Step 10: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/decisions.js','lib/decide-ai.js','lib/delivery-ai.js','lib/analysis.js','lib/watch.js','lib/topic-jobs.js','tests/decide-track-test.mjs','tests/topic-jobs-test.mjs') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 决策留档与复盘、AI 草稿与交付方式归类、课题级告警的纯函数" -- $files
```

---

### Task 3: 后端接线与新 RPC

**Files:**
- Modify: `lib/store.js`、`lib/index.js`、`package.json`（版本 0.8.0、描述、登记 4 个新测试）
- Create: `tests/topics-decide-rpc-test.mjs`

**Interfaces:**
- Consumes：Task 1、Task 2 的全部导出；现有 `analysisOf`、`topicOf`、`topicSummary`、`normalizeTopic`、`saveTopic`、`ensureKeywordSubjects`、`collectRun`、`evaluateAll`、`dispatchPending`、`scanRisky`。
- Produces：
  - `store.js`：`state.deliveryCache()` / `saveDeliveryCache(map)`（`delivery-cache.json`）；`state.topicPlans()` / `saveTopicPlans(map)`（`topic-plans.json`），两者都按课题 id 存。
  - RPC（`POST /api/xianyu-hunter/rpc`，body `{action, ...}`）：
    - `topics.draft {id}` → `{ mode: 'ai', draft, unverified, facts }` 或 `{ mode: 'none', note, facts }`（没有模型或解析不了时不报错）
    - `topics.decide {id, verdict, reason, draft?}` → `{ decision, topic }`；联动 `cadence` / `status` / `stage` 并同步研究对象频率
    - `topics.decisions {id}` → `{ items }`（新的在前）
    - `topics.review {id}` → `{ decision|null, history, now, rows, summary, cadence, nextDueAt, watchTargets }`
    - `topics.plan {id, refresh?}` → `{ topicId, mode: 'ai'|'template', note, form, formLabel, must, slots, plans: [{key, angle, title, desc, check}], samples, price, generatedAt, cached? }`
    - `topics.planExport {id, key}` → `{ content, filename }`（Markdown）
    - `topics.watches {id}` → `{ rules, alerts, legacyRules, metrics: [{key, label, value}], cadence, nextDueAt }`
    - `topics.classifyDelivery {id}` → `{ mode: 'ai'|'none', note, classified }`（结果写入 `delivery-cache.json`，再取 `topics.analysis` 即生效）
  - `watch.upsert` 对带 `topicId` 的规则校验：课题存在、指标在 `TOPIC_METRICS` 里、阈值是数字（存成 Number）。
  - `autoCollectTick`：到期课题经 `topicJobs.start` + `wait` 跑完整三步；其余旧研究对象逐词搜索后评估告警。
  - `evaluateAll`：逐词报告 + 有课题规则的课题报告；保存的是同一个 `watches` 数组（修节流）。

- [ ] **Step 1: 写失败的测试（假采集器 + 假模型端到端）**

写入 `tests/topics-decide-rpc-test.mjs`：

````js
// 第 3 期 RPC：结论草稿 / 决策留档 / 复盘 / 按形态出方案 / 交付方式 AI 归类 / 课题级告警。
// 假采集器出数据；模型用可开关的假 llm（按系统提示词认出是哪种请求）。
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-decide-'))
writeFileSync(join(dataDir, 'fake-search.json'), JSON.stringify({
  微信小程序代发布: [
    { item_id: '3001', title: '微信小程序代上架 个人企业都可', price: '¥99', extra: '35人想要', seller_nick: '码上上架' },
    { item_id: '3002', title: '小程序上架全流程视频教程', price: '¥9.9', extra: '12人想要', seller_nick: '教程铺' },
  ],
  APP代发布: [
    { item_id: '3003', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '26人想要', seller_nick: '安卓上架工作室' },
  ],
}))
writeFileSync(join(dataDir, 'fake-details.json'), JSON.stringify({
  3001: { browse: 700, want: 35, publishedAt: '2026-11-20T10:00:00', description: '资料齐当天提交，被拒免费改', sellerItemCount: 38 },
  3003: { browse: 520, want: 26, publishedAt: '2026-12-01T10:00:00', description: '华为小米vivo应用商店全包', sellerItemCount: 412 },
}))

/** 假模型：llmOn=false 时宿主没有 llm；回复按系统提示词区分 */
let llmOn = false
const replies = {
  draft: JSON.stringify({ 建议: 'go', 结论: '需求在，竞争不算挤，可以做', 依据: ['想要合计 61，2 个卖家', '价格中位 149 元，能赚 88 元'], 缺口: ['没有退款率'] }),
  plan: JSON.stringify({ 角度: [
    { 名: 'A', 主题: '功能流', 标题: '微信小程序代上架 流程透明', 介绍: '服务流程：① 发需求 ② 准备资料。交付周期 3 个工作日。你需要提供营业执照。被拒免费改。' },
    { 名: 'B', 主题: '痛点流', 标题: '小程序老被驳回？交给我', 介绍: '包过！拍下就行。' },
    { 名: 'C', 主题: '价格流', 标题: '89元 小程序代上架', 介绍: '到手 89，服务流程三步，3 个工作日，提供资料即可，没通过免费改。' },
  ] }),
  delivery: JSON.stringify({ 卖家: [{ 名: '码上上架', 交付方式: '远程代操作', 卖点: ['被拒免费改'] }] }),
}
const fakeLlm = {
  stream({ system }) {
    const key = system.includes('选品顾问') ? 'draft' : system.includes('闲鱼文案写手') ? 'plan' : system.includes('交付方式') ? 'delivery' : ''
    return (async function* gen() { yield { type: 'text-delta', text: replies[key] || '' } })()
  },
}

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get(name) {
    if (!llmOn) return undefined
    if (name === 'llm') return fakeLlm
    if (name === 'agentDefaultModel') return { currentSelection: () => ({ provider: 'fake', model: 'fake-1' }) }
    return undefined
  },
  effect(factory, key) {
    if (key === 'xianyu-hunter.auto-collect') return () => {}
    return factory()
  },
  inject(_names, callback) { callback(this) },
  tools: { register: () => () => {} },
  webServer: { register(route) { routes.push(route); return async () => {} } },
}
apply(ctx, {
  dataDir,
  snapshotDir: dataDir,
  inventoryFile: join(dataDir, 'inventory.json'),
  collectScript: resolve(HERE, 'fixtures', 'fake-collect.mjs'),
  collectCommand: process.execPath,
  collectPrefix: ['--no-warnings'],
})
const route = routes.find((r) => r.path === '/api/xianyu-hunter/rpc')

/** 调一次 RPC，返回原始 { ok, data, error } */
async function call(body) {
  const stream = Readable.from([Buffer.from(JSON.stringify(body))])
  stream.socket = { remoteAddress: '127.0.0.1' }
  const out = { body: '' }
  await route.handler(stream, { writeHead() {}, end(text) { out.body = text } })
  return JSON.parse(out.body)
}
/** 调一次 RPC，断言成功并返回 data */
async function rpc(body) {
  const payload = await call(body)
  assert.equal(payload.ok, true, `${body.action}: ${payload.error}`)
  return payload.data
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms))

/* 0. 建一个「代办服务」课题并跑完一轮采集 */
const need = '微信小程序、APP代发布'
const understood = await rpc({ action: 'topics.understand', need, probe: false })
const { topic } = await rpc({
  action: 'topics.create',
  need,
  intent: { ...understood.intent, form: 'service' },
  keywords: understood.keywords.filter((k) => /小程序|APP/.test(k.word)),
})
assert.equal(topic.intent.form, 'service')
let job = (await rpc({ action: 'topics.collect', id: topic.id })).job
for (let i = 0; i < 100 && job.status === 'running'; i += 1) {
  await wait(100)
  job = (await rpc({ action: 'topics.collectStatus', jobId: job.id })).job
}
assert.equal(job.phase, 'done', job.error || '')

/* 1. 结论草稿：没模型不出草稿；有模型出草稿并挑出清单外的数字 */
const none = await rpc({ action: 'topics.draft', id: topic.id })
assert.equal(none.mode, 'none')
assert.ok(none.facts.length > 3)
llmOn = true
const drafted = await rpc({ action: 'topics.draft', id: topic.id })
llmOn = false
assert.equal(drafted.mode, 'ai')
assert.equal(drafted.draft.suggest, 'go')
assert.ok(drafted.unverified.includes('88'), `编出来的 88 元要被挑出来：${drafted.unverified}`)

/* 2. 决策：校验；保存后留档、课题记引用、频率与阶段跟着变 */
assert.match((await call({ action: 'topics.decide', id: topic.id, verdict: 'maybe', reason: 'x' })).error, /做 \/ 观望 \/ 放弃/)
assert.match((await call({ action: 'topics.decide', id: topic.id, verdict: 'go', reason: '' })).error, /理由/)
const decided = await rpc({ action: 'topics.decide', id: topic.id, verdict: 'go', reason: '需求在，头部不垄断', draft: '建议做' })
assert.equal(decided.topic.decision.verdict, 'go')
assert.equal(decided.topic.cadence, 'daily')
assert.equal(decided.topic.stage, 'plan')
assert.equal(decided.decision.snapshot.kpis.wantTotal, 61)
assert.equal(decided.decision.draft, '建议做')
assert.ok(existsSync(join(dataDir, 'decisions.jsonl')))
const watched = await rpc({ action: 'topics.decide', id: topic.id, verdict: 'watch', reason: '先看两轮' })
assert.equal(watched.topic.cadence, 'every3d')
assert.equal(watched.topic.status, 'watching')
assert.equal(watched.topic.stage, 'track')
const subjectsFile = JSON.parse(readFileSync(join(dataDir, 'subjects.json'), 'utf8')).items
const kwIds = watched.topic.keywords.map((k) => k.subjectId).filter(Boolean)
assert.ok(kwIds.length && kwIds.every((id) => subjectsFile.find((s) => s.id === id).cadence === 'every3d'), '课题频率同步到搜索词对象')
assert.deepEqual((await rpc({ action: 'topics.decisions', id: topic.id })).items.map((d) => d.verdict), ['watch', 'go'])
const listed = (await rpc({ action: 'topics.list' })).topics.find((t) => t.id === topic.id)
assert.equal(listed.decision.verdict, 'watch')

/* 3. 复盘：数据没变 → 都持平，判断成立；带决策历史与下次复采时间 */
const review = await rpc({ action: 'topics.review', id: topic.id })
assert.equal(review.decision.verdict, 'watch')
assert.equal(review.history.length, 2)
assert.ok(review.rows.length >= 8)
assert.equal(review.rows.find((r) => r.key === 'wantTotal').tone, 'same')
assert.equal(review.summary.holds, true)
assert.equal(review.cadence, 'every3d')
assert.ok(Number.isFinite(review.nextDueAt))

/* 4. 方案：没模型走服务类模板（不写网盘、必答项齐）；默认读缓存；有模型 refresh 后逐套查风险 */
const tpl = await rpc({ action: 'topics.plan', id: topic.id })
assert.equal(tpl.mode, 'template')
assert.equal(tpl.form, 'service')
assert.deepEqual(tpl.must, ['服务流程', '交付周期', '买家需提供什么', '不成功怎么办'])
assert.deepEqual(tpl.slots.map((s) => s.title), ['服务流程图', '案例截图', '价格表'])
assert.equal(tpl.plans.length, 3)
assert.ok(tpl.plans.every((p) => p.check.missing.length === 0 && !/网盘/.test(p.desc)))
assert.ok(tpl.samples.length >= 1 && tpl.samples.every((s) => ['3001', '3003'].includes(s.itemId)), '样本只来自直接竞品')
assert.equal(tpl.price.p50, 149)
assert.ok(tpl.price.main > 0)
assert.equal((await rpc({ action: 'topics.plan', id: topic.id })).cached, true)
llmOn = true
const ai = await rpc({ action: 'topics.plan', id: topic.id, refresh: true })
llmOn = false
assert.equal(ai.mode, 'ai')
assert.deepEqual(ai.plans[0].check.missing, [])
assert.ok(ai.plans[1].check.risks.some((r) => r.includes('包过')))
assert.ok(ai.plans[1].check.missing.includes('服务流程'))
const exported = await rpc({ action: 'topics.planExport', id: topic.id, key: 'C' })
assert.match(exported.content, /^# 89元 小程序代上架/)
assert.match(exported.content, /## 必答项\n- \[x\] 服务流程/)

/* 5. 旧逐词方案：搜索词属于服务课题 → 按服务口径，不查许可 */
const legacyPlan = await rpc({ action: 'plan', id: kwIds[0] })
assert.equal(legacyPlan.form, 'service')
assert.equal(legacyPlan.compliance.licenseWarning, null)

/* 6. 交付方式 AI 归类：写缓存，分析页优先用 */
assert.equal((await rpc({ action: 'topics.classifyDelivery', id: topic.id })).mode, 'none')
llmOn = true
const cls = await rpc({ action: 'topics.classifyDelivery', id: topic.id })
llmOn = false
assert.deepEqual([cls.mode, cls.classified], ['ai', 1])
const ana = await rpc({ action: 'topics.analysis', id: topic.id })
const seller = ana.sellers.find((s) => s.name === '码上上架')
assert.deepEqual([seller.delivery, seller.deliverySource, seller.pitch], ['远程代操作', 'ai', ['被拒免费改']])

/* 7. 课题级告警：规则校验；求值按课题指标触发，告警带 topicId；跟踪页拿到规则、告警、指标当前值 */
assert.match((await call({ action: 'watch.upsert', watch: { topicId: topic.id, metric: 'supply', op: '>=', threshold: 1 } })).error, /不支持指标/)
assert.match((await call({ action: 'watch.upsert', watch: { topicId: topic.id, metric: 'sellers', op: '>=', threshold: '' } })).error, /阈值/)
const rule = (await rpc({ action: 'watch.upsert', watch: { topicId: topic.id, metric: 'sellers', op: '>=', threshold: '2', level: 'warn', channels: ['panel'] } })).watch
assert.equal(rule.threshold, 2)
const ev = await rpc({ action: 'watch.evaluate' })
assert.equal(ev.created, 1)
assert.equal(ev.alerts[0].topicId, topic.id)
assert.equal((await rpc({ action: 'watch.evaluate' })).created, 0, '6 小时节流：lastFiredAt 已保存')
const tw = await rpc({ action: 'topics.watches', id: topic.id })
assert.deepEqual(tw.rules.map((r) => r.id), [rule.id])
assert.equal(tw.alerts.length, 1)
assert.equal(tw.metrics.find((m) => m.key === 'sellers').value, 2)
assert.equal(tw.metrics.find((m) => m.key === 'sellers').label, '卖家数')
assert.equal(tw.cadence, 'every3d')

console.log('topics-decide-rpc-test ok')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/topics-decide-rpc-test.mjs
```

Expected：FAIL，报 `未知 action：topics.draft`（或更早的断言失败）。

- [ ] **Step 3: 改 `lib/store.js`（交付方式缓存与课题方案缓存）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/store.js b/plugins/dsh-vyra-xianyu-hunter/lib/store.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/store.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/store.js
@@ -162,6 +162,8 @@ export function createState({ dataDir }) {
     topics: join(dataDir, 'topics.json'),
     judgeCache: join(dataDir, 'judge-cache.json'),
     judgeOverrides: join(dataDir, 'judge-overrides.json'),
+    deliveryCache: join(dataDir, 'delivery-cache.json'),
+    topicPlans: join(dataDir, 'topic-plans.json'),
   }
 
   const read = (key, fallback) => readJson(files[key], fallback)
@@ -218,6 +220,12 @@ export function createState({ dataDir }) {
     /** 手动改判：{ topicId: { itemId: { class, reason, at } } }，跨意图修改保留 */
     judgeOverrides: () => read('judgeOverrides', { items: {} }).items || {},
     saveJudgeOverrides: (items) => writeJson(files.judgeOverrides, { items, updatedAt: new Date().toISOString() }),
+    /** 交付方式 AI 归类：{ topicId: { 卖家名: { delivery, pitch[] } } } */
+    deliveryCache: () => read('deliveryCache', { items: {} }).items || {},
+    saveDeliveryCache: (items) => writeJson(files.deliveryCache, { items, updatedAt: new Date().toISOString() }),
+    /** 课题方案（最近一次生成）：{ topicId: 方案 } —— 重新进入方案页不重复调模型 */
+    topicPlans: () => read('topicPlans', { items: {} }).items || {},
+    saveTopicPlans: (items) => writeJson(files.topicPlans, { items, updatedAt: new Date().toISOString() }),
   }
 }
 
````

- [ ] **Step 4: 改 `lib/index.js`**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/index.js b/plugins/dsh-vyra-xianyu-hunter/lib/index.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/index.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/index.js
@@ -13,16 +13,22 @@ import { dirname, isAbsolute, join, resolve } from 'node:path'
 import { homedir } from 'node:os'
 import { fileURLToPath } from 'node:url'
 import { createDetails, createInventory, createSnapshots, createState } from './store.js'
-import { buildReport, summarizeSnapshot } from './metrics.js'
+import { buildReport, percentile, summarizeSnapshot } from './metrics.js'
 import { buildTopicAnalysis, deriveItem } from './analysis.js'
 import { pickDetailTargets } from './details.js'
-import { createTopicJobs } from './topic-jobs.js'
+import { createTopicJobs, pickAutoRun } from './topic-jobs.js'
 import { normalizeSubject, metricsFor, subjectDataQuality, TYPES } from './subject.js'
-import { buildPlan, validateDraft } from './plan.js'
+import { buildPlan, computePrice, validateDraft } from './plan.js'
 import { pickSamples, buildPatternMessages, parsePatterns } from './writing-patterns.js'
-import { buildPlanMessages, parsePlans, scanRisky } from './plan-ai.js'
+import { buildPlanMessages, parsePlans, pickSamples as pickPlanSamples, scanRisky } from './plan-ai.js'
+import { checkPlanText, formOf, specOf, templatePlans } from './plan-forms.js'
 import { extractCorpus } from './corpus.js'
-import { evaluate, dueAlerts, dispatch, formatImText } from './watch.js'
+import { evaluate, dueAlerts, dispatch, formatImText, metricLabel, topicReport, TOPIC_METRICS } from './watch.js'
+import {
+  CADENCE_OF, NEXT_STAGE_OF, STATUS_OF, compareSnapshots, createDecisionLog, decisionRef, makeDecision, reviewSummary, snapshotOf,
+} from './decisions.js'
+import { buildDraftMessages, factsOf, parseDraft, unverifiedNumbers } from './decide-ai.js'
+import { buildDeliveryMessages, parseDelivery, sellerTexts } from './delivery-ai.js'
 import { ask as askAi, resolveRoute } from './ai.js'
 import { classifyItems, judgeItems } from './relevance.js'
 import { CLASSES, intentHash, ruleIntent } from './intent.js'
@@ -247,6 +253,7 @@ export function apply(ctx, config = {}) {
   const details = createDetails({ dir: cfg.snapshotDir })
   const inventory = createInventory({ file: cfg.inventoryFile })
   const researchStore = createResearchStore({ dataDir: cfg.dataDir })
+  const decisionLog = createDecisionLog({ file: join(cfg.dataDir, 'decisions.jsonl') })
 
   /** 读一个宿主服务：ctx 直接属性与 ctx.get 两条路都试。 */
   function hostService(name) {
@@ -651,7 +658,100 @@ export function apply(ctx, config = {}) {
         history: topicHistories(topic),
         days: topicDays(topic, lookup),
         now: Date.now(),
+        deliveryAi: state.deliveryCache()[topic.id] || {},
+      }),
+    }
+  }
+
+  /** 搜索词对象所属的课题（第一个引用它的）；不属于任何课题返回 null */
+  function topicOwning(subject) {
+    if (!subject || subject.type !== 'keyword') return null
+    return topics().find((t) => t.keywords.some((k) => k.subjectId === subject.id)) || null
+  }
+
+  /** 一个对象下一次自动采集的时间（毫秒）；手动 / 连续失败 3 次返回 null */
+  function subjectNextDue(subject, perSubject, now) {
+    const period = cadenceMsOf(subject.cadence)
+    if (period === null) return null
+    const h = healthOf(perSubject?.[subject.id])
+    if (h.consecutiveFailures >= 3) return null
+    const last = h.lastOkAt ? Date.parse(h.lastOkAt) : NaN
+    return Number.isFinite(last) ? last + period : now
+  }
+
+  /** 课题下一次自动采集：各搜索词里最早到期的那个；停采返回 null */
+  function topicNextDue(topic) {
+    if (topic.cadence === 'off') return null
+    const cs = state.collectState() || {}
+    const now = Date.now()
+    const times = topicSubjects(topic).map(({ subject }) => subjectNextDue(subject, cs.perSubject, now)).filter((t) => t !== null)
+    return times.length ? Math.min(...times) : null
+  }
+
+  /** 有模型时问一次；没模型 / 出错返回 { text: null, note } */
+  async function askModel(messages) {
+    const ai = await llmAndRoute(ctx)
+    if (!ai.ready) return { text: null, note: '没有可用的 AI 模型' }
+    try {
+      return { text: await askOnce(ai.llm, ai.route, messages), note: '' }
+    } catch (err) {
+      return { text: null, note: `调用模型失败：${String(err?.message || err).slice(0, 80)}` }
+    }
+  }
+
+  /**
+   * 课题方案：直接竞品里挑样本（详情优先）→ 有模型按形态仿写三套，没有用形态模板 → 逐套检查必答项与风险。
+   * 价格按直接竞品的 P25 / P50 / P75 分位定。
+   */
+  async function topicPlan(topic) {
+    const a = analysisOf(topic)
+    const form = formOf(topic.intent && topic.intent.form)
+    const spec = specOf(form)
+    const direct = (a.items || []).filter((it) => it.class === 'direct')
+    const core = topic.keywords.find((k) => k.enabled !== false && k.role !== 'adjacent') || topic.keywords[0] || { word: topic.need }
+    const withDesc = direct.map((it) => ({ ...it, description: (it.detail && it.detail.description) || '' }))
+    const { picked } = pickPlanSamples(withDesc, core.word, 6)
+    const prices = direct.map((it) => Number(it.price)).filter((p) => Number.isFinite(p) && p > 0)
+    const [p25, p50, p75] = [0.25, 0.5, 0.75].map((r) => percentile(prices, r))
+    const price = { ...computePrice(p25, p50, p75), p25, p50, p75 }
+    let mode = 'template'
+    let note = picked.length ? '' : '还没有直接竞品样本，只能用模板'
+    let plans = null
+    if (picked.length) {
+      const { system, user } = buildPlanMessages({ keyword: core.word, samples: picked, price, type: 'topic', corpus: extractCorpus(picked), form })
+      const res = await askModel({ system, user })
+      plans = res.text ? parsePlans(res.text) : null
+      if (plans) mode = 'ai'
+      else note = res.note || '模型没有返回可解析的方案，已退回模板'
+    }
+    if (!plans) plans = templatePlans({ name: core.word, form, price })
+    return {
+      topicId: topic.id,
+      mode,
+      note: mode === 'ai' ? '' : `${note}（模板生成，只写确定的事）`,
+      form,
+      formLabel: spec.label,
+      must: spec.must.map((m) => m.label),
+      slots: spec.slots,
+      plans: plans.map((p) => {
+        const check = checkPlanText(`${p.title}\n${p.desc}`, form)
+        return { ...p, check: { ...check, risks: [...scanRisky(`${p.title}\n${p.desc}`), ...check.risks] } }
       }),
+      samples: picked,
+      price,
+      generatedAt: new Date().toISOString(),
+    }
+  }
+
+  /** 课题级规则与告警 + 指标当前值（跟踪页用） */
+  function topicWatchView(topic) {
+    const rep = topicReport(topic, analysisOf(topic))
+    const subjectIds = new Set(topic.keywords.map((k) => k.subjectId).filter(Boolean))
+    return {
+      rules: state.watches().filter((w) => w.topicId === topic.id),
+      alerts: state.alerts().filter((a) => a.topicId === topic.id).slice(-50).reverse(),
+      legacyRules: state.watches().filter((w) => !w.topicId && subjectIds.has(w.subjectId)).length,
+      metrics: TOPIC_METRICS.map((key) => ({ key, label: metricLabel(key), value: rep.latest[key] ?? null })),
     }
   }
 
@@ -673,9 +773,7 @@ export function apply(ctx, config = {}) {
    * 否则沿用旧的相关性缓存。返回 (item) => true 保留 / false 剔除 / null 未判定。
    */
   function keepFnFor(subject) {
-    const topic = subject.type === 'keyword'
-      ? topics().find((t) => t.keywords.some((k) => k.subjectId === subject.id))
-      : null
+    const topic = topicOwning(subject)
     if (topic) {
       const lookup = verdictLookup(topic)
       return (it) => {
@@ -899,6 +997,8 @@ export function apply(ctx, config = {}) {
 
   function planOf(subject, extra = {}) {
     const report = reportOf(subject)
+    // 搜索词属于课题时按课题的商品形态出方案；旧对象没有形态，按虚拟资料
+    const owner = topicOwning(subject)
     return buildPlan({
       subject,
       report,
@@ -906,6 +1006,7 @@ export function apply(ctx, config = {}) {
       titles: extra.titles,
       images: extra.images,
       licenseWhitelist: cfg.licenseWhitelist,
+      form: owner ? formOf(owner.intent && owner.intent.form) : 'resource',
     })
   }
 
@@ -953,43 +1054,46 @@ export function apply(ctx, config = {}) {
 
   /** 课题采集任务：搜索 → 判定 → 详情，后台跑，面板按 jobId 轮询 */
   const topicJobs = createTopicJobs({
-    search: async (topic) => {
-      const result = await collectRun(topicSubjects(topic).map((x) => x.subject.id))
-      evaluateAll()
-      return result
-    },
+    search: (topic) => collectRun(topicSubjects(topic).map((x) => x.subject.id)),
     judge: (topic) => judgeTopic(topic),
     pickTargets: (_topic, items) => pickDetailTargets(items, (id) => details.get(id), localDay()),
     fetchDetails: (itemIds, onProgress) => runDetails({ itemIds, config: collectConfig(), onProgress }),
+    // 判定和详情都落盘后再求值告警：课题规则看的是判定后的直接竞品指标
+    onDone: async () => {
+      evaluateAll()
+      await dispatchPending()
+    },
   })
 
-  /** 自动采集：到点的对象各自按 cadence 触发，手动对象不碰。 */
+  /** 自动采集：到点的对象各自按 cadence 触发（课题频率已同步到搜索词对象），手动对象不碰。 */
   let autoTimer = null
   function nextDueAt() {
     const cs = state.collectState() || {}
     const now = Date.now()
-    let next = null
-    for (const s of subjects()) {
-      const period = cadenceMsOf(s.cadence)
-      if (period === null) continue
-      const h = healthOf(cs.perSubject?.[s.id])
-      if (h.consecutiveFailures >= 3) continue
-      const last = h.lastOkAt ? Date.parse(h.lastOkAt) : NaN
-      const at = Number.isFinite(last) ? last + period : now
-      if (next === null || at < next) next = at
-    }
-    return next
+    const times = subjects().map((s) => subjectNextDue(s, cs.perSubject, now)).filter((t) => t !== null)
+    return times.length ? Math.min(...times) : null
   }
+  /**
+   * 到期的搜索词属于课题 → 跑这个课题的完整任务（搜索 + 判定 + 详情增量），一轮一个课题；
+   * 不属于课题的旧对象沿用逐词采集。
+   */
   async function autoCollectTick() {
     try {
       const cs = state.collectState() || {}
       const due = dueSubjects(subjects(), Date.now(), cs.perSubject)
       if (!due.length) return
       if (cooldownLeftMs(state.files.collect, cfg.scanCooldownMinutes) > 0) return
-      await collectRun(due.map((s) => s.id))
+      const { topic, loose } = pickAutoRun(due, topics())
+      if (topic) {
+        const job = await topicJobs.wait(topicJobs.start(topic).id)
+        log(`自动采集课题「${topic.need}」：${job.status}${job.error ? `（${job.error}）` : ''}`)
+        return
+      }
+      if (!loose.length) return
+      await collectRun(loose.map((s) => s.id))
       evaluateAll()
       await dispatchPending()
-      log(`自动采集完成：${due.map((s) => s.name).join('、')}`)
+      log(`自动采集完成：${loose.map((s) => s.name).join('、')}`)
     } catch (err) {
       log(`自动采集跳过：${String(err?.message || err)}`)
     }
@@ -997,13 +1101,20 @@ export function apply(ctx, config = {}) {
 
   /* ---------------- 告警 ---------------- */
 
+  /** 逐词规则用对象报告；课题规则用课题分析（只算有规则的课题） */
   function evaluateAll() {
     const reports = new Map(subjects().map((s) => [s.id, reportOf(s)]))
-    const fired = dueAlerts(state.watches(), reports, Date.now(), cfg.alertThrottleMinutes)
+    // dueAlerts 会就地写回 lastFiredAt，必须保存同一份数组（重新读会丢掉节流时间）
+    const watches = state.watches()
+    const ruled = new Set(watches.map((w) => w.topicId).filter(Boolean))
+    for (const t of topics()) {
+      if (ruled.has(t.id)) reports.set(t.id, topicReport(t, analysisOf(t)))
+    }
+    const fired = dueAlerts(watches, reports, Date.now(), cfg.alertThrottleMinutes)
     if (!fired.length) return { created: 0 }
     const all = [...state.alerts(), ...fired]
     state.saveAlerts(all)
-    state.saveWatches(state.watches())
+    state.saveWatches(watches)
     return { created: fired.length, alerts: fired }
   }
 
@@ -1228,6 +1339,132 @@ export function apply(ctx, config = {}) {
         state.saveJudgeOverrides({ ...all, [topic.id]: mine })
         return { itemId, class: cls || null }
       }
+      // ---- 第 3 期：决策 / 方案 / 跟踪 ----
+      case 'topics.draft': {
+        // AI 结论草稿：只引用事实清单里的数；没有模型不出草稿
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const facts = factsOf(topic, analysisOf(topic))
+        const res = await askModel(buildDraftMessages(topic, facts))
+        const draft = res.text ? parseDraft(res.text) : null
+        if (!draft) return { mode: 'none', note: res.note || '模型没有返回可解析的草稿', facts }
+        return { mode: 'ai', draft, unverified: unverifiedNumbers(draft, facts), facts }
+      }
+      case 'topics.decide': {
+        // 留档（只追加）+ 课题上记最近一条引用 + 按决策定复采频率与下一阶段
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const verdict = String(body.verdict || '')
+        const record = decisionLog.append(makeDecision({
+          topicId: topic.id,
+          verdict,
+          reason: body.reason,
+          analysis: analysisOf(topic),
+          draft: body.draft || null,
+        }))
+        const next = normalizeTopic({
+          ...topic,
+          decision: decisionRef(record),
+          cadence: CADENCE_OF[verdict],
+          status: STATUS_OF[verdict],
+          stage: NEXT_STAGE_OF[verdict],
+        })
+        return { decision: record, topic: topicSummary(saveTopic(ensureKeywordSubjects(next))) }
+      }
+      case 'topics.decisions': {
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        return { items: decisionLog.forTopic(topic.id) }
+      }
+      case 'topics.review': {
+        // 复盘：最近一次决策时的快照 vs 现在，逐指标解读 + 当初的判断是否还成立
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const history = decisionLog.forTopic(topic.id)
+        const latest = history[0] || null
+        const now = snapshotOf(analysisOf(topic))
+        const rows = latest ? compareSnapshots(latest.snapshot, now) : []
+        return {
+          decision: latest,
+          history,
+          now,
+          rows,
+          summary: latest ? reviewSummary(rows, latest.verdict) : null,
+          cadence: topic.cadence,
+          nextDueAt: topicNextDue(topic),
+          watchTargets: (topic.watchTargets || []).map((w) => {
+            const s = subjectOf(w.subjectId)
+            const latestRep = s ? reportOf(s).latest || null : null
+            return {
+              ...w,
+              day: latestRep?.day || null,
+              wantTotal: latestRep?.wantTotal ?? null,
+              priceMedian: latestRep?.priceMedian ?? null,
+              sampled: latestRep?.sampled ?? null,
+            }
+          }),
+        }
+      }
+      case 'topics.plan': {
+        // 按形态出三套方案；默认返回上次生成的，refresh=true 重新生成
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const cache = state.topicPlans()
+        const form = formOf(topic.intent && topic.intent.form)
+        const cached = cache[topic.id]
+        if (cached && cached.form === form && body.refresh !== true) return { ...cached, cached: true }
+        const plan = await topicPlan(topic)
+        state.saveTopicPlans({ ...state.topicPlans(), [topic.id]: plan })
+        return plan
+      }
+      case 'topics.planExport': {
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const plan = state.topicPlans()[topic.id]
+        if (!plan) throw new Error('还没有生成方案')
+        const p = plan.plans.find((x) => x.key === body.key) || plan.plans[0]
+        const content = [
+          `# ${p.title}`,
+          '',
+          `> 课题：${topic.need} · 形态：${plan.formLabel} · ${plan.mode === 'ai' ? 'AI 仿写' : '模板生成'} · 角度：${p.theme || p.key}`,
+          '',
+          '## 定价',
+          `- 引流价 ¥${plan.price.entry ?? '—'} / 主推价 ¥${plan.price.main ?? '—'}`,
+          `- 依据：${plan.price.reason}`,
+          '',
+          '## 商品介绍',
+          p.desc,
+          '',
+          '## 必答项',
+          ...p.check.answers.map((a) => `- [${a.ok ? 'x' : ' '}] ${a.label}`),
+          '',
+          '## 合规',
+          p.check.risks.length ? p.check.risks.map((r) => `- ${r}`).join('\n') : '- 没发现风险用语',
+          '',
+          '## 素材',
+          ...plan.slots.map((s) => `- ${s.title}：${s.note}`),
+        ].join('\n')
+        return { content, filename: `${p.title.slice(0, 20)}.md` }
+      }
+      case 'topics.watches': {
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        return { ...topicWatchView(topic), cadence: topic.cadence, nextDueAt: topicNextDue(topic) }
+      }
+      case 'topics.classifyDelivery': {
+        // 头部卖家的交付方式 / 卖点交给模型归类，结果按课题缓存，分析页优先用
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const a = analysisOf(topic)
+        const list = sellerTexts(a.sellers, a.items)
+        if (!list.length) return { mode: 'none', note: '还没有直接竞品卖家', classified: 0 }
+        const res = await askModel(buildDeliveryMessages(list))
+        const parsed = res.text ? parseDelivery(res.text, list) : null
+        if (!parsed) return { mode: 'none', note: res.note || '模型没有返回可解析的归类', classified: 0 }
+        const cache = state.deliveryCache()
+        state.saveDeliveryCache({ ...cache, [topic.id]: { ...(cache[topic.id] || {}), ...parsed } })
+        return { mode: 'ai', note: '', classified: Object.keys(parsed).length }
+      }
       case 'subjects.list':
         return overview()
       case 'subjects.upsert': {
@@ -1563,7 +1800,13 @@ export function apply(ctx, config = {}) {
         const w = { ...(body.watch || body) }
         delete w.action
         if (!w.id) w.id = `w-${Date.now().toString(36)}`
-        if (!w.id) w.id = `w-${Date.now().toString(36)}`
+        if (w.topicId) {
+          // 课题规则：课题要在、指标要是课题级指标、阈值要是数
+          if (!topicOf(w.topicId)) throw new Error(`没有课题 ${w.topicId}`)
+          if (!TOPIC_METRICS.includes(w.metric)) throw new Error(`课题规则不支持指标 ${w.metric}`)
+          if (w.threshold === '' || w.threshold == null || !Number.isFinite(Number(w.threshold))) throw new Error('阈值要填数字')
+          w.threshold = Number(w.threshold)
+        }
         const list = state.watches()
         const i = list.findIndex((x) => x.id === w.id)
         if (i >= 0) list[i] = w
````

- [ ] **Step 5: 改 `package.json`（版本、描述、登记测试）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/package.json b/plugins/dsh-vyra-xianyu-hunter/package.json
--- a/plugins/dsh-vyra-xianyu-hunter/package.json
+++ b/plugins/dsh-vyra-xianyu-hunter/package.json
@@ -1,7 +1,7 @@
 {
   "name": "dsh-vyra-xianyu-hunter",
-  "version": "0.7.0",
-  "description": "闲鱼猎手：卖家视角的商机研究面板。一句需求立题，AI 整理意图与搜索词，按意图把商品分成直接竞品 / 替代品 / 无关；相关性筛选、机会洞察，并从真实高想要商品仿写标题与介绍；内置真实 DSH 会话 AI 助手浮窗（历史会话恢复）与多账号扫码登录、轮换采集防风控。只读研究，不发布。",
+  "version": "0.8.0",
+  "description": "闲鱼猎手：卖家视角的商机研究面板。一句需求立题，AI 整理意图与搜索词，按意图把商品分成直接竞品 / 替代品 / 无关；相关性筛选、机会洞察，决策留档与复盘，按商品形态从真实高想要商品仿写标题与介绍，课题级跟踪告警；内置真实 DSH 会话 AI 助手浮窗（历史会话恢复）与多账号扫码登录、轮换采集防风控。只读研究，不发布。",
   "keywords": [
     "dsh",
     "dsh-plugin",
@@ -57,6 +57,6 @@
     }
   },
   "scripts": {
-    "test": "node scripts/build-client.mjs --check && node tests/intent-test.mjs && node tests/intake-test.mjs && node tests/judge-test.mjs && node tests/topics-test.mjs && node tests/topics-rpc-test.mjs && node tests/snapshot-title-test.mjs && node tests/smoke.mjs && node tests/scheduler-test.mjs && node tests/assistant-rpc-test.mjs && node tests/item-overrides-test.mjs && node tests/probe-test.mjs && node tests/relevance-test.mjs && node tests/research-test.mjs && node tests/want-missing-test.mjs && node tests/details-test.mjs && node tests/analysis-test.mjs && node tests/topic-jobs-test.mjs && node tests/topics-analysis-rpc-test.mjs && python tests/collect-details-test.py"
+    "test": "node scripts/build-client.mjs --check && node tests/intent-test.mjs && node tests/intake-test.mjs && node tests/judge-test.mjs && node tests/topics-test.mjs && node tests/topics-rpc-test.mjs && node tests/snapshot-title-test.mjs && node tests/smoke.mjs && node tests/scheduler-test.mjs && node tests/assistant-rpc-test.mjs && node tests/item-overrides-test.mjs && node tests/probe-test.mjs && node tests/relevance-test.mjs && node tests/research-test.mjs && node tests/want-missing-test.mjs && node tests/details-test.mjs && node tests/analysis-test.mjs && node tests/topic-jobs-test.mjs && node tests/topics-analysis-rpc-test.mjs && node tests/plan-ai-test.mjs && node tests/plan-forms-test.mjs && node tests/decide-track-test.mjs && node tests/topics-decide-rpc-test.mjs && python tests/collect-details-test.py"
   }
 }
````

- [ ] **Step 6: 运行，确认通过**

```powershell
node tests/topics-decide-rpc-test.mjs
node tests/topics-analysis-rpc-test.mjs
node tests/topics-rpc-test.mjs
npm test
```

Expected：`topics-decide-rpc-test ok`；`topics-analysis-rpc-test ok`；`topics-rpc-test ok`；`npm test` 退出码 0，输出含 `plan-forms-test ok`、`decide-track-test ok`、`topics-decide-rpc-test ok`（前端片段没动，`build-client.mjs --check` 仍通过）。

- [ ] **Step 7: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/store.js','lib/index.js','tests/topics-decide-rpc-test.mjs','package.json') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 决策 / 方案 / 跟踪 RPC，自动复采按课题跑三步，告警收尾评估并修节流" -- $files
```

---

### Task 4: 前端——决策、方案、跟踪三个阶段页

**Files:**
- Create: `lib/ui/40-lifecycle.js`
- Modify: `lib/ui/00-head.js`、`lib/ui/30-analysis.js`、`lib/ui/50-panel.js`、`tests/topics-ui-check.mjs`、`lib/client.js`（生成）

**Interfaces:**
- Consumes：Task 3 的 RPC 形状；片段里已有的 `h`、`React`、`useState`、`useEffect`、`useCallback`、`useMemo`、`rpc`、`int`、`one`、`money`、`pct`、`whenText`、`dayText`、`PTag`、`errText`、`T_VERDICT_META`、`keyboardActivate`、`kpiText`、`writeClipboard`。
- Produces：
  - `30-analysis.js`：`ScoreCard({ score })`（分析页与决策页共用）；分析页卖家区「AI 归类交付方式」按钮
  - `40-lifecycle.js`：`DecideStage({ topic, onSaved(topic) })`、`PlanStage({ topic, onOpenItem(itemId) })`、`TrackStage({ topic, onChanged(topic), onOpen(view) })`
  - `50-panel.js`：`legacyView = { analyze?, plan?, track? }`（换课题时清空）；`renderLegacySwitch(stageKey, newLabel, oldLabel)`
  - CSS：`.xhy-verdict`（`.on.go / .on.watch / .on.drop`）、`.xhy-ptextarea`、`.xhy-bubble`、`.xhy-plan`（`.on`）、`.xhy-diff.better / .worse`、`.xhy-ruleform`

- [ ] **Step 1: 先改 UI 检查（让它描述新行为）**

`tests/topics-ui-check.mjs` 补丁：

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs b/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs
--- a/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs
+++ b/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs
@@ -26,6 +26,9 @@ const React = require('react')
 const { createRoot } = require('react-dom/client')
 
 const { buildTopicAnalysis } = await import(pathToFileURL(`${PLUGIN}/lib/analysis.js`).href)
+const { compareSnapshots, makeDecision, reviewSummary, snapshotOf } = await import(pathToFileURL(`${PLUGIN}/lib/decisions.js`).href)
+const { checkPlanText, specOf, templatePlans } = await import(pathToFileURL(`${PLUGIN}/lib/plan-forms.js`).href)
+const { TOPIC_METRICS, metricLabel } = await import(pathToFileURL(`${PLUGIN}/lib/watch.js`).href)
 const read = (f) => JSON.parse(readFileSync(`${PLUGIN}/fixtures/${f}`, 'utf8'))
 const intent = { need: '微信小程序、APP、网站代发布', core: '代发布', coreSynonyms: ['代上架'], objects: ['微信小程序', 'APP', '网站'], form: 'service', mustHave: 'x', alternatives: [], exclude: [], buyer: '', source: 'rule' }
 const items = [
@@ -72,7 +75,52 @@ const doneJob = {
   detail: { round: 'first', planned: 2, fresh: 0, recheck: 0, fetched: 2, failed: 0, failedIds: [], error: null },
   lines: [], error: null,
 }
+// 第 3 期：决策记录 / 复盘 / 方案 / 告警用真实纯函数现算
+const oldSnap = snapshotOf(analysis)
+const past = { ...makeDecision({ topicId: baseTopics[0].id, verdict: 'watch', reason: '先看两轮', analysis }), snapshot: { ...oldSnap, kpis: { ...oldSnap.kpis, sellers: 1 } } }
+const nowSnap = snapshotOf(analysis)
+const reviewRows = compareSnapshots(past.snapshot, nowSnap)
+const svcPlans = templatePlans({ name: '微信小程序代上架', form: 'service', price: { entry: 89, main: 95 } })
+svcPlans[1] = { ...svcPlans[1], desc: '包过！拍下就行。' }
+const planData = {
+  topicId: baseTopics[0].id,
+  mode: 'template',
+  note: '没有可用的 AI 模型（模板生成，只写确定的事）',
+  form: 'service',
+  formLabel: '代办服务',
+  must: specOf('service').must.map((m) => m.label),
+  slots: specOf('service').slots,
+  plans: svcPlans.map((p) => ({ ...p, check: checkPlanText(`${p.title}\n${p.desc}`, 'service') })),
+  samples: [{ itemId: '1', title: '微信小程序代上架', price: 99, want: 35, hasDetail: true, len: 320 }],
+  price: { entry: 89, main: 95, reason: '主推价取 P25 到中位之间', p25: 80, p50: 99, p75: 150 },
+  generatedAt: '2026-12-18T10:00:00.000Z',
+}
 const fixtures = {
+  'topics.classifyDelivery': { ok: true, data: { mode: 'ai', classified: 1, note: '' } },
+  'topics.decisions': { ok: true, data: { items: [past] } },
+  'topics.draft': { ok: true, data: { mode: 'ai', draft: { suggest: 'go', summary: '需求在，竞争不算挤，可以做', bullets: ['想要合计 61', '价格中位 149 元，能赚 88 元'], gaps: ['没有退款率'] }, unverified: ['88'], facts: [] } },
+  'topics.decide': { ok: true, data: { decision: { ...past, id: 'd-new', verdict: 'go', reason: '需求稳' }, topic: { ...baseTopics[0], stage: 'plan', cadence: 'daily', decision: { id: 'd-new', verdict: 'go', reason: '需求稳', at: past.at, score: past.score } } } },
+  'topics.plan': { ok: true, data: planData },
+  'topics.planExport': { ok: true, data: { content: '# 方案', filename: 'a.md' } },
+  'topics.watches': { ok: true, data: {
+    rules: [{ id: 'w1', topicId: baseTopics[0].id, metric: 'sellers', op: '>=', threshold: 30, level: 'warn', channels: ['panel', 'im'] }],
+    alerts: [{ id: 'a1', topicId: baseTopics[0].id, title: '课题｜卖家数 31 >= 30', firedAt: '2026-12-18T09:00:00.000Z' }],
+    legacyRules: 1,
+    metrics: TOPIC_METRICS.map((key) => ({ key, label: metricLabel(key), value: key === 'sellers' ? 2 : null })),
+    cadence: 'every3d',
+    nextDueAt: Date.parse('2026-12-19T09:10:00'),
+  } },
+  'topics.review': { ok: true, data: {
+    decision: past,
+    history: [past],
+    now: nowSnap,
+    rows: reviewRows,
+    summary: reviewSummary(reviewRows, 'watch'),
+    cadence: 'every3d',
+    nextDueAt: Date.parse('2026-12-19T09:10:00'),
+    watchTargets: [{ type: 'seller', subjectId: 's1', name: '码上上架', wantTotal: 120, priceMedian: 99, day: '2026-12-18' }],
+  } },
+  'watch.upsert': { ok: true, data: { watch: { id: 'w2' } } },
   'subjects.list': read('subjects.list.json'),
   'topics.list': topicsList,
   report: read('report.json'),
@@ -85,6 +133,7 @@ const fixtures = {
   'topics.fetchDetail': { ok: true, data: { item: { ...items[0], detail: detailOf(700, 35, '2026-11-20T10:00:00'), detailFetched: true, conv: 0.05, ageDays: 28, dailyWant: 1.3 }, history: [], judge: { class: 'direct', reason: '同时命中', mode: 'rule', auto: null } } },
 }
 const calls = []
+const bodies = []
 const errors = []
 const origError = console.error
 console.error = (...a) => errors.push(a.map(String).join(' '))
@@ -92,6 +141,7 @@ let created = false
 g.fetch = async (_u, init) => {
   const body = init?.body ? JSON.parse(init.body) : {}
   calls.push(body.action)
+  bodies.push(body)
   if (body.action === 'topics.create') {
     created = true
     return { ok: true, status: 200, json: async () => fixtures['topics.create'] }
@@ -212,6 +262,85 @@ check('Esc 关闭抽屉', !root.querySelector('.xhy-drawer'))
 await click(btn('逐词报告'))
 check('可切回逐词报告（旧）', root.querySelectorAll('.xhy-tab').length === 3)
 await click(btn('课题分析'))
+await wait(200)
+await click(btn('AI 归类交付方式'))
+await wait(200)
+check('分析页 AI 归类交付方式：调 RPC 并提示结果', calls.includes('topics.classifyDelivery') && root.textContent.includes('已归类 1 个卖家'))
+
+/* 第 3 期：决策 */
+/** 受控输入框赋值（React 需要走原型上的 setter 才能收到 onChange） */
+const typeInto = (el, value) => {
+  const proto = el.tagName === 'TEXTAREA' ? dom.window.HTMLTextAreaElement.prototype : dom.window.HTMLInputElement.prototype
+  Object.getOwnPropertyDescriptor(proto, 'value').set.call(el, value)
+  el.dispatchEvent(new dom.window.Event('input', { bubbles: true }))
+}
+await stage('决策')
+await wait(200)
+check('决策页：机会分卡 + 三个决策按钮', root.querySelectorAll('.xhy-verdict button').length === 3 && root.textContent.includes('待校准'))
+check('决策历史列出既有记录', root.textContent.includes('先看两轮') && root.textContent.includes('当前'))
+await click(btn('生成草稿'))
+check('草稿显示 AI 建议、缺口与可疑数字', root.textContent.includes('AI 建议：做') && root.textContent.includes('数据缺口：没有退款率') && root.textContent.includes('可能是模型编的，留档前核对：88'))
+check('草稿的建议预选到「做」', Boolean(root.querySelector('.xhy-verdict button.go.on')))
+check('没写理由不能保存', btn('保存决策').disabled === true)
+typeInto(root.querySelector('textarea.xhy-ptextarea'), '需求稳，头部不垄断')
+await wait(100)
+await click(btn('保存决策'))
+await wait(300)
+const decideBody = bodies.find((b) => b.action === 'topics.decide')
+check('保存决策带决策、理由与草稿', decideBody && decideBody.verdict === 'go' && decideBody.reason === '需求稳，头部不垄断' && decideBody.draft.startsWith('需求在'))
+check('保存后跳到方案阶段', ((root.querySelector('.xhy-stage.on') || {}).textContent || '').includes('方案'))
+
+/* 第 3 期：方案 */
+await wait(200)
+check('方案页三套方案卡', root.querySelectorAll('.xhy-plan').length === 3)
+check('方案页按服务形态：必答项与素材槽位', root.textContent.includes('商品形态：代办服务') && root.textContent.includes('✓ 买家需提供什么') && root.textContent.includes('服务流程图'))
+check('模板生成时如实提示', root.textContent.includes('模板生成，只写确定的事'))
+await click(root.querySelectorAll('.xhy-plan')[1])
+check('选方案 B 显示缺项与「包过」风险', root.textContent.includes('✗ 服务流程') && root.textContent.includes('⚠ 承诺结果'))
+await click(btn('复制方案 B'))
+check('复制方案走 topics.planExport', bodies.some((b) => b.action === 'topics.planExport' && b.key === 'B'))
+await click(btn('重新生成'))
+check('重新生成带 refresh', bodies.some((b) => b.action === 'topics.plan' && b.refresh === true))
+const sampleRow = [...root.querySelectorAll('.xhy-ptable tr.click')].find((tr) => tr.textContent.includes('详情 320 字'))
+check('参考样本行可键盘聚焦', Boolean(sampleRow) && sampleRow.getAttribute('tabindex') === '0')
+if (sampleRow) {
+  await click(sampleRow)
+  check('参考样本点开商品详情', Boolean(root.querySelector('.xhy-drawer[aria-label="商品详情"]')))
+  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
+}
+await click(btn('逐词方案（旧）'))
+check('可切回逐词方案（旧）', !root.querySelector('.xhy-plan'))
+await click(btn('课题方案'))
+
+/* 第 3 期：跟踪 */
+await stage('跟踪')
+await wait(250)
+const cadenceBtns = [...root.querySelectorAll('[aria-label="复采频率"] button')]
+check('跟踪页：复采频率三档 + 下次复采', cadenceBtns.map((b) => b.textContent).join('|') === '每天|每 3 天|停采' && root.textContent.includes('下次复采'))
+check('课题告警规则显示当前值与推送说明', root.textContent.includes('卖家数 >= 30') && root.textContent.includes('当前 2') && root.textContent.includes('推送：面板红点 + IM'))
+check('跟踪页提示还有逐词规则', root.textContent.includes('另有 1 条逐词规则'))
+check('盯梢对象列出卖家', root.textContent.includes('码上上架') && root.textContent.includes('想要 120'))
+await click(btn('+ 规则'))
+typeInto(root.querySelector('.xhy-ruleform input[type=text]'), '0.5')
+await wait(100)
+await click(btn('保存规则'))
+const ruleBody = bodies.find((b) => b.action === 'watch.upsert')
+check('新建课题规则带 topicId 与 IM 通道', ruleBody && ruleBody.watch.topicId === baseTopics[0].id && ruleBody.watch.threshold === '0.5' && ruleBody.watch.channels.includes('im'))
+check('复盘表：决策时 vs 现在 + 当时的理由', root.textContent.includes('复盘：决策当时 vs 现在') && root.textContent.includes('当时的理由') && root.textContent.includes('先看两轮'))
+check('复盘行卖家数变多标红', Boolean([...root.querySelectorAll('.xhy-diff.worse')].length))
+const reviewRow = [...root.querySelectorAll('.xhy-ptable tr.click')].find((tr) => tr.textContent.includes('卖家数'))
+check('复盘行可点', Boolean(reviewRow))
+if (reviewRow) {
+  await click(reviewRow)
+  check('复盘行点开指标口径抽屉', Boolean(root.querySelector('.xhy-drawer')) && root.textContent.includes('直接竞品按卖家昵称去重'))
+  await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
+}
+await click(root.querySelector('[aria-label="复采频率"] button'))
+check('改复采频率走 topics.update', bodies.some((b) => b.action === 'topics.update' && b.cadence === 'daily'))
+await click(btn('逐词监控（旧）'))
+check('可切回逐词监控（旧）', root.textContent.includes('监控'))
+await click(btn('课题跟踪'))
+
 await stage('立题')
 await click(btn('编辑'))
 check('立题页显示意图编辑器', root.querySelectorAll('.xhy-pfield').length >= 7 && root.querySelectorAll('.xhy-pfield input').length >= 3)
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/topics-ui-check.mjs
```

Expected：出现 `✗ 分析页 AI 归类交付方式：调 RPC 并提示结果`，随后因找不到「生成草稿」等按钮抛 `TypeError`（或一串 `✗`）。

- [ ] **Step 3: 改 `lib/ui/00-head.js`（样式）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js b/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js
@@ -1081,6 +1081,22 @@ window.__ModuleLoader__.load({
 .xhy-mbody{padding:14px 16px;display:flex;flex-direction:column;gap:12px;overflow-y:auto;min-height:0}
 .xhy-mfoot{display:flex;justify-content:flex-end;gap:8px;align-items:center;padding:12px 16px;border-top:1px solid ${B};flex:none;flex-wrap:wrap}
 .xhy-mfoot .note{margin-right:auto;font-size:11.5px;color:${T3}}
+.xhy-verdict{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px}
+.xhy-verdict button{border:1.5px solid ${B};background:${L1};border-radius:12px;padding:12px;text-align:left;display:flex;flex-direction:column;gap:3px;font:inherit;color:${T1};cursor:pointer}
+.xhy-verdict button b{font-size:15px}
+.xhy-verdict button span{font-size:11.5px;color:${T3}}
+.xhy-verdict button.on.go{border-color:${OK};background:color-mix(in srgb,${OK} 10%,transparent)}
+.xhy-verdict button.on.watch{border-color:${WARN};background:color-mix(in srgb,${WARN} 10%,transparent)}
+.xhy-verdict button.on.drop{border-color:${ERR};background:color-mix(in srgb,${ERR} 10%,transparent)}
+.xhy-ptextarea{box-sizing:border-box;width:100%;resize:vertical;padding:7px 9px;border-radius:8px;border:1px solid ${B};background:${L1};color:${T1};font:inherit;font-size:12.5px}
+.xhy-bubble{background:${L2};border-radius:10px;padding:8px 10px;line-height:1.7;font-size:12.5px;display:flex;flex-direction:column;gap:3px;word-break:break-word}
+.xhy-plan{border:1px solid ${B};border-radius:10px;padding:10px 12px;background:${L1};display:flex;flex-direction:column;gap:6px;cursor:pointer;min-width:0}
+.xhy-plan.on{border-color:${BRAND};box-shadow:0 0 0 2px color-mix(in srgb,${BRAND} 18%,transparent)}
+.xhy-plan pre{margin:0;white-space:pre-wrap;font:12px/1.7 inherit;color:${T2};max-height:210px;overflow:auto;word-break:break-word}
+.xhy-diff.better{color:${OK}}
+.xhy-diff.worse{color:${ERR}}
+.xhy-ruleform{display:flex;flex-wrap:wrap;gap:6px;align-items:center;padding:8px;border:1px dashed ${B};border-radius:8px}
+.xhy-ruleform select,.xhy-ruleform input[type=text]{box-sizing:border-box;padding:4px 6px;border-radius:6px;border:1px solid ${B};background:${L1};color:${T1};font-size:12px;max-width:150px}
 `
 
     /** 注入样式；内容变化时覆盖旧节点（热更新客户端包时不残留旧样式） */
````

- [ ] **Step 4: 改 `lib/ui/30-analysis.js`（`ScoreCard`、归类来源、AI 归类按钮）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/ui/30-analysis.js b/plugins/dsh-vyra-xianyu-hunter/lib/ui/30-analysis.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/ui/30-analysis.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/ui/30-analysis.js
@@ -97,7 +97,7 @@ function SellerCard({ s, onClick }) {
         h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, profile)),
       h('span', { className: 'xhy-grow' }),
       PTag({ tone: 'brand', children: `想要占 ${shareText(s.share)}` })),
-    h('div', { className: 'sm' }, h('span', null, '交付方式：'), s.delivery || '—', h('span', null, '（规则归类）')),
+    h('div', { className: 'sm' }, h('span', null, '交付方式：'), s.delivery || '—', h('span', null, s.deliverySource === 'ai' ? '（AI 归类）' : '（规则归类）')),
     h('div', { className: 'sm' }, h('span', null, '想要最高的标题：'), s.topTitle || '—'),
     h('div', { className: 'sm' }, h('span', null, '卖点原句：'), s.pitch && s.pitch.length ? s.pitch.map((p) => `「${p}」`).join('') : '—'),
     h('div', { className: 'xhy-tagrow' },
@@ -106,12 +106,36 @@ function SellerCard({ s, onClick }) {
       s.isNew ? PTag({ tone: 'warn', children: '近 30 天新进场' }) : null))
 }
 
+/** 5 维机会分卡（分析页与决策页共用） */
+function ScoreCard({ score }) {
+  const s = score || {}
+  return h('div', { className: 'xhy-pcard' },
+    h('div', { className: 'ph' },
+      h('h3', null, `机会分 ${s.score == null ? '—' : int(s.score)}`),
+      s.partial ? PTag({ tone: 'warn', children: '部分维度数据不足' }) : null,
+      PTag({ children: '待校准' }),
+      h('span', { className: 'xhy-grow' }),
+      h('span', { className: 'xhy-pq' }, '归一化公式待用真实课题校准')),
+    h('div', { className: 'pb xhy-pscore' },
+      s.breakdown && s.breakdown.length
+        ? s.breakdown.map((d) => h('div', { key: d.key },
+            h('div', { className: 'row' },
+              h('span', null, h('b', null, d.label), h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, ` 权重 ${d.weight}`)),
+              h('b', null, d.score)),
+            h('div', { className: 'xhy-pbar', style: { marginTop: 4 } }, h('i', { style: { width: `${d.score}%` } })),
+            h('div', { className: 'ev' }, d.evidence)))
+        : h('div', { className: 'xhy-pnote' }, '数据不足，暂时算不出机会分。')))
+}
+
 /**
  * 分析页：10 张指标卡 + 上架时间分组 + 发布月份 + 头部卖家 + 价格带 + 搜索词贡献 + 环比 + 5 维机会分。
  * onOpen(view) 打开分析抽屉；view 自带 analysis，抽屉不用再请求。
  */
 function AnalyzeStage({ topic, version, onOpen }) {
   const [state, setState] = useState({ loading: true, error: '', data: null })
+  // 交付方式 AI 归类：跑完重新拉一次分析
+  const [reload, setReload] = useState(0)
+  const [cls, setCls] = useState({ busy: false, note: '' })
 
   useEffect(() => {
     let alive = true
@@ -120,7 +144,19 @@ function AnalyzeStage({ topic, version, onOpen }) {
       .then((data) => { if (alive) setState({ loading: false, error: '', data }) })
       .catch((err) => { if (alive) setState({ loading: false, error: errText(err), data: null }) })
     return () => { alive = false }
-  }, [topic.id, topic.intentHash, version])
+  }, [topic.id, topic.intentHash, version, reload])
+
+  /** 头部卖家的交付方式 / 卖点交给模型归类 */
+  const classify = async () => {
+    setCls({ busy: true, note: '' })
+    try {
+      const res = await rpc('topics.classifyDelivery', { id: topic.id })
+      setCls({ busy: false, note: res.mode === 'ai' ? `已归类 ${res.classified} 个卖家` : res.note })
+      if (res.mode === 'ai') setReload((n) => n + 1)
+    } catch (err) {
+      setCls({ busy: false, note: errText(err) })
+    }
+  }
 
   const a = state.data && state.data.counts ? state.data : null
   if (!a) {
@@ -194,6 +230,9 @@ function AnalyzeStage({ topic, version, onOpen }) {
             h('h3', null, '他们怎么做 · 头部卖家'),
             h('span', { className: 'xhy-pq' }, `按想要合计排序 · 共 ${int(a.sellers.length)} 个卖家`),
             h('span', { className: 'xhy-grow' }),
+            cls.note ? h('span', { className: 'xhy-pq' }, cls.note) : null,
+            h('button', { type: 'button', className: 'xhy-btn sm', disabled: cls.busy, title: '把头部卖家的标题和详情交给模型归类交付方式、摘卖点原句', onClick: classify },
+              cls.busy ? '归类中…' : 'AI 归类交付方式'),
             h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => open({ type: 'kpi', key: 'sellers' }) }, '全部卖家')),
           h('div', { className: 'pb xhy-pgrid g3' },
             a.sellers.slice(0, 3).map((s) => h(SellerCard, { key: s.name, s, onClick: () => open({ type: 'seller', name: s.name }) }))))
@@ -243,22 +282,7 @@ function AnalyzeStage({ topic, version, onOpen }) {
                   h('td', { className: 'rnum' }, fmt(trend.latest[key])),
                   h('td', { className: 'rnum' }, ch && ch[key] != null ? pct(ch[key]) : '—')))))
             : h('div', { className: 'xhy-pnote' }, `已采 ${int(trend.days || 0)} 天；第 2 次采集后这里显示卖家数、价格中位、想要合计的环比。`))),
-      h('div', { className: 'xhy-pcard' },
-        h('div', { className: 'ph' },
-          h('h3', null, `机会分 ${score.score == null ? '—' : int(score.score)}`),
-          score.partial ? PTag({ tone: 'warn', children: '部分维度数据不足' }) : null,
-          PTag({ children: '待校准' }),
-          h('span', { className: 'xhy-grow' }),
-          h('span', { className: 'xhy-pq' }, '归一化公式待用真实课题校准')),
-        h('div', { className: 'pb xhy-pscore' },
-          score.breakdown && score.breakdown.length
-            ? score.breakdown.map((d) => h('div', { key: d.key },
-                h('div', { className: 'row' },
-                  h('span', null, h('b', null, d.label), h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, ` 权重 ${d.weight}`)),
-                  h('b', null, d.score)),
-                h('div', { className: 'xhy-pbar', style: { marginTop: 4 } }, h('i', { style: { width: `${d.score}%` } })),
-                h('div', { className: 'ev' }, d.evidence)))
-            : h('div', { className: 'xhy-pnote' }, '数据不足，暂时算不出机会分。'))))
+      h(ScoreCard, { score }))
   )
 }
 
````

- [ ] **Step 5: 新建 `lib/ui/40-lifecycle.js`**

写入 `lib/ui/40-lifecycle.js`：

````js
/* ============================================================
   商机课题（第 3 期）：决策 · 方案 · 跟踪
   决策留档带指标快照，跟踪页拿它和现在比；方案按商品形态出；复盘表每行都能点开指标口径
   ============================================================ */

const L_VERDICT_DESC = { go: '每天复采，进入方案', watch: '每 3 天复采，等趋势', drop: '停采，保留档案' }
const L_LEVEL_META = { info: { label: '提示', tone: 'ok' }, warn: { label: '注意', tone: 'warn' }, error: { label: '严重', tone: 'err' } }
const L_OPS = ['>=', '<=', '>', '<']
const L_CADENCES = [['daily', '每天'], ['every3d', '每 3 天'], ['off', '停采']]
/** 课题级指标里是百分数（环比）或 0–1 比例的，用于格式化当前值 */
const L_PCT_METRICS = ['sellersChange', 'priceMedianChange', 'wantTotalChange']
const L_RATIO_METRICS = ['conv', 'top3']

/** 复盘表与告警当前值的数值格式：int / num / money / pct（0–1） */
function unitText(unit, v) {
  if (v == null) return '—'
  if (unit === 'money') return money(v)
  if (unit === 'pct') return `${(Number(v) * 100).toFixed(1)}%`
  if (unit === 'num') return one(v)
  return int(v)
}

/** 复盘行的变化：比例类给百分点，其余给差值 + 相对变化 */
function deltaText(row) {
  if (row.delta == null) return '—'
  const sign = row.delta > 0 ? '+' : row.delta < 0 ? '−' : ''
  const abs = Math.abs(row.delta)
  if (row.unit === 'pct') return `${sign}${(abs * 100).toFixed(1)}pt`
  const base = row.unit === 'money' ? money(abs) : row.unit === 'num' ? one(abs) : int(abs)
  return row.ratio == null ? `${sign}${base}` : `${sign}${base}（${pct(row.ratio * 100)}）`
}

/** 告警规则 / 指标的当前值 */
function metricValueText(key, v) {
  if (v == null) return '—'
  if (L_PCT_METRICS.includes(key)) return pct(v)
  if (L_RATIO_METRICS.includes(key)) return `${(Number(v) * 100).toFixed(1)}%`
  if (key === 'priceMedian') return money(v)
  return Number.isInteger(Number(v)) ? int(v) : one(v)
}

/** 结论草稿 → 留档文本（与后端 draftText 一致） */
function draftToText(d) {
  return d ? [d.summary].concat(d.bullets.map((b) => `- ${b}`)).join('\n') : ''
}

/**
 * 决策页：机会分 + AI 结论草稿 + 做 / 观望 / 放弃 + 理由 + 决策历史。
 * onSaved(topic) 在保存成功后回调（课题的频率、阶段已由后端改好）。
 */
function DecideStage({ topic, onSaved }) {
  const [ana, setAna] = useState({ loading: true, error: '', data: null })
  const [history, setHistory] = useState([])
  const [draft, setDraft] = useState({ loading: false, mode: '', note: '', draft: null, unverified: [] })
  const [verdict, setVerdict] = useState('')
  const [reason, setReason] = useState('')
  const [save, setSave] = useState({ busy: false, error: '' })

  useEffect(() => {
    let alive = true
    setAna({ loading: true, error: '', data: null })
    Promise.all([rpc('topics.analysis', { id: topic.id }), rpc('topics.decisions', { id: topic.id })])
      .then(([data, d]) => {
        if (!alive) return
        setAna({ loading: false, error: '', data })
        setHistory(d.items || [])
      })
      .catch((err) => { if (alive) setAna({ loading: false, error: errText(err), data: null }) })
    return () => { alive = false }
  }, [topic.id])

  /** 生成 AI 结论草稿；没有模型时只提示 */
  const genDraft = async () => {
    setDraft((s) => Object.assign({}, s, { loading: true, note: '' }))
    try {
      const res = await rpc('topics.draft', { id: topic.id })
      setDraft({ loading: false, mode: res.mode, note: res.note || '', draft: res.draft || null, unverified: res.unverified || [] })
      if (res.draft && !verdict) setVerdict(res.draft.suggest)
    } catch (err) {
      setDraft({ loading: false, mode: 'none', note: errText(err), draft: null, unverified: [] })
    }
  }

  /** 保存决策：留档 + 改频率 + 进下一阶段 */
  const doSave = async () => {
    setSave({ busy: true, error: '' })
    try {
      const res = await rpc('topics.decide', { id: topic.id, verdict, reason, draft: draftToText(draft.draft) })
      setHistory((list) => [res.decision].concat(list))
      setSave({ busy: false, error: '' })
      setReason('')
      onSaved(res.topic)
    } catch (err) {
      setSave({ busy: false, error: errText(err) })
    }
  }

  const a = ana.data
  if (!a) return ana.error ? h('div', { className: 'xhy-err-line' }, ana.error) : h('div', { className: 'xhy-empty' }, '读取分析…')
  const d = draft.draft
  return h(React.Fragment, null,
    a.quality && a.quality.partial ? h('div', { className: 'xhy-pnote warn' }, '样本不足：直接竞品或详情偏少，机会分和草稿都只能参考。') : null,
    h('div', { className: 'xhy-pgrid g2' },
      h(ScoreCard, { score: a.score }),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' },
          h('h3', null, 'AI 结论草稿'),
          h('span', { className: 'xhy-pq' }, '只引用分析页里的数字，数据不足就直说'),
          h('span', { className: 'xhy-grow' }),
          h('button', { type: 'button', className: 'xhy-btn sm', disabled: draft.loading, onClick: genDraft },
            draft.loading ? '生成中…' : d ? '重新生成' : '生成草稿')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          !draft.mode ? h('div', { className: 'xhy-pnote' }, '点「生成草稿」，让模型按分析数字写一段建议；没配模型就看左边的机会分自己判断。') : null,
          draft.mode === 'none' ? h('div', { className: 'xhy-pnote warn' }, `${draft.note}：不出草稿，只看机会分与分析页指标。`) : null,
          d ? h('div', { className: 'xhy-bubble' },
            h('div', { className: 'xhy-tagrow' },
              PTag({ tone: T_VERDICT_META[d.suggest].tone, children: `AI 建议：${T_VERDICT_META[d.suggest].label}` })),
            h('b', null, d.summary),
            d.bullets.map((b, i) => h('div', { key: i }, `· ${b}`)),
            d.gaps.length ? h('div', { className: 'xhy-muted' }, `数据缺口：${d.gaps.join('；')}`) : null) : null,
          d && draft.unverified.length
            ? h('div', { className: 'xhy-pnote warn' }, `这些数字不在分析数据里，可能是模型编的，留档前核对：${draft.unverified.join('、')}`)
            : null))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' }, h('h3', null, '你的决定'), h('span', { className: 'xhy-pq' }, '留档时一并保存当前全部指标，跟踪阶段拿来对比')),
      h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 10 } },
        h('div', { className: 'xhy-verdict', role: 'radiogroup', 'aria-label': '决策' },
          ['go', 'watch', 'drop'].map((k) => h('button', {
            key: k,
            type: 'button',
            role: 'radio',
            'aria-checked': verdict === k,
            className: `${k}${verdict === k ? ' on' : ''}`,
            onClick: () => setVerdict(k),
          }, h('b', null, T_VERDICT_META[k].label), h('span', null, L_VERDICT_DESC[k])))),
        h('textarea', {
          className: 'xhy-ptextarea',
          rows: 2,
          maxLength: 200,
          value: reason,
          placeholder: '一句话理由，例如：需求集中在小程序，新卖家还能拿到想要，先做低价小程序代上架',
          onChange: (ev) => setReason(ev.target.value),
        }),
        h('div', { className: 'xhy-row' },
          h('button', { type: 'button', className: 'xhy-btn primary', disabled: save.busy || !verdict || !reason.trim(), onClick: doSave },
            save.busy ? '保存中…' : '保存决策'),
          save.error ? h('span', { className: 'xhy-err-line' }, save.error) : null,
          !verdict ? h('span', { className: 'xhy-muted' }, '先选做 / 观望 / 放弃') : null))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' }, h('h3', null, '决策历史'), h('span', { className: 'xhy-pq' }, `${history.length} 条 · 只追加不改写`)),
      h('div', { className: 'pb' },
        history.length
          ? h('table', { className: 'xhy-ptable' },
              h('thead', null, h('tr', null, h('th', null, '时间'), h('th', null, '决策'), h('th', { className: 'rnum' }, '机会分'), h('th', null, '理由'))),
              h('tbody', null, history.map((r, i) => h('tr', { key: r.id },
                h('td', { className: 'sm' }, whenText(r.at), i === 0 ? ' ' : '', i === 0 ? PTag({ tone: 'brand', children: '当前' }) : null),
                h('td', null, PTag({ tone: T_VERDICT_META[r.verdict].tone, children: T_VERDICT_META[r.verdict].label })),
                h('td', { className: 'rnum' }, r.score == null ? '—' : int(r.score)),
                h('td', { className: 'sm' }, r.reason)))))
          : h('div', { className: 'xhy-pnote' }, '还没有决策记录。'))))
}

/**
 * 方案页：按商品形态出三套（AI 仿写或模板），逐套查必答项与风险，给分位定价与素材槽位。
 * onOpenItem(itemId) 打开参考样本的商品详情。
 */
function PlanStage({ topic, onOpenItem }) {
  const [state, setState] = useState({ loading: true, error: '', data: null })
  const [pick, setPick] = useState('A')
  const [copied, setCopied] = useState('')

  /** 读方案；refresh=true 重新生成 */
  const load = useCallback(async (refresh) => {
    setState((s) => Object.assign({}, s, { loading: true, error: '' }))
    try {
      const data = await rpc('topics.plan', { id: topic.id, refresh: refresh === true })
      setState({ loading: false, error: '', data })
    } catch (err) {
      setState((s) => ({ loading: false, error: errText(err), data: s.data }))
    }
  }, [topic.id])
  useEffect(() => { load(false) }, [load])

  /** 当前方案导出 Markdown 并复制 */
  const copyMd = async () => {
    try {
      const res = await rpc('topics.planExport', { id: topic.id, key: pick })
      setCopied((await writeClipboard(res.content)) ? '已复制 Markdown' : '复制失败，浏览器不允许写剪贴板')
    } catch (err) {
      setCopied(errText(err))
    }
  }

  const p = state.data
  if (!p) return state.error ? h('div', { className: 'xhy-err-line' }, state.error) : h('div', { className: 'xhy-empty' }, '生成方案中…（有模型时约 10–30 秒）')
  const cur = p.plans.find((x) => x.key === pick) || p.plans[0]
  return h(React.Fragment, null,
    h('div', { className: 'xhy-pnote' },
      '商品形态：', h('b', null, p.formLabel), `。必答项：${p.must.join(' / ')}。`,
      p.form === 'service' ? '不会出现「拍下发网盘」「许可证」这类资料话术，并额外检查「包过」「100% 过审」。' : '',
      `参考样本来自本课题直接竞品（详情优先）${p.samples.length} 条。`),
    p.mode !== 'ai' ? h('div', { className: 'xhy-pnote warn' }, p.note) : null,
    h('div', { className: 'xhy-row' },
      h('button', { type: 'button', className: 'xhy-btn sm', disabled: state.loading, onClick: () => load(true) }, state.loading ? '生成中…' : '重新生成'),
      h('button', { type: 'button', className: 'xhy-btn sm', onClick: copyMd }, `复制方案 ${cur.key}（Markdown）`),
      copied ? h('span', { className: 'xhy-muted' }, copied) : null,
      h('span', { className: 'xhy-grow' }),
      h('span', { className: 'xhy-muted' }, `${p.mode === 'ai' ? 'AI 仿写' : '模板生成'} · ${whenText(p.generatedAt)}`)),
    state.error ? h('div', { className: 'xhy-err-line' }, state.error) : null,
    h('div', { className: 'xhy-pgrid g3' }, p.plans.map((x) => {
      const choose = () => setPick(x.key)
      const ok = x.check.answers.filter((a) => a.ok).length
      return h('div', Object.assign({ key: x.key, className: `xhy-plan${x.key === cur.key ? ' on' : ''}`, onClick: choose, 'aria-pressed': x.key === cur.key }, keyboardActivate(choose)),
        h('div', { className: 'xhy-tagrow' },
          h('b', null, `方案 ${x.key}`),
          x.theme ? PTag({ children: x.theme }) : null,
          PTag({ tone: ok === x.check.answers.length ? 'ok' : 'warn', children: `必答 ${ok}/${x.check.answers.length}` }),
          x.check.risks.length ? PTag({ tone: 'err', children: `风险 ${x.check.risks.length}` }) : null),
        h('b', null, x.title),
        h('pre', null, x.desc))
    })),
    h('div', { className: 'xhy-pgrid g3' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, `必答项检查 · 方案 ${cur.key}`)),
        h('div', { className: 'pb xhy-tagrow' }, cur.check.answers.map((a) => h(React.Fragment, { key: a.key }, PTag({ tone: a.ok ? 'ok' : 'err', children: `${a.ok ? '✓' : '✗'} ${a.label}` }))))),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, `合规检查 · 方案 ${cur.key}`)),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6 } },
          cur.check.risks.length
            ? cur.check.risks.map((r) => h('div', { key: r }, PTag({ tone: 'warn', children: `⚠ ${r}` })))
            : PTag({ tone: 'ok', children: '没发现竞品名、可退承诺、绝对化用语' }),
          p.form === 'service' ? h('div', { className: 'xhy-muted' }, '代办服务额外检查「包过」「100% 过审」这类结果承诺') : null)),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '定价与素材')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
          h('div', null, '引流价 ', h('b', null, money(p.price.entry)), ' · 主推价 ', h('b', null, money(p.price.main)),
            h('span', { className: 'xhy-muted' }, `（P25 ${money(p.price.p25)} / 中位 ${money(p.price.p50)} / P75 ${money(p.price.p75)}）`)),
          h('div', { className: 'xhy-muted' }, p.price.reason),
          h('div', null, h('b', null, '素材槽位：')),
          p.slots.map((s) => h('div', { key: s.title, className: 'xhy-muted' }, `· ${s.title}：${s.note}`))))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' }, h('h3', null, '参考样本'), h('span', { className: 'xhy-pq' }, '点行看商品详情')),
      h('div', { className: 'pb' },
        p.samples.length
          ? h('table', { className: 'xhy-ptable' },
              h('thead', null, h('tr', null, h('th', null, '标题'), h('th', { className: 'rnum' }, '价格'), h('th', { className: 'rnum' }, '想要'), h('th', null, '正文'))),
              h('tbody', null, p.samples.map((s) => {
                const open = () => onOpenItem(s.itemId)
                return h('tr', Object.assign({ key: s.itemId, className: 'click', onClick: open }, keyboardActivate(open, null)),
                  h('td', { style: { maxWidth: 360 } }, s.title),
                  h('td', { className: 'rnum' }, money(s.price)),
                  h('td', { className: 'rnum' }, int(s.want)),
                  h('td', { className: 'sm' }, s.hasDetail ? `详情 ${int(s.len)} 字` : '只有标题'))
              })))
          : h('div', { className: 'xhy-pnote' }, '还没有直接竞品样本，先去「采集」「筛选」。'))),
    h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, '交接给发布插件仍在「逐词方案（旧）」里做：需要成品图片与草稿校验。'))
}

/**
 * 跟踪页：复采频率 · 课题告警规则 · 盯梢对象 · 复盘（决策时 vs 现在）。
 * onChanged() 频率改了以后刷新课题；onOpen(view) 打开指标抽屉（view 自带 analysis）。
 */
function TrackStage({ topic, onChanged, onOpen }) {
  const [data, setData] = useState({ loading: true, error: '', watches: null, review: null, analysis: null })
  const [form, setForm] = useState(null)
  const [busy, setBusy] = useState('')

  /** 规则、复盘、分析三份数据一起拉 */
  const load = useCallback(async () => {
    try {
      const [watches, review, analysis] = await Promise.all([
        rpc('topics.watches', { id: topic.id }),
        rpc('topics.review', { id: topic.id }),
        rpc('topics.analysis', { id: topic.id }),
      ])
      setData({ loading: false, error: '', watches, review, analysis })
    } catch (err) {
      setData((s) => Object.assign({}, s, { loading: false, error: errText(err) }))
    }
  }, [topic.id])
  useEffect(() => { load() }, [load])

  /** 改复采频率（决策会自动设置，这里可手动改） */
  const setCadence = async (cadence) => {
    setBusy('cadence')
    try {
      await rpc('topics.update', { id: topic.id, cadence })
      await load()
      onChanged()
    } catch (err) {
      setData((s) => Object.assign({}, s, { error: errText(err) }))
    } finally {
      setBusy('')
    }
  }

  /** 保存一条课题告警规则 */
  const saveRule = async () => {
    setBusy('rule')
    try {
      await rpc('watch.upsert', {
        watch: {
          topicId: topic.id,
          metric: form.metric,
          op: form.op,
          threshold: form.threshold,
          level: form.level,
          channels: form.im ? ['panel', 'im'] : ['panel'],
        },
      })
      setForm(null)
      await load()
    } catch (err) {
      setForm((f) => Object.assign({}, f, { error: errText(err) }))
    } finally {
      setBusy('')
    }
  }

  /** 删除规则 */
  const removeRule = async (id) => {
    await rpc('watch.delete', { id }).catch(() => {})
    await load()
  }

  const { watches: w, review: r, analysis: a } = data
  if (!w || !r) return data.error ? h('div', { className: 'xhy-err-line' }, data.error) : h('div', { className: 'xhy-empty' }, '读取跟踪数据…')
  const valueOfMetric = (key) => (w.metrics.find((m) => m.key === key) || {}).value
  const labelOfMetric = (key) => (w.metrics.find((m) => m.key === key) || {}).label || key
  const dec = r.decision
  return h(React.Fragment, null,
    data.error ? h('div', { className: 'xhy-err-line' }, data.error) : null,
    h('div', { className: 'xhy-pgrid g3' },
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '复采频率')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
          h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': '复采频率' },
            L_CADENCES.map(([key, label]) => h('button', {
              key,
              type: 'button',
              role: 'tab',
              'aria-selected': r.cadence === key,
              className: r.cadence === key ? 'on' : '',
              disabled: busy === 'cadence',
              onClick: () => setCadence(key),
            }, label))),
          h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
            '决策时自动设置：做 = 每天，观望 = 每 3 天，放弃 = 停采；可以手动改。',
            r.cadence === 'off' ? '已停采。' : `下次复采：${r.nextDueAt ? whenText(new Date(r.nextDueAt).toISOString()) : '—'}（含详情增量）`))),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' },
          h('h3', null, '课题告警'),
          h('span', { className: 'xhy-grow' }),
          h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => setForm(form ? null : { metric: w.metrics[0].key, op: '>=', threshold: '', level: 'warn', im: true, error: '' }) },
            form ? '取消' : '+ 规则')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
          form ? h('div', { className: 'xhy-ruleform' },
            h('select', { 'aria-label': '指标', value: form.metric, onChange: (ev) => setForm(Object.assign({}, form, { metric: ev.target.value })) },
              w.metrics.map((m) => h('option', { key: m.key, value: m.key }, m.label))),
            h('select', { 'aria-label': '比较', value: form.op, onChange: (ev) => setForm(Object.assign({}, form, { op: ev.target.value })) },
              L_OPS.map((op) => h('option', { key: op, value: op }, op))),
            h('input', { 'aria-label': '阈值', type: 'text', inputMode: 'decimal', placeholder: '阈值', value: form.threshold, onChange: (ev) => setForm(Object.assign({}, form, { threshold: ev.target.value })) }),
            h('select', { 'aria-label': '级别', value: form.level, onChange: (ev) => setForm(Object.assign({}, form, { level: ev.target.value })) },
              Object.keys(L_LEVEL_META).map((k) => h('option', { key: k, value: k }, L_LEVEL_META[k].label))),
            h('label', null, h('input', { type: 'checkbox', checked: form.im, onChange: (ev) => setForm(Object.assign({}, form, { im: ev.target.checked })) }), ' 推 IM'),
            h('button', { type: 'button', className: 'xhy-btn sm primary', disabled: busy === 'rule', onClick: saveRule }, '保存规则'),
            form.error ? h('span', { className: 'xhy-err-line' }, form.error) : null,
            h('span', { className: 'xhy-muted' }, `当前值：${metricValueText(form.metric, valueOfMetric(form.metric))}`)) : null,
          w.rules.length
            ? w.rules.map((rule) => {
                const lv = L_LEVEL_META[rule.level] || L_LEVEL_META.warn
                return h('div', { key: rule.id, className: 'xhy-row' },
                  PTag({ tone: lv.tone, children: lv.label }),
                  h('span', null, `${labelOfMetric(rule.metric)} ${rule.op} ${rule.threshold}`),
                  h('span', { className: 'xhy-muted' }, `当前 ${metricValueText(rule.metric, valueOfMetric(rule.metric))}`),
                  h('span', { className: 'xhy-grow' }),
                  h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => removeRule(rule.id) }, '删除'))
              })
            : h('div', { className: 'xhy-muted' }, '还没有课题告警规则。'),
          w.alerts.length
            ? h('div', null, h('div', { className: 'xhy-h4' }, `最近告警（${w.alerts.length}）`),
                w.alerts.slice(0, 3).map((al) => h('div', { key: al.id, className: 'xhy-muted' }, `${whenText(al.firedAt)} ${al.title}`)))
            : null,
          h('div', { className: 'xhy-muted' }, '推送：面板红点 + IM（规则勾选时）'),
          w.legacyRules ? h('div', { className: 'xhy-muted' }, `另有 ${w.legacyRules} 条逐词规则，在「逐词监控（旧）」里管理。`) : null)),
      h('div', { className: 'xhy-pcard' },
        h('div', { className: 'ph' }, h('h3', null, '盯梢对象')),
        h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 6, fontSize: 12.5 } },
          r.watchTargets.length
            ? r.watchTargets.map((t) => h('div', { key: t.subjectId, className: 'xhy-row' },
                PTag({ children: t.type === 'seller' ? '卖家' : '商品' }),
                h('span', null, t.name),
                h('span', { className: 'xhy-muted' }, `想要 ${int(t.wantTotal)} · 价格中位 ${money(t.priceMedian)} · ${dayText(t.day)}`)))
            : h('div', { className: 'xhy-muted' }, '这个课题没有盯梢对象（旧版商品 / 卖家对象迁移后挂在「盯梢对象」课题下）。')))),
    h('div', { className: 'xhy-pcard' },
      h('div', { className: 'ph' },
        h('h3', null, '复盘：决策当时 vs 现在'),
        dec ? h('span', { className: 'xhy-pq' }, `决策于 ${dayText(dec.at)}（${T_VERDICT_META[dec.verdict].label}）· 现在 ${dayText(r.now.day)}`) : null),
      dec
        ? h(React.Fragment, null,
            h('div', { className: 'pb tight' },
              h('table', { className: 'xhy-ptable' },
                h('thead', null, h('tr', null,
                  h('th', null, '指标'), h('th', { className: 'rnum' }, '决策时'), h('th', { className: 'rnum' }, '现在'), h('th', { className: 'rnum' }, '变化'), h('th', null, '解读'))),
                h('tbody', null, r.rows.map((row) => {
                  const canOpen = a && a.kpis && a.kpis[row.key]
                  const open = canOpen ? () => onOpen({ type: 'kpi', key: row.key, analysis: a }) : null
                  return h('tr', Object.assign({ key: row.key, className: open ? 'click' : '', onClick: open || undefined }, open ? keyboardActivate(open, null) : {}),
                    h('td', null, row.label),
                    h('td', { className: 'rnum' }, unitText(row.unit, row.then)),
                    h('td', { className: 'rnum' }, unitText(row.unit, row.now)),
                    h('td', { className: `rnum xhy-diff ${row.tone || ''}` }, deltaText(row)),
                    h('td', { className: 'sm' }, row.note))
                })))),
            h('div', { className: 'pb' },
              h('div', { className: r.summary.holds === false ? 'xhy-pnote warn' : 'xhy-pnote' },
                h('b', null, '当时的理由：'), `「${dec.reason}」`, h('br'), r.summary.text)))
        : h('div', { className: 'pb' }, h('div', { className: 'xhy-pnote' }, '还没有决策。先去「决策」阶段留档，之后这里对比决策时和现在的指标。'))))
}
````

- [ ] **Step 6: 改 `lib/ui/50-panel.js`（挂新页面与旧页开关）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js b/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js
@@ -83,8 +83,8 @@
         })
       }, [])
       const popDrawer = useCallback(() => setDrawers((stack) => stack.slice(0, -1)), [])
-      // 分析阶段默认看课题分析；旧的逐词报告（调研 / 对比 / 洞察）保留在开关后面
-      const [legacyReport, setLegacyReport] = useState(false)
+      // 分析 / 方案 / 跟踪默认看课题级页面；旧的逐词页面保留在开关后面：{ 阶段: true }
+      const [legacyView, setLegacyView] = useState({})
       const [filterVersion, setFilterVersion] = useState(0)
       const [autoCollect, setAutoCollect] = useState('')
 // 账号池（多账号轮换采集）+ 扫码登录弹窗
@@ -722,7 +722,7 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
         if (!topic) return
         setStage(topic.stage || suggestStage(topic))
         setDrawers([])
-        setLegacyReport(false)
+        setLegacyView({})
         if (topicSubjectIds.length && !topicSubjectIds.includes(selRef.current)) pickSubject(topicSubjectIds[0])
       }, [topic && topic.id, topicSubjectIds.join('|')])
 
@@ -1186,6 +1186,16 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
         return h(AnalysisDrawer, Object.assign({}, common, { view: top, onOpen: pushDrawer }))
       }
 
+      /** 课题级页面 / 旧逐词页面的切换开关（分析、方案、跟踪三个阶段共用） */
+      function renderLegacySwitch(stageKey, newLabel, oldLabel) {
+        const legacy = Boolean(legacyView[stageKey])
+        const pick = (on) => setLegacyView((v) => Object.assign({}, v, { [stageKey]: on }))
+        return h('div', { className: 'xhy-row', key: `${stageKey}-switch` },
+          h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': `${newLabel}视图` },
+            h('button', { type: 'button', role: 'tab', 'aria-selected': !legacy, className: legacy ? '' : 'on', onClick: () => pick(false) }, newLabel),
+            h('button', { type: 'button', role: 'tab', 'aria-selected': legacy, className: legacy ? 'on' : '', onClick: () => pick(true) }, oldLabel)))
+      }
+
       /** 主区：账号管理优先；否则课题头 + 阶段内容（滚动区统一 1180 宽） */
       function renderMain() {
         if (tab === 'accounts') {
@@ -1222,24 +1232,32 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
         } else if (stage === 'filter') {
           body = h(FilterStage, { key: `filter-${topic.id}`, topic, version: filterVersion, onOpenItem: (it) => setDrawers([{ type: 'item', itemId: it.itemId }]) })
         } else if (stage === 'analyze') {
+          const legacy = Boolean(legacyView.analyze)
           body = h(React.Fragment, null,
-            h('div', { className: 'xhy-row', key: 'ana-switch' },
-              h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': '分析视图' },
-                h('button', { type: 'button', role: 'tab', 'aria-selected': !legacyReport, className: legacyReport ? '' : 'on', onClick: () => setLegacyReport(false) }, '课题分析'),
-                h('button', { type: 'button', role: 'tab', 'aria-selected': legacyReport, className: legacyReport ? 'on' : '', onClick: () => setLegacyReport(true) }, '逐词报告（旧）'))),
-            legacyReport
+            renderLegacySwitch('analyze', '课题分析', '逐词报告（旧）'),
+            legacy
               ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderTabs(),
                   tab === 'compare' ? renderCompare() : tab === 'insight' ? renderInsight() : renderResearch())
               : h(AnalyzeStage, { key: `analyze-${topic.id}`, topic, version: filterVersion, onOpen: (view) => setDrawers([view]) }))
         } else if (stage === 'decide') {
-          body = h(React.Fragment, null, renderKeywordSwitch(),
-            h('div', { className: 'xhy-note', key: 'decide-note', style: { borderLeftColor: BRAND } },
-              '决策留档（做 / 观望 / 放弃 + 理由）在第 3 期上线；现在先看下面的洞察与机会分。'),
-            renderInsight())
+          body = h(DecideStage, {
+            key: `decide-${topic.id}`,
+            topic,
+            // 后端已按决策改好频率与阶段：刷新课题后跳到建议的下一阶段
+            onSaved: (t) => { afterTopicChanged(t); setStage(t.stage) },
+          })
         } else if (stage === 'plan') {
-          body = h(React.Fragment, null, renderKeywordSwitch(), renderPlanTab())
+          body = h(React.Fragment, null,
+            renderLegacySwitch('plan', '课题方案', '逐词方案（旧）'),
+            legacyView.plan
+              ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderPlanTab())
+              : h(PlanStage, { key: `plan-${topic.id}`, topic, onOpenItem: (itemId) => setDrawers([{ type: 'item', itemId }]) }))
         } else {
-          body = h(React.Fragment, null, renderKeywordSwitch(), renderWatchBlock())
+          body = h(React.Fragment, null,
+            renderLegacySwitch('track', '课题跟踪', '逐词监控（旧）'),
+            legacyView.track
+              ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderWatchBlock())
+              : h(TrackStage, { key: `track-${topic.id}`, topic, onChanged: () => afterTopicChanged(topic), onOpen: (view) => setDrawers([view]) }))
         }
         return h('main', { className: 'xhy-main', key: 'main' },
           renderTopicHead(),
````

- [ ] **Step 7: 重建并运行，确认通过**

```powershell
node scripts/build-client.mjs
node tests/topics-ui-check.mjs
node tests/ui-check.mjs
npm test
```

Expected：`lib/client.js regenerated`；topics-ui-check 64 项全部 `✓`（最后一项「✓ 无 React 报错」）；ui-check 以「UI 检查全部通过」结束；`npm test` 退出码 0。

- [ ] **Step 8: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/ui/00-head.js','lib/ui/30-analysis.js','lib/ui/40-lifecycle.js','lib/ui/50-panel.js','lib/client.js','tests/topics-ui-check.mjs') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 决策 / 方案 / 跟踪阶段页，分析页 AI 归类交付方式，旧页收进开关" -- $files
```

---

### Task 5: 文档与真实环境验收

**Files:**
- Modify: `README.md`、`README.en.md`、仓库根 `docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md`

**Interfaces:**
- Consumes：Task 1–4 的全部行为。

- [ ] **Step 1: README（中文）**

工作区里的 `README.md` 是 CRLF 换行，补丁是 LF，先统一成 LF（内容不变；提交时 git 本来也会转成 LF）：

```powershell
$f = (Resolve-Path README.md).Path
[IO.File]::WriteAllText($f, ([IO.File]::ReadAllText($f) -replace "`r`n", "`n"), (New-Object Text.UTF8Encoding $false))
```

然后应用补丁：

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/README.md b/plugins/dsh-vyra-xianyu-hunter/README.md
--- a/plugins/dsh-vyra-xianyu-hunter/README.md
+++ b/plugins/dsh-vyra-xianyu-hunter/README.md
@@ -87,6 +87,9 @@ uv run --with goofish-cli python collect.py --gap 10-20 --daily-limit 30 --no-ro
 ```
 data/
   topics.json            商机课题（需求原话、意图、搜索词、阶段、决策）
+  decisions.jsonl        决策留档（只追加：决策、理由、草稿、当时的指标快照）
+  topic-plans.json       课题方案缓存（按商品形态生成的三套标题 + 介绍）
+  delivery-cache.json    AI 归类的卖家交付方式（按课题）
   subjects.json          研究对象（每个搜索词的采集单元；课题经 keywords[].subjectId 引用）
   watches.json           监控规则
   alerts.json            告警记录
@@ -121,7 +124,10 @@ data/
 - **采集**：搜索 → 判定 → 详情三步在后台跑，页面每 1.5 秒刷新进度，切走再回来能接上。详情预算：首轮按想要数抓 Top 20 直接竞品（不足用替代形态补位）；之后每轮只抓新出现的直接竞品（最多 20 条）+ 想要 Top 5 中今天没抓过的。单条可在商品详情里点「抓取详情」补抓。
 - **筛选**：按课题意图逐条三分类，模型不可用时按规则兜底；商品可点开看详情（浏览量、转化率、上架天数、日均想要、服务已售、卖家档案）、想要数历史和手动改判（跨意图保留）。
 - **分析**：只看直接竞品的 10 个指标（想要合计、日均想要、转化率、卖家数、头部 3 家集中度、价格中位、新进场卖家、新上架商品、单品想要增量、替代形态）+ 上架时间分组、发布月份、头部卖家、价格带、搜索词贡献、课题环比、5 维机会分（待校准）。每个数字、表格行、柱子、卖家卡都能点开看口径和背后的商品，商品再点开看详情，「← 返回」逐层退回。旧的逐词报告（调研 / 对比 / 洞察）在「逐词报告（旧）」开关后面。
-- **七阶段导航**：立题 / 采集 / 筛选 / 分析已可用；方案 / 跟踪沿用原页面（顶部可切换课题内的多个搜索词）；决策留档（做 / 观望 / 放弃 + 理由）在第 3 期上线，目前该页先展示洞察与机会分。
+- **决策**：看机会分与 AI 决策草稿（只引用分析里出现过的数字，模型写出事实清单里没有的数字会标「可能是模型编的」），选「做 / 观望 / 放弃」并写理由后留档到 `decisions.jsonl`（只追加，带当时的指标快照）。保存后复采频率自动跟着变：做 → 每天、观望 → 每 3 天、放弃 → 停采；做 → 进方案，观望 / 放弃 → 进跟踪。
+- **方案**：按课题意图里的商品形态（资源 / 工具 / 代办服务 / 其他）出三套标题 + 介绍（功能流 / 痛点流 / 价格流），仿写样本取直接竞品里有详情正文的商品，定价参考直接竞品 P25 / P50 / P75。每套方案逐项检查形态必答项（服务类：服务流程 / 交付周期 / 买家需提供什么 / 不成功怎么办）和风险用语（服务类禁止「包过」「保证通过」）；模型不可用时用模板生成。可复制成 Markdown；交给发布插件仍在「逐词方案（旧）」里做。方案缓存在 `topic-plans.json`。
+- **跟踪**：改复采频率、看下次复采时间；课题级告警规则（想要合计、日均想要、卖家数、头部集中度、价格中位、新进场卖家、单品想要增量、卖家数环比等直接竞品指标），每轮采集（搜索 → 判定 → 详情）全部结束后统一评估，推面板红点和 IM；复盘表对比决策当时与现在的指标，变好标绿、变差标红，每行可点开看口径。旧的逐词监控在「逐词监控（旧）」开关后面。
+- **自动复采**：到期时每次挑一个课题跑完整的三步采集；不属于任何课题的旧研究对象仍按原方式逐词采集。
 - **数据文件**：课题存 `topics.json`；判定缓存在 `judge-cache.json`（键 `topicId::intentHash::itemId`，意图改了自动失效）；手动改判存 `judge-overrides.json`；详情另存 `details-YYYY-MM-DD.jsonl`。
 - **迁移**：旧版研究对象首次启动自动迁成课题，`subjects.json` 保留并继续作为每个搜索词的采集单元。
 
@@ -225,7 +231,7 @@ accountCooldownMinutes: 30    # 命中风控后的冷却时间（分钟）
 
 按「指标 + 比较符 + 阈值」设规则，超出就提醒（面板红点 / IM）。
 
-可用指标：供给量、价格中位、想要密度、想要合计、机会分。
+逐词规则可用指标：供给量、价格中位、想要密度、想要合计、机会分。课题规则（在课题的「跟踪」页建）只看直接竞品：想要合计、日均想要、转化率、卖家数、头部 3 家集中度、价格中位、新进场卖家、新上架商品、单品想要增量，以及卖家数 / 价格中位 / 想要合计的环比。
 
 界面用红/黄/绿标识当前值相对阈值的状态，告警会附「建议动作」。
 
@@ -287,7 +293,7 @@ accountCooldownMinutes: 30    # 命中风控后的冷却时间（分钟）
 - **浏览量只来自详情**：搜索接口不返回浏览量；详情接口有。依赖详情的指标（日均想要、转化率、上架时间、新进场卖家）都标注「详情覆盖 X / Y」
 - **课题指标只算直接竞品**：替代形态单独一张卡，未判定的不计入；直接竞品少于 10 条或抓过详情的少于 5 条时标「样本不足」
 - **机会分待校准**：5 维权重（需求强度 30 / 需求走势 20 / 竞争格局 25 / 价格空间 15 / 进入门槛 10），缺数据的维度不参与；归一化公式需要真实课题校准
-- **交付方式按规则归类**：「远程代操作 / 提供账号资质 / 教程指导 / 其他」按标题与正文关键词判断，AI 归类在第 3 期
+- **交付方式默认按规则归类**：「远程代操作 / 提供账号资质 / 教程指导 / 其他」按标题与正文关键词判断；分析页点「AI 归类交付方式」后改用模型归类（缓存在 `delivery-cache.json`，卖家卡标「AI 归类」或「规则归类」），卖点原话必须能在商品文字里找到
 - **想要数缺失时置 0**：整批样本解析不出「N人想要」会标 `wantMissing`，避免污染密度计算
 - **配图分析不了**：采集端只存标题、价格、标签与详情文字，没有任何图片信息
 - **方案文案约 200-300 字**：样本里没有更细的功能描述，插件又不许编造，写不到 600 字
````

- [ ] **Step 2: README（英文）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/README.en.md b/plugins/dsh-vyra-xianyu-hunter/README.en.md
--- a/plugins/dsh-vyra-xianyu-hunter/README.en.md
+++ b/plugins/dsh-vyra-xianyu-hunter/README.en.md
@@ -89,6 +89,9 @@ Everything defaults to `$DSH_HOME/xianyu-hunter/` (`DSH_HOME` defaults to `~/.ds
 ```
 data/
   topics.json            Opportunity topics (raw need, intent, keywords, stage, decision)
+  decisions.jsonl        Decision records (append-only: verdict, reason, draft, metric snapshot at that moment)
+  topic-plans.json       Topic plan cache (three title + description variants by product form)
+  delivery-cache.json    AI-classified seller delivery methods (per topic)
   subjects.json          Research subjects (the collection unit for each search keyword; topics reference them via keywords[].subjectId)
   watches.json           Monitor rules
   alerts.json            Alert records
@@ -123,7 +126,10 @@ One sentence of need → intent + up to 5 search keywords → three-way classifi
 - **Collection**: Search → classify → details runs as a background job, with the page refreshing progress every 1.5 seconds and resuming when you come back. Detail budget: on the first round, fetch details for the top 20 direct competitors by want count (filling any shortfall with alternative forms); afterwards, only fetch newly appeared direct competitors (up to 20) plus the want-count top 5 not fetched today. You can also fetch a single item's details from its item drawer.
 - **Filter**: Classify every sample against the topic intent, falling back to rules when no model is available; open an item to see details (browse count, conversion rate, days listed, daily wants, service sold count, seller profile), want-count history and manual overrides (kept across intent changes).
 - **Analyze**: 10 metrics over direct competitors only (total wants, median daily wants, median want conversion rate, seller count, top-3 seller concentration, median price, new sellers in the last 30 days, items listed in the last 30 days, median per-item want delta, alternative forms) plus listing-age groups, publish months, top sellers, price bands, keyword contribution, topic round-over-round comparison, and a 5-dimension opportunity score (pending calibration). Every number, table row, bar and seller card opens a drawer explaining the definition, coverage and underlying items; items open their detail drawer, with “← Back” stepping back through the drawer stack. The old per-keyword research / compare / insight reports live behind the “逐词报告（旧）” (Legacy per-keyword reports) toggle.
-- **Seven-stage navigation**: Intake / Collect / Filter / Analyze are available; Plan / Track reuse the original pages (with a keyword switcher at the top for the topic's search keywords); Decision records (Do / Watch / Drop + reason) arrive in phase 3 — for now that page shows the insights and opportunity score.
+- **Decide**: Review the opportunity score and an AI decision draft (it may only cite numbers that appear in the analysis; numbers not in the fact list are flagged as “可能是模型编的” — possibly made up by the model), pick “Do / Watch / Drop” and write a reason, and the decision is recorded in `decisions.jsonl` (append-only, with a snapshot of the metrics at that moment). Saving also changes the collection cadence: Do → daily, Watch → every 3 days, Drop → stopped; Do moves to Plan, Watch / Drop move to Track.
+- **Plan**: Produces three title + description variants (feature-led / pain-point-led / price-led) based on the product form in the topic intent (resource / tool / service / other), imitating direct competitors that have a detail body, with pricing anchored on the direct competitors' P25 / P50 / P75. Each variant is checked against the form's must-answer items (for services: process / turnaround / what the buyer provides / what if it fails) and risky wording (services may not promise “包过” / “保证通过”); templates are used when no model is available. Variants can be copied as Markdown; handing off to the publish plugin still happens in “逐词方案（旧）” (Legacy per-keyword plan). Plans are cached in `topic-plans.json`.
+- **Track**: Change the collection cadence and see the next due time; topic-level alert rules over direct-competitor metrics (total wants, daily wants, seller count, top-3 concentration, median price, new sellers, per-item want delta, seller-count change, etc.) are evaluated once each round (search → classify → details) has fully finished, and pushed to the panel red dot and IM; the review table compares the metrics at decision time with now, green for better and red for worse, and every row opens its definition. The old per-keyword monitor lives behind the “逐词监控（旧）” toggle.
+- **Auto collection**: When due, one topic per tick runs the full three-step collection; legacy subjects that belong to no topic are still collected keyword by keyword as before.
 - **Data files**: Topics live in `topics.json`; classification is cached in `judge-cache.json` (key `topicId::intentHash::itemId`, invalidated automatically when the intent changes); manual overrides live in `judge-overrides.json`; details are stored in `details-YYYY-MM-DD.jsonl`.
 - **Migration**: Legacy research subjects are migrated to topics automatically on first start; `subjects.json` is kept and still serves as the collection unit for each search keyword.
 
@@ -219,7 +225,7 @@ accountCooldownMinutes: 30    # Cooldown after hitting risk control (minutes)
 
 Set rules as “metric + comparison + threshold” and get notified when exceeded (red dot in the panel / IM).
 
-Available metrics: supply, median price, want density, total wants, opportunity score.
+Per-keyword rule metrics: supply, median price, want density, total wants, opportunity score. Topic rules (created on a topic's Track page) look at direct competitors only: total wants, daily wants, conversion rate, seller count, top-3 concentration, median price, new sellers, new items, per-item want delta, plus the round-over-round change in seller count / median price / total wants.
 
 The UI uses red/yellow/green to show the current value's state against the threshold, and alerts include a “suggested action”.
 
@@ -281,7 +287,7 @@ These are **deliberate honesty, not defects**:
 - **Browse count only comes from details**: the search API does not return browse counts; the detail API does. Metrics that depend on details (daily wants, conversion rate, listing age, new sellers) are all labelled “detail coverage X / Y”
 - **Topic metrics only count direct competitors**: alternative forms get their own card and unjudged items are excluded; with fewer than 10 direct competitors or fewer than 5 with details, metrics are marked “insufficient sample”
 - **Opportunity score is pending calibration**: five weighted dimensions (demand strength 30 / demand trend 20 / competition 25 / price room 15 / entry barrier 10); dimensions without data are skipped, and the normalization formula still needs calibration on real topics
-- **Delivery method is rule-classified**: “remote operation / account or qualification provided / tutorial guidance / other” is decided by keywords in title and body; AI classification arrives in phase 3
+- **Delivery method is rule-classified by default**: “remote operation / account or qualification provided / tutorial guidance / other” is decided by keywords in title and body; after clicking “AI 归类交付方式” (AI-classify delivery) on the Analyze page, the model's classification is used instead (cached in `delivery-cache.json`; seller cards are tagged “AI 归类” or “规则归类”), and quoted selling points must appear in the item text
 - **Missing want counts are set to 0**: if a whole batch has no parsable “N人想要”, it is marked `wantMissing` to avoid polluting density calculations
 - **Images cannot be analysed**: the collector only stores title, price, tags and detail text, with no image information
 - **Plan copy is about 200-300 characters**: samples contain no finer feature descriptions and the plugin does not allow fabrication, so it cannot reach 600 characters
````

- [ ] **Step 3: 设计文档对齐**

`docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md` 第 7 节把

```
| `topics.decide / topics.decisions` | 决策写入与历史 |
| `topics.review` | 复盘对比 |
```

替换为

```
| `topics.draft` | AI 结论草稿（只给事实清单，列出清单外的可疑数字；无模型不出草稿） |
| `topics.decide / topics.decisions` | 决策写入（联动 cadence / status / stage）与历史 |
| `topics.review` | 复盘对比：最近一次决策快照 vs 现在 |
| `topics.plan / topics.planExport` | 按形态出三套方案（缓存，`refresh` 重新生成）/ 导出 Markdown |
| `topics.watches` | 课题级告警规则、近期告警、当前指标值 |
| `topics.classifyDelivery` | 头部卖家交付方式 AI 归类（按课题缓存） |
```

第 4.4 节「`subjects.legacy.json` 与旧 watches 规则按 subjectId → topicId 改写挪到第 3 期。」改为「旧 watches 规则不改写（指标是逐词口径）；跟踪页提示逐词规则数量，在「逐词监控（旧）」里管理。」

第 10 节第 3 期那一行末尾的验收列后补一句：`（0.8.0 已实现：决策留档 + 草稿可疑数字标注；方案按资源 / 工具 / 代办服务 / 其他出必答项与风险检查；自动复采每次跑一个课题的三步；课题级告警在采集收尾评估；交付方式按需 AI 归类。机会分校准、盯梢对象新增入口、旧规则迁移留后）`。

- [ ] **Step 4: 全量测试**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-xianyu-hunter
npm test
node tests/ui-check.mjs
node tests/topics-ui-check.mjs
```

Expected：三条命令都通过。

- [ ] **Step 5: 真实环境验收（DSH 桌面客户端，真实账号）**

按顺序操作并截图（存 `%TEMP%`，README 里不提交截图）：

1. 打开课题「微信小程序、APP、网站代发布」→ 分析 → 头部卖家区点「AI 归类交付方式」。Expected：提示「已归类 N 个卖家」，卖家卡交付方式后面标「（AI 归类）」；没配模型时提示原因，卖家卡仍是「（规则归类）」。
2. 决策 → 点「生成草稿」。Expected：草稿给出「AI 建议：做 / 观望 / 放弃」、要点和数据缺口；核对草稿里每个数字都能在分析页找到，若出现「可能是模型编的」，记下是哪个数。选一个决策、写理由、点「保存决策」。Expected：选「做」跳到方案、选「观望 / 放弃」跳到跟踪；课题列表里复采频率随之变化；再进决策页，历史表多一行。
3. 方案。Expected：形态显示「代办服务」，三套方案卡各显示「必答 x/y」，必答项是服务流程 / 交付周期 / 买家需提供什么 / 不成功怎么办，文案里没有「网盘」「包过」；点参考样本行打开商品详情；点「复制方案 A（Markdown）」后粘贴到记事本内容完整。「逐词方案（旧）」切回后仍能交给发布插件。
4. 跟踪。Expected：复采频率三档与「下次复采」时间；点「+ 规则」建一条「卖家数 >= 当前值」的规则，列表显示当前值；复盘表对比决策当时与现在，点一行打开口径抽屉。
5. 点「立即复采」（或等自动复采）跑完一轮后回跟踪页。Expected：若规则命中，「近期告警」出现一条，面板红点亮，IM 收到推送（配了 IM 时）；同一规则 6 小时内不会重复告警。
6. 隔天复采后再看复盘表，「单品想要增量」「卖家数」等出现变化方向（变好绿、变差红）。

把实际数字补进 README「商机课题」小节末尾，格式仿照「0.7.0 实测」：`**0.8.0 实测（日期，DSH 桌面客户端，真实账号采集）**：` + 4–6 条要点（中英文 README 各一份）。

- [ ] **Step 6: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @("$P/README.md","$P/README.en.md",'docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md')
git add -- $files
git commit -m "docs(hunter): 0.8.0 决策 / 方案 / 跟踪口径，设计文档对齐第 3 期" -- $files
```

---

## 留到以后（本期不做）

- 机会分归一化：用 5 个以上真实课题回看校准后去掉「待校准」。
- 盯梢对象（商品 / 卖家）在跟踪页的新增与删除入口；本期只展示。
- 旧逐词告警规则迁成课题规则：两者指标口径不同，需要先定换算规则。
- 课题方案直接交给发布插件（目前仍经「逐词方案（旧）」）。
