# 闲鱼猎手第 2 期 · 采集与分析 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 课题采集改成「搜索 → 判定 → 详情」两步采集的后台任务，详情拿全字段并按预算抓取；新增课题分析页（10 个指标 + 分布 + 头部卖家 + 环比 + 5 维机会分），所有数字、行、柱、卖家卡都能点开看背后的商品，商品再点开看详情。

**Architecture:** Python 采集器只负责「搜索写快照」与「按 ID 抓详情写 `details-*.jsonl`」两件事，不再做任何相关性判断；Node 侧由 `lib/details.js` 按三分类结果挑选详情目标，`lib/topic-jobs.js` 把三步编排成可轮询的后台任务，`lib/analysis.js` 是纯函数，从「已判定样本 + 详情 + 想要历史 + 每日直接竞品」算出全部指标。前端新增 `lib/ui/30-analysis.js`（分析页与分析抽屉），面板用抽屉栈实现层层点开与「← 返回」。

**Tech Stack:** Node ≥ 22（ESM，`node:assert/strict` 自写测试，无测试框架）；Python 3 + `uv run --with goofish-cli`；前端为 `lib/ui/NN-*.js` 片段经 `scripts/build-client.mjs` 拼成 `lib/client.js`（React，`h = React.createElement`）；UI 冒烟用 jsdom（来自 `~/.dsh/profiles/desktop/node_modules`）。

## Global Constraints

- 插件目录：`plugins/dsh-vyra-xianyu-hunter`（下文路径都相对它，命令都在它下面执行，除非写明「仓库根」）。
- Shell 是 Windows PowerShell 5：不用 `&&` 串命令（用 `;` 或分行），不用 `\"` 转义；需要捕获原生命令 stderr 时用 `cmd /c "... 2>&1"`。
- 仓库里有大量其他插件的未提交改动：**只能按显式路径提交**，`git add -- <路径>` + `git commit -m "..." -- <路径>`；禁止 `git add -A`、`git add .`、`git commit -a`。
- 改了 `lib/ui/*.js` 必须跑 `node scripts/build-client.mjs` 重新生成 `lib/client.js`，并和片段一起提交；`npm test` 第一步是 `build-client.mjs --check`，没重建会直接失败。
- 每个新函数写函数级注释（JSDoc 或 Python docstring）；注释只写代码看不出的约束。
- 详情只读：不存原始 JSON，只存 `parse_detail` 解析出的字段；不发布、不下单。
- 依赖详情的指标必须标注覆盖率（「详情覆盖 X / Y」）；机会分标「待校准」；直接竞品 < 10 或详情 < 5 时标「样本不足」。
- 交付方式本期按规则归类；AI 归类、定时自动采集里的详情抓取都留到第 3 期。
- 版本号：本期结束时 `package.json` 为 `0.7.0`。

## 背景：第 1 期现状（写计划时核对过）

- 课题模型、`intent.js`、三分类判定（`judge-cache.json` 键 `topicId::intentHash::itemId` + `judge-overrides.json`）、`topics.*` RPC、七阶段导航都已上线（0.6.0）。
- `subjects.json` 仍是每个搜索词的采集单元，课题经 `keywords[].subjectId` 引用。
- 快照读取只认 `snapshots-*.jsonl` 里 `_kind` 为 `search` 或缺省的行，同词同天取第一行——所以详情必须写进**单独的** `details-YYYY-MM-DD.jsonl`（与快照同目录 `snapshotDir`）。
- 旧 `collect.py` 在搜索后用 `is_related` 关键词规则挑 Top N 抓详情，只取正文与分类；而且经 `goofish` 命令行抓详情时会去找 Chrome，非全局账号会报「Chromium distribution 'chrome' is not found」——这是第 1 期就存在的缺陷，本期的 `goofish_run.py` 一并修掉。
- `topics.collect` 是同步的，前端 `CollectStage` 等它返回；商品抽屉里浏览量、收藏、转化率等显示「—」并写着「第 2 期接入」。
- 分析阶段挂的是旧的逐词报告（调研 / 对比 / 洞察）。
- 工作区里还有两批**未提交**的改动（Task 0 先提交）：第 1 期界面对齐原型的收尾（`every3d` 复采、课题摘要带每词计数/账号/耗时、`topics.update` 只预检新词等），以及「搜索标题与简介摘要拆分」（`split_search_title`、`snapshot-title-test.mjs`、抽屉与弹窗限制在面板内）。

## 已确认的设计决策

| 决策 | 取值 |
|---|---|
| 采集流程 | 两步：搜索写快照 → 插件判定 → `collect.py --details <ids>` 抓详情；Python 不做相关性 |
| 详情调用 | 经 `collector/goofish_run.py` 包装，浏览器通道补丁为 `msedge`（环境变量 `GOOFISH_BROWSER_CHANNEL` 可改） |
| 详情预算 | 首轮：想要 Top 20 直接竞品，不足用替代形态补位；之后：新出现的直接竞品（≤ 20）+ 想要 Top 5 中今天没抓过的 |
| 采集形态 | 后台任务：`topics.collect` 立即返回 job，前端每 1.5 秒 `topics.collectStatus` 轮询；同一时刻只跑一个任务 |
| 分析 | 纯函数 `buildTopicAnalysis`；只算直接竞品，替代形态单独一张卡，未判定的不计入 |
| 机会分 | 5 维：需求强度 30 / 需求走势 20 / 竞争格局 25 / 价格空间 15 / 进入门槛 10；缺数据维度不参与；`calibrating: true` |
| 分析页 | 默认新「课题分析」；旧调研 / 对比 / 洞察放在「逐词报告（旧）」开关后面 |
| 可点开 | 指标卡 → 口径 + 覆盖 + 样本；表格行 / 柱子 → 商品列表；卖家卡 → 卖家档案 + 商品；商品 → 商品详情；抽屉栈「← 返回」 |

## 真实详情接口字段（item 1104106996350 实测）

- 顶层：`want_count`、`browse_count`、`published_at`、`seller_item_count`、`seller_reg_days`、`seller_credit`、`seller_nick`、`seller_id`、`category`、`description`、`status`、`title`
- `raw.data.itemDO`：`browseCnt`、`wantCnt`、`collectCnt`、`soldCnt`、`GMT_CREATE_DATE_KEY`
- `raw.data.sellerDO`：`itemCount`、`hasSoldNumInteger`、`registerTime`（毫秒）、`userRegDay`、`remarkDO.sellerGoodRemarkCnt / sellerBadRemarkCnt`
- `raw.data.skillServiceDO`：`skillName`、`itemInfoList`（「已售 20+」「好评 100%」「评价 2」）

## 文件结构

| 文件 | 动作 | 职责 |
|---|---|---|
| `collector/collect.py` | 改 | 删掉相关性与搜索后补详情；新增 `--details`、`parse_detail`、`run_details`；保留 `split_search_title` |
| `collector/goofish_run.py` | 新 | 给 goofish-cli 打浏览器通道补丁后转调其命令行 |
| `tests/fixtures/item-detail-1104106996350.json` | 新 | 真实详情 JSON（裁剪） |
| `tests/collect-details-test.py` | 新 | `_int` / `parse_ids` / `parse_detail` 单测 |
| `tests/collect-related-test.py` | 删 | 相关性逻辑已删除 |
| `lib/store.js` | 改 | `createDetails` 读 `details-*.jsonl`；`normalizeDetail` 是详情唯一形状适配点 |
| `lib/collect.js` | 改 | `buildDetailArgv`、`runDetails`（流式进度、超时按条数放大） |
| `lib/details.js` | 新 | `pickDetailTargets` 详情预算 |
| `tests/fixtures/fake-collect.mjs` | 新 | 与 `collect.py` 同 argv 的假采集器（Node 写快照 / 详情） |
| `tests/details-test.mjs` | 新 | 详情读取 + argv + `runDetails` + 预算 |
| `lib/analysis.js` | 新 | 派生字段、10 个指标、分布、卖家、环比、5 维机会分 |
| `tests/analysis-test.mjs` | 新 | 手算数字逐项断言 |
| `lib/topic-jobs.js` | 新 | 三步编排 + 内存任务表 |
| `tests/topic-jobs-test.mjs` | 新 | 编排、并发拒绝、失败路径 |
| `lib/index.js` | 改 | 接入详情、分析、任务；新 RPC `topics.collectStatus / analysis / fetchDetail`；`topics.collect` 改任务 |
| `tests/topics-analysis-rpc-test.mjs` | 新 | 用假采集器端到端跑 RPC |
| `lib/ui/00-head.js` | 改 | `dayText` 兼容带时间的 ISO；分析页 CSS |
| `lib/ui/20-topics.js` | 改 | `useTopicJob` 轮询；采集页详情预算文案；商品抽屉真实详情 + 抓取详情 + 返回 / 卖家入口 |
| `lib/ui/30-analysis.js` | 新 | `AnalyzeStage`、`AnalysisDrawer` |
| `lib/ui/50-panel.js` | 改 | 抽屉栈；分析阶段默认课题分析 + 逐词报告开关 |
| `tests/topics-ui-check.mjs`、`tests/ui-check.mjs` | 改 | 覆盖任务轮询、分析页、抽屉栈；旧页检查先点「逐词报告」 |
| `README.md`、`package.json`、设计文档 | 改 | 口径、采集方式、版本 0.7.0 |

## 如何应用本计划里的补丁

修改已有文件的步骤给出的是统一 diff（路径相对仓库根）。做法：把代码块内容原样存成 `$env:TEMP\p2.patch`（UTF-8 无 BOM、LF 换行），在**仓库根**执行：

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
git apply --check --whitespace=nowarn $env:TEMP\p2.patch
git apply --whitespace=nowarn $env:TEMP\p2.patch
```

`--check` 不报错再正式应用。若因工作区又有新改动导致打不上，按 diff 的 `-`/`+` 行手工改，改完以该任务的测试为准。新建文件的步骤给出完整内容，直接写入。

---

### Task 0: 提交工作区里第 1 期收尾与标题拆分的改动

**Files:**
- Commit only（不改代码）：`README.md`、`collector/collect.py`、`fixtures/topics.list.json`、`lib/client.js`、`lib/collect.js`、`lib/index.js`、`lib/intent.js`、`lib/store.js`、`lib/subject.js`、`lib/ui/00-head.js`、`lib/ui/20-topics.js`、`lib/ui/50-panel.js`、`package.json`、`tests/topics-ui-check.mjs`、`tests/ui-check.mjs`、`tests/snapshot-title-test.mjs`

**Interfaces:**
- Produces：后续所有补丁都以这次提交后的文件为基准。

- [ ] **Step 1: 确认待提交范围**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
git status --short -- plugins/dsh-vyra-xianyu-hunter
```

Expected：上面 Files 列出的 15 个 `M` 加 1 个 `?? tests/snapshot-title-test.mjs`（`rendered-panel.html` 是 UI 检查生成物，已被 `.gitignore` 忽略或不提交）。若这些文件已被提交（状态为空），跳到 Step 3。

- [ ] **Step 2: 跑基线**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-xianyu-hunter
npm test
node tests/ui-check.mjs
node tests/topics-ui-check.mjs
```

Expected：`npm test` 退出码 0，输出含 `snapshot-title-test ok`；两个 UI 检查分别以「UI 检查全部通过」和「✓ 无 React 报错」结束。

- [ ] **Step 3: 按显式路径提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('README.md','collector/collect.py','fixtures/topics.list.json','lib/client.js','lib/collect.js','lib/index.js','lib/intent.js','lib/store.js','lib/subject.js','lib/ui/00-head.js','lib/ui/20-topics.js','lib/ui/50-panel.js','package.json','tests/topics-ui-check.mjs','tests/ui-check.mjs','tests/snapshot-title-test.mjs') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 第 1 期界面对齐原型收尾，搜索标题与简介摘要拆开" -- $files
git status --short -- $P
```

Expected：提交成功；最后一条命令不再列出这些文件。

---

### Task 1: 采集器两步化（`--details` + 详情全字段）

**Files:**
- Create: `collector/goofish_run.py`、`tests/fixtures/item-detail-1104106996350.json`、`tests/collect-details-test.py`
- Modify: `collector/collect.py`、`package.json`（`files` 与 `scripts.test`）
- Delete: `tests/collect-related-test.py`

**Interfaces:**
- Produces（Python，后续 Node 侧依赖其输出格式）：
  - 命令行：`uv run --with goofish-cli python collector/collect.py --data-dir <D> --details <id1,id2> [--accounts ...] [--gap a-b]`
  - 写 `<D>/details-YYYY-MM-DD.jsonl`，每行 `{"_kind":"detail","_ts":"YYYY-MM-DDTHH:MM:SS","_account":"<unb>", itemId, title, publishedAt, browse, want, collect, sold, soldNum, rating, reviews, sellerNick, sellerId, sellerItemCount, sellerSoldTotal, sellerRegisterAt, sellerRegDays, sellerGood, sellerBad, sellerCredit, category, skillName, description, status}`
  - stdout 每条一行：`[DETAIL] <id> @ <unb> | 浏览 N | 想要 N | 发布 YYYY-MM-DD` 或 `[FAIL] <id> @ <unb>：<原因>`（`flush=True`，Node 侧按行解析进度）
  - 函数：`_int(value) -> int|None`（「20+」→20，「1.2万+」→12000）、`parse_ids(text) -> list[str]`（只留纯数字、去重保序）、`parse_detail(j: dict, item_id: str) -> dict|None`

- [ ] **Step 1: 写详情 fixture（真实接口返回裁剪版）**

写入 `tests/fixtures/item-detail-1104106996350.json`：

````json
{
  "item_id": "1104106996350",
  "title": "闲鱼自动发货系统",
  "description": "闲鱼自动发货系统\n咸鱼自动发货软件，无需鱼小铺，手机安卓和电脑都能用。\n\n[钉子]免费版无隐藏收费，免费!!（不带自动回复）\n\n[火]自动发货不用手动点击，支持多规格发货。\n\n[红旗]手机安卓和电脑都能用，不需本地挂机，操作简单。\n\n[灯泡]内附有保姆级教程+工具，需要的不墨迹，直接拍——直接拍！\n\n[蓝圆]标价即售价，永久使用！\n\n[五角星]虚拟商品发货后不退换＃发布技能来赚钱",
  "price": "1",
  "status": "在线",
  "category": "软件/网站开发",
  "want_count": 45,
  "browse_count": 712,
  "published_at": "2026-11-25 19:51:22",
  "seller_nick": "小优素材库",
  "seller_id": "863685686",
  "seller_item_count": 1112,
  "seller_reg_days": 2458,
  "seller_credit": "信用极好",
  "location": "自贡",
  "raw": {
    "data": {
      "itemDO": {
        "browseCnt": 712,
        "wantCnt": 45,
        "collectCnt": 25,
        "soldCnt": 0,
        "GMT_CREATE_DATE_KEY": "2026-11-25 19:51:22"
      },
      "sellerDO": {
        "itemCount": 1112,
        "hasSoldNumInteger": 19791,
        "registerTime": 1585174465000,
        "userRegDay": 2458,
        "remarkDO": {
          "sellerGoodRemarkCnt": 494,
          "sellerBadRemarkCnt": 8
        }
      },
      "skillServiceDO": {
        "skillName": "软件开发",
        "itemInfoList": [
          {
            "title": "已售",
            "desc": "20+"
          },
          {
            "title": "好评",
            "desc": "100%"
          },
          {
            "title": "评价",
            "desc": "2"
          }
        ]
      }
    }
  }
}
````

- [ ] **Step 2: 写失败的测试**

写入 `tests/collect-details-test.py`：

````python
"""collect.py 的 --details 参数与详情字段解析。

fixture 是 2026-12-18 实抓的 goofish item get 输出（商品 1104106996350），
只保留了解析要用的字段，并去掉了买家账号信息。
"""
import json
import os
import sys
import tempfile
from pathlib import Path

HERE = Path(__file__).resolve().parent
# collect.py 导入时会创建数据目录，指到临时目录，避免在仓库里留下 data/
os.environ["XIANYU_DATA_DIR"] = tempfile.mkdtemp(prefix="xh-details-test-")
sys.path.insert(0, str(HERE.parent / "collector"))

from collect import _int, parse_detail, parse_ids  # noqa: E402

fails = 0
passes = 0


def check(label, ok, detail=""):
    """打印一条检查结果并计数。"""
    global fails, passes
    if ok:
        passes += 1
        print(f"✓ {label}" + (f" — {detail}" if detail else ""))
    else:
        fails += 1
        print(f"✗ {label}" + (f" — {detail}" if detail else ""))


# --details 参数
check("逗号分隔", parse_ids("111,222") == ["111", "222"])
check("中文逗号与空格也认", parse_ids("111，222 333") == ["111", "222", "333"])
check("去重保序、丢掉非数字", parse_ids("222,abc,111,222,") == ["222", "111"])
check("空串得空列表", parse_ids("") == [])

# 宽松整数
check("「20+」取下界", _int("20+") == 20)
check("「1.2万+」换算", _int("1.2万+") == 12000)
check("None 与布尔不算数", _int(None) is None and _int(True) is None)

# 真实详情 JSON
raw = json.loads((HERE / "fixtures" / "item-detail-1104106996350.json").read_text(encoding="utf-8"))
d = parse_detail(raw)
check("商品 ID", d["itemId"] == "1104106996350")
check("发布时间转成 ISO", d["publishedAt"] == "2026-11-25T19:51:22", d["publishedAt"])
check("浏览 / 想要 / 收藏", (d["browse"], d["want"], d["collect"]) == (712, 45, 25))
check("服务已售原样 + 下界数字", d["sold"] == "20+" and d["soldNum"] == 20)
check("好评与评价数", d["rating"] == "100%" and d["reviews"] == 2)
check("卖家在售与累计卖出", d["sellerItemCount"] == 1112 and d["sellerSoldTotal"] == 19791)
check("卖家注册日期", d["sellerRegisterAt"] == "2020-03-26", d["sellerRegisterAt"])
check("卖家好评 / 差评", d["sellerGood"] == 494 and d["sellerBad"] == 8)
check("分类与技能名", d["category"] == "软件/网站开发" and d["skillName"] == "软件开发")
check("正文去掉重复标题", d["description"].startswith("咸鱼自动发货软件"), d["description"][:12])

# 顶层缺字段时退回 raw.data
slim = {"item_id": "9", "raw": {"data": {"itemDO": {"browseCnt": 10, "wantCnt": 2, "soldCnt": 3,
                                                    "GMT_CREATE_DATE_KEY": "2026-01-02 03:04:05"}}}}
d2 = parse_detail(slim)
check("顶层缺失时用 itemDO", (d2["browse"], d2["want"], d2["publishedAt"]) == (10, 2, "2026-01-02T03:04:05"))
check("非服务类用 soldCnt 当已售", d2["sold"] == "3" and d2["soldNum"] == 3)
check("缺的字段给 None / 空串", d2["collect"] is None and d2["sellerRegisterAt"] == "" and d2["rating"] is None)
check("不是 dict 返回 None", parse_detail([]) is None)

print()
if fails:
    print(f"失败: {fails} [{passes} 通过]")
    sys.exit(1)
print(f"全部通过（{passes} 项）")
````

- [ ] **Step 3: 运行，确认失败**

```powershell
python tests/collect-details-test.py
```

Expected：`ImportError: cannot import name '_int' from 'collect'`。

- [ ] **Step 4: 新建 `collector/goofish_run.py`**

````python
"""带浏览器通道补丁地运行任意 goofish 子命令（详情抓取用）。

goofish-cli 刷新账号 cookie 时会拉起 Playwright，默认通道是 chrome；没装 Chrome 的机器上
直接 `goofish item get` 会失败。这里和 search_test.py 一样，在运行时把通道改成
GOOFISH_BROWSER_CHANNEL（默认 msedge；设成空串则用 Playwright 自带的 Chromium）。

用法：
    uv run --with goofish-cli python goofish_run.py item get 1104106996350 --format json
"""

import os
import sys

from playwright.async_api import BrowserType

_orig = BrowserType.launch_persistent_context
_channel = os.environ.get("GOOFISH_BROWSER_CHANNEL", "msedge").strip()


async def _patched(self, *args, **kwargs):
    """显式给了通道就用它；设成空串则去掉通道参数，用内置 Chromium。"""
    if _channel:
        kwargs["channel"] = _channel
    else:
        kwargs.pop("channel", None)
    return await _orig(self, *args, **kwargs)


BrowserType.launch_persistent_context = _patched

sys.argv = ["goofish", *sys.argv[1:]]
from goofish_cli.cli import app  # noqa: E402

app()
````

- [ ] **Step 5: 改 `collector/collect.py`**

删除 `DETAIL_TOP_N`、`_want_of`、`_PLATFORM`、`_keyword_cores`、`_weak_cores`、`is_related`、`enrich_details`、`--no-detail` / `--detail-top` 与 `detail_note`；新增 `--details` 流程。保留 `split_search_title` 及其在 `main()` 里的调用。补丁：

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/collector/collect.py b/plugins/dsh-vyra-xianyu-hunter/collector/collect.py
--- a/plugins/dsh-vyra-xianyu-hunter/collector/collect.py
+++ b/plugins/dsh-vyra-xianyu-hunter/collector/collect.py
@@ -3,9 +3,10 @@
 每条关键词调一次 goofish-cli 搜索（沿用 ~/.goofish-cli 登录态），
 把结构化结果按天追加到 snapshots 里，供后续算趋势。
 
-可选：对筛出来的高想要商品再补抓一次详情（item get），把完整 description 拿回来。
-搜索结果页只给标题摘要（常见 100-150 字），详情页才有 300-1000 字的分模块介绍。
-写方案时要仿写真实写法，光看摘要学不到东西，所以这个开关默认开。
+采集分两步（第 2 期起）：
+  1. 搜索：每个关键词搜一次，快照写 snapshots-<今天>.jsonl。这一步不做任何相关性判断。
+  2. 详情：Node 侧按课题意图判完类、选好要抓的商品后，用 --details <id,id,...> 再调一次，
+     逐条 item get，解析发布时间、浏览、想要、收藏、已售、卖家档案等，写 details-<今天>.jsonl。
 
 前置条件（插件 README 里也写了）：
   1. 装了 uv
@@ -21,7 +22,7 @@
     uv run --with goofish-cli python collect.py 抖音下载 小红书下载
     uv run --with goofish-cli python collect.py --file keywords.txt --limit 30
     uv run --with goofish-cli python collect.py --data-dir /path/to/data 关键词
-    uv run --with goofish-cli python collect.py --no-detail 关键词     # 只搜不抓详情，快
+    uv run --with goofish-cli python collect.py --details 1104106996350,1023456789  # 只抓详情
     uv run --with goofish-cli python collect.py --account 2221xxxx 关键词   # 固定单账号
     uv run --with goofish-cli python collect.py --gap 10-20 --daily-limit 30 关键词
     uv run --with goofish-cli python collect.py --no-rotate 关键词    # 关掉轮换
@@ -43,10 +44,8 @@ from pathlib import Path
 
 HERE = Path(__file__).resolve().parent
 SEARCH_SCRIPT = HERE / "search_test.py"
-
-# 每个关键词最多抓几条详情。抓一条要几秒，30 条全抓会把一轮拖到几分钟，
-# 而写方案只需要几条最好的范本，所以只抓想要数最高的前 N 条。
-DETAIL_TOP_N = 6
+# 详情经这个包装脚本调 goofish，和搜索一样带浏览器通道补丁
+GOOFISH_RUN = HERE / "goofish_run.py"
 
 
 def _resolve_data_dir(argv: list[str]) -> Path:
@@ -69,6 +68,7 @@ DATA_DIR.mkdir(parents=True, exist_ok=True)
 
 TODAY = datetime.now().strftime("%Y-%m-%d")
 OUT = DATA_DIR / f"snapshots-{TODAY}.jsonl"
+DETAILS_OUT = DATA_DIR / f"details-{TODAY}.jsonl"
 
 
 def _parse(price: str | None) -> float | None:
@@ -117,18 +117,128 @@ def split_search_title(raw: str | None) -> tuple[str, str]:
     return title, summary
 
 
-def item_detail(item_id: str, timeout: int = 60, cookie_path: str | None = None) -> dict | None:
-    """抓一次商品详情，拿完整 description。
+def _int(value) -> int | None:
+    """宽松转整数：数字 / 数字字符串；「20+」「1.2万+」取下界；转不出返回 None。"""
+    if value is None or isinstance(value, bool):
+        return None
+    if isinstance(value, (int, float)):
+        return int(value)
+    m = re.search(r"(\d+(?:\.\d+)?)\s*(万|w|W)?", str(value).replace(",", ""))
+    if not m:
+        return None
+    n = float(m.group(1))
+    if m.group(2):
+        n *= 10000
+    return int(n)
+
+
+def _first_int(*values) -> int | None:
+    """依次尝试，返回第一个能转成整数的值。"""
+    for v in values:
+        n = _int(v)
+        if n is not None:
+            return n
+    return None
+
+
+def _dig(obj, *path):
+    """按路径取嵌套字段，任一层缺失返回 None。"""
+    for key in path:
+        if not isinstance(obj, dict):
+            return None
+        obj = obj.get(key)
+    return obj
+
+
+def _ms_to_day(ms) -> str:
+    """毫秒时间戳 → YYYY-MM-DD；读不出返回空串。"""
+    n = _int(ms)
+    if not n or n <= 0:
+        return ""
+    try:
+        return datetime.fromtimestamp(n / 1000).strftime("%Y-%m-%d")
+    except (OverflowError, OSError, ValueError):
+        return ""
+
+
+def parse_ids(text: str) -> list[str]:
+    """「111,222 333」→ ['111', '222', '333']：只留纯数字，去重保序。"""
+    out: list[str] = []
+    for part in re.split(r"[,，\s]+", str(text or "")):
+        p = part.strip()
+        if p.isdigit() and p not in out:
+            out.append(p)
+    return out
+
+
+def parse_detail(j: dict, item_id: str = "") -> dict | None:
+    """goofish item get 的 JSON → 拍平的详情字段（键名与 Node 侧 detail 对齐）。
 
