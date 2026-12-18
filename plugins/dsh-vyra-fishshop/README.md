# 超级鱼小铺（dsh-vyra-fishshop）

**简体中文** · [English](README.en.md)

把鱼小铺卖家后台（seller.goofish.com）的商品编辑、SKU、擦亮、下架、类目推荐能力和闲鱼客服插件的经营数据库，一起暴露给 AI：**可操作、可分析**。

依赖 `dsh-vyra-xianyu-delivery`（闲鱼客服插件）——本插件直接复用它的 `vendor/worker.py`（登录态、mtop 签名、`_m_h5_tk` 保活只有一份真源），不复制、不另起登录。worker 按相对路径查找同级目录 `plugins/vyra-xianyu-delivery/vendor/worker.py`，所以本插件需要与闲鱼客服插件按这个目录布局一起安装。

## 安装

**DSH Web（默认）**

```sh
dsh plugin --profile web add dsh-vyra-fishshop
```

**DSH Desktop**

```sh
dsh plugin --profile desktop add dsh-vyra-fishshop
```

**从本仓库源码**

```sh
git clone https://github.com/lanxiake/dsh-vyra-plugins.git
dsh plugin --profile web add ./dsh-vyra-plugins/plugins/dsh-vyra-fishshop
```

升级 / 卸载：

```sh
dsh plugin --profile web update dsh-vyra-fishshop
dsh plugin --profile web remove dsh-vyra-fishshop
```

安装后重启 DSH 生效。运行前提：

- **Node.js ≥ 24.9.0**（`package.json` 的 `engines`）。本地经营库优先用内置 `node:sqlite` 读取，没有时退化为系统里的 `python`（`sqlite3`）。
- **`uv`**（或把 `cliCommand` 指向等价命令）：每次平台调用执行 `uv run --with goofish-cli --with portalocker python <worker.py> <op> <json>`。
- **闲鱼客服插件 `dsh-vyra-xianyu-delivery`** 已安装并启用，且其 worker 位于同级目录 `plugins/vyra-xianyu-delivery/vendor/worker.py`；登录态和 cookie 由它维护，本插件不另做登录。
- 系统 PATH 里有 `python`（仅当 Node 缺少 `node:sqlite` 时，`lib/data.js` 的退路需要它）。

## 配置

`cordis.patch.yml` 的 `fishshop` 行：

```yaml
fishshop:
  readOnly: false          # true = 所有写工具直接拒绝，AI 只能出方案
  confirmWrites: false      # 预留：当前代码只读入，未实现确认流程
  dataFile: ''              # 经营库路径，默认 ~/.dsh/xianyu-delivery/data.sqlite
  cliCommand: uv            # 执行 worker 的命令，可写绝对路径（index.js 支持，默认配置行未列出）
```

| 键 | 默认值 | 说明 |
|---|---|---|
| `readOnly` | `false` | `true` 时五个写工具（`fishshop_item_update`、`fishshop_sku_update`、`fishshop_item_polish`、`fishshop_item_offline`、`fishshop_item_delete`）直接拒绝并提示关闭只读；读工具与数据工具不受影响 |
| `confirmWrites` | `false` | 预留字段：`index.js` 会合并进配置，但当前没有任何工具读取它，写操作前不会弹出确认或生成待确认提案 |
| `dataFile` | `''`（即 `~/.dsh/xianyu-delivery/data.sqlite`） | 经营库（闲鱼客服插件的本地 SQLite）路径；只读访问 |
| `cliCommand` | `'uv'` | 调用 worker 的可执行命令；默认配置行没有列出它，但 `index.js` 支持传入 |

## 工具

统一返回 `{ ok: true, data }` 或 `{ ok: false, data: { error } }`，渲染为格式化 JSON 文本；失败不会抛到 Agent 调用层。

