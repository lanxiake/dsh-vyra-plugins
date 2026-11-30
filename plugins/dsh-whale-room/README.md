# dsh-whale-room · 鲸屋

> 把 DSH 的主界面变成**可以走进去的虚拟房间**。
>
> 仓库：<https://github.com/lanxiake/dsh-vyra-plugins>（插件在 `plugins/dsh-whale-room`）
> 交流群：QQ 群 1121362543

左边那列菜单不见了。取而代之的是一间科幻控制室：

- **信箱** = 新会话
- **书架** = 历史会话
- **控制台** = 设置
- **杂货铺** = 插件市场
- **应用墙** = 插件面板

房间中央站着 **大肥鱼**，会呼吸、会眨眼、会招手。点她说话，
点地面她就走过去，鼠标扫过家具她会转身看过去。

---

## 状态

`v0.1.0` — **房间可用，正在转向陪伴模式**。

已完成：视图切换、八分区交互、用户可配置的绑定、四种面板形态。
下一步：角色空闲行为、情绪反应、长期记忆。

### 文档

| 文档 | 内容 |
|---|---|
| [需求（房间）](docs/requirements.md) | 最初的房间功能需求 |
| [设计（房间）](docs/design.md) | 三层架构、坐标规则、渲染 |
| [**需求（陪伴）**](docs/companion-requirements.md) | 陪伴模式的功能需求（56 条） |
| [**设计（陪伴）**](docs/companion-design.md) | 状态机、调度、情绪、记忆 |
| [调研记录](docs/companion-mode.md) | 参考的 18 个开源项目 |
| [开发计划](docs/plan.md) | 里程碑 |
| [坐标校准](docs/coordinate-calibration.md) | 踩过的坑 |

---

## 安装

```bash
dsh plugin add dsh-whale-room
```

或在 DSH 设置 → 插件里搜索「鲸屋」。

---

## 技术选型

| 层 | 技术 | 原因 |
|---|---|---|
| 房间背景 | Three.js 平面贴图 | AI 画的图，家具已经在图里 |
| 角色 | **视频贴图**（MiniMax H3 生成） | 见下 |
| 交互 | 图像归一化热区 | 相机固定，屏幕坐标最可靠 |
| 面板 / 输入 | 原生 DOM | 输入法、无障碍、复制粘贴必须是原生 |

### 为什么角色用视频，不用 3D 模型

试过 Hunyuan3D 图生 3D，**成品是破的**——脸部凹陷、发丝碎裂。
把八叉树分辨率提高 16 倍（249 万面）结果一模一样，说明瓶颈是模型能力不是精度。

试过切帧（多张立绘），结果**忽大忽小**——两批素材宽高比差 56%。

最终用 H3 Ref2VA 生成动作视频：一条连续的动画，眨眼、呼吸、发丝飘动都在里面。

---

## 素材

| 素材 | 来源 |
|---|---|
| 角色立绘 | ComfyUI + Qwen-Image 2.1，提示词来自 [deepseek-whale-girl 社区投稿](https://github.com/TreapGoGo/deepseek-whale-girl/issues/2) |
| 动作视频 | ComfyUI + MiniMax H3 Ref2VA |
| 房间背景 | ComfyUI + Qwen-Image 2.1 + inpaint 去角色 |

生产管线在 `scripts/`，不随插件分发。

重新生成动作：

```bash
node scripts/build-animations.mjs         # 全部
node scripts/build-animations.mjs greet   # 只做招手
```

需要本地 ComfyUI + H3 权重 + `COMFYUI_AUTH` 环境变量。

---

## ⚠️ 关于「鲸鱼娘」形象

鲸鱼娘是社区二创形象，并且借用了 DeepSeek 的品牌元素。

**代码是 MIT，但形象本身有独立的 IP 风险。** 本项目定位为个人使用与开源分享，
不主张对该形象的任何权利。商用前请自行评估。

---

## 授权

MIT


## 交流群

有问题、想提功能、或者想看看别人怎么用，欢迎加 QQ 群（群号 1121362543）。

<picture>
  <source media="(prefers-color-scheme: dark)" srcset="./assets/qq-group.png" />
  <img alt="QQ 交流群二维码，群号 1121362543" src="./assets/qq-group.png" width="220" />
</picture>