-    失败返回 None，不影响主流程——详情只是锦上添花，
-    拿不到就还是用搜索结果的标题摘要。
+    顶层字段优先，缺了再去 raw.data 里找；每个字段都可缺，缺的给 None / 空串，
+    只影响依赖它的那个指标。服务类商品的「已售 / 好评 / 评价」在 skillServiceDO.itemInfoList。
     """
-    env = {**os.environ, "NO_COLOR": "1", "PYTHONIOENCODING": "utf-8"}
+    if not isinstance(j, dict):
+        return None
+    data = _dig(j, "raw", "data") or {}
+    item = data.get("itemDO") or {}
+    seller = data.get("sellerDO") or {}
+    skill = data.get("skillServiceDO") or {}
+    info = {
+        str(x.get("title") or ""): str(x.get("desc") or "")
+        for x in (skill.get("itemInfoList") or [])
+        if isinstance(x, dict)
+    }
+    sold = info.get("已售") or None
+    sold_num = _int(sold)
+    if sold is None:
+        n = _int(item.get("soldCnt"))
+        if n:
+            sold, sold_num = str(n), n
+    title = str(j.get("title") or "")
+    desc = str(j.get("description") or "")
+    # 详情正文通常以标题开头，重复部分去掉，只留正文增量
+    if title and desc.startswith(title):
+        desc = desc[len(title):].lstrip()
+    published = str(j.get("published_at") or item.get("GMT_CREATE_DATE_KEY") or "").strip()
+    return {
+        "itemId": str(j.get("item_id") or item_id),
+        "title": title,
+        "publishedAt": published.replace(" ", "T"),
+        "browse": _first_int(j.get("browse_count"), item.get("browseCnt")),
+        "want": _first_int(j.get("want_count"), item.get("wantCnt")),
+        "collect": _int(item.get("collectCnt")),
+        "sold": sold,
+        "soldNum": sold_num,
+        "rating": info.get("好评") or None,
+        "reviews": _int(info.get("评价")),
+        "sellerNick": str(j.get("seller_nick") or ""),
+        "sellerId": str(j.get("seller_id") or ""),
+        "sellerItemCount": _first_int(j.get("seller_item_count"), seller.get("itemCount")),
+        "sellerSoldTotal": _int(seller.get("hasSoldNumInteger")),
+        "sellerRegisterAt": _ms_to_day(seller.get("registerTime")),
+        "sellerRegDays": _first_int(j.get("seller_reg_days"), seller.get("userRegDay")),
+        "sellerGood": _int(_dig(seller, "remarkDO", "sellerGoodRemarkCnt")),
+        "sellerBad": _int(_dig(seller, "remarkDO", "sellerBadRemarkCnt")),
+        "sellerCredit": str(j.get("seller_credit") or ""),
+        "category": str(j.get("category") or ""),
+        "skillName": str(skill.get("skillName") or ""),
+        "description": desc.strip(),
+        "status": str(j.get("status") or ""),
+    }
+
+
+def item_detail(item_id: str, timeout: int = 60, cookie_path: str | None = None) -> tuple[dict | None, str]:
+    """抓一次商品详情。返回 (详情, 错误文本)：成功时错误为空串，失败时详情为 None。
+
+    错误文本带上子进程输出尾部，调用方据此判断是不是风控。
+    """
+    # 与 search_one 一致：不让 goofish 拉起 Chrome 刷 cookie（没装 Chrome 时会直接失败）
+    env = {**os.environ, "NO_COLOR": "1", "PYTHONIOENCODING": "utf-8", "GOOFISH_NO_CHROME_BOOTSTRAP": "1"}
     if cookie_path:
         env["GOOFISH_COOKIES_PATH"] = str(cookie_path)
     try:
         proc = subprocess.run(
-            ["uv", "run", "--with", "goofish-cli", "goofish", "item", "get", str(item_id), "--format", "json"],
+            ["uv", "run", "--with", "goofish-cli", "python", str(GOOFISH_RUN), "item", "get", str(item_id), "--format", "json"],
             capture_output=True,
             text=True,
             encoding="utf-8",
@@ -137,164 +247,64 @@ def item_detail(item_id: str, timeout: int = 60, cookie_path: str | None = None)
             env=env,
         )
     except subprocess.TimeoutExpired:
-        return None
-    except Exception:  # noqa: BLE001
-        return None
+        return None, f"详情超时（{timeout}s）"
+    except Exception as exc:  # noqa: BLE001
+        return None, f"起不了 goofish：{exc}"
 
     out = (proc.stdout or "").strip()
     start = out.find("{")
     if start < 0:
-        return None
+        return None, (proc.stderr or out or "没有 JSON 输出")[-300:]
     try:
         j = json.loads(out[start:])
     except json.JSONDecodeError:
-        return None
-    if not isinstance(j, dict):
-        return None
-    desc = j.get("description") or ""
-    return {
-        "item_id": str(j.get("item_id") or item_id),
-        "title": str(j.get("title") or ""),
-        "description": str(desc),
-        "category": j.get("category") or "",
-        "seller_nick": j.get("seller_nick") or "",
-        "location": j.get("location") or "",
-        "status": j.get("status") or "",
-    }
+        return None, out[-300:]
+    detail = parse_detail(j, item_id)
+    if not detail:
+        return None, "详情 JSON 结构不对"
+    return detail, ""
 
 
-def _want_of(item: dict) -> int:
-    w = _want(item.get("extra") or "")
-    return w if w is not None else 0
+def run_details(ids: list[str], state: dict, pool: list[dict], rotate: bool,
+                gap: tuple[float, float], daily_limit: int, cooldown_min: int) -> None:
+    """--details 模式：逐条抓详情，追加写 details-<今天>.jsonl。
 
-
-# 平台词：所有商品标题都可能带，不能作为「同类」依据
-_PLATFORM = ("闲鱼", "淘宝", "拼多多", "抖音", "快手", "小红书")
-
-
-def _keyword_cores(keyword: str) -> list[str]:
-    """把关键词拆成判据词元。
-
-    返回两类：
-      - 强判据：去掉平台词后 ≥3 字的（「自动发货」「数据分析」），命中即可判同类
-      - 弱判据：去掉平台词后只剩 2 字的（「闲鱼客服」→「客服」），
-        必须和平台词同时出现才算——因为微博充值商品的正文里一句
-        「不用联系客服」就能命中，单看 2 字词会放进一堆无关商品。
-    """
-    parts = [p for p in re.split(r"[、，,/\s|]+", keyword) if len(p) >= 2] or [keyword]
-    cores = []
-    for p in parts:
-        core = p
-        for w in _PLATFORM:
-            core = core.replace(w, "")
-        if len(core) >= 3:
-            cores.append(core)
-        if len(p) >= 3:
-            # 原词也保留：标题确实可能写全称
-            cores.append(p)
-    return cores
-
-
-def _weak_cores(keyword: str) -> list[str]:
-    """弱判据：去掉平台词后剩 2 字的词。"""
-    parts = [p for p in re.split(r"[、，,/\s|]+", keyword) if len(p) >= 2] or [keyword]
-    out = []
-    for p in parts:
-        core = p
-        for w in _PLATFORM:
-            core = core.replace(w, "")
-        if len(core) == 2:
-            out.append(core)
-    return out
-
-
-def is_related(title: str, keyword: str) -> bool:
-    """标题是不是真的在卖这个关键词的东西。
-
-    搜「闲鱼客服」会搜出大量微博会员、KFC 券这种高热商品——它们的标题里
-    既没有「闲鱼客服」，也没有「闲鱼」+「客服」同现，只是正文里顺带提过
-    「联系客服」。如果不筛就去抓详情，抓回来的全是无关文案。
-    """
-    t = str(title or "")
-
-    # 强判据：命中即可
-    for term in _keyword_cores(keyword):
-        if term in t:
-            return True
-
-    # 弱判据：2 字核心词必须出现在标题**前段**（商品名位置）+ 平台词同现。
-    #
-    # 为什么限定前段：微博充值商品的标题是
-    #   「【直充秒到】新浪微博vip会员月卡30天 微博会员…填微博昵称充值！」
-    # 正文里那句「不用联系客服」说的恰恰是「不用找卖家客服」，
-    # 跟「闲鱼客服工具」意思相反。只看「含客服」会把整页无关商品放进来。
-    # 商品名通常写在最前面，所以用前 15 字判断。
-    weak = _weak_cores(keyword)
-    if weak:
-        head = t[:15]
-        has_platform = any(w in t for w in _PLATFORM)
-        has_weak = any(w in head for w in weak)
-        if has_platform and has_weak:
-            return True
-
-    return False
-
-
-def enrich_details(payload: dict, keyword: str = "", top_n: int = DETAIL_TOP_N,
-                   cookie_path: str | None = None) -> dict:
-    """给「相关且想要数高」的前 N 条补上详情 description。
-
-    先按 is_related 筛掉无关商品，再按想要数排序——
-    否则抓回来的是微博充值、KFC 券那种 600 字的无关长文，学了反而有害。
-
-    cookie_path 与搜索用同一个账号，保持会话一致（换账号抓详情会让
-    同一轮采集在平台侧呈现成「两个账号交替访问同一批商品」，更像机器）。
+    每条都按健康度重新挑账号（轮换时），同账号两次请求之间随机等待；
+    命中风控的账号冷却并换下一个账号重试一次。每行输出立即 flush，Node 侧据此显示进度。
     """
-    items = payload.get("items") or []
-    if not items:
-        return {"fetched": 0, "failed": 0, "skipped": 0}
-
-    pool = [i for i in items if i.get("item_id")]
-    related = [i for i in pool if is_related(i.get("title") or "", keyword)]
-    skipped = len(pool) - len(related)
-    # 同类商品太少时退回全部，避免抓不到详情
-    use = related if len(related) >= 2 else pool
-
-    ranked = sorted(
-        use,
-        key=lambda i: (_want_of(i), len(str(i.get("title") or ""))),
-        reverse=True,
-    )[:top_n]
-
-    fetched = failed = 0
-    for it in ranked:
-        d = item_detail(it["item_id"], cookie_path=cookie_path)
-        if not d or not d["description"]:
-            failed += 1
-            continue
-        # 详情 description 开头内嵌了标题（titleDescSeparate=false），
-        # 用详情接口返回的精确标题把标题和正文拆开，去掉开头重复的标题。
-        title = str(d.get("title") or "").strip()
-        desc = d["description"]
-        if title:
-            old_summary = str(it.get("summary") or "").strip()
-            combined = " ".join(x for x in (str(it.get("title") or "").strip(), old_summary) if x)
-            it["title"] = title
-            if combined.startswith(title):
-                rest = combined[len(title):].strip()
-                if rest:
-                    it["summary"] = rest
-        else:
-            title = str(it.get("title") or "")
-        if title and desc.startswith(title):
-            desc = desc[len(title):].lstrip()
-        it["description"] = desc.strip()
-        it["category"] = d["category"]
-        it["detail_fetched"] = True
-        fetched += 1
-
-    payload["items"] = items
-    return {"fetched": fetched, "failed": failed, "skipped": skipped}
+    if not ids:
+        print("[FAIL] --details 没有给出商品 ID", flush=True)
+        return
+    with DETAILS_OUT.open("a", encoding="utf-8") as fh:
+        for item_id in ids:
+            acct = _next_account(state, daily_limit) if rotate else pool[0]
+            if acct is None:
+                print(f"[FAIL] {item_id} · 没有可用账号（全部冷却中或日限额用完）", flush=True)
+                continue
+            _wait_account_gap(state, acct["unb"], gap[0], gap[1])
+            detail, err = item_detail(item_id, cookie_path=acct["cookie"])
+            risk = detail is None and _is_risk_control(err)
+            _mark(state, acct["unb"], detail is not None, cooldown_min if risk else 0)
+            _save_account_state(state)
+            if detail is None and risk and rotate:
+                alt = _next_account(state, daily_limit, exclude={acct["unb"]})
+                if alt is not None:
+                    _wait_account_gap(state, alt["unb"], gap[0], gap[1])
+                    detail, err = item_detail(item_id, cookie_path=alt["cookie"])
+                    risk2 = detail is None and _is_risk_control(err)
+                    _mark(state, alt["unb"], detail is not None, cooldown_min if risk2 else 0)
+                    _save_account_state(state)
+                    if detail is not None:
+                        acct = alt
+            if detail is None:
+                print(f"[FAIL] {item_id} @ {acct['unb']}：{(err or '详情为空')[:160]}", flush=True)
+                continue
+            row = {"_kind": "detail", "_ts": datetime.now().isoformat(timespec="seconds"),
+                   "_account": acct["unb"], **detail}
+            fh.write(json.dumps(row, ensure_ascii=False) + "\n")
+            fh.flush()
+            print(f"[DETAIL] {item_id} @ {acct['unb']} | 浏览 {detail['browse']} | 想要 {detail['want']} "
+                  f"| 发布 {detail['publishedAt'] or '—'}", flush=True)
 
 
 def search_one(keyword: str, limit: int = 30, timeout: int = 240, cookie_path: str | None = None) -> dict:
@@ -517,15 +527,11 @@ def main() -> None:
         limit = int(args[i + 1])
         del args[i : i + 2]
 
-    # 详情抓取默认开；--no-detail 关掉（只要快照趋势时用，搜一轮 8 秒）
-    want_detail = True
-    if "--no-detail" in args:
-        args.remove("--no-detail")
-        want_detail = False
-    top_n = DETAIL_TOP_N
-    if "--detail-top" in args:
-        i = args.index("--detail-top")
-        top_n = int(args[i + 1])
+    # --details <id,id,...>：只抓详情，不搜索
+    detail_ids: list[str] | None = None
+    if "--details" in args:
+        i = args.index("--details")
+        detail_ids = parse_ids(args[i + 1] if i + 1 < len(args) else "")
         del args[i : i + 2]
 
     # 多账号轮换参数
@@ -585,6 +591,11 @@ def main() -> None:
     print(f"[pool] {len(pool)} 个可用账号：{', '.join(a['unb'] for a in pool)}"
           f"{'（轮换）' if rotate else '（固定）'}", file=sys.stderr)
 
+    if detail_ids is not None:
+        run_details(detail_ids, state, pool, rotate, (gap_min, gap_max), daily_limit, cooldown_min)
+        print(f"\n落盘：{DETAILS_OUT}")
+        return
+
     rows = []
     with OUT.open("a", encoding="utf-8") as fh:
         for kw in keywords:
@@ -630,19 +641,11 @@ def main() -> None:
             _save_account_state(state)
 
             # 搜索接口的 title 是「标题 + 简介摘要」拼在一起的，入库前先拆开。
-            # 之后 enrich_details 抓到详情会用详情接口的精确标题覆盖 title。
             for it in payload.get("items") or []:
                 title, summary = split_search_title(it.get("title"))
                 it["title"] = title
                 it["summary"] = summary
 
-            detail_note = ""
-            if want_detail:
-                d = enrich_details(payload, kw, top_n, cookie_path=acct["cookie"])
-                detail_note = f" | 详情 {d['fetched']} 条"
-                if d["failed"]:
-                    detail_note += f"（{d['failed']} 条失败）"
-
             fh.write(json.dumps({"_kind": "search", "_account": acct["unb"], **payload},
                                 ensure_ascii=False) + "\n")
             row = summarize(kw, payload)
@@ -651,7 +654,7 @@ def main() -> None:
             print(
                 f"[OK] {row['keyword']:<12} @ {acct['unb']:<14} 匹配 {row['match_count']} | "
                 f"取样 {row['sampled']} | 价 {row['price_min']}-{row['price_max']} "
-                f"中位 {row['price_median']} | 想要 {row['want_total']} | {row['elapsed_s']}s{detail_note}"
+                f"中位 {row['price_median']} | 想要 {row['want_total']} | {row['elapsed_s']}s"
             )
 
     print(f"\n落盘：{OUT}")
````

- [ ] **Step 6: 删除旧的相关性测试，登记新文件与测试**

```powershell
git rm -q -- tests/collect-related-test.py
```

`package.json` 里 `files` 数组在 `"collector/collect.py",` 后面加一行 `"collector/goofish_run.py",`；`scripts.test` 末尾（最后一个 `"` 之前）追加 ` && python tests/collect-details-test.py`。

- [ ] **Step 7: 运行，确认通过**

```powershell
python tests/collect-details-test.py
python -c "import ast,sys; ast.parse(open('collector/collect.py',encoding='utf-8').read()); print('syntax ok')"
```

Expected：`全部通过（21 项）`；`syntax ok`。

- [ ] **Step 8: 真实网络验证一次（需要已登录账号）**

```powershell
$d = Join-Path $env:TEMP 'xh-detail-check'; New-Item -ItemType Directory -Force $d | Out-Null
cmd /c "uv run --with goofish-cli python collector/collect.py --data-dir $d --details 1104106996350 2>&1"
Get-Content (Get-ChildItem $d -Filter 'details-*.jsonl' | Select-Object -First 1).FullName
```

Expected：输出含 `[DETAIL] 1104106996350 @ ` 且有「浏览」「想要」数字；jsonl 一行，`_kind` 为 `detail`，`publishedAt` 为 `2026-11-25T19:51:22`。若报风控或账号冷却，删掉 `$d\accounts-state.json` 换账号重试；不要把这个目录当真实数据目录。

