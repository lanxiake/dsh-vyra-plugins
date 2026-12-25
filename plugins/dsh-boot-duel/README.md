**简体中文** · [English](README.en.md)

# 开工大吉

每次打开 DSH Web 界面，先来一局**打工人火柴人对决**：按 `Enter` 起势，4 句开场对白逐句亮出后开打，把对手血条打空即可进入首页；输了也会盖「负」印，按 `Esc`、点右下角「跳过」或等收场结束都能进入首页。

一个办公室，两个人，一场说不清是改需求、联调还是上线的对峙——做项目嘛，谁还没跟对面吵过。打完，接着上班。

> 仓库：<https://github.com/lanxiake/dsh-vyra-plugins>（插件在 `plugins/dsh-boot-duel`）
> 交流群：QQ 群 1121362543

## 功能截图

![开工大吉功能截图 1](./assets/screenshots/01-opening.jpg)
![开工大吉功能截图 2](./assets/screenshots/02-exchange.jpg)
![开工大吉功能截图 3](./assets/screenshots/03-combo.jpg)
![开工大吉功能截图 4](./assets/screenshots/04-finisher.jpg)
![开工大吉功能截图 5](./assets/screenshots/05-victory.jpg)

## 这一版做了什么

- **十一质点 Verlet 骨架。** 整副身体由 11 个质点、质量分配与距离约束构成，世界按固定 60Hz（`DT = 1/60`，重力 `2400`）推进；站立与出招是程序化姿势，被击飞和倒地交给 Verlet 积分器，所以人是真的飞出去，不是换一张图。骨架带地面与墙体响应。
- **单标量姿势与两骨 IK。** 每个招式只写一个 `e ∈ [-1, 1]`，髋部、脊椎、脚步、配重手全部由它推出来，再经两骨 IK 摆到目标点；出手永远全身一起动。
- **胶囊命中与反应阶梯。** 判定圆心就是**画出来的拳头或脚**，对被击者的骨骼线段算距离；命中有硬直、击飞、击倒等反应阶梯，格挡把受到的伤害压到 20%（至少 1），但踢击与下段招式无视格挡。双方各 150 HP，没有时间限制。
- **两键连段。** 命中后打开约 0.55 秒的取消窗口，窗口内任何招式都能取消上一招的收招；连按 `J` 在直拳与摆拳间交替，`J+S` 在连段中变为追踢；连段中的对手会被短暂钉住。连续命中（间隔 1.1 秒内）累计连击，左侧计数随连段变大变色。
- **办公室场景与武侠画风。** 窗墙与城市剪影、三组工位（显示器 / 椅子 / 马克杯 / 纸张）、白板、挂钟、书架、门、两盆绿植和浅色地板网格；玩家墨黑、对手留白，头顶都梳发髻，身周带两遍描边。
- **拳皇式打击感、水墨与气劲。** 顿帧、慢放、震屏、变焦冲击、琥珀色星芒与白热核心、放射速度线、屏幕边缘闪、三帧残影；带干笔飞白的墨色斩击（重击追加交叉第二笔）与飞溅；气环、气劲拖尾、地面气圈、空中涟漪；连击越高，顿帧与画面反应越重。
- **三套项目故事，共 258 句。** 改需求 / 产品、联调 / 后端、上线 / 测试——三套分别 87、85、86 句，两边都有台词。台词按**游戏事件**触发：开局（4 句按顺序对峙，前 3 句期间双方不能行动；第 4 句出现后开打）、连招、格挡、命中、受击、大招、KO、落败、嘲讽；对白按回应线索分袋洗牌，避免同一个人连说，每局随机抽一套且不会连续重复。
- **大招「破军」。** 气槽上限 100：干净命中 +22、被格挡 +6、玩家受击 +9。满气后按 `U`（或 `I`）触发，带 0.22 秒输入缓冲；五拍演出为蓄力（420ms）→ 报招名（520ms）→ 出手（300ms）→ 命中（460ms）→ 收势（340ms）。工位上的键盘、马克杯、显示器、椅子和「已驳回」工单章依次登场，椅子落点与结算同拍，伤害仍走普通招式的同一条路径；打空也会完整播完，放完清空气槽。
- **胜负与收场。** 任一方血量归零即 KO：对手倒下盖「胜 / 这一版，过了」，玩家倒下盖「负 / 这版，他先发了」。收场分击飞（0–0.5s）、定格（0.5–1.1s）、盖印（1.1s 起）等节拍，约 2.8 秒后自动放行；进入 `done` 后按任意键或等 watchdog 都会回到首页。
- **难度、设置与音效。** 齿轮面板与 Host「设置 → 插件 → 火柴人开机动画」共用同一份玩家设置（`localStorage['dsh-boot-duel:settings']`）：显示开关、音效开关、对手强度（`easy` 轻松：伤害正常；`normal` 认真：我方伤害减半，对手出招更密且 40% 概率提前反击）、9 个可改键位、再来一局、恢复默认键位。音效采样来自 Kenney CC0 音效包，战斗音乐 `boss_appears.ogg` 来自 Beatscribe CC0 曲库（起势时播放一遍、不循环）；采样路由失败时回落到 WebAudio 合成音，HUD 也有静音按钮。
- **减少动态效果与稳健性。** 系统开启 `prefers-reduced-motion` 时，震屏 ×0.2、闪白 ×0.25，关闭变焦冲击与镜头倾斜（顿帧与慢放不缩减）。样式注入失败（1.5 秒后检查）、`shell.overlay` 插槽缺失、对局或绘制抛异常时都会直接放行，不会把用户锁在动画里；窗口失焦或标签页隐藏时暂停并清空按键状态。

