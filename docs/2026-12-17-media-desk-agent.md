# 自媒体工作台 2.8.0：Agent 也能用

一句话：把整个工作台做成了 Agent 的技能——`media_desk` 工具 + `media-desk` 运行时技能。
用户在界面上能做的每一件事，Agent 都能做，而且和界面走同一套业务逻辑、同一份数据。

## 交付内容

### 1. 共享业务入口 `src/service.js`

把原先写在 `src/host.js` 路由里的业务逻辑原样搬出来，成为界面和工具共用的唯一入口：

- `state` / `productState` / `insights` / `monidStatus`
- `ops`（一批工作台操作，记入撤销栈）、`undo`
- `chat`（模型一句话改稿，不可用时退回本地规则）、`chatClear`
- `produce` / `produceCancel` / `produceRegen` / `produceSave` / `produceReveal`
- `captureUrl` / `accountRefresh` / `styleExtract` / `monidImport` / `upload`
- `settings` / `settingsUpdate` / `settingsTest` / `skillsLearn` / `skillsExport`

每个方法返回和 `/media-desk/*` 接口一致的形状；失败时抛出带 `status` 的 Error。
HTTP 路由只剩转发，**行为与 2.7.3 一致**（`chat` 的模型提示词、revise 逻辑、`canDraw` 判断都照旧）。

### 2. Agent 工具 `src/agent.js` —— `media_desk`

每个会话自动可用，`execute(input)` 按 `action` 分发：

| 组 | action |
| --- | --- |
| 读取 | `state`、`items`（按 status / kind / query 过滤）、`item`（含完整成稿） |
| 写入 | `ops`（全量工作台操作表）、`undo`、`capture_url`、`upload` |
| 成稿 | `produce`（支持 `id` / `ids` 批量、`withImages`）、`produce_status`、`produce_regen`、`produce_cancel`、`produce_save`、`produce_reveal` |
| 对话 | `chat`、`chat_clear` |
| 复盘 | `insights`、`skills_learn`、`skills_export` |
| 风格/账号 | `style_extract`、`account_refresh`、`monid_status`、`monid_import` |
| 设置 | `settings`、`settings_update`、`settings_test` |

- 结果统一 `{ ok: true, ... }` / `{ ok: false, error }`，模型不会拿到未捕获异常。
- `state` 返回压缩摘要（item 只带摘要和 `production` 概览），细节用 `item {id}` 取全量；成稿用 `produce_status {id}` 取。
- 参数 schema 带每个 action 对应的字段描述（`ops`、`label`、`ids`、`target`、`message`、`focusId` 等）。

### 3. 运行时技能 `media-desk`

和 `vyra-dsh-pilot` / `vyra-dsh-console` 同一套注册方式：`ctx.inject(['skills'])` → `skills.register(...)`。

- 名字 `media-desk`（kebab-case），`source: 'dsh-vyra-media-desk'`（宿主必需字段），`description` 写「何时用」。
- 正文按工作台本身的工作流写：**记灵感 → 选角度/配人群 → 一键成稿 → 排期 → 发布与复盘**，带完整 `ops` 清单、平台/状态/kind 枚举、成稿轮询规则、风格与规则如何生效。
- 硬规矩：示例数据不动；`clear_samples` / 删除类 / `monid_import`（花 Monid 余额）/ `settings_update` 先向用户确认；写失败照实转告。
- 不写 `invocation`：运行时注册缺省即「模型和用户都能调」。

### 4. `src/host.js`

- 路由改为调 `service`，文件服务、鉴权、静态资源逻辑不变。
- `apply()` 末尾通过可选依赖注入注册工具与技能（`ctx.inject(['tools'])` / `ctx.inject(['skills'])`，嵌套 `owner.effect` 随插件卸载）。
- 没有 `tools` / `skills` 服务的组合照样能启动工作台界面。

### 5. 文档

- `plugins/vyra-media-desk/README.md`：新增「Agent 也能用」一节。
- `plugins/vyra-media-desk/README.en.md`：新英文说明页。
- `scripts/market-manifest.ts`：同步中英文描述（带上 `media_desk` / `media-desk`）。
- 版本号：`dsh-vyra-media-desk` 2.7.3 → **2.8.0**（新增能力，次版本号）。
- `docs/index.json` / `docs/index-github.json`：由 `pnpm run build:index` 重建，新增 2.8.0 条目并 pin 到装着该版本文件的提交。

## 自检

三个不依赖宿主的测试（`node plugins/vyra-media-desk/test/*.test.mjs`）：

- `agent-tool.test.mjs`：工具注册契约 + 记灵感 → 排期 → 状态校验失败 → 对话 → 成稿 → 撤销 → 上传 → 全部 action 不抛异常。
- `skill.test.mjs`：技能注册契约（kebab-case 名、`source`、`description`、正文覆盖面、枚举与确认条款）。
- `host-apply.test.mjs`：假 ctx 下 `apply()` 注册了 `/media-desk` 路由、`media_desk` 工具、`media-desk` 技能，且工具能读状态。

## 发版流程（已验证的顺序）

1. 提交插件文件（含 `package.json` 2.8.0）→ 得到 commit A。
2. `scripts/add-market-version.mjs` 给 `market-manifest.ts` 加 2.8.0 条目，`commit` 写 A。
3. `pnpm run build:index` 重建两个索引文件 → 提交清单与索引 → commit B。
4. 推送 A、B；`verify:index`、`verify:index-fresh`、`verify:recent` 全绿。

## 已知边界

- 工具返回的 `state` 是压缩版；要成稿正文/全部图要用 `item` / `produce_status` 取。
- 成稿是异步的：`produce` 返回 `started: true` 后要轮询 `produce_status`。
- 视频封面（画面叠大字）由浏览器合成，工具侧只接受现成的 `data:image/jpeg;base64,...`。
- 改了 `src/` 需要重启 DeepSeek Harness 才会加载新工具和技能（本地是 link 安装，重启即生效）。