- [ ] **Step 9: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('collector/collect.py','collector/goofish_run.py','tests/fixtures/item-detail-1104106996350.json','tests/collect-details-test.py','tests/collect-related-test.py','package.json') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 采集器两步化，--details 按 ID 抓详情全字段，删除 Python 侧相关性" -- $files
```

---

### Task 2: 详情读取、`runDetails` 与详情预算

**Files:**
- Create: `lib/details.js`、`tests/fixtures/fake-collect.mjs`、`tests/details-test.mjs`
- Modify: `lib/store.js`、`lib/collect.js`、`package.json`（`scripts.test`）

**Interfaces:**
- Consumes：Task 1 的 `details-*.jsonl` 行格式与 `[DETAIL]` / `[FAIL]` 输出行。
- Produces：
  - `store.js`：`normalizeDetail(row) -> Detail`；`createDetails({ dir }) -> { get(itemId): Detail|null, all(): Map<string, Detail>, meta(): {dir, files, count, missing} }`。`Detail` = `{ itemId, title, publishedAt, browse, want, collect, sold, soldNum, rating, reviews, sellerNick, sellerId, sellerItemCount, sellerSoldTotal, sellerRegisterAt, sellerRegDays, sellerGood, sellerBad, sellerCredit, category, skillName, description, status, fetchedAt, account }`，数字缺失为 `null`。同一商品取 `fetchedAt` 最新的一行。
  - `collect.js`：`DETAIL_TIMEOUT_PER_ITEM_MS = 45000`；`runDetails({ itemIds, config, onProgress }) -> Promise<{ requested, fetched: string[], failed: {itemId, reason}[], lines: string[], elapsedMs, error: string|null }>`，`onProgress({fetched, failed, total})`；与搜索共用 `running` 锁；`config.collectPrefix` 可替换 `uv run --with goofish-cli python` 前缀（测试用）。
  - `details.js`：`DETAIL_BUDGET = { first: 20, fresh: 20, recheck: 5 }`；`pickDetailTargets(items, detailOf, today, budget?) -> { round: 'first'|'incremental', itemIds, fresh, recheck }`。

- [ ] **Step 1: 写假采集器**

写入 `tests/fixtures/fake-collect.mjs`：

````js
// 测试用假采集器：参数形状与 collector/collect.py 相同，不联网、不开浏览器。
//
//   node fake-collect.mjs --data-dir D 关键词A 关键词B --limit 30 [账号池参数…]
//     每个关键词写一行快照到 D/snapshots-<今天>.jsonl，商品取 D/fake-search.json 里该词的列表，打印 [OK]
//   node fake-collect.mjs --data-dir D --details 111,222 [账号池参数…]
//     每个 ID 写一行详情到 D/details-<今天>.jsonl，字段取 D/fake-details.json，打印 [DETAIL]；
//     fake-details.json 里没有的 ID 打印 [FAIL]
import { appendFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const args = process.argv.slice(2)
/** 取出「--名字 值」并从参数里删掉 */
function take(name) {
  const i = args.indexOf(name)
  if (i < 0) return null
  const value = args[i + 1]
  args.splice(i, 2)
  return value
}
const dataDir = take('--data-dir')
const details = take('--details')
take('--limit')
take('--daily-limit')
take('--gap')
take('--cooldown')
const readJson = (name) => {
  const file = join(dataDir, name)
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {}
}
const today = new Date().toISOString().slice(0, 10)
const ts = new Date().toISOString().slice(0, 19)

if (details !== null) {
  const table = readJson('fake-details.json')
  for (const id of details.split(',').filter(Boolean)) {
    if (!table[id]) {
      console.log(`[FAIL] ${id} @ fake：详情为空`)
      continue
    }
    appendFileSync(join(dataDir, `details-${today}.jsonl`), `${JSON.stringify({ _kind: 'detail', _ts: ts, _account: 'fake', itemId: id, ...table[id] })}\n`)
    console.log(`[DETAIL] ${id} @ fake | 浏览 ${table[id].browse ?? '—'}`)
  }
} else {
  const table = readJson('fake-search.json')
  for (const keyword of args) {
    const items = table[keyword] || []
    appendFileSync(join(dataDir, `snapshots-${today}.jsonl`), `${JSON.stringify({ _kind: 'search', _keyword: keyword, _ts: ts, _account: 'fake', _elapsed_s: 1, reported_match_count: items.length * 10, items })}\n`)
    console.log(`[OK] ${keyword} @ fake 取样 ${items.length}`)
  }
}
````

- [ ] **Step 2: 写失败的测试**

写入 `tests/details-test.mjs`：

````js
// 商品详情：details-*.jsonl 读取、--details 参数构造、runDetails 跑假采集器。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDetails } from '../lib/store.js'
import { buildDetailArgvForTest, runDetails } from '../lib/collect.js'
import { pickDetailTargets } from '../lib/details.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const FAKE = resolve(HERE, 'fixtures', 'fake-collect.mjs')
const dir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-details-'))

/* 1. 读取：同一商品取最近一次；坏行、非 detail 行跳过；缺的数字是 null */
writeFileSync(join(dir, 'details-2026-12-17.jsonl'), [
  JSON.stringify({ _kind: 'detail', _ts: '2026-12-17T10:00:00', itemId: '1', browse: 100, want: 5, publishedAt: '2026-12-01T08:00:00' }),
  '{坏行',
  JSON.stringify({ _kind: 'search', _keyword: 'x' }),
].join('\n'))
writeFileSync(join(dir, 'details-2026-12-18.jsonl'), JSON.stringify({ _kind: 'detail', _ts: '2026-12-18T09:00:00', _account: 'a1', itemId: '1', browse: 140, want: 8, collect: '' }) + '\n')
const details = createDetails({ dir })
const d1 = details.get('1')
assert.equal(d1.browse, 140, '取最近一次')
assert.equal(d1.want, 8)
assert.equal(d1.collect, null, '空串是 null 不是 0')
assert.equal(d1.account, 'a1')
assert.equal(d1.fetchedAt, '2026-12-18T09:00:00')
assert.equal(details.get('2'), null)
assert.deepEqual(details.meta().count, 1)
assert.equal(createDetails({ dir: join(dir, 'nope') }).meta().missing, true, '目录不存在不抛')

/* 2. argv：带 --data-dir、--details 与账号池参数 */
const argv = buildDetailArgvForTest({ collectScript: 'C:/x/collect.py', dataDir: 'C:/d', accountGapMin: 3, accountGapMax: 6 }, ['11', '22'])
assert.deepEqual(argv, ['run', '--with', 'goofish-cli', 'python', 'C:/x/collect.py', '--data-dir', 'C:/d', '--details', '11,22', '--gap', '3-6'])

/* 3. runDetails：成功写文件、失败单列、进度回调逐条触发 */
writeFileSync(join(dir, 'fake-details.json'), JSON.stringify({ 501: { browse: 900, want: 30, publishedAt: '2026-12-10T12:00:00' } }))
const progress = []
const res = await runDetails({
  itemIds: ['501', '502', 'abc', '501'],
  config: { collectScript: FAKE, collectCommand: process.execPath, collectPrefix: ['--no-warnings'], dataDir: dir },
  onProgress: (p) => progress.push(p),
})
assert.equal(res.error, null)
assert.equal(res.requested, 2, '去重并丢掉非数字 ID')
assert.deepEqual(res.fetched, ['501'])
assert.deepEqual(res.failed.map((f) => f.itemId), ['502'])
assert.deepEqual(progress.at(-1), { fetched: 1, failed: 1, total: 2 })
assert.equal(createDetails({ dir }).get('501').browse, 900, '详情已落盘可读')

/* 4. 空列表直接返回，不起进程；缺脚本给 error 不抛 */
assert.equal((await runDetails({ itemIds: [] })).requested, 0)
assert.equal((await runDetails({ itemIds: ['1'], config: {} })).error, 'missing_collect_script')

/* 5. 选详情：首轮 Top N 直接竞品、不足用替代补；之后只抓新出现的 + 复查 Top 5 */
const pool = [
  { itemId: 'd1', class: 'direct', want: 50 },
  { itemId: 'd2', class: 'direct', want: 30 },
  { itemId: 'd3', class: 'direct', want: 10 },
  { itemId: 'a1', class: 'alternative', want: 99 },
  { itemId: 'a2', class: 'alternative', want: 5 },
  { itemId: 'x1', class: 'irrelevant', want: 500 },
]
const none = () => null
const first = pickDetailTargets(pool, none, '2026-12-18', { first: 4, fresh: 20, recheck: 5 })
assert.equal(first.round, 'first')
assert.deepEqual(first.itemIds, ['d1', 'd2', 'd3', 'a1'], '直接竞品按想要排在前，替代形态补位，无关不抓')
const known = { d1: { fetchedAt: '2026-12-17T10:00:00' }, d2: { fetchedAt: '2026-12-18T09:00:00' } }
const next = pickDetailTargets(pool, (id) => known[id] || null, '2026-12-18', { first: 20, fresh: 20, recheck: 2 })
assert.equal(next.round, 'incremental')
assert.deepEqual(next.fresh, ['d3'], '只抓没详情的直接竞品')
assert.deepEqual(next.recheck, ['d1'], '复查想要 Top 2 里今天没抓过的')
assert.deepEqual(next.itemIds, ['d3', 'd1'])

console.log('details-test ok')
````

- [ ] **Step 3: 运行，确认失败**

```powershell
node tests/details-test.mjs
```

Expected：`SyntaxError: The requested module '../lib/store.js' does not provide an export named 'createDetails'`。

- [ ] **Step 4: 改 `lib/store.js`（详情读取器）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/store.js b/plugins/dsh-vyra-xianyu-hunter/lib/store.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/store.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/store.js
@@ -9,6 +9,7 @@ import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, writeFileSy
 import { dirname, join } from 'node:path'
 
 const FILE_PATTERN = /^snapshots-(\d{4}-\d{2}-\d{2})\.jsonl$/
+const DETAIL_PATTERN = /^details-(\d{4}-\d{2}-\d{2})\.jsonl$/
 const MAX_TITLE_CHARS = 30
 
 function readJson(file, fallback) {
@@ -224,9 +225,9 @@ export function createState({ dataDir }) {
  * 快照：只读 jsonl，按目录签名缓存
  * ------------------------------------------------------------------ */
 
-function signatureOf(dir) {
+function signatureOf(dir, pattern = FILE_PATTERN) {
   try {
-    const files = readdirSync(dir).filter((n) => FILE_PATTERN.test(n)).sort()
+    const files = readdirSync(dir).filter((n) => pattern.test(n)).sort()
     return files
       .map((name) => {
         try {
@@ -325,6 +326,110 @@ export function createSnapshots({ dir }) {
   }
 }
 
+/* ------------------------------------------------------------------ *
+ * 商品详情：collect.py --details 写的 details-YYYY-MM-DD.jsonl，同一商品取最近一次
+ * ------------------------------------------------------------------ */
+
+/** 数字字段：空 / 非数字 → null（不补 0，缺就是缺） */
+function numOrNull(value) {
+  if (value === null || value === undefined || value === '') return null
+  const n = Number(value)
+  return Number.isFinite(n) ? n : null
+}
+
+/**
+ * 详情行 → detail。键名与 collect.py 的 parse_detail 一致，外加 fetchedAt / account。
+ * 这是详情的唯一形状适配点，详情接口字段变化只改 collect.py 与这里。
+ */
+export function normalizeDetail(row) {
+  const r = row && typeof row === 'object' ? row : {}
+  const text = (v) => String(v ?? '')
+  const optText = (v) => (v === null || v === undefined || v === '' ? null : String(v))
+  return {
+    itemId: text(r.itemId ?? r.item_id),
+    title: text(r.title),
+    publishedAt: text(r.publishedAt),
+    browse: numOrNull(r.browse),
+    want: numOrNull(r.want),
+    collect: numOrNull(r.collect),
+    sold: optText(r.sold),
+    soldNum: numOrNull(r.soldNum),
+    rating: optText(r.rating),
+    reviews: numOrNull(r.reviews),
+    sellerNick: text(r.sellerNick),
+    sellerId: text(r.sellerId),
+    sellerItemCount: numOrNull(r.sellerItemCount),
+    sellerSoldTotal: numOrNull(r.sellerSoldTotal),
+    sellerRegisterAt: text(r.sellerRegisterAt),
+    sellerRegDays: numOrNull(r.sellerRegDays),
+    sellerGood: numOrNull(r.sellerGood),
+    sellerBad: numOrNull(r.sellerBad),
+    sellerCredit: text(r.sellerCredit),
+    category: text(r.category),
+    skillName: text(r.skillName),
+    description: text(r.description),
+    status: text(r.status),
+    fetchedAt: text(r._ts ?? r.fetchedAt),
+    account: text(r._account ?? r.account),
+  }
+}
+
+/**
+ * 详情读取器：按目录签名缓存，目录一变就重读。
+ * @returns {{ get(itemId: string): object|null, all(): Map<string, object>, meta(): object }}
+ */
+export function createDetails({ dir }) {
+  let cache = { signature: null, data: null }
+
+  function parse() {
+    const signature = signatureOf(dir, DETAIL_PATTERN)
+    if (signature === null) return { byId: new Map(), files: 0, missing: true }
+    if (cache.signature === signature && cache.data) return cache.data
+    const files = readdirSync(dir).filter((n) => DETAIL_PATTERN.test(n)).sort()
+    const byId = new Map()
+    for (const name of files) {
+      let body = ''
+      try {
+        body = readFileSync(join(dir, name), 'utf8')
+      } catch {
+        continue
+      }
+      for (const line of body.split(/\r?\n/)) {
+        const text = line.trim()
+        if (!text) continue
+        let row
+        try {
+          row = JSON.parse(text)
+        } catch {
+          continue
+        }
+        if (!row || row._kind !== 'detail') continue
+        const detail = normalizeDetail(row)
+        if (!detail.itemId) continue
+        const prev = byId.get(detail.itemId)
+        // 同一商品抓过多次：取最近一次（复查头部商品时浏览、想要会更新）
+        if (!prev || detail.fetchedAt >= prev.fetchedAt) byId.set(detail.itemId, detail)
+      }
+    }
+    const data = { byId, files: files.length, missing: false }
+    cache = { signature, data }
+    return data
+  }
+
+  return {
+    get(itemId) {
+      return parse().byId.get(String(itemId || '')) || null
+    },
+    all() {
+      return parse().byId
+    },
+    meta() {
+      const data = parse()
+      return { dir, files: data.files, count: data.byId.size, missing: Boolean(data.missing) }
+    },
+  }
+}
+
 /* ------------------------------------------------------------------ *
  * 库存映射（可选）：关键词 → 我手里的包，带 license，用于库存匹配与许可校验
  * ------------------------------------------------------------------ */
````

- [ ] **Step 5: 改 `lib/collect.js`（`buildDetailArgv` / `runDetails`）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/collect.js b/plugins/dsh-vyra-xianyu-hunter/lib/collect.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/collect.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/collect.js
@@ -182,14 +182,33 @@ function planSubjects(subjects, limit, healthById) {
  * 而插件读的是配置里的 snapshotDir，两处会错开——表现为「搜到了却读不到」。
  */
 function buildArgv(config, keywords, limit) {
+  const out = baseArgv(config)
+  out.push(...keywords, '--limit', String(limit))
+  return [...out, ...accountArgs(config)]
+}
+
+/**
+ * 详情 argv：collectCommand + 前缀 + script + --data-dir + --details id,id,... + 账号池参数。
+ * 和搜索共用账号池、间隔与冷却，避免两条链路各自打满同一个账号。
+ */
+function buildDetailArgv(config, itemIds) {
+  return [...baseArgv(config), '--details', itemIds.join(','), ...accountArgs(config)]
+}
+
+/** 公共前缀：解释器前缀 + 脚本 + --data-dir（必须显式传，原因见 buildArgv 注释） */
+function baseArgv(config) {
   const prefix = Array.isArray(config.collectPrefix) && config.collectPrefix.length
     ? config.collectPrefix.map(String)
     : ['run', '--with', 'goofish-cli', 'python']
   const out = [...prefix, String(config.collectScript)]
   const dataDir = String(config.dataDir || config.snapshotDir || '').trim()
   if (dataDir) out.push('--data-dir', dataDir)
-  out.push(...keywords, '--limit', String(limit))
-  // 账号池参数：不传就沿用 collect.py 的默认值（日限额 50 / 间隔 8-15s / 冷却 30min）
+  return out
+}
+
+/** 账号池参数：不传就沿用 collect.py 的默认值（日限额 50 / 间隔 8-15s / 冷却 30min） */
+function accountArgs(config) {
+  const out = []
   const dailyLimit = toFinite(config.accountDailyLimit)
   if (dailyLimit !== null && dailyLimit >= 1) {
     out.push('--daily-limit', String(Math.floor(dailyLimit)))
@@ -208,8 +227,11 @@ function buildArgv(config, keywords, limit) {
   return out
 }
 
-/** spawn 一次；超时 kill 并把结果结算成 timedOut，不让 close 事件缺失把整轮挂住。 */
-function spawnOnce({ command, argv, cwd, timeoutMs }) {
+/**
+ * spawn 一次；超时 kill 并把结果结算成 timedOut，不让 close 事件缺失把整轮挂住。
+ * onStdout(chunk) 可选：边跑边拿输出（详情进度用），回调抛错不影响子进程。
+ */
+function spawnOnce({ command, argv, cwd, timeoutMs, onStdout }) {
   return new Promise((resolve) => {
     let child
     try {
@@ -247,6 +269,13 @@ function spawnOnce({ command, argv, cwd, timeoutMs }) {
     }, timeoutMs)
     child.stdout?.on('data', (chunk) => {
       stdout += String(chunk)
+      if (typeof onStdout === 'function') {
+        try {
+          onStdout(String(chunk))
+        } catch {
+          /* 进度回调失败忽略 */
+        }
+      }
     })
     child.stderr?.on('data', (chunk) => {
       stderr += String(chunk)
@@ -436,5 +465,81 @@ export async function runCollect({ subjects, config = {}, onProgress } = {}) {
   }
 }
 
+/** 详情单条预算（含同账号随机间隔）；整批超时 = 条数 × 它，且不少于 TIMEOUT_MS */
+export const DETAIL_TIMEOUT_PER_ITEM_MS = 45_000
+
+/** 解析 --details 的输出：[DETAIL] <id> … 记成功，[FAIL] <id> … 记失败 */
+function parseDetailLines(stdout) {
+  const fetched = []
+  const failed = []
+  const lines = []
+  for (const line of String(stdout ?? '').split(/\r?\n/)) {
+    const ok = line.match(/^\s*\[DETAIL\]\s+(\d+)/)
+    const bad = line.match(/^\s*\[FAIL\]\s+(\d+)/)
+    if (ok) {
+      fetched.push(ok[1])
+      lines.push(line.trim())
+    } else if (bad) {
+      failed.push({ itemId: bad[1], reason: line.replace(/^\s*\[FAIL\]\s+\d+\s*/, '').trim() })
+      lines.push(line.trim())
+    } else if (/^\s*\[FAIL\]/.test(line)) {
+      lines.push(line.trim())
+    }
+  }
+  return { fetched, failed, lines }
+}
+
+/**
+ * 抓一批商品详情（collect.py --details）。和 runCollect 共用串行锁：采集器同一时刻只跑一个。
+ * onProgress({ fetched, failed, total }) 每出一行结果回调一次。
+ * 任何失败都不抛（锁被占用除外），由调用方按 error / failed 展示。
+ * @returns {Promise<{requested:number, fetched:string[], failed:Array<{itemId:string,reason:string}>, lines:string[], elapsedMs:number, error:string|null}>}
+ */
+export async function runDetails({ itemIds, config = {}, onProgress } = {}) {
+  if (running) throw new Error('上一轮还没结束')
+  const cfg = config && typeof config === 'object' ? config : {}
+  const ids = [...new Set((Array.isArray(itemIds) ? itemIds : []).map((x) => String(x || '').trim()).filter((x) => /^\d+$/.test(x)))]
+  const startedAt = Date.now()
+  const empty = { requested: ids.length, fetched: [], failed: [], lines: [], elapsedMs: 0, error: null }
+  if (!ids.length) return empty
+  const script = String(cfg.collectScript ?? '').trim()
+  if (!script) return { ...empty, lines: ['[FAIL] config · 没有配置 collectScript，无法抓详情'], error: 'missing_collect_script' }
+
+  const command = String(cfg.collectCommand ?? 'uv') || 'uv'
+  const timeoutMs = Math.max(toFinite(cfg.scanTimeoutMs) ?? TIMEOUT_MS, ids.length * DETAIL_TIMEOUT_PER_ITEM_MS)
+  running = true
+  try {
+    let pending = ''
+    let fetched = 0
+    let failed = 0
+    const outcome = await spawnOnce({
+      command,
+      argv: buildDetailArgv({ ...cfg, collectScript: script }, ids),
+      cwd: dirname(script),
+      timeoutMs,
+      onStdout: (chunk) => {
+        pending += chunk
+        const parts = pending.split(/\r?\n/)
+        pending = parts.pop() ?? ''
+        for (const line of parts) {
+          if (/^\s*\[DETAIL\]/.test(line)) fetched += 1
+          else if (/^\s*\[FAIL\]/.test(line)) failed += 1
+          else continue
+          notifySafely(onProgress, { fetched, failed, total: ids.length })
+        }
+      },
+    })
+    const parsed = parseDetailLines(outcome.stdout)
+    let error = null
+    if (outcome.error === 'spawn_failed') error = `起不了采集进程：${String(outcome.stderr || '').trim().slice(0, 200)}`
+    else if (outcome.timedOut) error = `详情抓取超时（${timeoutMs} ms），已终止`
+    else if (outcome.code !== 0) error = `采集进程退出码 ${outcome.code}`
+    return { requested: ids.length, ...parsed, elapsedMs: Date.now() - startedAt, error }
+  } finally {
+    running = false
+  }
+}
+
 /** 仅供测试：暴露 argv 构造，钉死「必须带 --data-dir」这条约束。 */
-export const buildArgvForTest = buildArgv
\ No newline at end of file
+export const buildArgvForTest = buildArgv
+export const buildDetailArgvForTest = buildDetailArgv
\ No newline at end of file
````

- [ ] **Step 6: 新建 `lib/details.js`**

````js
/**
 * 详情抓取预算（纯函数）：决定这一轮把哪些商品交给 collect.py --details。
 *
 * 规则（设计文档 5.2）：
 *   首轮（课题样本里还没有任何详情）：直接竞品按想要数取 Top 20，不足用替代形态补。
 *   之后：只抓新出现的直接竞品（最多 20 条）+ 复查想要数 Top 5 里今天还没抓过的（拿浏览、想要的新值）。
 */

export const DETAIL_BUDGET = Object.freeze({ first: 20, fresh: 20, recheck: 5 })

/** 想要数降序（缺想要数的排最后） */
const byWant = (a, b) => (Number(b.want) || 0) - (Number(a.want) || 0)

/**
 * @param {Array<{itemId:string, class:string, want:number|null}>} items 已判定的课题样本
 * @param {(itemId:string) => ({fetchedAt:string}|null)} detailOf 查已有详情
 * @param {string} today 今天 YYYY-MM-DD（复查时跳过今天已抓过的）
 * @param {{first:number, fresh:number, recheck:number}} [budget]
 * @returns {{round:'first'|'incremental', itemIds:string[], fresh:string[], recheck:string[]}}
 */
export function pickDetailTargets(items, detailOf, today, budget = DETAIL_BUDGET) {
  const list = (Array.isArray(items) ? items : []).filter((it) => it && it.itemId)
  const direct = list.filter((it) => it.class === 'direct').sort(byWant)
  const has = (it) => Boolean(detailOf(it.itemId))

  if (!list.some(has)) {
    const alternative = list.filter((it) => it.class === 'alternative').sort(byWant)
    const ids = [...direct, ...alternative].slice(0, budget.first).map((it) => it.itemId)
    return { round: 'first', itemIds: ids, fresh: ids, recheck: [] }
  }

  const fresh = direct.filter((it) => !has(it)).slice(0, budget.fresh).map((it) => it.itemId)
  const recheck = direct
    .slice(0, budget.recheck)
    .filter((it) => {
      const d = detailOf(it.itemId)
      return d && String(d.fetchedAt || '').slice(0, 10) !== today
    })
    .map((it) => it.itemId)
  return { round: 'incremental', itemIds: [...new Set([...fresh, ...recheck])], fresh, recheck }
}
````

- [ ] **Step 7: 运行，确认通过**

```powershell
node tests/details-test.mjs
node tests/snapshot-title-test.mjs
node tests/smoke.mjs
```

Expected：`details-test ok`；`snapshot-title-test ok`；smoke 以「全部通过」结束。

- [ ] **Step 8: 登记测试并提交**

`package.json` 的 `scripts.test` 里，在 ` && python tests/collect-details-test.py` 之前插入 ` && node tests/details-test.mjs`。

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/store.js','lib/collect.js','lib/details.js','tests/fixtures/fake-collect.mjs','tests/details-test.mjs','package.json') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 详情读取器、runDetails 流式进度与首轮/增量详情预算" -- $files
```

---

### Task 3: 课题分析纯函数

**Files:**
- Create: `lib/analysis.js`、`tests/analysis-test.mjs`
- Modify: `package.json`（`scripts.test`）

**Interfaces:**
- Consumes：`metrics.js` 现有的 `changeRate`、`median`、`percentile`；Task 2 的 `Detail` 形状（商品上的 `item.detail`）。
- Produces：
  - `deriveItem(item, now) -> { ageDays, dailyWant, conv }`（无详情全为 `null`）
  - `deliveryOf(text)`、`pitchOf(text)`、`scoreTopic(m) -> { score, partial, calibrating: true, breakdown: [{key, label, weight, score, evidence}] }`
  - `buildTopicAnalysis({ items, keywords, history: Map<itemId, [{day, want}]>, days: [{day, items}], now }) -> { counts{direct, alternative, detail}, kpis{wantTotal, dailyWant, conv, sellers, top3, price, newSellers, newItems, wantDelta, alt}, ageGroups, publishMonths, priceBands, keywords, sellers, trend{latest, previous, changes, days}, quality{direct, detail, partial, notes}, score, items }`
  - 每个 kpi：`{ key, label, value, unit: 'int'|'num'|'pct'|'money', formula, cover, itemIds, sub }`；`pct` 的 value 是 0–1 小数。
  - 每个卖家：`{ name, itemIds, count, wantSum, share, priceMedian, type: '专营'|'铺货'|null, stock, soldTotal, good, bad, registerAt, sold, soldNum, rating, firstPublishedAt, isNew, delivery, pitch, topTitle }`

- [ ] **Step 1: 写失败的测试（数字都是手算的）**

写入 `tests/analysis-test.mjs`：

````js
// 课题分析纯函数：派生字段、5.4 指标、分组、卖家卡片、环比、5 维机会分。
import assert from 'node:assert/strict'
import { buildTopicAnalysis, deliveryOf, deriveItem, pitchOf, scoreTopic } from '../lib/analysis.js'

const NOW = Date.parse('2026-12-18T12:00:00')
/** 造一条带详情的直接竞品 */
const det = (publishedAt, browse, want, extra = {}) => ({ publishedAt, browse, want, ...extra })

/* 1. 派生字段 */
assert.deepEqual(deriveItem({ want: 45, detail: det('2026-11-25T19:51:22', 712, 45) }, NOW), { ageDays: 22, dailyWant: 2.05, conv: 0.0632 })
assert.deepEqual(deriveItem({ want: 3, detail: det('2026-12-18T08:00:00', 0, 3) }, NOW), { ageDays: 1, dailyWant: 3, conv: null }, '当天上架按 1 天；浏览 0 不算转化率')
assert.deepEqual(deriveItem({ want: 3, detail: null }, NOW), { ageDays: null, dailyWant: null, conv: null })

/* 2. 规则归类与卖点 */
assert.equal(deliveryOf('小程序代上架 资料齐当天提交'), '远程代操作')
assert.equal(deliveryOf('企业主体资质出租'), '提供账号资质')
assert.equal(deliveryOf('上架全流程视频教程'), '教程指导')
assert.equal(deliveryOf('随便什么'), '其他')
assert.deepEqual(pitchOf('【审核不过不收费】小程序代上架「当天提交」[类目咨询]【审核不过不收费】'), ['审核不过不收费', '当天提交', '类目咨询'])

/* 3. 主入口 */
const items = [
  { itemId: '1', title: '【被拒免费改】小程序代上架', price: 99, want: 300, seller: '码上上架', keywords: ['小程序代上架'], class: 'direct',
    detail: det('2026-10-01T00:00:00', 6000, 300, { soldNum: 200, sold: '200+', rating: '99%', sellerItemCount: 38, sellerSoldTotal: 1260, sellerGood: 412, sellerBad: 3, sellerRegisterAt: '2021-04-01', description: '远程代操作，当天提交' }) },
  { itemId: '2', title: '小程序代提审', price: 39, want: 40, seller: '码上上架', keywords: ['小程序代上架', 'APP代上架'], class: 'direct',
    detail: det('2026-12-13T00:00:00', 400, 40) },
  { itemId: '3', title: 'APP代上架 全渠道', price: 299, want: 180, seller: '安卓上架工作室', keywords: ['APP代上架'], class: 'direct',
    detail: det('2026-12-10T00:00:00', 3600, 180, { soldNum: 100, sellerItemCount: 412 }) },
  { itemId: '4', title: '网站代部署', price: 30, want: 20, seller: '运维老王', keywords: ['网站代部署'], class: 'direct', detail: null },
  { itemId: '5', title: 'iOS 代上架', price: null, want: null, seller: '', keywords: ['APP代上架'], class: 'direct', detail: null },
  { itemId: '6', title: '小程序上架教程', price: 9.9, want: 420, seller: '阿杰', keywords: ['小程序代上架'], class: 'alternative', detail: null },
  { itemId: '7', title: '小程序源码', price: 19, want: 230, seller: '源码超市', keywords: ['小程序代上架'], class: 'irrelevant', detail: null },
]
const history = new Map([
  ['1', [{ day: '2026-12-17', want: 290 }, { day: '2026-12-18', want: 300 }]],
  ['3', [{ day: '2026-12-17', want: 176 }, { day: '2026-12-18', want: 180 }]],
  ['4', [{ day: '2026-12-18', want: 20 }]],
])
const days = [
  { day: '2026-12-17', items: items.slice(0, 3) },
  { day: '2026-12-18', items: items.slice(0, 4) },
]
const a = buildTopicAnalysis({
  items,
  keywords: [{ word: '小程序代上架', role: 'core' }, { word: 'APP代上架', role: 'core' }, { word: '网站代部署', role: 'adjacent' }],
  history,
  days,
  now: NOW,
})
assert.deepEqual(a.counts, { direct: 5, alternative: 1, detail: 3 })
assert.equal(a.kpis.wantTotal.value, 540, '想要合计只算直接竞品、跳过缺想要的')
assert.equal(a.kpis.wantTotal.cover, '4 / 5 条有想要数')
assert.deepEqual(a.kpis.wantTotal.itemIds, ['1', '2', '3', '4'])
// 上架天数 78 / 5 / 8 → 日均 3.85 / 8 / 22.5，中位 8
assert.equal(a.kpis.dailyWant.value, 8)
assert.equal(a.kpis.dailyWant.cover, '详情覆盖 3 / 5 条')
assert.equal(a.kpis.conv.value, 0.05, '转化率 0.05 / 0.1 / 0.05 → 中位 0.05')
assert.equal(a.kpis.sellers.value, 3, '空昵称不算卖家')
assert.equal(a.kpis.top3.value, 1)
assert.equal(a.kpis.top3.cover, '码上上架 63% · 安卓上架工作室 33% · 运维老王 4%')
assert.equal(a.kpis.price.value, 69)
assert.equal(a.kpis.price.sub, 'P25 36.75 · P75 149')
assert.equal(a.kpis.newSellers.value, 1, '只有安卓上架工作室最早商品在 30 天内')
assert.deepEqual(a.kpis.newSellers.itemIds, ['3'])
assert.equal(a.kpis.newItems.value, 2)
assert.equal(a.kpis.newItems.sub, '其中 2 条已有想要')
assert.equal(a.kpis.wantDelta.value, 7, '增量 10 与 4 → 中位 7；只有一次采集的不参与')
assert.deepEqual(a.kpis.wantDelta.itemIds, ['1', '3'])
assert.equal(a.kpis.alt.value, 1)
assert.equal(a.kpis.alt.sub, '想要合计 420')

