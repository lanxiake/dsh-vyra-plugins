# 鲸屋（dsh-whale-room）· 开发计划

> 版本 v1.0 · 2026-11-28
> 配套：`requirements.md`、`design.md`

---

## 总体节奏

**小步快跑，每步都能看到东西。** 不留"写完再测"的大块工作。

```
M0 素材 ✅ ── M1 插件骨架 ── M2 场景迁移 ── M3 覆盖层 ── M4 接真实数据 ── M5 打磨
   (已完成)      (1天)          (1天)          (1天)          (2天)         (1天)
```

---

## M0 · 素材生产 ✅ 已完成

| 产出 | 状态 | 位置 |
|---|---|---|
| 房间背景（AI 绘制，无角色） | ✅ | `assets/room/room.png` |
| 角色三视图（正/侧/背） | ✅ | `assets/character/` |
| idle / greet / talk / think 动作视频 | ✅ | `assets/anim/` |
| H3 生成脚本 | ✅ | `scripts/gen-video-h3.mjs` |
| 批量生成 + 调色脚本 | ✅ | `scripts/build-animations.mjs` |

**验证**：4 个动作全部 512×512、24fps、2~3 秒，调色后接近原画。

**遗留**：
- 三视图是早期素材，和新生成的角色（Qwen 工作流）配色略有差异 → M5 统一
- 缺少「走路」动作（现在靠位移 + 三视图切换模拟）

---

## M1 · 插件骨架 ✅ 已完成

**目标**：能在 DSH 里装上一个什么都不做但能正常加载/卸载的插件。

### 任务

- [x] `package.json`：name = `dsh-whale-room`，type = module，exports 指向 client
- [x] `cordis.patch.yml`：注册 `dsh.client` 行
- [x] `icon.svg`
- [x] `src/client/index.js`：
  - `window.__ModuleLoader__.load()`
  - 注册 `shell.overlay` 空 slot
  - 注入 `<style data-plugin="dsh-whale-room">`
  - `dispose()` 清理干净
- [x] `locale/zh.json` + `en.json`

### 验收

- [x] 装进 DSH，界面不报错、不变样
- [x] 卸载后 DOM 里没有任何 `dsh-whale-room-*` 残留
- [x] `pnpm test:market` 通过

**实际结果**：全部通过。`node --test test/plugin.test.mjs` 17/17，`node scripts/check-installable.mjs` 通过。

---

## M2 · 场景迁移 ✅ 已完成

**目标**：把原型的房间、角色、热区搬进插件，在 DSH 里跑起来。

### 任务

- [x] 把 `three.module.js` 和 addons 放进 `assets/vendor/`（或用 CDN）
- [x] 迁移 `scene.js`：
  - 相机 / 背景铺满 / 热区
  - 光圈 / 光尘 / 泛光
  - 射线拾取
- [x] 迁移 `video-character.js`：
  - VideoTexture + 四动作切换
  - 高度恒定约束
- [x] 资产 URL 改成插件的 webServer 路由前缀

### 验收

- [x] 房间里能看到大肥鱼在呼吸、眨眼
- [x] 悬停家具，光圈变亮
- [x] 点击地面，角色走过去、切朝向
- [x] 桌面 55+ FPS

**实际结果**：`node test/preview.e2e.mjs` 10/10。房间渲染、4 个动作视频就绪、名牌、面板、行走、Esc 全部通过。

**踩到的坑**：addons 顶部是 `import ... from 'three'` 的 bare specifier，浏览器不认（importmap 在插件注入时机已太晚）。用 `scripts/rewrite-vendor-imports.mjs` 改写成相对路径，纯文本替换、语义不变。

---

## M3 · 覆盖层 ✅ 已完成

**目标**：名牌、聊天面板、功能面板全部可用，输入法正常。

### 任务

- [x] `overlay.js`：
  - 五件家具的名称牌（HTML 按钮，绝对定位）
  - 聊天面板（消息列表 + 输入框）
  - 功能面板（书架/信箱/控制台/杂货铺/应用墙）
- [x] 交互状态机（`interactions.js`）：
  - 点家具 → 角色走过去 → 招手 → 0.42s 后开面板
  - 点角色 → 招手 + 聚焦输入框
  - Esc 优先级：关面板 → 取消移动 → 失焦 → 退出