| 工具 | 类型 | 入参 | 说明 |
|---|---|---|---|
| `fishshop_account` | 只读 | 无 | 探测账号模式（`fishshop` 鱼小铺 / `personal` 个人）、是否支持 SKU、佣金费率、违规信息；所有平台操作前先调这个确认 |
| `fishshop_item_detail` | 只读 | `itemId` | 商品编辑快照（标题、价格、描述、图片、规格、库存、类目等完整字段）；鱼小铺走 backend 链路，个人卖家走个人版。改商品前必须先拿快照 |
| `fishshop_item_update` | **写** | `itemId`, `patch` | 修改在售商品：`patch` 支持 `price`、`originalPrice`、`title`、`desc`、`images`，只传要改的字段；已下架商品会被拒绝；多规格商品改价要走 SKU 工具；至少给一个字段 |
| `fishshop_sku_detail` | 只读 | `itemId` | 多规格明细：返回 `skus[]`（`sku_id`、`price_in_cent`、`quantity`、`specs`）以及商品状态与基础价；多规格商品改价/改库存前先调这个 |
| `fishshop_sku_update` | **写** | `itemId`, `updates[]` | 按 SKU 改价/改库存；工具参数说明里写的是 `[{ skuId, price, quantity }]`，但当前 worker 实际读取 `sku_id` 与 `stock`（价格用 `price`），见「风险与限制」 |
| `fishshop_item_polish` | **写** | `itemId` | 擦亮（让商品在类目流里重新排前）；限流敏感，慎用 |
| `fishshop_item_offline` | **写** | `itemId` | 下架（不再对外可见，可重新上架） |
| `fishshop_item_delete` | **写** | `itemId` | 删除（不可恢复；AI 默认只建议下架，删除需用户明确要求） |
| `fishshop_category_recommend` | 只读 | `title`, `imagesJson?` | 类目推荐：按标题与图片返回推荐类目 id/名；`imagesJson` 是图片 URL 数组的 JSON 字符串，默认 `'[]'`；用于发布前校验 |
| `fishshop_data_tables` | 只读 | 无 | 经营库表清单：表名、列名、行数（`node:sqlite` 可用时）；老 Node 退化路径只返回表名列表 |
| `fishshop_data_query` | 只读 | `sql`, `limit?` | 经营库只读查询：只允许单条 `SELECT` / `WITH`，拒绝写关键字，未写 `LIMIT` 时自动补 `limit`（默认 200，范围 1–5000），返回行数也始终受 `limit` 截断 |

写操作受 `readOnly` 配置控制（默认 `false`，可一键降级为纯只读）。

**平台工具的 worker 调用**：`lib/worker.js` 用 `cliCommand` 执行 `run --with goofish-cli --with portalocker python <WORKER_PATH> <op> <JSON>`，超时 120 秒、`maxBuffer` 16 MiB，取 stdout 最后一行非空 JSON 并要求 `ok: true`；环境注入 `NO_COLOR=1`、`PYTHONIOENCODING=utf-8`、`GOOFISH_NO_CHROME_BOOTSTRAP=1`。worker 文件缺失时插件仍能启动，所有平台工具会返回「找不到 worker：… 请先安装并启用 dsh-vyra-xianyu-delivery 插件」，数据工具照常可用。

**数据工具的 SQL 守卫**：`lib/data.js` 去掉 SQL 末尾分号后，以 `SELECT` / `WITH` 开头才放行；含 `insert` / `update` / `delete` / `drop` / `create` / `alter` / `attach` / `detach` / `pragma`（`pragma table_info` 除外）或内部 `;` 直接拒绝。未写 `LIMIT` 时自动追加 `LIMIT <clamp(limit, 1, 5000)>`（`limit` 默认 200）；无论 SQL 是否自带 `LIMIT`，返回行数都在达到 `limit` 时截断。库文件不存在时报错「数据库不存在：<path>（先启用闲鱼客服插件）」。`node:sqlite` 可用时以 `readOnly: true` 打开；否则走 `python` + `sqlite3`（30 秒超时）。

## 技能

启用后自动安装 `fishshop-ops` 技能到 `~/.dsh/skills/fishshop-ops`（内容来自包内 `builtin-skills/fishshop-ops/SKILL.md`）：

- 只有 `~/.dsh/skills` 目录已存在、且目标 `~/.dsh/skills/fishshop-ops` 不存在时才复制；不会覆盖用户已有同名技能；`~/.dsh/skills` 不存在时不会创建，技能不安装（工具不受影响）。
- 卸载插件（`dispose`）时注销本次注册的工具，并只删除本次由插件复制过去的技能目录。

技能教 AI 按「先读快照 → 出方案 → 用户确认 → 落地 → 复查」的流程做商品优化（先 `fishshop_account`，再用闲鱼客服插件的 `xianyu_list_items` 找商品 → `fishshop_item_detail` → 诊断 → 出方案 → 确认后 `fishshop_item_update` → 复查），以及多规格走 `fishshop_sku_detail` → `fishshop_sku_update`、辅助上架（`xianyu_draft_item` → `xianyu_preflight_draft` → `fishshop_category_recommend` 校验类目 → `xianyu_publish_item`），还有用 SQL 分析订单/会话/回复数据的流程与风控红线。技能里引用的 `xianyu_*` 工具来自闲鱼客服插件，未启用该插件时这些步骤不可用。