assert.deepEqual(a.ageGroups.map((g) => [g.key, g.count, g.dailyWantMedian]), [['0-7', 1, 8], ['8-30', 1, 22.5], ['31-90', 1, 3.85], ['91-', 0, null]])
assert.deepEqual(a.priceBands.map((b) => b.count), [0, 2, 1, 1, 0, 0], '价格带左闭右开，缺价格的不计')
assert.deepEqual(a.keywords.map((k) => [k.word, k.direct, k.unique, k.wantTotal]), [['小程序代上架', 2, 1, 340], ['APP代上架', 3, 2, 220], ['网站代部署', 1, 1, 20]])
assert.deepEqual(a.publishMonths.filter((m) => m.count).map((m) => [m.label, m.count]), [['2026-10', 1], ['2026-12', 2]])

const [s1, s2] = a.sellers
assert.equal(s1.name, '码上上架')
assert.deepEqual([s1.count, s1.wantSum, s1.share, s1.type, s1.soldNum, s1.isNew], [2, 340, 0.6296, '专营', 200, false])
assert.equal(s1.delivery, '远程代操作')
assert.deepEqual(s1.pitch, ['被拒免费改'])
assert.deepEqual([s2.name, s2.type, s2.isNew], ['安卓上架工作室', '铺货', true], '在售 > 200 件是铺货型')

assert.deepEqual(a.trend.changes, { direct: 33.3, sellers: 50, priceMedian: -30.3, wantTotal: 3.8 })
assert.equal(a.quality.partial, true, '直接竞品 < 10 → 样本不足')
assert.equal(a.quality.notes.length, 2)
assert.equal(a.items.length, 6, '返回直接竞品 + 替代形态（带派生字段），无关不返回')

/* 4. 机会分：85×30 + 100×20 + 42×25 + 100×15 + 70×10 = 78 */
assert.equal(a.score.score, 78)
assert.equal(a.score.partial, true)
assert.equal(a.score.calibrating, true)
assert.deepEqual(a.score.breakdown.map((b) => [b.key, b.score]), [['demand', 85], ['momentum', 100], ['competition', 42], ['price', 100], ['entry', 70]])

/* 5. 缺数据的维度不参与：只有价格时按 15 分权重折算 */
const thin = scoreTopic({ priceMedian: 25, newItems: 0, newItemsWithWant: 0, detailCount: 0, sellers: 0 })
assert.deepEqual(thin.breakdown.map((b) => b.key), ['price'])
assert.equal(thin.score, 50)
assert.equal(thin.partial, true)
assert.equal(scoreTopic({ newItems: 0, newItemsWithWant: 0, detailCount: 0, sellers: 0 }).score, null)

/* 6. 空课题不抛 */
const empty = buildTopicAnalysis({ now: NOW })
assert.equal(empty.kpis.wantTotal.value, null)
assert.equal(empty.score.score, null)
assert.equal(empty.trend.previous, null)

console.log('analysis-test ok')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/analysis-test.mjs
```

Expected：`Error [ERR_MODULE_NOT_FOUND]: Cannot find module` 指向 `lib/analysis.js`。

- [ ] **Step 3: 新建 `lib/analysis.js`**

````js
/**
 * 课题分析（纯函数，禁止 IO）：课题样本 + 详情 + 想要历史 → 设计文档 5.4 的全部指标与 5.5 的机会分。
 *
 * 口径约定：
 *   - 核心指标只算「直接竞品」；替代形态单独一张卡，不混入。
 *   - 想要合计、价格、卖家数用搜索页数据（每条都有）；日均想要、转化率、上架时间用详情（抓过才有），
 *     并在 cover 里写明覆盖率。
 *   - 算不出就是 null，绝不补 0。
 *   - 每个指标都带 itemIds，界面据此列出「参与计算的商品」。
 */

import { changeRate, median, percentile } from './metrics.js'

const DAY_MS = 86_400_000

/** 机会分权重（设计文档 5.5，初版待用真实课题校准） */
export const TOPIC_WEIGHTS = Object.freeze({ demand: 30, momentum: 20, competition: 25, price: 15, entry: 10 })

/** 样本不足阈值：直接竞品 < 10 或详情 < 5 → partial */
export const MIN_TOPIC_SAMPLE = Object.freeze({ direct: 10, detail: 5 })

/** 上架时长分组（天，闭区间） */
export const AGE_GROUPS = Object.freeze([
  { key: '0-7', label: '7 天内', lo: 0, hi: 7 },
  { key: '8-30', label: '8–30 天', lo: 8, hi: 30 },
  { key: '31-90', label: '31–90 天', lo: 31, hi: 90 },
  { key: '91-', label: '90 天以上', lo: 91, hi: Infinity },
])

/** 价格带（元，左闭右开） */
export const PRICE_BANDS = Object.freeze([
  { key: '<30', lo: 0, hi: 30 },
  { key: '30–80', lo: 30, hi: 80 },
  { key: '80–150', lo: 80, hi: 150 },
  { key: '150–300', lo: 150, hi: 300 },
  { key: '300–600', lo: 300, hi: 600 },
  { key: '>600', lo: 600, hi: Infinity },
])

/** 铺货型卖家：在售超过这个数 */
export const BULK_SELLER_ITEMS = 200

const isNum = (v) => typeof v === 'number' && Number.isFinite(v)
const toNum = (v) => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v))
const round = (v, d = 2) => (isNum(v) ? Number(v.toFixed(d)) : null)
const sum = (list) => list.reduce((a, b) => a + b, 0)
const ids = (list) => list.map((it) => it.itemId)

/**
 * 单条商品的派生字段（详情抽屉与指标共用）。
 * 上架天数 = max(1, 今天 − 发布日)；日均想要与转化率都用详情里同一时刻的想要 / 浏览。
 * @param {{want?:number|null, detail?:object|null}} item
 * @param {number} now 毫秒时间戳
 * @returns {{ageDays:number|null, dailyWant:number|null, conv:number|null}}
 */
export function deriveItem(item, now) {
  const d = item && item.detail
  if (!d) return { ageDays: null, dailyWant: null, conv: null }
  const published = Date.parse(String(d.publishedAt || ''))
  const ageDays = Number.isFinite(published) ? Math.max(1, Math.floor((now - published) / DAY_MS)) : null
  const want = toNum(d.want) ?? toNum(item.want)
  const browse = toNum(d.browse)
  return {
    ageDays,
    dailyWant: ageDays !== null && want !== null ? round(want / ageDays) : null,
    conv: browse && browse > 0 && want !== null ? round(want / browse, 4) : null,
  }
}

/** 规则归类交付方式（AI 归类留到第 3 期结论草稿一起做） */
export function deliveryOf(text) {
  const t = String(text || '')
  if (/远程|代操作|代提交|代上架|代发布|代上线|代部署|代办|代做|帮你/.test(t)) return '远程代操作'
  if (/账号|资质|主体|执照|企业认证/.test(t)) return '提供账号资质'
  if (/教程|指导|教学|手把手|课程/.test(t)) return '教程指导'
  return '其他'
}

/** 卖点原句：标题与正文里【】「」[] 包起来的短句，最多 3 条 */
export function pitchOf(text) {
  const out = []
  for (const m of String(text || '').matchAll(/[【「\[]([^】」\]\n]{2,16})[】」\]]/g)) {
    const s = m[1].trim()
    if (s && !out.includes(s)) out.push(s)
    if (out.length >= 3) break
  }
  return out
}

/** 一组商品的想要合计（只算有想要数的） */
function wantSum(items) {
  return sum(items.map((it) => toNum(it.want)).filter(isNum))
}

/** 按卖家昵称分组（空昵称不计）→ 按想要合计降序的卖家列表 */
function groupSellers(direct, totalWant, now) {
  const map = new Map()
  for (const it of direct) {
    const name = String(it.seller || '').trim()
    if (!name) continue
    if (!map.has(name)) map.set(name, [])
    map.get(name).push(it)
  }
  const list = [...map.entries()].map(([name, items]) => {
    const withDetail = items.filter((it) => it.detail)
    const profile = withDetail[0] ? withDetail[0].detail : null
    const soldNums = withDetail.map((it) => toNum(it.detail.soldNum)).filter(isNum)
    const soldBest = withDetail
      .filter((it) => isNum(toNum(it.detail.soldNum)))
      .sort((a, b) => toNum(b.detail.soldNum) - toNum(a.detail.soldNum))[0]
    const published = withDetail.map((it) => Date.parse(String(it.detail.publishedAt || ''))).filter(Number.isFinite)
    const stock = profile ? toNum(profile.sellerItemCount) : null
    const texts = items.map((it) => `${it.title || ''}\n${(it.detail && it.detail.description) || ''}`).join('\n')
    const ws = wantSum(items)
    return {
      name,
      itemIds: ids(items),
      count: items.length,
      wantSum: ws,
      share: totalWant > 0 ? round(ws / totalWant, 4) : null,
      priceMedian: median(items.map((it) => toNum(it.price)).filter(isNum)),
      type: stock === null ? null : stock > BULK_SELLER_ITEMS ? '铺货' : '专营',
      stock,
      soldTotal: profile ? toNum(profile.sellerSoldTotal) : null,
      good: profile ? toNum(profile.sellerGood) : null,
      bad: profile ? toNum(profile.sellerBad) : null,
      registerAt: profile ? String(profile.sellerRegisterAt || '') : '',
      sold: soldBest ? String(soldBest.detail.sold || '') : '',
      soldNum: soldNums.length ? Math.max(...soldNums) : null,
      rating: soldBest ? String(soldBest.detail.rating || '') : '',
      firstPublishedAt: published.length ? new Date(Math.min(...published)).toISOString().slice(0, 10) : '',
      isNew: published.length ? now - Math.min(...published) <= 30 * DAY_MS : null,
      delivery: deliveryOf(texts),
      pitch: pitchOf(texts),
      topTitle: String(([...items].sort((a, b) => (toNum(b.want) || 0) - (toNum(a.want) || 0))[0] || {}).title || ''),
    }
  })
  return list.sort((a, b) => b.wantSum - a.wantSum || b.count - a.count)
}

/** 指标卡：value 是原始数值，unit 告诉前端怎么格式化（int / money / pct / num） */
function kpi(key, label, value, unit, formula, cover, itemIds, sub = '') {
  return { key, label, value: isNum(value) ? value : null, unit, formula, cover, itemIds, sub }
}

/** 课题级每日对比：最近两天的直接竞品数、卖家数、价格中位、想要合计 */
function buildTrend(days) {
  const list = (Array.isArray(days) ? days : []).filter((d) => d && d.day).sort((a, b) => (a.day < b.day ? -1 : 1))
  const view = (d) => {
    const items = d.items || []
    return {
      day: d.day,
      direct: items.length,
      sellers: new Set(items.map((it) => String(it.seller || '').trim()).filter(Boolean)).size,
      priceMedian: median(items.map((it) => toNum(it.price)).filter(isNum)),
      wantTotal: wantSum(items),
    }
  }
  if (list.length < 2) return { latest: list.length ? view(list[list.length - 1]) : null, previous: null, changes: null, days: list.length }
  const latest = view(list[list.length - 1])
  const previous = view(list[list.length - 2])
  const changes = Object.fromEntries(['direct', 'sellers', 'priceMedian', 'wantTotal'].map((k) => [k, changeRate(latest[k], previous[k])]))
  return { latest, previous, changes, days: list.length }
}

/** 按月统计发布时间：最近 12 个月逐月，更早的并成一根柱 */
function publishMonths(withPub, now) {
  const end = new Date(now)
  const months = []
  for (let i = 11; i >= 0; i -= 1) {
    const d = new Date(end.getFullYear(), end.getMonth() - i, 1)
    months.push(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`)
  }
  const buckets = new Map([['更早', []], ...months.map((m) => [m, []])])
  for (const it of withPub) {
    const m = String(it.detail.publishedAt).slice(0, 7)
    buckets.get(buckets.has(m) ? m : '更早').push(it)
  }
  return [...buckets.entries()].map(([label, list]) => ({ label, count: list.length, itemIds: ids(list) }))
}

/**
 * 5 维机会分（0–100）。缺数据的维度不参与，权重和 < 100 或样本不足时 partial。
 * @returns {{score:number|null, partial:boolean, calibrating:true, breakdown:Array}}
 */
export function scoreTopic(m) {
  const breakdown = []
  const add = (key, label, normalized, evidence) => {
    breakdown.push({ key, label, weight: TOPIC_WEIGHTS[key], score: Math.round(Math.min(1, Math.max(0, normalized)) * 100), evidence })
  }
  const parts = []
  if (isNum(m.dailyWant)) parts.push([Math.min(1, m.dailyWant / 1), 0.6])
  if (isNum(m.conv)) parts.push([Math.min(1, m.conv / 0.08), 0.4])
  if (parts.length) {
    const w = sum(parts.map((p) => p[1]))
    add('demand', '需求强度', sum(parts.map(([v, k]) => v * k)) / w,
      `日均想要中位 ${isNum(m.dailyWant) ? m.dailyWant : '—'} · 转化率 ${isNum(m.conv) ? `${round(m.conv * 100, 1)}%` : '—'}`)
  }
  const ratio = m.newItems > 0 ? m.newItemsWithWant / m.newItems : m.detailCount > 0 ? 0 : null
  if (isNum(m.wantDelta)) {
    add('momentum', '需求走势', (m.wantDelta > 0 ? 0.5 : 0) + (ratio ?? 0) * 0.5,
      `单品想要增量中位 ${m.wantDelta} · 近 30 天上架 ${m.newItems} 条，${m.newItemsWithWant} 条已有想要`)
  } else if (ratio !== null) {
    add('momentum', '需求走势', ratio, `近 30 天上架 ${m.newItems} 条，${m.newItemsWithWant} 条已有想要（暂无单品增量）`)
  }
  if (m.sellers > 0 && isNum(m.top3)) {
    add('competition', '竞争格局', (1 - m.top3) * 0.5 + (1 - Math.min(1, Math.log10(m.sellers) / 3)) * 0.5,
      `${m.sellers} 个卖家 · 头部 3 家占 ${round(m.top3 * 100, 0)}%`)
  }
  if (isNum(m.priceMedian)) add('price', '价格空间', Math.min(1, m.priceMedian / 50), `价格中位 ¥${m.priceMedian}`)
  if (isNum(m.headSold)) add('entry', '进入门槛', 1 - Math.min(1, m.headSold / 500), `头部 3 家已售中位 ${m.headSold}`)
  const weightSum = sum(breakdown.map((b) => b.weight))
  const earned = sum(breakdown.map((b) => (b.score / 100) * b.weight))
  return {
    score: weightSum ? Math.round((earned / weightSum) * 100) : null,
    partial: weightSum < 100 || Boolean(m.samplePartial),
    calibrating: true,
    breakdown,
  }
}

/**
 * 课题分析主入口。
 * @param {object} input
 * @param {Array} input.items 课题样本（已判定）：{ itemId, title, price, want, seller, keywords[], class, detail|null }
 * @param {Array<{word:string, role:string}>} input.keywords 启用的搜索词
 * @param {Map<string, Array<{day:string, want:number|null}>>} input.history itemId → 按天升序的想要数
 * @param {Array<{day:string, items:Array}>} input.days 课题级每日直接竞品（环比用）
 * @param {number} input.now 毫秒时间戳
 */
export function buildTopicAnalysis({ items = [], keywords = [], history = new Map(), days = [], now = Date.now() } = {}) {
  const all = items.map((it) => ({ ...it, ...deriveItem(it, now) }))
  const direct = all.filter((it) => it.class === 'direct')
  const alternative = all.filter((it) => it.class === 'alternative')
  const withDetail = direct.filter((it) => it.detail)
  const withPub = withDetail.filter((it) => it.ageDays !== null)
  const withWant = direct.filter((it) => isNum(toNum(it.want)))
  const withPrice = direct.filter((it) => isNum(toNum(it.price)))
  const withConv = direct.filter((it) => isNum(it.conv))
  const totalWant = wantSum(direct)
  const sellers = groupSellers(direct, totalWant, now)
  const top3 = sellers.slice(0, 3)
  const top3Share = totalWant > 0 && top3.length ? round(sum(top3.map((s) => s.wantSum)) / totalWant, 4) : null
  const prices = withPrice.map((it) => toNum(it.price))
  const newItems = withPub.filter((it) => it.ageDays <= 30)
  const newItemsWithWant = newItems.filter((it) => (toNum(it.want) || 0) > 0)
  const newSellers = sellers.filter((s) => s.isNew === true)
  const sellersWithPub = sellers.filter((s) => s.isNew !== null)
  const deltas = []
  const deltaItems = []
  for (const it of direct) {
    const rows = (history.get(it.itemId) || []).filter((r) => isNum(toNum(r.want)))
    if (rows.length < 2) continue
    deltas.push(toNum(rows[rows.length - 1].want) - toNum(rows[rows.length - 2].want))
    deltaItems.push(it)
  }
  const headSoldList = top3.map((s) => s.soldNum).filter(isNum)
  const dailyWant = median(withPub.map((it) => it.dailyWant).filter(isNum))
  const conv = median(withConv.map((it) => it.conv))
  const wantDelta = deltas.length ? median(deltas) : null
  const priceMedian = median(prices)
  const detailCover = `详情覆盖 ${withDetail.length} / ${direct.length} 条`

  const kpis = {
    wantTotal: kpi('wantTotal', '想要合计（直接竞品）', withWant.length ? totalWant : null, 'int',
      '直接竞品「N人想要」求和；解析不出想要数的不计入', `${withWant.length} / ${direct.length} 条有想要数`, ids(withWant), `${direct.length} 条样本`),
    dailyWant: kpi('dailyWant', '日均想要中位数', dailyWant, 'num',
      '每条：想要 ÷ max(1, 今天 − 发布日)，再取中位数；只算抓过详情的商品', detailCover, ids(withPub), `按发布时间折算 · 详情 ${withPub.length}/${direct.length}`),
    conv: kpi('conv', '想要转化率中位数', conv, 'pct',
      '每条：想要 ÷ 浏览量（浏览量为 0 不参与），再取中位数', detailCover, ids(withConv), '想要 ÷ 浏览量'),
    sellers: kpi('sellers', '去重卖家数', sellers.length, 'int',
      '直接竞品按卖家昵称去重', `${direct.length} 条商品 → ${sellers.length} 个卖家`, ids(direct), `${direct.length} 条商品来自 ${sellers.length} 个卖家`),
    top3: kpi('top3', '头部 3 家集中度', top3Share, 'pct',
      '想要最多的 3 个卖家的想要之和 ÷ 想要合计', top3.map((s) => `${s.name} ${round((s.share || 0) * 100, 0)}%`).join(' · ') || '—',
      top3.flatMap((s) => s.itemIds), '头部 3 家占全部想要的比例'),
    price: kpi('price', '价格中位', priceMedian, 'money',
      '直接竞品价格的 P50（线性插值），同时给 P25 / P75', `${withPrice.length} / ${direct.length} 条有价格`, ids(withPrice),
      `P25 ${percentile(prices, 0.25) ?? '—'} · P75 ${percentile(prices, 0.75) ?? '—'}`),
    newSellers: kpi('newSellers', '近 30 天新进场卖家', sellersWithPub.length ? newSellers.length : null, 'int',
      '卖家在本课题里最早的商品发布于 30 天内', `依赖发布时间：${sellersWithPub.length} / ${sellers.length} 个卖家有详情`,
      newSellers.flatMap((s) => s.itemIds), sellers.length ? `占卖家数 ${round((newSellers.length / sellers.length) * 100, 0)}%` : ''),
    newItems: kpi('newItems', '近 30 天上架商品', withPub.length ? newItems.length : null, 'int',
      '发布时间在 30 天内的直接竞品', detailCover, ids(newItems), `其中 ${newItemsWithWant.length} 条已有想要`),
    wantDelta: kpi('wantDelta', '单品想要增量', wantDelta, 'num',
      '同一商品相邻两次采集的想要数之差，取中位数', deltaItems.length ? `${deltaItems.length} 条有两次以上采集` : '需要第 2 次采集',
      ids(deltaItems), deltaItems.length ? `${deltaItems.length} 条可比` : '需要第 2 次采集'),
    alt: kpi('alt', '替代形态', alternative.length, 'int',
      '判为替代形态的商品（教程、开发一条龙、模板等），不计入核心指标', `${alternative.length} 条`, ids(alternative),
      `想要合计 ${wantSum(alternative)}`),
  }

  const ageGroups = AGE_GROUPS.map((g) => {
    const list = withPub.filter((it) => it.ageDays >= g.lo && it.ageDays <= g.hi)
    return {
      key: g.key,
      label: g.label,
      count: list.length,
      wantMedian: median(list.map((it) => toNum(it.want)).filter(isNum)),
      dailyWantMedian: median(list.map((it) => it.dailyWant).filter(isNum)),
      itemIds: ids(list),
    }
  })
  const priceBands = PRICE_BANDS.map((b) => {
    const list = withPrice.filter((it) => toNum(it.price) >= b.lo && toNum(it.price) < b.hi)
    return { key: b.key, count: list.length, itemIds: ids(list) }
  })
  const keywordRows = keywords.map((k) => {
    const hit = direct.filter((it) => (it.keywords || []).includes(k.word))
    const unique = hit.filter((it) => (it.keywords || []).length === 1)
    return { word: k.word, role: k.role || 'core', direct: hit.length, unique: unique.length, wantTotal: wantSum(hit), itemIds: ids(hit) }
  })

  const notes = []
  if (direct.length < MIN_TOPIC_SAMPLE.direct) notes.push(`直接竞品只有 ${direct.length} 条（少于 ${MIN_TOPIC_SAMPLE.direct}），指标照算但不稳。`)
  if (withDetail.length < MIN_TOPIC_SAMPLE.detail) notes.push(`抓过详情的直接竞品只有 ${withDetail.length} 条（少于 ${MIN_TOPIC_SAMPLE.detail}），日均想要、转化率、上架时间仅供参考。`)
  if (!deltaItems.length) notes.push('还没有两次以上的采集，单品想要增量与环比要等下一轮。')
  const quality = {
    direct: direct.length,
    detail: withDetail.length,
    partial: direct.length < MIN_TOPIC_SAMPLE.direct || withDetail.length < MIN_TOPIC_SAMPLE.detail,
    notes,
  }

  const score = scoreTopic({
    dailyWant,
    conv,
    wantDelta,
    newItems: newItems.length,
    newItemsWithWant: newItemsWithWant.length,
    detailCount: withDetail.length,
    sellers: sellers.length,
    top3: top3Share,
    priceMedian,
    headSold: headSoldList.length ? median(headSoldList) : null,
    samplePartial: quality.partial,
  })

  return {
    counts: { direct: direct.length, alternative: alternative.length, detail: withDetail.length },
    kpis,
    ageGroups,
    publishMonths: publishMonths(withPub, now),
    priceBands,
    keywords: keywordRows,
    sellers,
    trend: buildTrend(days),
    quality,
    score,
    items: all.filter((it) => it.class === 'direct' || it.class === 'alternative'),
  }
}
````

- [ ] **Step 4: 运行，确认通过**

```powershell
node tests/analysis-test.mjs
```

Expected：`analysis-test ok`。

- [ ] **Step 5: 登记测试并提交**

