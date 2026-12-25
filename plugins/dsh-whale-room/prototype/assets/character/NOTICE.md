# 角色模型署名与来源（NOTICE）

`whale_chibi_anim.glb`（16,990,324 字节 ≈ 16.2MB）为鲸屋 3D 原型中「大肥鱼 · 鲸鱼女仆（Chibi）」角色的真实 3D 骨骼模型，由本仓库自有建模管线导出；角色形象沿用下列署名与许可约定。

## 来源

- **模型文件**：`whale_chibi_anim.glb`，以旧骨骼动画版 `whale_chibi_anim.glb`（92 骨 / 11 段动作 / 弹簧骨）为骨架与动画基底，嫁接「Q 版大肥鱼」原模表情模型 `大肥鱼_原模表情_绑定_v1.glb`（v114：新脸部网格、`head_basecolor_clean` 贴图与 7 个表情叠加层）导出；脸部网格与贴图由原模绑定 + `scripts/original_face_morphs.py` 产出：
  - `chibi_pose.py` + `chibi_anim.py`：姿势库关键帧 + 腿/手 IK + 手臂防穿模 → 8 段 `Chibi_*` 动作；
  - `video_motion_fit.py`：按参考视频重定向 → 3 段 `Video_*` 动作；
  - `game_face_rig.py`：眼皮 / 嘴部补片网格与眉毛形态键（morph targets）。
  - 对应查看页为插件内 `viewer/chibi.html`（未入库）。
- **结构**：24 个渲染网格对象 / 92 根骨骼 / 13 个材质 / 9 张贴图 / 11 段动作（`Chibi_Idle` 3.97s、`Chibi_Walk` 0.87s、`Chibi_Wave` 2.27s、`Chibi_Bow` 2.80s、`Chibi_Shy` 3.17s、`Chibi_Twirl` 2.10s、`Chibi_Clap` 1.07s、`Chibi_Happy_Bounce` 2.47s、`Video_Wave` / `Video_Happy_Bounce` / `Video_Bow` 各 3.33s）/ 10 个带形态键的网格（`brow_L/R`、`eye_L/R`、`mouth`、`head`、`eyelid_overlay`、`eyelid_half`、`mouth_overlay`、`eyelashes`）；无 glTF 扩展依赖；根节点 `WhaleRig`，正面朝 +Z。
- **角色形象来源（原创设定沿用）**：
  - 大肥鱼原型作者：**上善无形**（<https://space.bilibili.com/4456176>）
  - 女仆鲸鱼娘版本设计：**ZipZipPipe**（<https://space.bilibili.com/4168597>）
  - 三维造型 / 骨架 / 服装参考上游项目 `PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model`（refine）与 **merzlin** 发布的 shenshen 桌宠；作者声明：<https://www.bilibili.com/opus/1247156596114456581>

## 许可

- 角色形象与穿搭沿用 **CC BY-NC-SA 4.0**（署名 — 非商业性使用 — 相同方式共享）：必须保留署名；仅限非商业用途，商业分发或商业产品使用需另行取得原作者授权或替换模型；对形象的演绎须沿用同许可。许可全文见同目录 `LICENSE-CC-BY-NC-SA-4.0.txt`。
- 本 GLB 的骨架重绑、表情形态键与 Chibi / Video 动作由本仓库自有脚本产出；外形与贴图来自上述 Q 版大肥鱼建模工程。
- 上游项目代码为 AGPL-3.0；本仓库**没有**使用上游任何代码，接入代码 `prototype/src/character.js` 与 `prototype/src/character/*.js` 为本仓库自写（弹簧骨与表情控制器移植自本仓库自有脚本产出的 `viewer/spring_bones.js`、`viewer/face_expression.js`）。

## 本仓库的接入方式

- `prototype/src/character.js`（行为状态机）+ `prototype/src/character/` 子模块（`chibi-rig.js` 装配与每帧驱动、`spring-bones.js` 弹簧骨物理、`face-expression.js` 表情控制器、`toon-materials.js` 卡通材质）：Three.js r170 `GLTFLoader` 加载，`AnimationMixer` 驱动：
  - `Chibi_Idle` → 待机（隔 10~20s 随机穿插 `Chibi_Shy / Chibi_Clap / Chibi_Happy_Bounce / Chibi_Twirl / Chibi_Bow` 小动作）
  - `Chibi_Walk` → 行走（原地小碎步按 2.6 倍速循环，位移由角色状态机推进）
  - `Chibi_Wave` → 挥手（点角色 / 走到工位打招呼）
  - `Video_*` 三段保留可用于后续编排，当前场景不使用
- 装配时把 PBR 材质换成 5 级卡通渐变 `MeshToonMaterial`（`toon-materials.js`）；`hole_fill_R/L`、`eyelid_overlay`、`eyelid_lower_cover` 同样使用 `MeshToonMaterial` 保持与脸同一套光照（闭眼贴面由自定义 `uLead` wipe shader 从眼上缘向下压缩展开），`mouth_overlay` 共用 toon 光照；表情由 `face-expression.js` 驱动新形态键与叠加层。
- 旧模型 `dafeiyu.glb`（24.8MB，16 段动作，上游 refine 导出）已被本模型替换、代码不再引用；该文件仍暂存于同目录，可用 `git rm plugins/dsh-whale-room/prototype/assets/character/dafeiyu.glb` 清理。

## 非商业声明

本目录中的 `whale_chibi_anim.glb` 仅用于开源 / 个人非商业用途的鲸屋原型演示。