## 与闲鱼客服插件的分工

| 事项 | 归属 |
|---|---|
| 买家消息自动回复、发货、卡券、网盘 | dsh-vyra-xianyu-delivery（不动） |
| 商品端操作（改价/擦亮/下架/删除/SKU） | 本插件 |
| 经营数据分析 | 本插件（只读它的库） |
| 上架 | 客服插件提供 `xianyu_list_items`、`xianyu_draft_item`、`xianyu_preflight_draft`、`xianyu_publish_item`；本插件加 `fishshop_category_recommend` 类目校验 |

## 风险与限制

- 走非官方接口，违反闲鱼用户协议，有账号受限/封禁风险；写操作风险高于读
- 擦亮/批量改价是风控敏感动作，技能里已写入节流纪律
- **worker 路径依赖同级目录名**：代码固定查找 `plugins/dsh-vyra-fishshop/lib/../../vyra-xianyu-delivery/vendor/worker.py`（即同级目录名必须是 `vyra-xianyu-delivery`，而 npm 包名是 `dsh-vyra-xianyu-delivery`）；安装布局不同会导致找不到 worker，此时平台工具报错，数据工具仍可用
- **`confirmWrites` 未实现**：只是保留配置项；需要人工确认时请在流程 / 技能侧要求用户先确认再调用写工具
- **`fishshop_item_update` 的边界**：只处理在售商品；`patch.images` 会交给 worker 处理；多规格商品改价会被拒绝，需走 `fishshop_sku_update`；`patch` 只含要改的字段，未传字段不会主动合并回写
- **SKU 更新参数键不一致**：`lib/tools.js` 的参数说明与示例写 `skuId` / `quantity`，但 `worker.py` 的 `item-sku-update` 只读取 `sku_id` / `stock`（`price` 两边一致）；按工具说明传 `skuId` 会得到「找不到规格」。当前实现下应传 `sku_id` 与 `stock`，并先以 `fishshop_sku_detail` 的 `skus[].sku_id` 为准
- **数据工具只覆盖只读查询**：SQL 守卫是关键字与单语句检查，不是完整 SQL 解析器；返回行数有上限；`dataFile` 找不到时直接报错，不自动建库
- **无自动化测试**：当前包没有 `scripts` / `test`；`prototype/`（`v3.html`、`v5.html`、`REFERENCE.md`）与 `scripts/export-cookies.py` 是开发参考文件，不在 `package.json` 的 `files` 白名单里
- **遗留描述差异**：`package.json` 的描述提到「媒体」，但没有独立媒体工具；图片修改通过 `fishshop_item_update` 的 `patch.images` 完成

## 文件结构

```
plugins/dsh-vyra-fishshop/
├── index.js                              # 宿主入口：apply(ctx, config) 注册工具、安装技能
├── lib/
│   ├── tools.js                          # 11 个工具定义与 readOnly 守卫
│   ├── worker.js                         # 调用同级 vyra-xianyu-delivery/vendor/worker.py
│   └── data.js                           # 经营库只读访问（node:sqlite / Python 退路）
├── builtin-skills/fishshop-ops/SKILL.md  # 随包技能正文
├── cordis.patch.yml                      # 插件行与默认配置
├── icon.svg
├── README.md
├── README.en.md
├── assets/qq-group.png                   # 交流群二维码（随包发布）
├── prototype/                            # 开发参考，不随包发布
│   ├── REFERENCE.md
│   ├── v3.html
│   └── v5.html
└── scripts/export-cookies.py             # 开发辅助脚本，不随包发布
```

## 测试

当前没有自动化测试，`package.json` 里也没有 `test` 脚本。改动后建议在宿主里手动冒烟：

1. 调 `fishshop_account` 确认账号模式与 worker 链路；
2. 调 `fishshop_data_tables` / `fishshop_data_query` 确认本地经营库可读；
3. 开启 `readOnly: true` 调一个写工具，确认返回只读拒绝；
4. 检查 `~/.dsh/skills/fishshop-ops` 是否按预期安装 / 卸载时清理。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>

## License

MIT