`package.json` 的 `scripts.test` 里，在 ` && python tests/collect-details-test.py` 之前插入 ` && node tests/analysis-test.mjs`。

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/analysis.js','tests/analysis-test.mjs','package.json') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 课题分析纯函数（10 个指标、分布、头部卖家、环比、5 维机会分）" -- $files
```

---

### Task 4: 采集任务编排

**Files:**
- Create: `lib/topic-jobs.js`、`tests/topic-jobs-test.mjs`
- Modify: `package.json`（`scripts.test`）

**Interfaces:**
- Consumes：三个注入函数，形状见下（Task 5 用真实实现注入）。
- Produces：`MAX_JOBS = 20`；`createTopicJobs({ search(topic), judge(topic), pickTargets(topic, items), fetchDetails(itemIds, onProgress), now? }) -> { start(topic): Job, get(jobId): Job|null, latestFor(topicId): Job|null, wait(jobId): Promise<Job|null> }`。
  - `Job` = `{ id, topicId, topicName, status: 'running'|'ok'|'partial'|'error', phase: 'search'|'judge'|'detail'|'done', startedAt, finishedAt, search: {okCount, failCount, results}|null, judge: {mode, counts}|null, detail: {round, planned, fresh, recheck, fetched, failed, failedIds, error}|null, lines: string[], error: string|null }`
  - 已有任务在跑时 `start` 抛「采集任务进行中（…），等它结束再试」；搜索全部失败时 `status: 'error'`，不判定不抓详情。

- [ ] **Step 1: 写失败的测试**

写入 `tests/topic-jobs-test.mjs`：

````js
// 课题采集任务编排：三步顺序、进度、并发拒绝、失败落到 job.error。
import assert from 'node:assert/strict'
import { createTopicJobs } from '../lib/topic-jobs.js'

const topic = { id: 't1', need: '小程序代上架' }
const calls = []
let release = null
const jobs = createTopicJobs({
  search: async () => {
    calls.push('search')
    await new Promise((r) => { release = r })
    return { okCount: 2, failCount: 0, results: [{ status: 'ok' }, { status: 'ok' }] }
  },
  judge: async () => {
    calls.push('judge')
    return { mode: 'rule', items: [{ itemId: '1', class: 'direct' }], counts: { direct: 1, alternative: 0, irrelevant: 0 } }
  },
  pickTargets: (_t, items) => {
    calls.push(`pick:${items.length}`)
    return { round: 'first', itemIds: ['1', '2'], fresh: ['1', '2'], recheck: [] }
  },
  fetchDetails: async (ids, onProgress) => {
    calls.push(`details:${ids.join(',')}`)
    onProgress({ fetched: 1, failed: 0, total: 2 })
    return { fetched: ['1'], failed: [{ itemId: '2', reason: '详情为空' }], lines: ['[DETAIL] 1', '[FAIL] 2'], error: null }
  },
})

/* 1. start 立即返回 running；跑的时候第二个任务被拒 */
const started = jobs.start(topic)
assert.equal(started.status, 'running')
assert.equal(started.phase, 'search')
assert.throws(() => jobs.start(topic), /采集任务进行中/)
assert.equal(jobs.latestFor('t1').id, started.id)

/* 2. 跑完：三步顺序、详情计数、部分失败标 partial */
release()
const done = await jobs.wait(started.id)
assert.deepEqual(calls, ['search', 'judge', 'pick:1', 'details:1,2'])
assert.equal(done.status, 'partial', '有一条详情失败')
assert.equal(done.phase, 'done')
assert.deepEqual(done.judge, { mode: 'rule', counts: { direct: 1, alternative: 0, irrelevant: 0 } })
assert.deepEqual([done.detail.planned, done.detail.fetched, done.detail.failed], [2, 1, 1])
assert.deepEqual(done.detail.failedIds, ['2'])
assert.ok(done.finishedAt)

/* 3. 搜索全部失败：不判定、不抓详情，记 error；锁释放后可再开 */
const failing = createTopicJobs({
  search: async () => ({ okCount: 0, failCount: 1, results: [{ status: 'fail' }] }),
  judge: async () => { throw new Error('不该被调用') },
  pickTargets: () => { throw new Error('不该被调用') },
  fetchDetails: async () => { throw new Error('不该被调用') },
})
const f = await failing.wait(failing.start(topic).id)
assert.equal(f.status, 'error')
assert.match(f.error, /搜索全部失败/)
assert.equal(failing.start(topic).status, 'running', '失败后锁已释放')

/* 4. 没有要抓的详情：直接 ok */
const quiet = createTopicJobs({
  search: async () => ({ results: [{ status: 'ok' }] }),
  judge: async () => ({ mode: 'cache', items: [], counts: {} }),
  pickTargets: () => ({ round: 'incremental', itemIds: [], fresh: [], recheck: [] }),
  fetchDetails: async () => { throw new Error('不该被调用') },
})
const q = await quiet.wait(quiet.start(topic).id)
assert.equal(q.status, 'ok')
assert.equal(q.detail.planned, 0)
assert.equal(quiet.get('nope'), null)

console.log('topic-jobs-test ok')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/topic-jobs-test.mjs
```

Expected：`ERR_MODULE_NOT_FOUND` 指向 `lib/topic-jobs.js`。

- [ ] **Step 3: 新建 `lib/topic-jobs.js`**

````js
/**
 * 课题采集任务：搜索 → 判定 → 详情 三步在后台跑，前端拿 jobId 轮询进度。
 *
 * - 同一时刻只跑一个任务（采集器是浏览器自动化，串行）；第二个请求直接报错，不排队。
 * - 任务只存内存，保留最近 MAX_JOBS 个；宿主重启后丢失无妨，数据本身已落盘。
 * - 三步的具体实现由调用方注入，这里只管编排与状态，方便用假函数测试。
 */

export const MAX_JOBS = 20

/**
 * @param {object} deps
 * @param {(topic) => Promise<{results?: Array<{status:string}>, okCount?: number, failCount?: number}>} deps.search 搜索课题内启用的词
 * @param {(topic) => Promise<{mode:string, items:Array, counts:object}>} deps.judge 三分类
 * @param {(topic, items:Array) => {round:string, itemIds:string[], fresh:string[], recheck:string[]}} deps.pickTargets 选详情
 * @param {(itemIds:string[], onProgress:Function) => Promise<{fetched:string[], failed:Array, lines:string[], error:string|null}>} deps.fetchDetails 抓详情
 * @param {() => number} [deps.now]
 */
export function createTopicJobs({ search, judge, pickTargets, fetchDetails, now = () => Date.now() }) {
  const jobs = new Map()
  let seq = 0
  let active = null
  const iso = () => new Date(now()).toISOString()

  /** 对外只给拷贝，避免调用方改到内部状态 */
  const view = (job) => (job ? JSON.parse(JSON.stringify(job)) : null)

  /** 跑完三步；任何一步抛错都记到 job.error，不向外抛 */
  async function run(job, topic) {
    try {
      const searched = await search(topic)
      const results = Array.isArray(searched?.results) ? searched.results : []
      job.search = { okCount: searched?.okCount ?? 0, failCount: searched?.failCount ?? 0, results }
      if (results.length && !results.some((r) => r.status === 'ok' || r.status === 'partial')) {
        throw new Error('搜索全部失败，本轮不判定、不抓详情')
      }
      job.phase = 'judge'
      const judged = await judge(topic)
      job.judge = { mode: judged.mode, counts: judged.counts }
      job.phase = 'detail'
      const plan = pickTargets(topic, judged.items || [])
      job.detail = { round: plan.round, planned: plan.itemIds.length, fresh: plan.fresh.length, recheck: plan.recheck.length, fetched: 0, failed: 0, failedIds: [], error: null }
      if (plan.itemIds.length) {
        const res = await fetchDetails(plan.itemIds, (p) => {
          job.detail.fetched = p.fetched
          job.detail.failed = p.failed
        })
        job.detail.fetched = res.fetched.length
        job.detail.failed = res.failed.length
        job.detail.failedIds = res.failed.map((f) => f.itemId)
        job.detail.error = res.error || null
        job.lines.push(...(res.lines || []))
      }
      const searchPartial = results.some((r) => r.status !== 'ok' && r.status !== 'skipped')
      job.status = searchPartial || job.detail.failed || job.detail.error ? 'partial' : 'ok'
      job.phase = 'done'
    } catch (err) {
      job.status = 'error'
      job.error = String(err?.message || err)
    } finally {
      job.finishedAt = iso()
    }
  }

  return {
    /**
     * 开始一个任务，立即返回任务快照（status = running）。
     * @throws 已有任务在跑
     */
    start(topic) {
      if (active) throw new Error(`采集任务进行中（${active.topicName}），等它结束再试`)
      seq += 1
      const job = {
        id: `job-${now().toString(36)}-${seq}`,
        topicId: topic.id,
        topicName: topic.need,
        status: 'running',
        phase: 'search',
        startedAt: iso(),
        finishedAt: null,
        search: null,
        judge: null,
        detail: null,
        lines: [],
        error: null,
      }
      jobs.set(job.id, job)
      while (jobs.size > MAX_JOBS) jobs.delete(jobs.keys().next().value)
      active = job
      job.done = run(job, topic).finally(() => {
        active = null
      })
      return view({ ...job, done: undefined })
    },
    /** 按 jobId 取快照；没有返回 null */
    get(jobId) {
      const job = jobs.get(String(jobId || ''))
      return job ? view({ ...job, done: undefined }) : null
    },
    /** 某课题最近一个任务（进入采集页时恢复轮询用） */
    latestFor(topicId) {
      const list = [...jobs.values()].filter((j) => j.topicId === topicId)
      const job = list[list.length - 1]
      return job ? view({ ...job, done: undefined }) : null
    },
    /** 测试用：等某个任务跑完 */
    async wait(jobId) {
      const job = jobs.get(String(jobId || ''))
      if (job) await job.done
      return this.get(jobId)
    },
  }
}
````

- [ ] **Step 4: 运行，确认通过**

```powershell
node tests/topic-jobs-test.mjs
```

Expected：`topic-jobs-test ok`。

- [ ] **Step 5: 登记测试并提交**

`package.json` 的 `scripts.test` 里，在 ` && python tests/collect-details-test.py` 之前插入 ` && node tests/topic-jobs-test.mjs`。

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/topic-jobs.js','tests/topic-jobs-test.mjs','package.json') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 课题采集任务编排（搜索→判定→详情，可轮询）" -- $files
```

---

### Task 5: 后端接线与新 RPC

**Files:**
- Modify: `lib/index.js`、`package.json`（`scripts.test`）
- Create: `tests/topics-analysis-rpc-test.mjs`

**Interfaces:**
- Consumes：Task 2 `createDetails` / `runDetails` / `pickDetailTargets`；Task 3 `buildTopicAnalysis` / `deriveItem`；Task 4 `createTopicJobs`；现有 `topicPool`、`topicSubjects`、`payloadsOf`、`verdictLookup`、`judgeTopic`、`mergeTopicItems`、`collectRun`、`evaluateAll`、`cooldownLeftMs`。
- Produces（RPC，`POST /api/xianyu-hunter/rpc`，body `{action, ...}`）：
  - `topics.collect {id}` → `{ job }`（立即返回；无启用词、冷却中、已有任务时报错）
  - `topics.collectStatus {jobId}` 或 `{id}` → `{ job: Job|null }`（按课题取最近一个，用于重新进入采集页恢复）
  - `topics.analysis {id}` → `{ topicId, intentHash, unjudged, ...buildTopicAnalysis }`（只读判定缓存，不触发模型）
  - `topics.item {id, itemId}` → `{ item: {...样本, detail, title(有详情时用详情标题), summary, ageDays, dailyWant, conv}, history, judge }`
  - `topics.fetchDetail {id, itemId}` → 同 `topics.item`（同步抓一条；`itemId` 非纯数字报「商品 ID 不对」；没抓到时报采集器给的原因）
  - `topics.list` 里每个课题的 `score` / `scorePartial` 改为 5 维新口径；`detailCount` 计入 `details-*.jsonl`。
  - 插件配置新增可选 `collectPrefix: string[]`（替换 `uv run --with goofish-cli python` 前缀，测试用）。

- [ ] **Step 1: 写失败的测试（假采集器端到端）**

写入 `tests/topics-analysis-rpc-test.mjs`：

````js
// 第 2 期 RPC：topics.collect 任务轮询（假采集器）、topics.analysis、topics.item 详情字段、topics.fetchDetail。
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { Readable } from 'node:stream'
import { fileURLToPath } from 'node:url'
import { apply } from '../lib/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const dataDir = mkdtempSync(join(tmpdir(), 'xianyu-hunter-analysis-'))
const I2001 = { item_id: '2001', title: '微信小程序代上架 个人企业都可', price: '¥99', extra: '35人想要', seller_nick: '码上上架' }

// 假采集器的数据：两个词，2001 被两个词同时搜到
writeFileSync(join(dataDir, 'fake-search.json'), JSON.stringify({
  微信小程序代发布: [I2001, { item_id: '2002', title: '小程序上架全流程视频教程', price: '¥9.9', extra: '12人想要', seller_nick: '教程铺' }],
  APP代发布: [I2001, { item_id: '2003', title: 'APP应用商店代上架 华为小米vivo', price: '¥199', extra: '26人想要', seller_nick: '安卓上架工作室' }],
}))
writeFileSync(join(dataDir, 'fake-details.json'), JSON.stringify({
  2001: { title: '微信小程序代上架 个人企业都可 被拒免费改', browse: 700, want: 35, publishedAt: '2026-11-20T10:00:00', sold: '20+', soldNum: 20, sellerItemCount: 38, sellerNick: '码上上架' },
  2003: { browse: 520, want: 26, publishedAt: '2026-12-01T10:00:00', sellerItemCount: 412, sellerNick: '安卓上架工作室' },
}))
// 更早一天的快照：2001 当时 30 想要 → 单品想要增量 5
writeFileSync(join(dataDir, 'snapshots-2026-12-01.jsonl'), JSON.stringify({
  _keyword: '微信小程序代发布', _ts: '2026-12-01T08:00:00', reported_match_count: 20, items: [{ ...I2001, extra: '30人想要' }],
}) + '\n')

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  get: () => undefined, // 没有 llm：判定走规则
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

/* 1. 建课题（规则立题，不预检） */
const need = '微信小程序、APP、网站代发布'
const understood = await rpc({ action: 'topics.understand', need, probe: false })
const { topic } = await rpc({
  action: 'topics.create',
  need,
  intent: understood.intent,
  keywords: understood.keywords.map((k) => ({ ...k, enabled: k.word !== '网站代发布' })),
})

/* 2. topics.collect 立即返回任务，轮询到结束 */
const { job } = await rpc({ action: 'topics.collect', id: topic.id })
assert.equal(job.status, 'running')
let status = job
for (let i = 0; i < 100 && status.status === 'running'; i += 1) {
  await wait(100)
  status = (await rpc({ action: 'topics.collectStatus', jobId: job.id })).job
}
assert.equal(status.phase, 'done', status.error || '')
assert.equal(status.status, 'partial', '2002 没有假详情 → 有一条失败')
assert.deepEqual(status.judge.counts, { direct: 2, alternative: 1, irrelevant: 0 })
assert.equal(status.detail.round, 'first')
assert.deepEqual([status.detail.planned, status.detail.fetched, status.detail.failed], [3, 2, 1], '首轮：2 条直接竞品 + 1 条替代形态补位')
assert.equal((await rpc({ action: 'topics.collectStatus', id: topic.id })).job.id, job.id, '按课题取最近任务')

/* 3. 冷却：刚采完再采被拒 */
const again = await call({ action: 'topics.collect', id: topic.id })
assert.equal(again.ok, false)
assert.match(again.error, /采集冷却中/)

/* 4. topics.analysis */
const a = await rpc({ action: 'topics.analysis', id: topic.id })
assert.deepEqual(a.counts, { direct: 2, alternative: 1, detail: 2 })
assert.equal(a.unjudged, 0)
assert.equal(a.kpis.wantTotal.value, 61)
assert.equal(a.kpis.sellers.value, 2)
assert.equal(a.kpis.conv.value, 0.05, '35/700 与 26/520 都是 0.05')
assert.equal(a.kpis.wantDelta.value, 5, '2001：30 → 35')
assert.deepEqual(a.keywords.map((k) => [k.word, k.direct, k.unique]), [['微信小程序代发布', 1, 0], ['APP代发布', 2, 1]])
assert.equal(a.sellers[1].type, '铺货')
assert.equal(a.score.calibrating, true)
assert.ok(Number.isFinite(a.score.score))
assert.equal(a.quality.partial, true, '直接竞品只有 2 条')

/* 5. 课题摘要用新口径机会分，详情数来自 details 文件 */
const listed = (await rpc({ action: 'topics.list' })).topics.find((t) => t.id === topic.id)
assert.equal(listed.score, a.score.score)
assert.equal(listed.scorePartial, true)
assert.equal(listed.detailCount, 2)

/* 6. 商品抽屉：详情字段 + 派生字段 */
const d1 = await rpc({ action: 'topics.item', id: topic.id, itemId: '2001' })
assert.equal(d1.item.detail.browse, 700)
assert.equal(d1.item.title, '微信小程序代上架 个人企业都可 被拒免费改', '有详情时用详情接口的精确标题')
assert.equal(d1.item.detail.sold, '20+')
assert.equal(d1.item.conv, 0.05)
assert.ok(d1.item.ageDays >= 1)
assert.deepEqual(d1.history.map((r) => r.want), [30, 35])

/* 7. 抓取详情：失败给出原因；补上数据后成功并返回刷新后的抽屉 */
const miss = await call({ action: 'topics.fetchDetail', id: topic.id, itemId: '2002' })
assert.equal(miss.ok, false)
assert.match(miss.error, /详情为空/)
writeFileSync(join(dataDir, 'fake-details.json'), JSON.stringify({ 2002: { browse: 9800, want: 12, publishedAt: '2025-11-08T10:00:00' } }))
const d2 = await rpc({ action: 'topics.fetchDetail', id: topic.id, itemId: '2002' })
assert.equal(d2.item.detail.browse, 9800)
assert.equal(d2.item.detailFetched, true)
assert.equal((await call({ action: 'topics.fetchDetail', id: topic.id, itemId: 'abc' })).error, '商品 ID 不对')

console.log('topics-analysis-rpc-test ok')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/topics-analysis-rpc-test.mjs
```

Expected：FAIL。旧版 `index.js` 不把 `collectPrefix` 传给采集器、`topics.collect` 也不返回 `job`，通常报 `TypeError: Cannot read properties of undefined (reading 'status')`，也可能先报采集失败信息。

- [ ] **Step 3: 改 `lib/index.js`**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/index.js b/plugins/dsh-vyra-xianyu-hunter/lib/index.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/index.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/index.js
@@ -12,8 +12,11 @@ import { existsSync, mkdirSync, writeFileSync } from 'node:fs'
 import { dirname, isAbsolute, join, resolve } from 'node:path'
 import { homedir } from 'node:os'
 import { fileURLToPath } from 'node:url'
-import { createInventory, createSnapshots, createState } from './store.js'
+import { createDetails, createInventory, createSnapshots, createState } from './store.js'
 import { buildReport, summarizeSnapshot } from './metrics.js'
+import { buildTopicAnalysis, deriveItem } from './analysis.js'
+import { pickDetailTargets } from './details.js'
+import { createTopicJobs } from './topic-jobs.js'
 import { normalizeSubject, metricsFor, subjectDataQuality, TYPES } from './subject.js'
 import { buildPlan, validateDraft } from './plan.js'
 import { pickSamples, buildPatternMessages, parsePatterns } from './writing-patterns.js'
@@ -66,7 +69,12 @@ async function classifyWithCtx(ctx, keyword, items) {
   const { llm, route } = await llmAndRoute(ctx)
   return classifyItems(llm, route, keyword, items)
 }
-import { runCollect, cooldownLeftMs, dueSubjects, cadenceMsOf, healthOf } from './collect.js'
+import { runCollect, runDetails, cooldownLeftMs, dueSubjects, cadenceMsOf, healthOf } from './collect.js'
+
+/** 本地日期 YYYY-MM-DD（与 collect.py 写文件、写 fetchedAt 用的本地时间一致） */
+function localDay(date = new Date()) {
+  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
+}
 
 export const name = 'dsh-vyra-xianyu-hunter'
 export const inject = ['tools', 'sessionController', 'agents']