## 截图

| | |
| --- | --- |
| ![开局](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/01-opening.jpg) | ![交手](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/02-exchange.jpg) |
| 开局：按 `Enter` 起势，4 句对峙逐句亮出后开打；`Esc` 直接放行 | 交手：对话气泡跟着说话的人 |
| ![连击](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/03-combo.jpg) | ![破军](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/04-finisher.jpg) |
| 连击：1.1 秒内连续命中累计，左侧计数随连段升级 | 大招「破军」：电影化定格、名字卡、放大的冲击帧 |
| ![胜负](https://raw.githubusercontent.com/lanxiake/dsh-vyra-plugins/master/docs/images/boot-duel/05-victory.jpg) | |
| 收场：对手倒下，盖「胜」印；按任意键或等待约 2.8 秒进首页 | |

## 安装

本地目录安装，不发布 npm：

```js
plugin_manager({ action: 'install_bundle', target: '<绝对路径>/plugins/dsh-boot-duel' })
```

或在 DSH 的「插件」页用 **Add plugin** 选择一个本地目录，然后刷新页面。

卸载：在「插件」页移除该 bundle，刷新后覆盖层彻底消失。插件不在 Host 写文件或持久化状态；玩家偏好保存在浏览器 `localStorage`，可在浏览器里清除。

## 操作

| 输入 | 动作 |
| --- | --- |
| `Enter` /「开始」 | 起势：依次播放 4 句开场对峙（前 3 句期间不能行动；第 4 句出现后开打） |
| `A` / `D`、`←` / `→` | 移动 |
| `J` | 直拳；连段中再次按 `J` 交替摆拳 |
| `J` + `S`（按住下蹲） | 上勾（浮空；连段中变为追踢） |
| `K` | 踢击 |
| `K` + `S`（按住下蹲） | 扫腿（击倒） |
| `K` + `←` / `→` | 滑铲（低段突进；左右任一方向均可触发，沿当前朝向滑出） |
| `H` / `F` / `G` / `N` | 旧布局单招：摆拳 / 上勾 / 扫腿 / 滑铲（默认仍生效，不在改绑列表里） |
| `L`（按住） | 格挡（受到的伤害变为 20%，至少 1；踢击与下段无视格挡） |
| `S`（按住） | 下蹲 |
| `Shift` | 后跳（拉开距离） |
| `空格` | 跳跃 |
| `J` / `K`（空中） | 空袭：空中直拳 / 下踏 |
| `U` 或 `I` | 大招「破军」（需气满） |
| `Esc` /「跳过」按钮 | 跳过整局；收场 `done` 后按任意键可提前放行 |

设置面板里可以改绑 9 个基础动作：左移、右移、跳跃、直拳、踢击、格挡、下蹲、后跳、大招。改绑后的新键优先，未冲突的默认键仍作为回退保留；`H / F / G / N` 旧布局单招、备用大招 `I`，以及 `Enter` / `Esc` 不参与改绑。

## 配置

```yaml
- insert:
    - id: boot-duel
      name: dsh-boot-duel
      config:
        enabled: true    # false 在启动时隐藏整层开机动画
        difficulty: easy # easy | normal（Host 字段，当前客户端尚未接入）
        sound: true      # Host 字段，当前客户端尚未接入
```

浏览器端通过本插件注册的两个只读路由读取资源与配置；两者都先过 `connection.requestRejection` 准入检查，服务缺失或抛错时按 fail-closed 返回 403：

- `GET` / `HEAD /plugins/dsh-boot-duel/config` → `{ enabled, difficulty, sound }`（`cache-control: no-store`；非 GET/HEAD 返回 405）
- `GET` / `HEAD /plugins/dsh-boot-duel/sfx/<name>.ogg` → 插件自带的 CC0 音效；只接受 `sfx/` 下的普通 `.ogg` 文件名，拒绝 `..`，找不到返回 404，缓存为 `immutable`

读不到配置就用默认值 `{ enabled: true, difficulty: 'easy', sound: true }`；音效 404 回落到合成音，两者都不会卡住动画。

**当前配置边界：** 浏览器端从 Host 配置实际只消费 `enabled`（`false` 时隐藏覆盖层）。难度与音效的运行时值来自玩家设置（默认 `easy`、音效开），Host 的 `difficulty` / `sound` 会出现在 Config schema 与 `/config` 响应里，但尚未接入客户端；因此 `cordis.patch.yml` 默认不写 `sound`。玩家设置面板与 Host 设置区共享 `localStorage`；Host 的 `enabled` 则决定启动时是否显示覆盖层。

## 开发

```bash
# 生成单文件 client.js（按依赖顺序内联 js/*.js 与 sim/session.mjs）
node scripts/build-client.mjs

# 全部单测（含 client.js 与源码一致性检查、骨架 / IK / 命中 / 对话 / 难度测试）
node --test test/*.test.mjs
npm test            # 等价于 check:client + 全部单测

# 引擎自检：骨架、姿势、命中、输入、键位、回合节奏
node scripts/check-core.mjs
node scripts/check-arena.mjs
node scripts/check-input.mjs
node scripts/check-keys.mjs
```

浏览器端回归：

```bash
# 离线假宿主端到端（不需要 DSH 在跑）
npm run test:e2e:offline

# 真实 DSH 端到端（需要 DSH 在运行）
npm run test:e2e

# 截图与演示脚本
node scripts/shoot.mjs          # 真实插件 + 假 shell 的截图
node scripts/shoot-story.mjs    # 三套故事的对话气泡
node scripts/shoot-fx.mjs       # 打击特效逐帧
node scripts/shoot-super.mjs    # 大招五拍
node scripts/shoot-defeat.mjs   # 落败收场
```

### 结构

```
index.js               Host 侧：Config、只读配置路由、CC0 音效路由（均过准入检查）
src/client.body.js     客户端模板：overlay 条目、HUD、设置面板、Host 设置区、键盘契约
js/rig.js              骨架：11 质点 Verlet、质量表、距离约束、地面与墙壁响应
js/fighter.js          火柴人：程序化姿势、两骨 IK、招式表、AI
js/combat.js           胶囊命中判定、格挡减伤、伤害、反应阶梯（硬直 / 击飞 / 击倒）
js/juice.js            顿帧、慢放、震屏、变焦冲击、缓动
js/story.js            三套打工人故事、258 句台词与洗牌袋
js/riot.js             大招「破军」：工位暴走家具时间线、碎片与「已驳回」印章
js/arena.js            竞技场：固定 60Hz 世界、回合状态、气槽、连击、台词调度、KO 节拍
js/backdrop.js         办公室场景（窗墙、工位、道具、地板）
js/effects.js          拳皇式打击特效 + 水墨笔触 + 连击显示 + 对话气泡
js/render.js           Canvas 渲染器（场景、角色、镜头与 HUD）
js/adapter.js          把 Arena 套进客户端认识的 duel 接口，解析两键出招
js/audio.js            音效（CC0 采样 + 合成回退）与一局一遍的战斗音乐
js/loop.js             固定步长帧循环
sim/session.mjs        当前键盘 / 暂停 / 退出控制器（由构建脚本内联进 client.js）
scripts/build-client.mjs   把 js/*.js 内联成单文件 client.js
sfx/*.ogg              Kenney 与 Beatscribe CC0 采样 + CREDITS.txt
locale/{zh,en}.json    界面文案
docs/DETAIL.md         旧版详情页正文（尚未随新引擎更新）
```

`js/` 里的模型层不碰 DOM、不依赖 React，所以 `node --test` 能直接驱动整局战斗和逐帧姿势。`client.js` 的内联顺序以 `scripts/build-client.mjs` 为准。

### 已废弃的旧引擎

根目录的 `rig.js`、`render.js` 与 `sim/` 中除 `session.mjs` 外的模块（`ai`、`combat`、`constants`、`duel`、`fighter`、`ragdoll`）是上一版引擎，仅保留给旧测试；`package.json` 的 `files` 不包含它们，不会进入安装包。`sim/session.mjs` 仍是当前键盘 / 暂停 / 退出控制器，会被内联进 `client.js`。新代码一律写在 `js/` 与 `src/` 下。详见 `sim/README.md`。

### 客户端能力边界

`window.__ModuleLoader__` 的工厂**只拿得到 `require`**。`host.call` / `styles.insert` 是动态插件运行器（`evaluateClientHalf`）才有的对象，在 bundle 客户端里引用它们会抛 `ReferenceError`。所以：

- 样式由客户端自己 `document.head.appendChild(<style id="dsh-boot-duel-style" data-plugin="dsh-boot-duel">)`；
- 配置与音效走 Host 侧注册的只读路由；
- 键盘监听挂在 `window` 捕获阶段，输入框 / 可编辑区 / 宿主的其他模态框除外；`Esc` 在任何阶段都退出（宿主模态框打开时除外）；
- 焦点丢失或页面隐藏会暂停并清空按键，恢复时从当前状态继续；重复按键事件不会重复触发动作。

## 许可

MIT。动画与战斗的技术方案参考了 `Waleee7/ragdoll-riot`（该仓库未提供开源许可，仅阅读学习后独立实现），场景、特效、故事与音效为独立创作或 CC0；音效采样来自 Kenney，战斗音乐来自 Beatscribe。授权与来源披露详见 `THIRD_PARTY_NOTICES.md` 与 `sfx/CREDITS.txt`。

## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

![QQ 交流群二维码，群号 1121362543](./assets/qq-group.png)