- [x] 面板内容接真实 API（`panels.js` + `host.js`）
- [x] 落点避开功能面板（见 `docs/coordinate-calibration.md` 规则 2）

### 验收

- [x] 完整链路 walking → greeting → panel（e2e 断言三阶段）
- [x] Esc 关闭面板（e2e）
- [x] 重复点同一件家具不重走（单测）
- [x] 角色不会被面板遮住（e2e 断言）
- [ ] 中文输入法能正常选词 ← **需在真实 DSH 环境验证**
- [ ] Tab 键能在名牌之间移动 ← **需在真实 DSH 环境验证**

### 测试

- `test/interactions.test.mjs` 9 条
- `test/host.test.mjs` 8 条
- `test/preview.e2e.mjs` 15 条

---

## M4 · 接真实 DSH 数据（2 天）

**目标**：书架是真实会话，玩偶是真实子 Agent。

### 任务

- [ ] 书架 ← `useSessions()`
  - 每本书一个会话，书脊颜色按活跃度
  - 点击加载该会话
- [ ] 玩偶 ← `subagentCatalog`
  - 数量 = running 的子 Agent 数
  - 头顶灯 = running / inactive
  - 点击看它当前在做什么
- [ ] 信箱 → `inputActions.setDraft()` + `submit()`
- [ ] 聊天面板接真实消息流（双向同步）

### 验收

- [ ] 新建一个会话，书架上多一本书
- [ ] 起一个子 Agent，房间里多一只玩偶
- [ ] 在房间输入框发消息，原生界面能看到同一条

**风险**：`ctx.projection('subagentCatalog')` 的确切 API 可能与记忆有出入 → 需要在真实环境里试。

---

## M5 · 打磨（1 天）

### 任务

- [ ] 用 Qwen 工作流重出三视图，和动作视频配色统一
- [ ] 明暗主题适配
- [ ] 设置项：开关沉浸模式、调整角色大小
- [ ] 窗口过小时的降级
- [ ] WebGL 不可用时的降级
- [ ] 性能剖析，优化到目标帧率
- [ ] README（中/英）、screenshots.json
- [ ] skill/SKILL.md

### 验收

- [ ] 明暗两套主题都好看
- [ ] 1280×720 窗口下不破版
- [ ] 关掉 WebGL（`chrome://flags`）不白屏

---

## 验证清单（每个里程碑都要跑）

| 脚本 | 验证什么 | 何时跑 |
|---|---|---|
| `verify-whale-world-v2.mjs` | 场景、热区、面板、聊天 | M2、M3 之后 |
| `verify-sprite-views.mjs` | 三视图切换、大小恒定 | M2 之后 |
| `node --check` 所有 js | 语法 | 每次改完 |
| `pnpm test:market` | 插件可安装 | M1、M5 |
| 真机手动走查 | 6 个核心场景 | 每个里程碑 |

---

## 时间估算

| 里程碑 | 乐观 | 现实 | 风险点 |
|---|---|---|---|
| M1 骨架 | 0.5 天 | 0.5 天 | 低 |
| M2 场景迁移 | 1 天 | 1.5 天 | three 打包、资产路由 |
| M3 覆盖层 | 1 天 | 1 天 | 低 |
| M4 真实数据 | 1 天 | **2.5 天** | API 不确定性 |
| M5 打磨 | 1 天 | 1.5 天 | 低 |
| **合计** | **4.5 天** | **7 天** | |

M4 给足余量，因为它依赖我记忆里的 DSH API，
必须在真实环境里验证（`subagentCatalog`、`useSessions` 的签名）。

---

## 依赖与前置

| 依赖 | 用途 | 状态 |
|---|---|---|
| ComfyUI + Qwen-Image 2.1 | 出立绘 | ✅ 已跑通 |
| ComfyUI + MiniMax H3 Ref2VA | 出动作视频 | ✅ 已跑通 |
| three.js r170 | 3D 场景 | 需确认打包方式 |
| DSH 客户端 API | 会话/子 Agent | 需在真实环境验证 |

---

## 立即开始的下一步

1. 等调研报告（slot 注册的确切写法、资产路由、three 打包）
2. 写 `package.json` + `cordis.patch.yml` + 最小 `index.js`
3. 装进 DSH，确认能加载能卸载
4. 再往里搬场景

**先做 M1，不要一口气把 M2 也做了**——骨架没跑通就搬场景，出问题分不清是插件系统还是场景代码。