@@ -235,6 +243,8 @@ export function apply(ctx, config = {}) {
 
   const state = createState({ dataDir: cfg.dataDir })
   const snaps = createSnapshots({ dir: cfg.snapshotDir })
+  // collect.py --details 和快照写在同一个目录
+  const details = createDetails({ dir: cfg.snapshotDir })
   const inventory = createInventory({ file: cfg.inventoryFile })
   const researchStore = createResearchStore({ dataDir: cfg.dataDir })
 
@@ -528,7 +538,8 @@ export function apply(ctx, config = {}) {
     const counts = { direct: 0, alternative: 0, irrelevant: 0, unjudged: 0 }
     const stats = { byAi: 0, byRule: 0, manual: 0 }
     let detailCount = 0
-    for (const it of topicPool(topic)) {
+    const pool = topicPool(topic)
+    for (const it of pool) {
       const v = lookup(it.itemId)
       counts[v ? v.class : 'unjudged'] += 1
       if (v) {
@@ -545,22 +556,10 @@ export function apply(ctx, config = {}) {
       }
     }
     const dayList = [...daySet].sort()
-    // 课题级机会分：取第一个有快照的启用搜索词（报告口径与旧页面一致）
-    let score = null
-    let scorePartial = false
-    for (const { subject } of topicSubjects(topic)) {
-      try {
-        const rep = reportOf(subject)
-        const opp = rep && rep.opportunity
-        if (opp && Number.isFinite(Number(opp.score))) {
-          score = Number(opp.score)
-          scorePartial = Boolean(opp.partial)
-          break
-        }
-      } catch {
-        /* 单个词算不出分不影响课题摘要 */
-      }
-    }
+    // 课题级机会分：5 维新口径（只读判定缓存，不触发模型）
+    const { score: opp } = analysisOf(topic, pool)
+    const score = opp.score
+    const scorePartial = opp.partial
     return {
       ...topic,
       keywords,
@@ -574,24 +573,99 @@ export function apply(ctx, config = {}) {
     }
   }
 
-  /** 单条商品在课题各词全部快照里的出现记录：每天取第一条（看想要数变化） */
+  /**
+   * 课题内每条商品在各词全部快照里的出现记录：同一天取第一条，按天升序（想要增量、想要历史用）。
+   * @returns {Map<string, Array<{day:string, keyword:string, want:number|null, price:number|null, rank:number|null}>>}
+   */
+  function topicHistories(topic) {
+    const byItem = new Map()
+    for (const { word, subject } of topicSubjects(topic)) {
+      for (const p of payloadsOf(subject)) {
+        const day = String(p.day || '').slice(0, 10)
+        if (!day) continue
+        for (const hit of p.items || []) {
+          const id = String(hit.itemId || hit.item_id || '')
+          if (!id) continue
+          if (!byItem.has(id)) byItem.set(id, new Map())
+          const days = byItem.get(id)
+          if (days.has(day)) continue
+          days.set(day, {
+            day,
+            keyword: word,
+            want: hit.want != null ? Number(hit.want) : parseWantRaw(hit),
+            price: parsePriceRaw(hit.price),
+            rank: hit.rank == null ? null : Number(hit.rank),
+          })
+        }
+      }
+    }
+    return new Map([...byItem].map(([id, days]) => [id, [...days.values()].sort((a, b) => (a.day < b.day ? -1 : 1))]))
+  }
+
+  /** 单条商品的想要历史 */
   function itemHistory(topic, itemId) {
+    return topicHistories(topic).get(itemId) || []
+  }
+
+  /** 课题级每日直接竞品：各词同一天的样本合并去重后，只留判为直接竞品的（环比用） */
+  function topicDays(topic, lookup) {
     const byDay = new Map()
     for (const { word, subject } of topicSubjects(topic)) {
       for (const p of payloadsOf(subject)) {
         const day = String(p.day || '').slice(0, 10)
-        const hit = (p.items || []).find((x) => String(x.itemId || x.item_id || '') === itemId)
-        if (!hit || !day || byDay.has(day)) continue
-        byDay.set(day, {
-          day,
-          keyword: word,
-          want: hit.want != null ? Number(hit.want) : parseWantRaw(hit),
-          price: parsePriceRaw(hit.price),
-          rank: hit.rank == null ? null : Number(hit.rank),
+        if (!day) continue
+        if (!byDay.has(day)) byDay.set(day, [])
+        byDay.get(day).push({
+          word,
+          items: (p.items || []).map((it) => ({ ...it, price: parsePriceRaw(it.price), want: it.want != null ? Number(it.want) : parseWantRaw(it) })),
         })
       }
     }
-    return [...byDay.values()].sort((a, b) => (a.day < b.day ? -1 : 1))
+    return [...byDay].map(([day, groups]) => ({
+      day,
+      items: mergeTopicItems(groups).filter((it) => {
+        const v = lookup(it.itemId)
+        return v && v.class === 'direct'
+      }),
+    }))
+  }
+
+  /**
+   * 课题分析（5.4 指标 + 5 维机会分）。只读判定缓存，不触发模型判定；未判定的商品不进任何指标。
+   * @param {object} topic
+   * @param {Array} [pool] 已算好的 topicPool，避免重复读快照
+   */
+  function analysisOf(topic, pool = topicPool(topic)) {
+    const lookup = verdictLookup(topic)
+    const items = pool.map((it) => {
+      const v = lookup(it.itemId)
+      return v ? { ...it, class: v.class, reason: v.reason, judgeMode: v.judgeMode } : { ...it, class: null }
+    })
+    return {
+      topicId: topic.id,
+      intentHash: topic.intentHash,
+      unjudged: items.filter((it) => !it.class).length,
+      ...buildTopicAnalysis({
+        items,
+        keywords: topic.keywords.filter((k) => k.enabled !== false),
+        history: topicHistories(topic),
+        days: topicDays(topic, lookup),
+        now: Date.now(),
+      }),
+    }
+  }
+
+  /** 商品抽屉数据：最新样本 + 详情派生字段 + 想要历史 + 判定记录 */
+  async function itemView(topic, itemId) {
+    const { items } = await judgeTopic(topic)
+    const item = items.find((it) => it.itemId === itemId)
+    if (!item) throw new Error('这个商品不在课题最新的样本里')
+    const v = verdictLookup(topic)(itemId) || {}
+    return {
+      item: { ...item, ...deriveItem(item, Date.now()) },
+      history: itemHistory(topic, itemId),
+      judge: { class: item.class, reason: item.reason, mode: item.judgeMode, auto: v.auto || null },
+    }
   }
 
   /**
@@ -784,15 +858,28 @@ export function apply(ctx, config = {}) {
       rank: Number.isFinite(Number(it.rank)) ? Number(it.rank) : null,
       firstSeen: firstSeen.get(String(it.itemId || it.item_id || '')) || null,
       badge: String(it.badge || '').trim() || null,
-      // 详情页补抓字段（有就展示，没有前端显示未抓详情）
-      summary: String(it.summary || ''),
-      description: String(it.description || ''),
-      category: String(it.category || ''),
-      detailFetched: it.detailFetched === true || it.detail_fetched === true,
+      ...detailFieldsOf(it),
       capturedAt: latest?.capturedAt || '',
     }))
   }
 
+  /**
+   * 详情字段：优先用 details-*.jsonl 里最近一次的详情；没有时退回旧版采集器写在快照里的正文与分类。
+   * detail 为 null 表示没抓过（前端显示「未抓详情」与「抓取详情」按钮）。
+   */
+  function detailFieldsOf(it) {
+    const detail = details.get(String(it.itemId || it.item_id || ''))
+    return {
+      detail,
+      // 详情接口给的是精确标题；搜索页标题可能被截断
+      ...(detail && detail.title ? { title: detail.title } : {}),
+      summary: String(it.summary || ''),
+      description: String((detail && detail.description) || it.description || ''),
+      category: String((detail && detail.category) || it.category || ''),
+      detailFetched: Boolean(detail) || it.detailFetched === true || it.detail_fetched === true,
+    }
+  }
+
   /** "¥1.67" / "1,299" / 1.67 → 1.67；解析不出返回 null */
   function parsePriceRaw(value) {
     if (value === null || value === undefined || value === '') return null
@@ -828,6 +915,7 @@ export function apply(ctx, config = {}) {
     return {
       collectScript: cfg.collectScript,
       collectCommand: cfg.collectCommand,
+      collectPrefix: cfg.collectPrefix,
       dataDir: cfg.snapshotDir || cfg.dataDir,
       perKeywordLimit: cfg.perKeywordLimit,
       scanTimeoutMs: cfg.scanTimeoutMs,
@@ -863,6 +951,18 @@ export function apply(ctx, config = {}) {
     return result
   }
 
+  /** 课题采集任务：搜索 → 判定 → 详情，后台跑，面板按 jobId 轮询 */
+  const topicJobs = createTopicJobs({
+    search: async (topic) => {
+      const result = await collectRun(topicSubjects(topic).map((x) => x.subject.id))
+      evaluateAll()
+      return result
+    },
+    judge: (topic) => judgeTopic(topic),
+    pickTargets: (_topic, items) => pickDetailTargets(items, (id) => details.get(id), localDay()),
+    fetchDetails: (itemIds, onProgress) => runDetails({ itemIds, config: collectConfig(), onProgress }),
+  })
+
   /** 自动采集：到点的对象各自按 cadence 触发，手动对象不碰。 */
   let autoTimer = null
   function nextDueAt() {
@@ -1072,13 +1172,36 @@ export function apply(ctx, config = {}) {
         return { removed: true, droppedSubjects: [...drop] }
       }
       case 'topics.collect': {
+        // 立即返回任务快照；进度用 topics.collectStatus 轮询
         const topic = topicOf(body.id)
         if (!topic) throw new Error(`没有课题 ${body.id}`)
-        const ids = topicSubjects(topic).map((x) => x.subject.id)
-        if (!ids.length) throw new Error('这个课题没有启用的搜索词')
-        const result = await collectRun(ids)
-        const ev = evaluateAll()
-        return { ...result, alertsCreated: ev.created }
+        if (!topicSubjects(topic).length) throw new Error('这个课题没有启用的搜索词')
+        const left = cooldownLeftMs(state.files.collect, cfg.scanCooldownMinutes)
+        if (left > 0) throw new Error(`采集冷却中，还需 ${Math.ceil(left / 60000)} 分钟`)
+        return { job: topicJobs.start(topic) }
+      }
+      case 'topics.collectStatus': {
+        // 传 jobId 查指定任务；只传课题 id 时给该课题最近一个任务（重新进入采集页时恢复进度）
+        const job = body.jobId ? topicJobs.get(body.jobId) : topicJobs.latestFor(String(body.id || ''))
+        return { job }
+      }
+      case 'topics.analysis': {
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        return analysisOf(topic)
+      }
+      case 'topics.fetchDetail': {
+        // 商品抽屉里的「抓取详情」：单条同步抓，返回刷新后的抽屉数据
+        const topic = topicOf(body.id)
+        if (!topic) throw new Error(`没有课题 ${body.id}`)
+        const itemId = String(body.itemId || '')
+        if (!/^\d+$/.test(itemId)) throw new Error('商品 ID 不对')
+        const res = await runDetails({ itemIds: [itemId], config: collectConfig() })
+        if (res.error) throw new Error(res.error)
+        if (!res.fetched.length) {
+          throw new Error((res.failed[0] && res.failed[0].reason) || res.lines.join('；') || '详情没抓到')
+        }
+        return itemView(topic, itemId)
       }
       case 'topics.items': {
         const topic = topicOf(body.id)
@@ -1088,16 +1211,7 @@ export function apply(ctx, config = {}) {
       case 'topics.item': {
         const topic = topicOf(body.id)
         if (!topic) throw new Error(`没有课题 ${body.id}`)
-        const itemId = String(body.itemId || '')
-        const { items } = await judgeTopic(topic)
-        const item = items.find((it) => it.itemId === itemId)
-        if (!item) throw new Error('这个商品不在课题最新的样本里')
-        const v = verdictLookup(topic)(itemId) || {}
-        return {
-          item,
-          history: itemHistory(topic, itemId),
-          judge: { class: item.class, reason: item.reason, mode: item.judgeMode, auto: v.auto || null },
-        }
+        return itemView(topic, String(body.itemId || ''))
       }
       case 'topics.judge': {
         // 手动改判；class 为空表示清除改判、恢复自动判定
````

- [ ] **Step 4: 运行，确认通过**

```powershell
node tests/topics-analysis-rpc-test.mjs
node tests/topics-rpc-test.mjs
node tests/smoke.mjs
```

Expected：`topics-analysis-rpc-test ok`；`topics-rpc-test ok`；smoke「全部通过」。

- [ ] **Step 5: 登记测试并提交**

`package.json` 的 `scripts.test` 里，在 ` && python tests/collect-details-test.py` 之前插入 ` && node tests/topics-analysis-rpc-test.mjs`。

```powershell
npm test
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/index.js','tests/topics-analysis-rpc-test.mjs','package.json') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 课题采集改后台任务，新增 topics.collectStatus / analysis / fetchDetail" -- $files
```

Expected：`npm test` 退出码 0（此时前端还没改，`build-client.mjs --check` 仍通过，因为片段没动）。

---

### Task 6: 前端——采集任务轮询、商品详情、课题分析页、抽屉栈

**Files:**
- Create: `lib/ui/30-analysis.js`
- Modify: `lib/ui/00-head.js`、`lib/ui/20-topics.js`、`lib/ui/50-panel.js`、`tests/topics-ui-check.mjs`、`tests/ui-check.mjs`、`lib/client.js`（生成）

**Interfaces:**
- Consumes：Task 5 的 RPC 形状；片段里已有的 `h`、`useState`、`useEffect`、`useRef`、`useCallback`、`rpc`、`int`、`one`、`money`、`pct`、`dayText`、`whenText`、`errText`、`PTag`、`faceColorOf`、`IcoX`、`OK`/`WARN`/`ERR`。
- Produces：
  - `20-topics.js`：`useTopicJob(topicId, onFinished) -> { job, error, start }`；`ItemDrawer({ topicId, itemId, onClose, onChanged, onBack?, onOpenSeller? })`
  - `30-analysis.js`：`AnalyzeStage({ topic, version, onOpen(view) })`；`AnalysisDrawer({ view, onClose, onBack?, onOpen(view) })`；`view` = `{type:'kpi', key} | {type:'seller', name} | {type:'list', title, itemIds, note?} | {type:'item', itemId}`，都带 `analysis`
  - `50-panel.js`：抽屉栈 `drawers`（Esc / 「← 返回」出栈，✕ 清空）；`legacyReport` 开关
  - CSS：`.xhy-pkpi`、`.xhy-phist`、`.xhy-pscore`、`.xhy-pgrid.g5`、`.xhy-seller.click`

- [ ] **Step 1: 先改 UI 检查（让它描述新行为）**

`tests/topics-ui-check.mjs` 补丁：

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs b/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs
--- a/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs
+++ b/plugins/dsh-vyra-xianyu-hunter/tests/topics-ui-check.mjs
@@ -25,6 +25,7 @@ g.cancelAnimationFrame = (id) => clearTimeout(id)
 const React = require('react')
 const { createRoot } = require('react-dom/client')
 
+const { buildTopicAnalysis } = await import(pathToFileURL(`${PLUGIN}/lib/analysis.js`).href)
 const read = (f) => JSON.parse(readFileSync(`${PLUGIN}/fixtures/${f}`, 'utf8'))
 const intent = { need: '微信小程序、APP、网站代发布', core: '代发布', coreSynonyms: ['代上架'], objects: ['微信小程序', 'APP', '网站'], form: 'service', mustHave: 'x', alternatives: [], exclude: [], buyer: '', source: 'rule' }
 const items = [
@@ -49,6 +50,27 @@ const createdTopic = {
   score: null,
   migratedFrom: '',
 }
+// 分析页数据用真实的 buildTopicAnalysis 现算，保证前端读的字段与后端一致
+const detailOf = (browse, want, publishedAt, extra = {}) => ({ itemId: '', browse, want, publishedAt, sold: '20+', soldNum: 20, rating: '100%', sellerItemCount: 38, sellerSoldTotal: 1112, sellerRegisterAt: '2020-03-26', sellerGood: 494, sellerBad: 8, fetchedAt: '2026-12-18T09:00:00', ...extra })
+const anaItems = [
+  { itemId: '1', title: '微信小程序代上架【审核不过不收费】', price: 99, want: 35, seller: '码上上架', keywords: ['微信小程序代发布'], class: 'direct', detail: detailOf(700, 35, '2026-11-20T10:00:00') },
+  { itemId: '3', title: 'APP应用商店代上架 华为小米vivo', price: 199, want: 26, seller: '安卓上架工作室', keywords: ['微信小程序代发布'], class: 'direct', detail: detailOf(520, 26, '2026-12-10T10:00:00', { sellerItemCount: 412 }) },
+  { itemId: '2', title: '上架教程', price: 9.9, want: 12, seller: '教程铺', keywords: ['微信小程序代发布'], class: 'alternative', detail: null },
+]
+const analysis = buildTopicAnalysis({
+  items: anaItems,
+  keywords: [{ word: '微信小程序代发布', role: 'core' }],
+  history: new Map([['1', [{ day: '2026-12-17', want: 20 }, { day: '2026-12-18', want: 35 }]]]),
+  days: [],
+  now: Date.parse('2026-12-18T12:00:00'),
+})
+const doneJob = {
+  id: 'job-1', topicId: 'topic-new', status: 'ok', phase: 'done',
+  search: { okCount: 1, failCount: 0, results: [] },
+  judge: { mode: 'rule', counts: { direct: 1, alternative: 1, irrelevant: 0 } },
+  detail: { round: 'first', planned: 2, fresh: 0, recheck: 0, fetched: 2, failed: 0, failedIds: [], error: null },
+  lines: [], error: null,
+}
 const fixtures = {
   'subjects.list': read('subjects.list.json'),
   'topics.list': topicsList,
@@ -58,7 +80,9 @@ const fixtures = {
   'topics.item': { ok: true, data: { item: items[0], history: [{ day: '2026-12-17', keyword: 'a', want: 20, price: 99, rank: 1 }, { day: '2026-12-18', keyword: 'a', want: 35, price: 99, rank: 2 }], judge: { class: 'direct', reason: '同时命中', mode: 'rule', auto: null } } },
   'topics.understand': { ok: true, data: { mode: 'rule', intent, keywords: [{ word: '微信小程序代发布', role: 'core', reason: '', enabled: true, probe: { ok: true, count: 30, supply: 2140, note: '' } }] } },
   'topics.create': { ok: true, data: { topic: createdTopic } },
-  'topics.collect': { ok: true, data: { okCount: 1, failCount: 0, lines: [], elapsedMs: 1200, attempted: 1, skipped: 0, overBudget: [], results: [] } },
+  'topics.collect': { ok: true, data: { job: { ...doneJob, status: 'running', phase: 'search', search: null, judge: null, detail: null } } },
+  'topics.analysis': { ok: true, data: { topicId: 'x', unjudged: 0, ...analysis } },
+  'topics.fetchDetail': { ok: true, data: { item: { ...items[0], detail: detailOf(700, 35, '2026-11-20T10:00:00'), detailFetched: true, conv: 0.05, ageDays: 28, dailyWant: 1.3 }, history: [], judge: { class: 'direct', reason: '同时命中', mode: 'rule', auto: null } } },
 }
 const calls = []
 const errors = []
@@ -72,6 +96,10 @@ g.fetch = async (_u, init) => {
     created = true
     return { ok: true, status: 200, json: async () => fixtures['topics.create'] }
   }
+  if (body.action === 'topics.collectStatus') {
+    // 进页面按课题恢复：没有任务；按 jobId 轮询：已完成
+    return { ok: true, status: 200, json: async () => ({ ok: true, data: { job: body.jobId ? doneJob : null } }) }
+  }
   if (body.action === 'topics.list' && created) {
     return { ok: true, status: 200, json: async () => ({ ok: true, data: { topics: [createdTopic, ...baseTopics] } }) }
   }
@@ -102,8 +130,34 @@ check('筛选页有三分类页签', root.querySelectorAll('.xhy-pseg button').l
 check('筛选页列出直接竞品', root.textContent.includes('微信小程序代上架'))
 await click(root.querySelector('.xhy-ptable tr.click'))
 check('详情抽屉打开且有想要历史', root.textContent.includes('想要数变化') && root.querySelectorAll('.xhy-drawer .xhy-ptable tbody tr').length === 2)
+check('未抓详情时显示「抓取详情」按钮', Boolean(btn('抓取详情')) && root.textContent.includes('未抓详情'))
+await click(btn('抓取详情'))
+await wait(200)
+const kv = root.querySelector('.xhy-drawer .xhy-kv4').textContent
+check('抓取详情后显示浏览量 / 转化率 / 上架天数 / 服务已售', calls.includes('topics.fetchDetail') && kv.includes('700') && kv.includes('5.0%') && kv.includes('28 天') && kv.includes('20+'))
+check('卖家卡显示卖家档案', root.querySelector('.xhy-drawer .xhy-seller').textContent.includes('累计卖出 1,112'))
 await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
 check('详情抽屉可关闭', !root.querySelector('.xhy-drawer[aria-label="商品详情"]'))
+await stage('分析')
+await wait(200)
+check('分析页 10 张指标卡', root.querySelectorAll('.xhy-pkpi').length === 10, String(root.querySelectorAll('.xhy-pkpi').length))
+check('分析页有机会分与待校准标签', root.textContent.includes(`机会分 ${analysis.score.score}`) && root.textContent.includes('待校准'))
+check('分析页有头部卖家卡', root.querySelectorAll('.xhy-seller.click').length === 2)
+await click(root.querySelector('.xhy-pkpi'))
+check('点指标卡打开口径抽屉', root.textContent.includes('口径') && root.textContent.includes('直接竞品「N人想要」求和'))
+await click(root.querySelector('.xhy-drawer .xhy-ptable tr.click'))
+check('抽屉里的商品可点进商品详情并能返回', root.querySelector('.xhy-drawer[aria-label="商品详情"]') && Boolean(btn('← 返回')))
+await click(btn('← 返回'))
+check('返回到口径抽屉', root.textContent.includes('直接竞品「N人想要」求和'))
+await click(root.querySelector('.xhy-drawer .xhy-iconbtn.x'))
+await click(root.querySelector('.xhy-seller.click'))
+check('点卖家卡打开卖家抽屉', Boolean(root.querySelector('.xhy-drawer[aria-label="码上上架"]')) && root.textContent.includes('本课题里的商品'))
+document.dispatchEvent(new dom.window.KeyboardEvent('keydown', { key: 'Escape' }))
+await wait(150)
+check('Esc 关闭抽屉', !root.querySelector('.xhy-drawer'))
+await click(btn('逐词报告'))
+check('可切回逐词报告（旧）', root.querySelectorAll('.xhy-tab').length === 3)
+await click(btn('课题分析'))
 await stage('立题')
 await click(btn('编辑'))
 check('立题页显示意图编辑器', root.querySelectorAll('.xhy-pfield').length >= 7 && root.querySelectorAll('.xhy-pfield input').length >= 3)
@@ -122,7 +176,10 @@ check('弹窗进入确认页（规则解析提示 + 搜索词预检）', root.te
 check('确认页可编辑意图与搜索词', root.querySelectorAll('.xhy-modal .xhy-pfield').length >= 7 && root.querySelectorAll('.xhy-modal .xhy-ptable input').length >= 2)
 await click(btn('建立课题并开始采集'))
 await wait(700)
-check('建立课题会关弹窗并自动开始首轮采集', calls.includes('topics.create') && calls.includes('topics.collect') && !root.querySelector('.xhy-modal') && root.textContent.includes('完成：成功 1 个词'))
+check('建立课题会关弹窗并自动开始首轮采集', calls.includes('topics.create') && calls.includes('topics.collect') && !root.querySelector('.xhy-modal'))
+check('采集任务运行中显示「采集中…」', Boolean(btn('采集中…')))
+await wait(1800)
+check('轮询到任务结束并显示结果', calls.includes('topics.collectStatus') && root.textContent.includes('完成：成功 1 个词') && root.textContent.includes('详情抓到 2 / 2 条'))
 check('无 React 报错', errors.length === 0)
 
 console.error = origError
````

`tests/ui-check.mjs` 补丁（旧逐词报告检查前先点开关）：

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/tests/ui-check.mjs b/plugins/dsh-vyra-xianyu-hunter/tests/ui-check.mjs
--- a/plugins/dsh-vyra-xianyu-hunter/tests/ui-check.mjs
+++ b/plugins/dsh-vyra-xianyu-hunter/tests/ui-check.mjs
@@ -83,6 +83,15 @@ api.apply({
 })
 
 createRoot(document.getElementById('root')).render(React.createElement(Panel, {}))
+// 分析阶段默认是课题分析；本检查覆盖旧的逐词报告，先切过去
+for (let i = 0; i < 60; i += 1) {
+  const legacy = [...document.querySelectorAll('#root button')].find((b) => b.textContent.includes('逐词报告'))
+  if (legacy) {
+    legacy.dispatchEvent(new window.MouseEvent('click', { bubbles: true }))
+    break
+  }
+  await new Promise((r) => setTimeout(r, 100))
+}
 // 等「数据真的进来」再抓：趋势区的日期文案出现，说明 report 已落地
 for (let i = 0; i < 60; i += 1) {
   const ready = document.getElementById('root').textContent.includes('12-08')
````

- [ ] **Step 2: 运行，确认失败**

```powershell
node tests/topics-ui-check.mjs
```

Expected：出现 `✗ 未抓详情时显示「抓取详情」按钮`、`✗ 分析页 10 张指标卡` 等失败项（或因找不到元素抛 `TypeError`）。

- [ ] **Step 3: 改 `lib/ui/00-head.js`（`dayText` + 分析页样式）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js b/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/ui/00-head.js
@@ -331,7 +331,7 @@ window.__ModuleLoader__.load({
     }
     function dayText(day) {
       const s = String(day || '')
-      return /^\d{4}-\d{2}-\d{2}$/.test(s) ? s.slice(5) : s || '—'
+      return /^\d{4}-\d{2}-\d{2}(T|$)/.test(s) ? s.slice(5, 10) : s || '—'
     }
     const tsvCell = (v) => String(v === null || v === undefined ? '' : v).replace(/[\t\r\n]+/g, ' ')
     const csvCell = (v) => {
@@ -1048,6 +1048,30 @@ window.__ModuleLoader__.load({
 .xhy-kv4 b{font-size:14px;font-variant-numeric:tabular-nums;color:${T1}}
 .xhy-seller{border:1px solid ${B};border-radius:10px;padding:10px 12px;display:flex;flex-direction:column;gap:5px;min-width:0}
 .xhy-seller .h{display:flex;align-items:center;gap:8px;min-width:0}
+.xhy-seller.click{cursor:pointer}
+.xhy-seller.click:hover{border-color:${BRAND}}
+.xhy-seller .sm{font-size:11.5px;color:${T2};line-height:1.6;word-break:break-word}
+.xhy-seller .sm>span{color:${T3}}
+.xhy-pgrid.g5{grid-template-columns:repeat(5,minmax(0,1fr))}
+@media (max-width:1100px){.xhy-pgrid.g5{grid-template-columns:repeat(3,minmax(0,1fr))}.xhy-pgrid.g3{grid-template-columns:minmax(0,1fr)}}
+.xhy-pkpi{background:${L1};border:1px solid ${B};border-radius:12px;padding:10px 12px;min-width:0;cursor:pointer;text-align:left;display:flex;flex-direction:column;gap:3px;font:inherit;color:inherit}
+.xhy-pkpi:hover{border-color:${BRAND}}
+.xhy-pkpi .k{font-size:11.5px;color:${T3}}
+.xhy-pkpi .v{font-size:20px;font-weight:700;color:${T1};font-variant-numeric:tabular-nums;line-height:1.3}
+.xhy-pkpi .d{font-size:11px;color:${T3};overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
+.xhy-pkpi .d.up{color:${OK}}
+.xhy-pkpi .d.down{color:${ERR}}
+.xhy-pkpi.empty .v{color:${T3}}
+.xhy-phist{display:flex;align-items:flex-end;gap:6px;height:130px;padding-top:4px}
+.xhy-phist .col{flex:1;min-width:0;height:100%;display:flex;flex-direction:column;align-items:center;justify-content:flex-end;gap:3px;border:0;background:transparent;padding:0;font:inherit;color:inherit}
+.xhy-phist .col.click{cursor:pointer}
+.xhy-phist .col.click:hover i{opacity:.75}
+.xhy-phist .col i{display:block;width:70%;min-height:2px;background:${BRAND};border-radius:4px 4px 0 0}
+.xhy-phist .col em{font-style:normal;font-size:11px;color:${T2};font-variant-numeric:tabular-nums}
+.xhy-phist .col span{font-size:10.5px;color:${T3};white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:100%}
+.xhy-pscore{display:flex;flex-direction:column;gap:10px}
+.xhy-pscore .row{display:flex;justify-content:space-between;align-items:baseline;gap:8px;font-size:12.5px}
+.xhy-pscore .ev{font-size:11.5px;color:${T3};margin-top:4px}
 .xhy-face{width:28px;height:28px;border-radius:50%;display:grid;place-items:center;color:#fff;font-weight:700;font-size:12px;flex:none}
 .xhy-pre{margin:0;white-space:pre-wrap;font:12px/1.7 inherit;color:${T2};background:${L2};border-radius:8px;padding:8px 10px;word-break:break-word}
 .xhy-why-note{font-size:12px;color:${T2};background:${L2};border-radius:8px;padding:8px 10px;line-height:1.7;word-break:break-word}
````

- [ ] **Step 4: 改 `lib/ui/20-topics.js`（任务轮询、详情预算文案、商品抽屉）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/ui/20-topics.js b/plugins/dsh-vyra-xianyu-hunter/lib/ui/20-topics.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/ui/20-topics.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/ui/20-topics.js
@@ -558,36 +558,85 @@
 
     /* ---------------- 2 采集 ---------------- */
 
-    function CollectStage({ topic, onChanged, autoStart, onAutoStartDone }) {
-      const [busy, setBusy] = useState(false)
-      const [phase, setPhase] = useState('') // '' | search | judge
-      const [result, setResult] = useState(null)
+    /**
+     * 课题采集任务：进入页面先恢复该课题最近一个任务；运行中每 1.5 秒轮询 topics.collectStatus，
+     * 结束时回调 onFinished（刷新课题摘要）。
+     * @returns {{ job: object|null, error: string, start: Function }}
+     */
+    function useTopicJob(topicId, onFinished) {
+      const [job, setJob] = useState(null)
       const [error, setError] = useState('')
-      const autoRef = useRef(false)
+      const finishedRef = useRef(onFinished)
+      finishedRef.current = onFinished
 
-      async function run() {
-        if (busy) return
-        setBusy(true)
-        setError('')
-        setResult(null)
-        setPhase('search')
-        try {
-          const res = await rpc('topics.collect', { id: topic.id })
-          setPhase('judge')
+      useEffect(() => {
+        let alive = true
+        setJob(null)
+        rpc('topics.collectStatus', { id: topicId })
+          .then((res) => { if (alive && res && res.job) setJob(res.job) })
+          .catch(() => {})
+        return () => { alive = false }
+      }, [topicId])
+
+      const running = Boolean(job && job.status === 'running')
+      const jobId = job && job.id
+      useEffect(() => {
+        if (!running) return undefined
+        let alive = true
+        const timer = setInterval(async () => {
           try {
-            await rpc('topics.items', { id: topic.id })
-          } catch {
-            /* 判定失败不吞掉采集结果，用户可去筛选页重试 */
+            const res = await rpc('topics.collectStatus', { jobId })
+            if (!alive || !res || !res.job) return
+            setJob(res.job)
+            if (res.job.status !== 'running' && finishedRef.current) finishedRef.current(res.job)
+          } catch (err) {
+            if (alive) setError(errText(err))
           }
-          setResult(res || {})
-          onChanged()
+        }, 1500)
+        return () => { alive = false; clearInterval(timer) }
+      }, [running, jobId])
+
+      async function start() {
+        if (running) return
+        setError('')
+        try {
+          const res = await rpc('topics.collect', { id: topicId })
+          setJob(res && res.job ? res.job : null)
         } catch (err) {
           setError(errText(err))
-        } finally {
-          setBusy(false)
-          setPhase('')
         }
       }
+      return { job, error, start }
+    }
+
+    /** 详情步骤的说明文字：有任务时按本轮计划，否则按累计覆盖 */
+    function detailStepText(job, detailCount, total) {
+      const d = job && job.detail
+      if (!d) return `首轮抓 Top 20 直接竞品详情（不足用替代形态补位），之后只抓新增 + Top5 复抓：已抓 ${int(detailCount)} / ${int(total)} 条`
+      const round = d.round === 'first' ? '首轮' : `增量（新增 ${int(d.fresh)} 条 + 复抓 ${int(d.recheck)} 条）`
+      return `${round}计划 ${int(d.planned)} 条：已抓 ${int(d.fetched)}，失败 ${int(d.failed)}`
+    }
+
+    /** 任务结束后的结果条：成功绿、部分失败黄、整轮失败红 */
+    function collectResultNote(job) {
+      const tone = job.status === 'ok' ? OK : job.status === 'partial' ? WARN : ERR
+      const s = job.search || {}
+      const d = job.detail
+      const text = job.status === 'error'
+        ? `采集失败：${job.error || '未知错误'}`
+        : `完成：成功 ${int(s.okCount)} 个词，失败 ${int(s.failCount)} 个${d ? `；详情抓到 ${int(d.fetched)} / ${int(d.planned)} 条${d.error ? `（${d.error}）` : ''}` : ''}。下一步去「筛选」看三分类。`
+      return h('div', { className: 'xhy-pnote', style: { background: `color-mix(in srgb,${tone} 10%,transparent)`, color: tone } }, text)
+    }
+
+    function CollectStage({ topic, onChanged, autoStart, onAutoStartDone }) {
+      const { job, error: jobError, start } = useTopicJob(topic.id, () => onChanged())
+      const [cadenceError, setError] = useState('')
+      const error = jobError || cadenceError
+      const autoRef = useRef(false)
+      const busy = Boolean(job && job.status === 'running')
+      const phase = busy ? job.phase : ''
+      const result = job && job.status !== 'running' ? job : null
+      const run = start
 
       useEffect(() => {
         if (!autoStart || autoRef.current) return
@@ -620,7 +669,9 @@
       const searchDone = Boolean(topic.latestDay)
       const searchClass = busy && phase === 'search' ? 'run' : searchDone ? 'done' : ''
       const judgeClass = busy && phase === 'judge' ? 'run' : allJudged ? 'done' : ''
-      const detailClass = busy && phase === 'search' ? 'run' : detailCount > 0 ? 'done' : ''
+      const detailClass = busy && phase === 'detail' ? 'run' : detailCount > 0 ? 'done' : ''
+      const jd = job && job.detail
+      const detailBarPct = jd && jd.planned ? Math.min(100, Math.round(((jd.fetched + jd.failed) / jd.planned) * 100)) : detailPct
 
       return h(React.Fragment, null,
         h('div', { className: 'xhy-pcard' },
@@ -648,15 +699,12 @@
               h('div', { className: `xhy-pstep ${detailClass}` },
                 h('span', { className: 'ic' }, detailClass === 'done' ? '✓' : '3'),
                 h('div', null,
-                  h('b', null, '详情'), ` · 首轮抓相关高想要商品详情（正文、分类）：已抓 ${int(detailCount)} / ${int(total)} 条`,
-                  h('div', { className: 'xhy-pbar', style: { marginTop: 6 } }, h('i', { style: { width: `${detailPct}%` } })),
+                  h('b', null, '详情'), ` · ${detailStepText(job, detailCount, total)}`,
+                  h('div', { className: 'xhy-pbar', style: { marginTop: 6 } }, h('i', { style: { width: `${detailBarPct}%` } })),
                   h('div', { className: 'sm', style: { marginTop: 4 } },
-                    '已拿到：商品正文、分类；浏览量、发布时间、收藏、服务已售、卖家档案第 2 期接入')),
-                h('span', { className: 'rt' }, detailCount > 0 ? `${int(detailCount)} 条` : '第 2 期'))),
-            result
-              ? h('div', { className: 'xhy-pnote', style: { background: `color-mix(in srgb,${OK} 10%,transparent)`, color: OK } },
-                  `完成：成功 ${int(result.okCount)} 个词，失败 ${int(result.failCount)} 个。下一步去「筛选」看三分类。`)
-              : null,
+                    '拿到：浏览量、想要、收藏、发布时间、服务已售与好评、卖家在售数 / 累计卖出 / 注册时间 / 好差评、正文、分类')),
+                h('span', { className: 'rt' }, `覆盖 ${int(detailCount)} / ${int(total)}`))),
+            result ? collectResultNote(result) : null,
             error ? h('div', { className: 'xhy-err-line' }, error) : null)),
         h('div', { className: 'xhy-pgrid g2' },
           h('div', { className: 'xhy-pcard' },
@@ -686,9 +734,11 @@
             h('div', { className: 'ph' }, h('h3', null, '详情抓取策略')),
             h('div', { className: 'pb', style: { display: 'flex', flexDirection: 'column', gap: 8 } },
               h('div', { className: 'xhy-pnote' },
-                h('b', null, '首轮'), '：抓取相关高想要商品详情（正文、分类）。',
+                h('b', null, '首轮'), '：按想要数抓 Top 20 直接竞品的详情，不足 20 条用替代形态补位。',
+                h('br'),
+                h('b', null, '之后每次复采'), '：只抓新出现的直接竞品（最多 20 条），再复抓想要数 Top 5 中今天还没抓过的；单品想要增量来自每次的搜索快照。',
                 h('br'),
-                h('b', null, '之后每次复采'), '：按采集器默认策略刷新快照；完整的新增 + Top5 复抓与单品想要增量第 2 期接入。'),
+                h('b', null, '单条补抓'), '：商品详情里点「抓取详情」。'),
               h('div', { className: 'xhy-row' },
                 PTag({ children: `详情覆盖率 ${int(detailCount)} / ${int(total)}` }),
                 PTag({ children: '依赖详情的指标会标注覆盖率' })),
@@ -796,8 +846,37 @@
 
     /* ---------------- 商品详情抽屉 ---------------- */
 
-    function ItemDrawer({ topicId, itemId, onClose, onChanged }) {
+    /** 千分比/小数转化率 → 百分比文本 */
+    function convText(v) {
+      return v == null || !Number.isFinite(Number(v)) ? '—' : `${(Number(v) * 100).toFixed(1)}%`
+    }
+    /** 可空数字 → 千分位文本 */
+    function intOr(v) {
+      return v == null || !Number.isFinite(Number(v)) ? '—' : int(v)
+    }
+
+    /**
+     * 商品详情抽屉。onBack 有值时显示「← 返回」（从分析抽屉点进来）；onOpenSeller 有值时卖家卡可点开同卖家列表。
+     */
+    function ItemDrawer({ topicId, itemId, onClose, onChanged, onBack, onOpenSeller }) {
       const [state, setState] = useState({ loading: true, error: '', data: null })
+      const [fetching, setFetching] = useState(false)
+
+      /** 单条补抓详情：后端同步跑采集器，返回刷新后的抽屉数据 */
+      async function fetchDetail() {
+        if (fetching) return
+        setFetching(true)
+        setState((s) => Object.assign({}, s, { error: '' }))
+        try {
+          const data = await rpc('topics.fetchDetail', { id: topicId, itemId })
+          setState({ loading: false, error: '', data })
+          if (onChanged) onChanged()
+        } catch (err) {
+          setState((s) => Object.assign({}, s, { error: `抓取详情失败：${errText(err)}` }))
+        } finally {
+          setFetching(false)
+        }
+      }
 
       const load = useCallback(async () => {
         setState((s) => Object.assign({}, s, { loading: true, error: '' }))
@@ -828,11 +907,21 @@
       const autoMeta = judge.auto ? T_CLASS_META[judge.auto.class] : null
       const okMode = mode === 'ai' ? ['brand', 'AI 判定'] : mode === 'manual' ? ['alt', '手动判定'] : ['', '规则判定']
       const seller = it.seller || '—'
+      const dt = it.detail || null
       const cell = (label, value) => h('div', null, h('span', null, label), h('b', null, value == null || value === '' ? '—' : value))
+      const sellerBits = dt
+        ? [
+            dt.sellerItemCount != null ? `在售 ${int(dt.sellerItemCount)}` : '',
+            dt.sellerSoldTotal != null ? `累计卖出 ${int(dt.sellerSoldTotal)}` : '',
+            dt.sellerRegisterAt ? `${dayText(dt.sellerRegisterAt)} 注册` : '',
+            dt.sellerGood != null ? `好评 ${int(dt.sellerGood)} / 差评 ${int(dt.sellerBad || 0)}` : '',
+          ].filter(Boolean)
+        : []
       return h(React.Fragment, null,
         h('div', { className: 'xhy-scrim', onClick: onClose }),
         h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': '商品详情' },
           h('div', { className: 'dhd' },
+            onBack ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: onBack }, '← 返回') : null,
             h('h3', { title: it.title || '' }, it.title || '商品详情'),
             h('button', { type: 'button', className: 'xhy-iconbtn x', title: '关闭', 'aria-label': '关闭', onClick: onClose }, h(IcoX, { size: 15 }))),
           h('div', { className: 'dbd' },
@@ -842,10 +931,12 @@
               h('div', { className: 'xhy-tagrow' },
                 meta ? PTag({ tone: meta.tone, children: meta.label }) : PTag({ children: '未判定' }),
                 PTag({ tone: okMode[0], children: okMode[1] }),
-                it.detailFetched
-                  ? PTag({ tone: 'ok', children: `已抓详情${it.capturedAt ? ` · ${whenText(it.capturedAt)}` : ''}` })
+                dt
+                  ? PTag({ tone: 'ok', children: `已抓详情${dt.fetchedAt ? ` · ${whenText(dt.fetchedAt)}` : ''}` })
                   : PTag({ tone: 'warn', children: '未抓详情' }),
                 h('span', { style: { flex: 1 } }),
+                h('button', { type: 'button', className: 'xhy-btn sm', disabled: fetching, onClick: fetchDetail },
+                  fetching ? '抓取中…' : dt ? '重新抓取' : '抓取详情'),
                 it.url
                   ? h('a', { className: 'xhy-btn sm', href: it.url, target: '_blank', rel: 'noreferrer noopener', style: { textDecoration: 'none' } }, '在闲鱼打开 ↗')
                   : h('button', { type: 'button', className: 'xhy-btn sm', disabled: true }, '在闲鱼打开 ↗')),
@@ -853,17 +944,17 @@
                 h('h4', { className: 'xhy-h4' }, '核心数据'),
                 h('div', { className: 'xhy-kv4' },
                   cell('价格', money(it.price)),
-                  cell('想要', it.want == null ? '—' : int(it.want)),
-                  cell('浏览量', '—'),
-                  cell('收藏', '—'),
-                  cell('转化率', '—'),
-                  cell('上架天数', '—'),
-                  cell('日均想要', '—'),
-                  cell('服务已售', '—')),
+                  cell('想要', intOr(dt && dt.want != null ? dt.want : it.want)),
+                  cell('浏览量', intOr(dt && dt.browse)),
+                  cell('收藏', intOr(dt && dt.collect)),
+                  cell('转化率', convText(it.conv)),
+                  cell('上架天数', it.ageDays == null ? '—' : `${int(it.ageDays)} 天`),
+                  cell('日均想要', it.dailyWant == null ? '—' : one(it.dailyWant)),
+                  cell('服务已售', dt && dt.sold ? `${dt.sold}${dt.rating ? ` · 好评 ${dt.rating}` : ''}` : '—')),
                 h('div', { className: 'xhy-pnote', style: { marginTop: 8 } },
-                  it.detailFetched
-                    ? '当前详情接口只拿到商品正文与分类；浏览量、发布时间、收藏、服务已售、卖家档案第 2 期接入。'
-                    : '未抓详情：只有搜索页的价格、想要数与标题。浏览量、发布时间、收藏、服务已售需要详情接口。')),
+                  dt
+                    ? `转化率 = 想要 ÷ 浏览；日均想要 = 想要 ÷ 上架天数。${dt.publishedAt ? `发布于 ${dayText(dt.publishedAt)}。` : ''}`
+                    : '未抓详情：只有搜索页的价格、想要数与标题。点右上「抓取详情」拿浏览量、发布时间、收藏、服务已售与卖家档案。')),
               h('div', null,
                 h('h4', { className: 'xhy-h4' }, '想要数变化'),
                 d.history && d.history.length > 1
@@ -900,13 +991,20 @@
                     : null)),
               h('div', null,
                 h('h4', { className: 'xhy-h4' }, '卖家'),
-                h('div', { className: 'xhy-seller' },
+                h('div', {
+                  className: `xhy-seller${onOpenSeller ? ' click' : ''}`,
+                  onClick: onOpenSeller ? () => onOpenSeller(seller) : undefined,
+                  title: onOpenSeller ? '查看这个卖家在课题里的全部商品' : undefined,
+                },
                   h('div', { className: 'h' },
                     h('span', { className: 'xhy-face', style: { background: faceColorOf(seller) } }, seller.slice(0, 1) || '?'),
                     h('div', { style: { minWidth: 0 } },
                       h('b', null, seller),
                       h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
-                        `卖家档案第 2 期接入 · 当前只有昵称${it.region ? `与地区（${it.region}）` : ''}`))))),
+                        sellerBits.length
+                          ? sellerBits.join(' · ')
+                          : `未抓详情，只有昵称${it.region ? `与地区（${it.region}）` : ''}`)),
+                    onOpenSeller ? h('span', { className: 'xhy-muted', style: { marginLeft: 'auto' } }, '›') : null))),
               h('div', null,
                 h('h4', { className: 'xhy-h4' }, '商品正文'),
                 it.description
````

- [ ] **Step 5: 新建 `lib/ui/30-analysis.js`**

````js
    /* ============================================================
       商机课题（第 2 期）：分析页 · 分析抽屉（指标口径 / 卖家 / 商品列表）
       指标口径见 lib/analysis.js；所有卡片、表格行、柱子、卖家卡都能点开看背后的商品
       ============================================================ */

    const A_PRICE_LABEL = { '<30': '¥<30', '30-80': '¥30–80', '80-150': '¥80–150', '150-300': '¥150–300', '300-600': '¥300–600', '>600': '¥>600' }

    /** 指标卡数值按 unit 格式化：int / money / pct（0–1 小数）/ num（一位小数） */
    function kpiText(k) {
      if (!k || k.value == null) return '—'
      if (k.unit === 'money') return money(k.value)
      if (k.unit === 'pct') return `${(Number(k.value) * 100).toFixed(1)}%`
      if (k.unit === 'num') return one(k.value)
      return int(k.value)
    }

    /** 0–1 占比 → 整数百分比文本 */
    function shareText(v) {
      return v == null ? '—' : `${Math.round(Number(v) * 100)}%`
    }

    /** analysis.items 建索引，按 itemIds 取商品（保持 itemIds 顺序，找不到的跳过） */
    function itemsByIds(analysis, itemIds) {
      const map = new Map(((analysis && analysis.items) || []).map((it) => [it.itemId, it]))
      return (itemIds || []).map((id) => map.get(id)).filter(Boolean)
    }

    /** 柱状图：每根柱可点开（count 为 0 的不可点） */
    function Histogram({ bars, onPick }) {
      const max = Math.max(1, ...bars.map((b) => b.count))
      return h('div', { className: 'xhy-phist' },
        bars.map((b) => h('button', {
          key: b.key,
          type: 'button',
          className: `col${b.count ? ' click' : ''}`,
          disabled: !b.count,
          title: b.count ? `点开看 ${b.count} 条商品` : '',
          onClick: () => onPick(b),
        },
          h('em', null, b.count),
          h('i', { style: { height: `${(b.count / max) * 80}%` } }),
          h('span', null, b.label))))
    }

    /** 抽屉里的商品列表：点行进商品详情 */
    function AnalysisItemTable({ items, onOpenItem }) {
      if (!items.length) return h('div', { className: 'xhy-pnote' }, '没有对应的商品')
      return h('table', { className: 'xhy-ptable' },
        h('thead', null, h('tr', null,
          h('th', null, '标题'), h('th', { className: 'rnum' }, '价格'), h('th', { className: 'rnum' }, '想要'),
          h('th', { className: 'rnum' }, '上架'), h('th', null, '卖家'))),
        h('tbody', null, items.map((it) => h('tr', { key: it.itemId, className: 'click', onClick: () => onOpenItem(it.itemId) },
          h('td', { style: { maxWidth: 220 } },
            it.title || '—', ' ',
            it.class === 'alternative' ? PTag({ tone: 'alt', children: '替代' }) : null,
            it.detail ? null : PTag({ tone: 'warn', children: '未抓详情' })),
          h('td', { className: 'rnum' }, money(it.price)),
          h('td', { className: 'rnum' }, it.want == null ? '—' : int(it.want)),
          h('td', { className: 'rnum' }, it.ageDays == null ? '—' : `${int(it.ageDays)} 天`),
          h('td', { className: 'sm' }, it.seller || '—')))))
    }

    /** 卖家卡（分析页 Top3 与卖家抽屉共用） */
    function SellerCard({ s, onClick }) {
      const profile = [
        s.type ? `${s.type}型` : '',
        s.stock != null ? `在售 ${int(s.stock)} 件` : '',
        `本课题 ${int(s.count)} 条`,
      ].filter(Boolean).join(' · ')
      return h('div', { className: `xhy-seller${onClick ? ' click' : ''}`, onClick, title: onClick ? '点开看卖家档案与全部商品' : undefined },
        h('div', { className: 'h' },
          h('span', { className: 'xhy-face', style: { background: faceColorOf(s.name) } }, s.name.slice(0, 1)),
          h('div', { style: { minWidth: 0 } },
            h('b', null, s.name),
            h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, profile)),
          h('span', { className: 'xhy-grow' }),
          PTag({ tone: 'brand', children: `想要占 ${shareText(s.share)}` })),
        h('div', { className: 'sm' }, h('span', null, '交付方式：'), s.delivery || '—', h('span', null, '（规则归类）')),
        h('div', { className: 'sm' }, h('span', null, '想要最高的标题：'), s.topTitle || '—'),
        h('div', { className: 'sm' }, h('span', null, '卖点原句：'), s.pitch && s.pitch.length ? s.pitch.map((p) => `「${p}」`).join('') : '—'),
        h('div', { className: 'xhy-tagrow' },
          s.sold ? PTag({ tone: 'ok', children: `已售 ${s.sold}` }) : PTag({ children: '已售 —' }),
          s.rating ? PTag({ children: `好评 ${s.rating}` }) : null,
          s.isNew ? PTag({ tone: 'warn', children: '近 30 天新进场' }) : null))
    }

    /**
     * 分析页：10 张指标卡 + 上架时间分组 + 发布月份 + 头部卖家 + 价格带 + 搜索词贡献 + 环比 + 5 维机会分。
     * onOpen(view) 打开分析抽屉；view 自带 analysis，抽屉不用再请求。
     */
    function AnalyzeStage({ topic, version, onOpen }) {
      const [state, setState] = useState({ loading: true, error: '', data: null })

      useEffect(() => {
        let alive = true
        setState((s) => Object.assign({}, s, { loading: true, error: '' }))
        rpc('topics.analysis', { id: topic.id })
          .then((data) => { if (alive) setState({ loading: false, error: '', data }) })
          .catch((err) => { if (alive) setState({ loading: false, error: errText(err), data: null }) })
        return () => { alive = false }
      }, [topic.id, topic.intentHash, version])

      const a = state.data && state.data.counts ? state.data : null
      if (!a) {
        return state.error
          ? h('div', { className: 'xhy-err-line' }, state.error)
          : h('div', { className: 'xhy-empty' }, state.loading ? '计算中…' : '还没有样本，先去「采集」跑一轮')
      }
      if (!a.counts.direct && !a.counts.alternative) {
        return h('div', { className: 'xhy-empty' }, a.unjudged ? '样本还没判定，先去「筛选」看一眼（会自动判定）' : '还没有样本，先去「采集」跑一轮')
      }
      const open = (view) => onOpen(Object.assign({ analysis: a }, view))
      const openList = (title, itemIds, note) => open({ type: 'list', title, itemIds, note })
      const kpiCard = (key, tone) => {
        const k = a.kpis[key]
        return h('button', {
          key,
          type: 'button',
          className: `xhy-pkpi${k.value == null ? ' empty' : ''}`,
          title: '点开看口径和样本',
          onClick: () => open({ type: 'kpi', key }),
        },
          h('span', { className: 'k' }, k.label),
          h('span', { className: 'v' }, kpiText(k)),
          h('span', { className: `d${tone ? ` ${tone}` : ''}` }, k.sub || k.cover))
      }
      const trend = a.trend || {}
      const ch = trend.changes
      const score = a.score || {}

      return h(React.Fragment, null,
        a.unjudged ? h('div', { className: 'xhy-pnote warn' }, `还有 ${int(a.unjudged)} 条样本没判定，不计入下面的指标；去「筛选」页会自动判定。`) : null,
        a.quality.notes.length
          ? h('div', { className: 'xhy-pnote warn' }, a.quality.notes.map((n, i) => h('div', { key: i }, n)))
          : null,
        h('div', { className: 'xhy-pgrid g5' }, ['wantTotal', 'dailyWant', 'conv', 'sellers', 'top3'].map((k) => kpiCard(k))),
        h('div', { className: 'xhy-pgrid g5' },
          kpiCard('price'), kpiCard('newSellers', 'up'), kpiCard('newItems', 'up'),
          kpiCard('wantDelta', a.kpis.wantDelta.value > 0 ? 'up' : a.kpis.wantDelta.value < 0 ? 'down' : ''), kpiCard('alt')),
        h('div', { className: 'xhy-muted', style: { fontSize: '11.5px' } },
          `数字卡片、表格行、柱子、卖家卡片都可以点开，看口径、覆盖率和背后的商品。详情覆盖 ${int(a.counts.detail)} / ${int(a.counts.direct)} 条直接竞品。`),
        h('div', { className: 'xhy-pgrid g2' },
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '多少人想要 · 按上架时间分组'), h('span', { className: 'xhy-pq' }, '同样 45 个想要，一周内和一年内含义完全不同')),
            h('div', { className: 'pb' },
              h('table', { className: 'xhy-ptable' },
                h('thead', null, h('tr', null,
                  h('th', null, '上架时长'), h('th', { className: 'rnum' }, '商品'), h('th', { className: 'rnum' }, '想要中位'), h('th', { className: 'rnum' }, '日均想要中位'))),
                h('tbody', null, a.ageGroups.map((g) => h('tr', {
                  key: g.key,
                  className: g.count ? 'click' : '',
                  onClick: g.count ? () => openList(`上架 ${g.label} 的直接竞品`, g.itemIds, '按详情里的发布时间分组') : undefined,
                },
                  h('td', null, g.label),
                  h('td', { className: 'rnum' }, int(g.count)),
                  h('td', { className: 'rnum' }, g.wantMedian == null ? '—' : one(g.wantMedian)),
                  h('td', { className: 'rnum' }, g.dailyWantMedian == null ? '—' : one(g.dailyWantMedian)))))),
              h('div', { className: 'xhy-pnote', style: { marginTop: 8 } }, `仅基于 ${int(a.counts.detail)} 条抓过详情的直接竞品。`))),
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '涨还是跌 · 上架时间分布'), h('span', { className: 'xhy-pq' }, '近期上新越多 = 越多人进场')),
            h('div', { className: 'pb' },
              h(Histogram, {
                bars: a.publishMonths.map((m) => ({ key: m.label, label: m.label === '更早' ? '更早' : m.label.slice(2), count: m.count, itemIds: m.itemIds })),
                onPick: (b) => openList(`${b.key} 上架的直接竞品`, b.itemIds),
              })))),
        a.sellers.length
          ? h('div', { className: 'xhy-pcard' },
              h('div', { className: 'ph' },
                h('h3', null, '他们怎么做 · 头部卖家'),
                h('span', { className: 'xhy-pq' }, `按想要合计排序 · 共 ${int(a.sellers.length)} 个卖家`),
                h('span', { className: 'xhy-grow' }),
                h('button', { type: 'button', className: 'xhy-btn sm', onClick: () => open({ type: 'kpi', key: 'sellers' }) }, '全部卖家')),
              h('div', { className: 'pb xhy-pgrid g3' },
                a.sellers.slice(0, 3).map((s) => h(SellerCard, { key: s.name, s, onClick: () => open({ type: 'seller', name: s.name }) }))))
          : null,
        h('div', { className: 'xhy-pgrid g2' },
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '价格带'), h('span', { className: 'xhy-pq' }, `直接竞品 ${int(a.counts.direct)} 条`)),
            h('div', { className: 'pb' },
              h(Histogram, {
                bars: a.priceBands.map((b) => ({ key: b.key, label: A_PRICE_LABEL[b.key] || b.key, count: b.count, itemIds: b.itemIds })),
                onPick: (b) => openList(`价格 ${A_PRICE_LABEL[b.key] || b.key} 的直接竞品`, b.itemIds),
              }))),
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '用什么词 · 各搜索词贡献'), h('span', { className: 'xhy-pq' }, '独有 = 只有这个词搜得到')),
            h('div', { className: 'pb' },
              h('table', { className: 'xhy-ptable' },
                h('thead', null, h('tr', null,
                  h('th', null, '搜索词'), h('th', { className: 'rnum' }, '直接竞品'), h('th', { className: 'rnum' }, '独有商品'), h('th', { className: 'rnum' }, '想要合计'))),
                h('tbody', null, a.keywords.map((k) => h('tr', {
                  key: k.word,
                  className: k.direct ? 'click' : '',
                  onClick: k.direct ? () => openList(`「${k.word}」搜到的直接竞品`, k.itemIds) : undefined,
                },
                  h('td', null, k.word, ' ', k.role === 'adjacent' ? PTag({ tone: 'alt', children: '相邻' }) : null),
                  h('td', { className: 'rnum' }, int(k.direct)),
                  h('td', { className: 'rnum' }, int(k.unique)),
                  h('td', { className: 'rnum' }, int(k.wantTotal))))))))),
        h('div', { className: 'xhy-pgrid g2' },
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' }, h('h3', null, '课题环比'), h('span', { className: 'xhy-pq' }, '最近两次采集的直接竞品对比')),
            h('div', { className: 'pb' },
              trend.previous
                ? h('table', { className: 'xhy-ptable' },
                    h('thead', null, h('tr', null,
                      h('th', null, ''), h('th', { className: 'rnum' }, dayText(trend.previous.day)), h('th', { className: 'rnum' }, dayText(trend.latest.day)), h('th', { className: 'rnum' }, '变化'))),
                    h('tbody', null, [
                      ['direct', '直接竞品', int],
                      ['sellers', '卖家数', int],
                      ['priceMedian', '价格中位', money],
                      ['wantTotal', '想要合计', int],
                    ].map(([key, label, fmt]) => h('tr', { key },
                      h('td', null, label),
                      h('td', { className: 'rnum' }, fmt(trend.previous[key])),
                      h('td', { className: 'rnum' }, fmt(trend.latest[key])),
                      h('td', { className: 'rnum' }, ch && ch[key] != null ? pct(ch[key]) : '—')))))
                : h('div', { className: 'xhy-pnote' }, `已采 ${int(trend.days || 0)} 天；第 2 次采集后这里显示卖家数、价格中位、想要合计的环比。`))),
          h('div', { className: 'xhy-pcard' },
            h('div', { className: 'ph' },
              h('h3', null, `机会分 ${score.score == null ? '—' : int(score.score)}`),
              score.partial ? PTag({ tone: 'warn', children: '部分维度数据不足' }) : null,
              PTag({ children: '待校准' }),
              h('span', { className: 'xhy-grow' }),
              h('span', { className: 'xhy-pq' }, '归一化公式待用真实课题校准')),
            h('div', { className: 'pb xhy-pscore' },
              score.breakdown && score.breakdown.length
                ? score.breakdown.map((d) => h('div', { key: d.key },
                    h('div', { className: 'row' },
                      h('span', null, h('b', null, d.label), h('span', { className: 'xhy-muted', style: { fontSize: '11.5px' } }, ` 权重 ${d.weight}`)),
                      h('b', null, d.score)),
                    h('div', { className: 'xhy-pbar', style: { marginTop: 4 } }, h('i', { style: { width: `${d.score}%` } })),
                    h('div', { className: 'ev' }, d.evidence)))
                : h('div', { className: 'xhy-pnote' }, '数据不足，暂时算不出机会分。'))))
      )
    }

    /**
     * 分析抽屉：kpi（口径 + 覆盖率 + 样本）/ seller（卖家档案 + 全部商品）/ list（任意商品集合）。
     * onOpen(view) 往抽屉栈里压下一层：{ type:'item', itemId } 或 { type:'seller', name }。
     */
    function AnalysisDrawer({ view, onClose, onBack, onOpen }) {
      const a = view.analysis
      const onOpenItem = (itemId) => onOpen({ type: 'item', itemId })
      let title = view.title || ''
      let body = null
      if (view.type === 'kpi') {
        const k = a.kpis[view.key] || {}
        title = k.label || '指标'
        body = h(React.Fragment, null,
          h('div', { className: 'xhy-kv4' },
            h('div', null, h('span', null, '数值'), h('b', null, kpiText(k))),
            h('div', { style: { gridColumn: 'span 3' } }, h('span', null, '覆盖'), h('b', { style: { fontSize: '12.5px' } }, k.cover || '—'))),
          h('div', null, h('h4', { className: 'xhy-h4' }, '口径'), h('div', { className: 'xhy-pnote' }, k.formula || '—')),
          view.key === 'sellers'
            ? h('div', null,
                h('h4', { className: 'xhy-h4' }, `全部卖家（${int(a.sellers.length)}）`),
                h('table', { className: 'xhy-ptable' },
                  h('thead', null, h('tr', null,
                    h('th', null, '卖家'), h('th', { className: 'rnum' }, '商品'), h('th', { className: 'rnum' }, '想要合计'), h('th', { className: 'rnum' }, '占比'), h('th', null, '类型'))),
                  h('tbody', null, a.sellers.map((s) => h('tr', { key: s.name, className: 'click', onClick: () => onOpen({ type: 'seller', name: s.name }) },
                    h('td', null, s.name, s.isNew ? ' ' : '', s.isNew ? PTag({ tone: 'warn', children: '新' }) : null),
                    h('td', { className: 'rnum' }, int(s.count)),
                    h('td', { className: 'rnum' }, int(s.wantSum)),
                    h('td', { className: 'rnum' }, shareText(s.share)),
                    h('td', { className: 'sm' }, s.type || '—'))))))
            : h('div', null,
                h('h4', { className: 'xhy-h4' }, `参与计算的商品（${int((k.itemIds || []).length)}）`),
                h(AnalysisItemTable, { items: itemsByIds(a, k.itemIds), onOpenItem })))
      } else if (view.type === 'seller') {
        const s = a.sellers.find((x) => x.name === view.name)
        title = view.name
        const own = s ? itemsByIds(a, s.itemIds) : (a.items || []).filter((it) => it.seller === view.name)
        body = h(React.Fragment, null,
          s ? h(SellerCard, { s }) : h('div', { className: 'xhy-pnote' }, '这个卖家没有直接竞品，只列出课题里它的商品。'),
          s
            ? h('div', { className: 'xhy-kv4' },
                h('div', null, h('span', null, '累计卖出'), h('b', null, s.soldTotal == null ? '—' : int(s.soldTotal))),
                h('div', null, h('span', null, '好评 / 差评'), h('b', null, s.good == null ? '—' : `${int(s.good)} / ${int(s.bad || 0)}`)),
                h('div', null, h('span', null, '注册'), h('b', null, s.registerAt ? s.registerAt.slice(0, 7) : '—')),
                h('div', null, h('span', null, '价格中位'), h('b', null, money(s.priceMedian))))
            : null,
          h('div', null,
            h('h4', { className: 'xhy-h4' }, `本课题里的商品（${int(own.length)}）`),
            h(AnalysisItemTable, { items: own, onOpenItem })))
      } else {
        body = h(React.Fragment, null,
          view.note ? h('div', { className: 'xhy-pnote' }, view.note) : null,
          h(AnalysisItemTable, { items: itemsByIds(a, view.itemIds), onOpenItem }))
      }
      return h(React.Fragment, null,
        h('div', { className: 'xhy-scrim', onClick: onClose }),
        h('div', { className: 'xhy-drawer', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
          h('div', { className: 'dhd' },
            onBack ? h('button', { type: 'button', className: 'xhy-btn sm', onClick: onBack }, '← 返回') : null,
            h('h3', { title }, title),
            h('button', { type: 'button', className: 'xhy-iconbtn x', title: '关闭', 'aria-label': '关闭', onClick: onClose }, h(IcoX, { size: 15 }))),
          h('div', { className: 'dbd' }, body)))
    }
````

- [ ] **Step 6: 改 `lib/ui/50-panel.js`（抽屉栈 + 分析阶段开关）**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js b/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js
--- a/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js
+++ b/plugins/dsh-vyra-xianyu-hunter/lib/ui/50-panel.js
@@ -74,7 +74,17 @@
       const [selTopic, setSelTopic] = useState('')
       const [stage, setStage] = useState('')
       const [intakeOpen, setIntakeOpen] = useState(false)
-      const [itemOpen, setItemOpen] = useState('')
+      // 抽屉栈：商品 / 指标 / 卖家 / 列表可以层层点进去，「← 返回」出栈；view 里的 analysis 沿栈向上继承
+      const [drawers, setDrawers] = useState([])
+      const pushDrawer = useCallback((view) => {
+        setDrawers((stack) => {
+          const parent = stack[stack.length - 1]
+          return [...stack, Object.assign({ analysis: parent && parent.analysis }, view)]
+        })
+      }, [])
+      const popDrawer = useCallback(() => setDrawers((stack) => stack.slice(0, -1)), [])
+      // 分析阶段默认看课题分析；旧的逐词报告（调研 / 对比 / 洞察）保留在开关后面
+      const [legacyReport, setLegacyReport] = useState(false)
       const [filterVersion, setFilterVersion] = useState(0)
       const [autoCollect, setAutoCollect] = useState('')
 // 账号池（多账号轮换采集）+ 扫码登录弹窗
@@ -375,7 +385,7 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
       useEffect(() => {
         const onKey = (ev) => {
           if (ev.key !== 'Escape') return
-          if (itemOpen) setItemOpen('')
+          if (drawers.length) popDrawer()
           else if (intakeOpen) setIntakeOpen(false)
           else if (drawer) setDrawer(null)
           else if (alertOpen) setAlertOpen(false)
@@ -383,7 +393,7 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
         }
         document.addEventListener('keydown', onKey)
         return () => document.removeEventListener('keydown', onKey)
-      }, [itemOpen, intakeOpen, drawer, alertOpen, drill])
+      }, [drawers.length, popDrawer, intakeOpen, drawer, alertOpen, drill])
 
       /* --- 派生数据 --- */
       const subjects = boot.subjects
@@ -711,7 +721,7 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
       useEffect(() => {
         if (!topic) return
         setStage(topic.stage || suggestStage(topic))
-        setItemOpen('')
+        setDrawers([])
         if (topicSubjectIds.length && !topicSubjectIds.includes(selRef.current)) pickSubject(topicSubjectIds[0])
       }, [topic && topic.id, topicSubjectIds.join('|')])
 
@@ -1155,6 +1165,26 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
           h(StageNav, { key: 'stages', topic, stage, onStage: changeStage }))
       }
 
+      /** 抽屉栈只渲染栈顶：商品走 ItemDrawer，其余走 AnalysisDrawer；栈深 > 1 时显示「← 返回」 */
+      function renderDrawerStack() {
+        const top = drawers[drawers.length - 1]
+        if (!top || !topic) return null
+        const common = {
+          key: `drawer-${drawers.length}`,
+          onClose: () => setDrawers([]),
+          onBack: drawers.length > 1 ? popDrawer : undefined,
+        }
+        if (top.type === 'item') {
+          return h(ItemDrawer, Object.assign({}, common, {
+            topicId: topic.id,
+            itemId: top.itemId,
+            onChanged: () => setFilterVersion((v) => v + 1),
+            onOpenSeller: top.analysis ? (name) => pushDrawer({ type: 'seller', name }) : undefined,
+          }))
+        }
+        return h(AnalysisDrawer, Object.assign({}, common, { view: top, onOpen: pushDrawer }))
+      }
+
       /** 主区：账号管理优先；否则课题头 + 阶段内容（滚动区统一 1180 宽） */
       function renderMain() {
         if (tab === 'accounts') {
@@ -1189,10 +1219,17 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
             onAutoStartDone: () => setAutoCollect(''),
           })
         } else if (stage === 'filter') {
-          body = h(FilterStage, { key: `filter-${topic.id}`, topic, version: filterVersion, onOpenItem: (it) => setItemOpen(it.itemId) })
+          body = h(FilterStage, { key: `filter-${topic.id}`, topic, version: filterVersion, onOpenItem: (it) => setDrawers([{ type: 'item', itemId: it.itemId }]) })
         } else if (stage === 'analyze') {
-          body = h(React.Fragment, null, renderKeywordSwitch(), renderTabs(),
-            tab === 'compare' ? renderCompare() : tab === 'insight' ? renderInsight() : renderResearch())
+          body = h(React.Fragment, null,
+            h('div', { className: 'xhy-row', key: 'ana-switch' },
+              h('div', { className: 'xhy-pseg', role: 'tablist', 'aria-label': '分析视图' },
+                h('button', { type: 'button', role: 'tab', 'aria-selected': !legacyReport, className: legacyReport ? '' : 'on', onClick: () => setLegacyReport(false) }, '课题分析'),
+                h('button', { type: 'button', role: 'tab', 'aria-selected': legacyReport, className: legacyReport ? 'on' : '', onClick: () => setLegacyReport(true) }, '逐词报告（旧）'))),
+            legacyReport
+              ? h(React.Fragment, { key: 'legacy' }, renderKeywordSwitch(), renderTabs(),
+                  tab === 'compare' ? renderCompare() : tab === 'insight' ? renderInsight() : renderResearch())
+              : h(AnalyzeStage, { key: `analyze-${topic.id}`, topic, version: filterVersion, onOpen: (view) => setDrawers([view]) }))
         } else if (stage === 'decide') {
           body = h(React.Fragment, null, renderKeywordSwitch(),
             h('div', { className: 'xhy-note', key: 'decide-note', style: { borderLeftColor: BRAND } },
@@ -3180,15 +3217,7 @@ const loginEsRef = useRef(null) // EventSource，弹窗关闭时断开
                 },
               })
             : null,
-          itemOpen && topic
-            ? h(ItemDrawer, {
-                key: 'item',
-                topicId: topic.id,
-                itemId: itemOpen,
-                onClose: () => setItemOpen(''),
-                onChanged: () => setFilterVersion((v) => v + 1),
-              })
-            : null,
+          renderDrawerStack(),
           renderLoginModal(),
           toastMsg ? h('div', { className: 'xhy-toast', key: 'toast', role: 'status' }, toastMsg) : null,
         ),
````

- [ ] **Step 7: 重建并运行，确认通过**

```powershell
node scripts/build-client.mjs
node tests/topics-ui-check.mjs
node tests/ui-check.mjs
npm test
```

Expected：`lib/client.js regenerated`；topics-ui-check 全部 `✓`（27 项，最后一项「✓ 无 React 报错」）；ui-check 以「UI 检查全部通过」结束；`npm test` 退出码 0。

- [ ] **Step 8: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @('lib/ui/00-head.js','lib/ui/20-topics.js','lib/ui/30-analysis.js','lib/ui/50-panel.js','lib/client.js','tests/topics-ui-check.mjs','tests/ui-check.mjs') | ForEach-Object { "$P/$_" }
git add -- $files
git commit -m "feat(hunter): 课题分析页与抽屉栈，采集任务轮询，商品详情接入详情全字段" -- $files
```

---

### Task 7: 文档、版本与真实环境验收

**Files:**
- Modify: `README.md`、`package.json`（版本）、仓库根 `docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md`

**Interfaces:**
- Consumes：Task 1–6 的全部行为。

- [ ] **Step 1: README**

````diff
diff --git a/plugins/dsh-vyra-xianyu-hunter/README.md b/plugins/dsh-vyra-xianyu-hunter/README.md
--- a/plugins/dsh-vyra-xianyu-hunter/README.md
+++ b/plugins/dsh-vyra-xianyu-hunter/README.md
@@ -62,18 +62,16 @@ dsh plugin link .
 ```bash
 cd plugins/dsh-vyra-xianyu-hunter/collector
 
-# 常规：搜索 + 对筛出来的高想要商品补抓详情页
+# 第一步：只搜索，写 snapshots-YYYY-MM-DD.jsonl
 uv run --with goofish-cli python collect.py 闲鱼自动发货
 
-# 只搜索不抓详情（快，8 秒一轮；详情每条要几秒）
-uv run --with goofish-cli python collect.py --no-detail 闲鱼自动发货
-
-# 控制抓几条详情（默认 6）
-uv run --with goofish-cli python collect.py --detail-top 10 闲鱼自动发货
+# 第二步：按商品 ID 抓详情，写 details-YYYY-MM-DD.jsonl（多账号轮换，同账号随机间隔）
+uv run --with goofish-cli python collect.py --details 1104106996350,1104106996351
 ```
 
-**抓详情前会先筛相关性。** 搜「闲鱼客服」会搜出微博会员、KFC 券这类高热商品，
-它们只在正文里顺带提一句「不用联系客服」。不筛就抓，抓回来的是 654 字的无关文案。
+**两步分开跑，Python 不做任何相关性判断。** 抓哪些商品的详情由插件决定：先按课题意图三分类，
+再从直接竞品里挑（见下面「商机课题 · 采集」）。详情经 `goofish_run.py` 调用，浏览器通道默认 `msedge`
+（没装 Chrome 也能跑；可用环境变量 `GOOFISH_BROWSER_CHANNEL` 改）。
 
 ---
 
@@ -95,6 +93,7 @@ data/
   assistant.json         问 AI 浮窗的会话 id、历史清单与当前研究对象上下文
   accounts-state.json    多账号采集健康度（今日用量、成功率、冷却、上次使用时间）
   snapshots-YYYY-MM-DD.jsonl   每日采集快照
+  details-YYYY-MM-DD.jsonl     商品详情（浏览、想要、收藏、发布时间、服务已售、卖家档案、正文；同一商品取最近一次）
 ```
 
 想换位置，在插件设置里改 `dataDir` 即可。也可以用环境变量 `XIANYU_DATA_DIR` 覆盖（仅供测试）。
@@ -113,8 +112,10 @@ data/
 一句需求 → 意图 + 最多 5 个搜索词 → 三分类（直接竞品 / 替代形态 / 无关）。
 
 - **立题**：输入一句需求（如「微信小程序、APP、网站代发布」），AI 整理出结构化意图（核心服务、同义说法、服务对象、商品形态、必须满足、排除项）和最多 5 个搜索词，每个词先预检货量；模型不可用时退回规则解析。
-- **筛选**：按课题意图逐条三分类，模型不可用时按规则兜底；商品可点开看详情、想要数历史和手动改判（跨意图保留）。
-- **七阶段导航**：立题 / 采集 / 筛选已可用；分析 / 方案 / 跟踪沿用原页面（顶部可切换课题内的多个搜索词）；决策留到第 3 期。
+- **采集**：搜索 → 判定 → 详情三步在后台跑，页面每 1.5 秒刷新进度，切走再回来能接上。详情预算：首轮按想要数抓 Top 20 直接竞品（不足用替代形态补位）；之后每轮只抓新出现的直接竞品（最多 20 条）+ 想要 Top 5 中今天没抓过的。单条可在商品详情里点「抓取详情」补抓。
+- **筛选**：按课题意图逐条三分类，模型不可用时按规则兜底；商品可点开看详情（浏览量、转化率、上架天数、日均想要、服务已售、卖家档案）、想要数历史和手动改判（跨意图保留）。
+- **分析**：只看直接竞品的 10 个指标（想要合计、日均想要、转化率、卖家数、头部 3 家集中度、价格中位、新进场卖家、新上架商品、单品想要增量、替代形态）+ 上架时间分组、发布月份、头部卖家、价格带、搜索词贡献、课题环比、5 维机会分（待校准）。每个数字、表格行、柱子、卖家卡都能点开看口径和背后的商品，商品再点开看详情，「← 返回」逐层退回。旧的逐词报告（调研 / 对比 / 洞察）在「逐词报告（旧）」开关后面。
+- **七阶段导航**：立题 / 采集 / 筛选 / 分析已可用；方案 / 跟踪沿用原页面（顶部可切换课题内的多个搜索词）；决策留到第 3 期。
 - **数据文件**：课题存 `topics.json`；判定缓存在 `judge-cache.json`（键 `topicId::intentHash::itemId`，意图改了自动失效）；手动改判存 `judge-overrides.json`。
 - **迁移**：旧版研究对象首次启动自动迁成课题，`subjects.json` 保留并继续作为每个搜索词的采集单元。
 
@@ -269,7 +270,10 @@ accountCooldownMinutes: 30    # 命中风控后的冷却时间（分钟）
 - **想要数 ≠ 成交量**：闲鱼不公开销量，只能靠「次日商品消失率」反推，本插件不做这个推算
 - **供给量是搜索匹配数**：含擦边与重复铺货，只看相对变化
 - **价格取样本分位**：样本最多 30 条，不是全量
-- **浏览量拿不到**：闲鱼搜索接口与详情接口都不返回该字段，所以不显示这一列
+- **浏览量只来自详情**：搜索接口不返回浏览量；详情接口有。依赖详情的指标（日均想要、转化率、上架时间、新进场卖家）都标注「详情覆盖 X / Y」
+- **课题指标只算直接竞品**：替代形态单独一张卡，未判定的不计入；直接竞品少于 10 条或抓过详情的少于 5 条时标「样本不足」
+- **机会分待校准**：5 维权重（需求强度 30 / 需求走势 20 / 竞争格局 25 / 价格空间 15 / 进入门槛 10），缺数据的维度不参与；归一化公式需要真实课题校准
+- **交付方式按规则归类**：「远程代操作 / 提供账号资质 / 教程指导 / 其他」按标题与正文关键词判断，AI 归类在第 3 期
 - **想要数缺失时置 0**：整批样本解析不出「N人想要」会标 `wantMissing`，避免污染密度计算
 - **配图分析不了**：采集端只存标题、价格、标签，没有任何图片信息
 - **方案文案约 200-300 字**：样本里没有更细的功能描述，插件又不许编造，写不到 600 字
````

- [ ] **Step 2: 版本号**

`package.json`：`"version": "0.6.0"` 改为 `"version": "0.7.0"`。改完核对 `scripts.test` 末尾应为：

```
... && node tests/want-missing-test.mjs && node tests/details-test.mjs && node tests/analysis-test.mjs && node tests/topic-jobs-test.mjs && node tests/topics-analysis-rpc-test.mjs && python tests/collect-details-test.py"
```

- [ ] **Step 3: 设计文档对齐**

`docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md` 第 7 节把

```
| `topics.collect` | 搜索 → 判定 → 详情 三步；第 1 期同步返回，jobId 进度轮询放第 2 期 |
```

替换为

```
| `topics.collect` | 搜索 → 判定 → 详情 三步，后台任务立即返回 `{ job }` |
| `topics.collectStatus` | 按 `jobId` 或课题 `id` 取任务进度（前端每 1.5 秒轮询） |
```

第 10 节第 2 期那一行末尾的验收列后补一句：`（0.7.0 已实现：详情预算首轮 Top20 / 增量新增 + Top5 复抓；机会分标「待校准」；交付方式规则归类，AI 归类与定时采集抓详情移到第 3 期）`。

- [ ] **Step 4: 全量测试**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins\plugins\dsh-vyra-xianyu-hunter
npm test
node tests/ui-check.mjs
node tests/topics-ui-check.mjs
```

Expected：三条命令都通过。

- [ ] **Step 5: 真实环境验收（DSH 桌面客户端，真实账号）**

按顺序操作并截图（存 `%TEMP%`，文件名随意，README 里不提交截图）：

1. 打开已有课题「微信小程序、APP、网站代发布」→ 采集 → 点「立即复采」。Expected：按钮变「采集中…」，三步依次高亮；详情一步显示「首轮计划 N 条：已抓 x，失败 y」（N ≤ 20），结束后出现绿/黄色结果条「完成：成功 5 个词……详情抓到 x / N 条」。切到别的阶段再切回采集页，进度仍在。
2. 筛选 → 点一条直接竞品。Expected：浏览量、收藏、转化率、上架天数、日均想要、服务已售都有数字；卖家卡显示「在售 / 累计卖出 / 注册 / 好评差评」。对一条「未抓详情」的商品点「抓取详情」，几秒后字段填上。
3. 分析。Expected：10 张指标卡有数字（单品想要增量在第 2 次采集后才有）；点「日均想要中位数」看到口径与「详情覆盖 x / y」；点抽屉里一行进商品详情，「← 返回」回到口径抽屉；点头部卖家卡看到卖家档案与商品；价格带柱子、搜索词行可点；机会分卡片有「待校准」。
4. 点「逐词报告（旧）」，调研 / 对比 / 洞察页仍正常。
5. 隔天（或改系统时间后）再采一次：详情一步显示「增量（新增 a 条 + 复抓 b 条）」，b ≤ 5；分析页「单品想要增量」与「课题环比」出现数字。

把实际数字补进 README「商机课题」小节末尾，格式仿照「0.6.0 实测」：`**0.7.0 实测（日期，DSH 桌面客户端，真实账号采集）**：` + 4–6 条要点。

- [ ] **Step 6: 提交**

```powershell
Set-Location c:\myself\projects\my\open-source\dsh-vyra-plugins
$P = 'plugins/dsh-vyra-xianyu-hunter'
$files = @("$P/README.md","$P/package.json",'docs/superpowers/specs/2026-12-18-xianyu-hunter-lifecycle-design.md')
git add -- $files
git commit -m "docs(hunter): 0.7.0 两步采集与课题分析口径，设计文档对齐第 2 期" -- $files
```

---

## 第 3 期预留（本期不做）

- 定时自动采集（`autoCollectTick`）里的详情抓取：目前只搜索，不抓详情。
- 交付方式 / 卖点的 AI 归类、AI 结论草稿、决策留档与复盘。
- 机会分归一化用 5 个以上真实课题回看校准后去掉「待校准」。
