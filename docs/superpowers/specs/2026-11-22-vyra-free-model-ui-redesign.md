# 免费模型插件 · 界面重做与配置写入 设计

日期：2026-11-22
状态：待评审
前置：`2026-11-22-vyra-free-model-design.md`（已交付的 v0.1.0）

---

## 1. 问题

v0.1.0 交付后，用户在真机上看到的设置页是**裸 HTML**：没有边框、没有圆角、没有间距，三块内容竖着堆在一起。

用户原话：

> 上面的UI界面也太丑了吧，几乎不能用。你可以参考一下：Our Free Model中的前端组件来写呀，要简单操作，不是简陋的前端。配置给codex\claudecode等，是自动设置修改环境变量或者复制配置文件。所有功能、界面都需要成熟点。

### 1.1 根因（已证实，非推测）

`client.js` 定义了 `CSS` 常量，但 `apply()` **从未把它挂到 `document.head`**。样式表存在于源码、存在于测试断言里（`exports.__test.CSS`），却从未到达页面。

Our Free Model 在 `apply()` 里用 `ctx.effect` 创建 `<style>` 并 append 到 `document.head`（其 `client.js` 第 9039–9044 行），本插件漏了这一步。

**已修复**（提交 `e5be5fb`），并补了会失败的测试：断言 `apply()` 追加 `<style>`、内容含真实规则、`data-plugin` 正确、dispose 时移除。CSS 完整性检查脚本 `scripts/check-css.mjs` 同批加入。

### 1.2 同时查出的第二处缺陷

CSS 引用了三个**不存在的主题 token**：

| 写错的 | 应为 |
| --- | --- |
| `--dsw-alias-bg-layer-3` | `--dsw-alias-bg-layer-2` |
| `--dsw-alias-state-business-primary` | `--dsw-alias-brand-primary` |
| `--dsw-alias-state-warning-primary` | `--dsw-alias-state-warn-primary` |

这类错误不会报错，只会让那条规则静默失效——即使样式表挂上了，卡片边框和按钮高亮依然是坏的。已全部替换，`check-css.mjs` 现在硬性拒绝任何未发布的 token。

### 1.3 用户看到但**不是**缺陷的三处

诚实记录，避免误修：

| 现象 | 实际原因 |
| --- | --- |
| 「账号功能已由 Our Free Model 接管」 | 按设计如此（spec §4.4 同装保护）。OFM 已挂载 `accountPool`，本插件正确地让出了所有权 |
| 「0 个可用 / 暂时连不上」 | `catalog.json` 不存在 = 目录从未成功刷新过。需在交付前确认刷新为何没落盘 |
| 「已关闭」 | `settings.json` 里 `enabled:false`，是验收测试时点开关留下的状态，不是缺陷 |

---

## 2. 目标

1. 设置页的视觉与交互达到 OFM 的水准，但**只保留三步**需要的内容
2. 配置 Codex / Claude Code 变成**一键写入**，不再要求用户复制粘贴
3. 写入必须**不破坏**用户现有的可用配置

### 2.1 成功标准

- 用户打开设置页，看到的是一屏有层次的卡片，不是裸文本
- 点「写入配置」后，对应工具**无需再手工编辑任何文件**即可使用
- 写入前自动备份；点「还原」能精确回到写入前
- 若用户已有别的 provider 配置，写入后它**仍然完好**

---

## 3. 硬约束

### 3.1 不破坏用户现有配置（最高优先级）

实测两台机器的现状：

**`~/.claude/settings.json`** 已有可用配置，指向第三方中转站：

```json
{ "env": {
    "ANTHROPIC_AUTH_TOKEN": "…",
    "ANTHROPIC_BASE_URL": "https://ai.ctaigw.cn",
    "ANTHROPIC_MODEL": "deepseek-v4.1-flash[1M]",
    "…": "另有 14 个键"
} }
```

**`~/.codex/config.toml`** 同样有可用配置：

```toml
model_provider = "custom"
model = "gpt-5.6-terra"

[model_providers.custom]
base_url = "https://www.llm-link.top/v1"
```

