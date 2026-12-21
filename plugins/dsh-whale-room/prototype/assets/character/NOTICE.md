# 角色模型署名与许可（NOTICE）

`dafeiyu.glb`（24,768,508 字节）为鲸屋 3D 原型中「大肥鱼」角色的真实 3D 骨骼模型，**不是原创资产**，按下列署名与许可使用。

## 来源

- 上游项目：**Deepseek（大肥鱼）Q 版 3D 模型** — <https://github.com/PekolandBBQ/Deepseek-Dafeiyu-Chibi-3D-Model>（v1.0.2 及其 refine 分支；本目录的 GLB 取自插件内 `dafeiyu-refine/assets/大肥鱼.glb`，即上游 `src/panels/export-toon.mjs` 烘焙导出的蓝鲸女仆装版本，含 16 段 10s 循环动作、9 个蒙皮、12 张内嵌贴图）。
- 原项目上游：`dsh-pet`（shenshen 桌宠 4.2.1）— <https://github.com/PC2005-cloud/dsh-pet>（程序代码 MIT，动作表现采样参考）。

## 作者署名

- 大肥鱼原型作者：**上善无形**（<https://space.bilibili.com/4456176>）
- 女仆鲸鱼娘版本设计：**ZipZipPipe**（<https://space.bilibili.com/4168597>）
- 三维造型 / 骨架 / 服装 / 动作：上游项目重制，参考 **merzlin** 发布的 shenshen 桌宠
- 作者声明：<https://www.bilibili.com/opus/1247156596114456581>

## 许可

- 角色形象、穿搭、贴图与角色 GLB：**CC BY-NC-SA 4.0**（署名 — 非商业性使用 — 相同方式共享）
  - 必须保留署名；
  - **仅限非商业用途**；商业分发或商业产品使用需另行取得原作者授权，或替换模型；
  - 对模型的演绎（修改、重烘焙、再分发）须沿用 CC BY-NC-SA 4.0。
  - 许可全文见同目录 `LICENSE-CC-BY-NC-SA-4.0.txt`。
- 上游的场景与其他项目代码为 AGPL-3.0；本仓库**没有**使用上游的任何代码，只复制了 `大肥鱼.glb` 这一个烘焙产物，接入代码 `prototype/src/character.js` 为本仓库自写。

## 本仓库的接入方式

- `prototype/src/character.js` 用 Three.js r170 的 `GLTFLoader` 加载本 GLB，`AnimationMixer` 驱动骨骼动画：
  - `idle` → 待机（隔 12~24s 随机穿插 `look / listen / pet / play / water / fish / paint / write / swing` 小动作）
  - `walk` → 行走（位移由角色状态机推进，步频 4.2 rad/s）
  - `wave` → `contact`（挥手）
  - `sleep / bench / bench-read` 为躺姿/坐姿，站立场景不使用
- 未修改 GLB 内的几何、贴图与动画数据。

## 非商业声明

本目录中的 `dafeiyu.glb` 仅用于开源 / 个人非商业用途的鲸屋原型演示。