**Codex 桌面版没有 `--profile` 概念**（已核实：`config.toml` 只有一份，全局状态里无 profile 键）。所以「新增一个 provider 段而不改 `model_provider`」在 Codex 上**等于新增了段但用不到**——必须改 `model_provider` 才生效。

### 3.2 由此产生的策略

| 工具 | 写入方式 | 生效方式 |
| --- | --- | --- |
| Claude Code | `settings.json` 写入独立键 `vyraFree`（**不碰 `env`**） | 由插件生成启动脚本，脚本里设 `ANTHROPIC_BASE_URL` 等并 exec `claude` |
| Codex | `config.toml` 新增 `[model_providers.vyra-free]` 段（不碰 `custom`） | 同上，生成启动脚本设 `model_provider` 相关环境变量后 exec `codex` |

**启动脚本而非改写默认**：这是唯一既能生效、又完全不动用户现有配置的做法。用户原来的 `claude` / `codex` 命令行为不变。

脚本位置：`~/.dsh/vyra-free-model/bin/claude-vyra` 与 `codex-vyra`（Windows 为 `.cmd`）。

### 3.3 备份与还原

- 每次写入前把原文件整份复制为 `<file>.vyra-bak-<ISO时间戳>`
- 只保留最近 5 份备份，更早的删除（避免堆积）
- 「还原」列出可用备份，选中后整份写回
- 写入用「临时文件 + rename」，中途崩溃不留半截文件

---

## 4. 界面设计

### 4.1 视觉语言（取自 OFM，不照搬密度）

- 卡片：`border-radius: 18px`，`border: 1px solid color-mix(in srgb, var(--dsw-alias-border-l2) 78%, transparent)`
- 背景：`linear-gradient` 叠 `radial-gradient` 柔光，用 `color-mix` 混合主题色
- 间距：卡片内 `20px 22px`，卡片间 `18px`
- 标题层级：页面标题 17px/600，块标题 13px/600 带左侧 3px 主题色竖条
- 交互：hover 提亮 `bg-layer-2`，focus-visible 用品牌色 2px outline

### 4.2 三块内容（保持三步不变）

```
┌─ 免费模型 ────────────────────────── [先关掉] ─┐
│ 装上就能用。选个模型，需要更多额度时登录一次。    │
├────────────────────────────────────────────────┤
│ ▎模型                            13 个可用      │
│   ◉ 自动选择（推荐）    自动挑一个当前能用的      │
│   ○ particle-1         256K  能看图            │
│   ○ nemotron-3.5-super-vl  256K  能看图        │
│   … 展开全部 13 个                              │
├────────────────────────────────────────────────┤
│ ▎账号（可选）                                   │
│   不登录也能用。登录一家国内账号，多一份额度。     │
│   Qoder 中国版        [登录]                   │
│   TRAE                [登录]                   │
│   … 更多                                        │
├────────────────────────────────────────────────┤
│ ▎给别的工具用（可选）                            │
│   [ 写入配置 ]  已写入 · 备份于 22:31  [还原]    │
│   ┌ Codex ──────────────────────────┐          │
│   │ ✓ 已写入   启动命令  codex-vyra  │          │
│   └──────────────────────────────────┘          │
│   ┌ Claude Code ─────────────────────┐          │
│   │ ✓ 已写入   启动命令  claude-vyra  │          │
│   └──────────────────────────────────┘          │
└────────────────────────────────────────────────┘
```

### 4.3 交互状态

每个写入项有五种状态，各自一句人话 + 一个动作：

| 状态 | 显示 | 动作 |
| --- | --- | --- |
| 未写入 | 灰色圆点 + 「未配置」 | 「写入」 |
| 写入中 | 转圈 + 「正在写入…」 | 禁用 |
| 已写入 | 绿色勾 + 「已写入」 + 启动命令 | 「还原」 |
| 写入失败 | 红色 + 失败原因（截断 120 字） | 「重试」 |
| 有更新 | 黄色 + 「配置已过期」 | 「更新」 |

---

## 5. 组件与接口

### 5.1 前端组件（`client.js`）

```
Card({ title, hint, action, children })      // 统一卡片外壳
BlockTitle({ children })                      // 带竖条的小标题
Row({ selected, onSelect, primary, meta })    // 可选中行（模型/账号复用）
Btn({ kind: 'primary'|'ghost'|'quiet', ... }) // 三档按钮
StatusDot({ state })                          // 未写入/已写入/失败/过期
ToolCard({ tool, status, onWrite, onRestore })// 单个工具的配置卡
```

所有组件导出到 `__test`，用现有 stub-React 渲染器断言，不引入测试依赖。

### 5.2 后端路由（`index.js`）

| 路由 | 作用 | 返回 |
| --- | --- | --- |
| `POST /configure` | 写入配置（`{ tool, dryRun }`） | `{ tool, written, backupPath, command }` |
| `POST /configure/restore` | 从备份还原（`{ tool, stamp }`） | `{ tool, restored, from }` |
| `GET /configure/status` | 读三件套状态 | `{ tools: [{ tool, configured, backupAt, stale }] }` |

### 5.3 写入模块（`src/configure.js`，新文件）

```js
detectTool(tool)              // -> { supported, configPath, existing }
planWrite(tool, values)       // -> { path, before, after, backup } 纯函数，可测
applyWrite(plan)              // 落盘：备份 → 临时文件 → rename
restore(configPath, stamp)    // 从备份整份写回
listBackups(configPath)       // -> [{ stamp, path, bytes }]
```

`planWrite` 是纯函数，给定原文件内容与要写的键，返回写入后的完整内容。所有「不破坏原有」的保证在这一层测试，不需要真写磁盘。

### 5.4 各工具的写入内容

**Claude Code** — `~/.claude/settings.json`，新增顶层键：

```json
"vyraFree": {
  "ANTHROPIC_BASE_URL": "http://127.0.0.1:<port>",
  "ANTHROPIC_AUTH_TOKEN": "<key>",
  "ANTHROPIC_MODEL": "<selected model>"
}
```

启动脚本 `claude-vyra.cmd`：

```bat
@echo off
set ANTHROPIC_BASE_URL=http://127.0.0.1:8899
set ANTHROPIC_AUTH_TOKEN=sk-…
set ANTHROPIC_MODEL=kilo-auto/free
claude %*
```

**Codex** — `~/.codex/config.toml`，新增段（不碰 `[model_providers.custom]`）：

```toml
[model_providers.vyra-free]
name = "Vyra Free Model"
base_url = "http://127.0.0.1:8899/v1"
wire_api = "chat"
```

启动脚本 `codex-vyra.cmd`：设 `OPENAI_BASE_URL` 等后 exec `codex`。

---

## 6. 测试

### 6.1 `planWrite` 的不破坏性（核心）

对每个工具，用**用户真实配置的脱敏副本**做夹具：

1. 原有全部键在新内容里逐字保留
2. 新增键正确
3. 对同一文件重复写入是幂等的
4. 原有键与新增键同名时，拒绝写入并报错（不静默覆盖）

### 6.2 备份与还原

- 写入后备份文件存在、内容等于写入前原文
- 还原后文件逐字节等于原文
- 只保留最近 5 份

### 6.3 界面组件

用 stub-React 渲染断言：卡片结构、五种状态各自的文案与可用动作、长错误信息被截断。

### 6.4 回归

现有 164 条测试全部继续通过。`scripts/check-css.mjs` 纳入 `pnpm check`。

---

## 7. 不在本次范围

- 不实现「把 vyra 设为 Codex/Claude Code 默认」——按 §3.2 用启动脚本
- 不实现自动升级
- 不改动账号渠道的 7 家清单
- 不引入构建步骤或任何运行时依赖

---

## 8. 已知风险

1. **启动脚本是新增概念**，用户需知道用 `claude-vyra` 而非 `claude`。缓解：写入成功后直接显示可复制的启动命令，并在 README 说明。
2. **Codex `wire_api` 取值需实测**。免费池的 `/v1/chat/completions` 是 chat 形状，若 Codex 要求 `responses` 则不可用。**这一条必须在实现前用真实请求验证，验证不过就只提供 Claude Code 一项。**
3. **`~/.claude/settings.json` 是热文件**，Claude Code 运行中改写可能被其覆盖。缓解：写入前提示用户关闭 Claude Code；还原路径始终可用。
