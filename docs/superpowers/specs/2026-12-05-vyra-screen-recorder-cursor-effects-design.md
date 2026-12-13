# 录屏截图插件：光标遥测 · 自动缩放 · 点击特效 设计

> 状态：**待批准** ｜ 日期：2026-12-05 ｜ 仓库：`dsh-vyra-plugins`
> 涉及插件：`plugins/vyra-screen-recorder`（v0.4.5）
> 参考实现：**OpenScreen**（MIT）为主，**Beam**（MPL-2.0）为辅，均已拉取到 `C:\Users\75791\.dsh\im\refs\`
> 前置决定（用户 2026-12-05）：
> ① 参考代码可直接使用（本项目同为开源插件，MIT）；
> ② 以 OpenScreen 的设计与实现为主要蓝本；
> ③ 采纳本文档推荐决策；
> ④ 需要标注功能对应的源码引用索引。

---

## 0. 一句话

现在录出来的是一段"有人在动"的屏幕录像；改完之后录出来的是一段**镜头会跟着操作走的演示视频**：
光标以稳定尺寸合成、鼠标移动被平滑、每次点击有缩放推近与涟漪反馈，而这一切只在**导出时**算，
录制本身仍然只是 8–30fps 的 JPEG 序列。

---

## 1. 现状（读码结论，附行号）

| # | 事实 | 位置 |
|---|---|---|
| 1 | 录制 = 宿主抓 JPEG 序列（`f000000.jpg` + `frames.jsonl{t,file}` + `meta.json`），浏览器在停止后用 WebCodecs 逐帧编码 | `index.js:337` `startFrames`、`lib/frames.ps1`、`native/wgcrec/Program.cs:125`、`src/client.body.js:895` `encodeRecording` |
| 2 | GDI 路径**把鼠标烤进画面**（`drawCursor=true`），且帧率被钳在 **4–15fps** | `lib/frames.ps1:20-21`、`lib/frames.ps1:103`、`lib/Screen.cs:352` `CaptureToJpeg(..., bool drawCursor)` |
| 3 | WGC 窗口路径**不录光标**（`IsCursorCaptureEnabled` 未设置），帧率上限 60 | `native/wgcrec/Program.cs:125`（grep `IsCursorCaptureEnabled` 无结果）；`index.js:61` `MAX_FPS=30` |
| 4 | 编码时逐帧 1:1 画到 OffscreenCanvas，按原始 `t` 打时间戳，无任何合成图层 | `src/client.body.js:945`、`:962-966` |
| 5 | **没有任何光标/点击数据通道** | `index.js` 路由表 `:1834-1859` 无相关端点 |
| 6 | 截图链路与此无关（`shot.ps1` 默认画光标，已有 `-NoCursor` 开关） | `lib/shot.ps1` |
| 7 | 客户端是单文件 `src/client.body.js`，构建期把两个 muxer 内联成 `client.js`；**直接 import 不了 TS** | `scripts/build-client.mjs` |
| 8 | 测试是 `node --test` + `vm` 沙箱加载 `client.js`，通过 `exports.__test` 暴露纯函数 | `test/client.test.mjs`、`src/client.body.js` 末尾 |

结论：**管线形状是对的**——导出时每一帧都要过一遍 canvas，加图层几乎零边际成本。
真正的缺口是两件事：**(a) 没有事件数据；(b) 光标被烤进像素导致不能缩放**。

---

## 2. 目标 / 非目标

### 2.1 目标

- **G1 光标遥测**：录制期间采集光标位置与按键事件，60Hz，独立于帧率。
- **G2 光标合成**：录帧不带光标，导出时以**固定逻辑尺寸**绘制光标（缩放时光标不跟着变大）。
- **G3 自动缩放**：按点击聚类生成缩放镜头，临界阻尼弹簧驱动，焦点受视野钳制。
- **G4 点击特效**：涟漪 + 光标按压回弹 + 可选点击音。
- **G5 一致性**：GDI 与 WGC 两条采集路径都走同一份遥测/合成逻辑；窗口录制终于有光标。
- **G6 可配置、可关闭**：默认开启自动缩放与涟漪；关闭时导出路径退化为当前行为。
- **G7 可测**：缩放/涟漪/钳制/聚类算法全部是纯函数，进 `__test` 用 `node --test` 覆盖。

### 2.2 非目标（明确不做）

- 录制时**实时**推镜头（录制仍是无状态的抓帧；一切效果在导出时烘焙）。
- 视频编辑器 UI（时间轴、手动调镜头、重出片）。体验上靠"重新导出"兜底，见 P2。
- macOS / Linux 的光标采集（插件本来就只支持 Windows）。
- 键盘击键、拖拽轨迹高亮、聚光灯模式（可作为后续）。
- 截图放大镜并入本期 P1（见 §9 决策 D6，P2 再议）。

---

## 3. 关键决策

| 编号 | 决策 | 理由 / 代价 |
|---|---|---|
| **D1** | 光标**不再烤进帧**，改为导出时合成 | 缩放时光标保持原尺寸；窗口录制也能有光标。代价：编码失败则无光标（与现状"编码失败无视频"同风险） |
| **D2** | 采集用**轮询**（C# 内 60Hz 线程 + `GetCursorPos` / `GetAsyncKeyState`），不用全局钩子 | 无注入、不触发杀软；60Hz 对 1.25× 自动缩放足够。代价：极短的按下/抬起（<16ms）可能漏采 |
| **D3** | 录制帧率下限提到 **24fps**（默认 24，上限 30）作为**采集**帧率 | 15fps 的缩放必然顿。代价：磁盘与编码量上升（见 §10） |
| **D4** | **导出帧率**与采集帧率分离：开特效时 `outputFps = 30`，否则沿用采集帧率 | 镜头运动需要 30fps 才顺滑；关闭特效时不付额外编码成本 |
| **D5** | 参考代码**移植为自包含模块**放进 `src/client.body.js`（纯函数 + 少量状态机），不引入 TS 构建、不引入 pixi | 现有构建是"单文件 + 占位符"，引入 TS 等于重做构建链。OpenScreen 的核心算法本身与 pixi 无关 |
| **D6** | 截图**放大镜**本期不做，留 P2 | 用户原话的"放大"确定为录屏自动缩放；放大镜是独立小特性 |
| **D7** | 光标造型**拷贝 OpenScreen 的 5 个 SVG**（MIT，署名） | 比调用 Windows 真实光标位图可控、跨 DPI 清晰；MIT 允许且已在 `THIRD_PARTY_NOTICES.md` 登记 |
| **D8** | 缩放档位沿用 OpenScreen：`1.25 / 1.5 / 1.8 / 2.2`，自动按动作包围盒选档 | 与其自造手感，不如用经过市场验证的曲线 |
| **D9** | 视频时长与音频同步**沿用现有 manifest 时间轴**，光标时间轴单独带 `t0Wall` 换算 | 不动现有音频混音逻辑（`mixAudio` `:852`），减少回归面 |

---

## 4. 数据流

```
录制会话（宿主）
  frames.ps1 / wgcrec        →  f000000.jpg …            （不带光标）
  mouse.ps1  (新, 常驻线程)   →  mouse.jsonl + t0Wall      （§5.1）
  audio.ps1                  →  audio.wav
           ↓ stopSession() 读 meta.json + frames.jsonl
  manifest{mouse:{available,t0Wall,samples[]}}  →  客户端 encodeRecording
                                                       ↓
              capture-frame  ──► source bitmap（按 t 二分查找）
                    ↓
              camera（zoomRegions→spring→焦点钳制）  ──►  transformed draw
                    ↓
              cursor（插值→平滑→点击回弹）+ ripple  ──►  叠加
                    ↓
              VideoFrame(t = 输出时间轴)  ──►  VideoEncoder(x, fps=outputFps)
```

播放/导出的一致性靠一点：**镜头与光标都只由 `t` 驱动**，没有"上一次渲染状态"参与目标值计算
（弹簧的历史位置只影响平滑，不影响目标），所以同一时间点无论渲染多少次结果一致。

---

## 5. 详细设计

### 5.1 光标遥测采集（新增 `lib/Mouse.cs` + `lib/mouse.ps1`）

**为什么放在 C# 里**：PowerShell 循环在 60Hz 上抖动大（每次 `Start-Sleep` 有 15ms 粒度），
而 `Add-Type` 编译好的 C# 可以用 `System.Threading.Timer`/自建线程稳定轮询。复用现有
`lib/load-cs.ps1` 的哈希缓存机制（`Load-CSharpType`），零启动成本。

```csharp
public static class MouseTracker {
    // 60Hz（可配 30–120）。每次 tick：
    //   GetCursorPos → (x, y) 物理像素（进程已 Per-Monitor V2，见 Screen.cs:167-176）
    //   对 LBUTTON/RBUTTON/MBUTTON 各做 GetAsyncKeyState(&0x8000) 边沿检测
    //   双击：同一键、间隔 ≤ min(GetDoubleClickTime(), 500)ms、距离 ≤ 4% 对角
    //   输出坐标换算成"源矩形内归一化"：cx=(x-rect.x)/rect.w, cy=(y-rect.y)/rect.h
    //   （区域外也照记，导出时裁掉——窗口移动时才有意义，见 5.3）
    public static void Start(string file, int x, int y, int w, int h, int hz);
    public static void Stop();      // flush + 写 done
}
```

**时间基准（必须统一，否则光标会飘）**

- 采集端写第一行 header：`{"v":1,"t0Wall":<Unix ms>}`，之后每行 `{"t":<相对 t0Wall 的 ms>,"cx":..,"cy":..,"k":"move|down|up","b":"left|right|middle","dbl":true|false}`。
- 帧采集端在**首帧写入后**把 `firstWallMs` 补写进 `meta.json`（`frames.ps1` 与 `wgcrec` 各加一处；当前 `meta.json` 在首帧前写，见 `frames.ps1:59`、`Program.cs:169`）。
- 客户端换算：`cursorT = mouseSample.t - (manifest.mouse.t0Wall - manifest.firstWallMs)`。误差 ≤ 一个采集帧间隔（24fps ≈ 42ms），比按"进程启动时刻"估算（可达 1–2s）小两个量级。

**事件模型**（对齐 OpenScreen `CursorRecordingSample`，`refs/openscreen/src/native/contracts.ts:30-35`）：

| 字段 | 取值 |
|---|---|
| `k` | `move` / `down` / `up` |
| `b` | `left` / `right` / `middle` |
| `dbl` | 仅 `down` 且判定为双击 |

移动采样与按键采样同一条流，按键事件**必带当时坐标**（Beam 的做法，见 `refs/beam/packages/capture/src/cursor/telemetry.rs:19-63`）。
这样"点击位置"不需要靠最近的 move 去猜。

### 5.2 关掉"烤光标"

| 文件 | 改动 |
|---|---|
| `lib/frames.ps1` | `CaptureToJpeg(..., $true)` → `$false`（`:103`）；帧率钳制 4–15 → 4–30（`:20-21`）；`meta.json` 增加 `firstWallMs` |
| `lib/Screen.cs` | `CaptureToJpeg` 的 `drawCursor` 参数保留（截图链路仍用），录制调用方传 `false` |
| `native/wgcrec/Program.cs` | 保持不变即无光标；**不**打开 `IsCursorCaptureEnabled`（我们要自己画）；补 `firstWallMs` |
| `index.js` | `startSession` 增加 `includeCursor`（默认 `true`）：为真且 `win32` 时起 `mouse.ps1`；`stopSession` 读 `mouse.jsonl` 进 manifest；`MAX_FPS` 保持 30，默认 `fps` 8 → 24 |

**坐标语义**：区域/显示器源用录制矩形做归一化；窗口源用**当前**窗口矩形做归一化，并且每帧跟随窗口
（`WindowBounds` 已在 `frames.ps1:88` 每帧取）。WGC 窗口录制时窗口可能被拖走，此时归一化坐标
仍能对上内容——因为 WGC 帧本身就是窗口内容。**这一点是 GDI 窗口源做不到的**（GDI 抓的是屏幕位置），
在 README 已知限制里如实保留。

### 5.3 导出时的合成（`src/client.body.js`，`encodeRecording` 重写）

输出时间轴改成固定步长，逐输出帧选取"当前可见的采集帧"：

```
for (i = 0; i < outputFrames; i++) {
  tOut = i * 1000 / outputFps
  cap = frames[last index where frames[k].t <= tOut]   // 二分；同索引不重复 fetch
  bitmap = cache(cap.file)                              // 只保留 1–2 张，避免内存爆

  camera = cameraAt(tOut)                               // §6
  ctx.setTransform(1,0,0,1,0,0); ctx.fillStyle='#000'; ctx.fillRect(0,0,W,H)
  ctx.setTransform(camera.scale,0,0,camera.scale, camera.x, camera.y)
  ctx.drawImage(bitmap, 0,0,W,H)

  ctx.setTransform(1,0,0,1,0,0)
  drawRipple(ctx, tOut)                                 // §7.2
  drawCursor(ctx, tOut, camera)                         // §7.1
  encode(new VideoFrame(canvas, {timestamp: tOut*1000, duration: 1e6/outputFps}))
}
```

要点：

- **采集帧不足时沿用它到下一帧**（现有 `encodeRecording` 的 `row.t` 语义即如此，`:959-966`），不改语义。
- **相机变换先画内容、后画 UI 层**：光标与涟漪不做相机变换的缩放，只做位置变换（`x' = x*s + tx`），
  这是"缩放时光标不变大"的实现处。
- 光标位置由 `sampleAt(tOut)` **线性插值**得出（OpenScreen 亦如此，`cursorRenderer.ts:274` `interpolateCursorPosition`）。
- 关闭特效时走原路径（`scale=1`，不画光标——因为帧里已经没有了；此时**仍要画光标**，否则没光标）。
  所以"关特效"= 关闭缩放与涟漪，光标合成**始终开启**。

### 5.4 光标绘制

1. `dpr`/`scaleFactor`：光标资源按逻辑 32×32 绘制，再乘 `setting.cursorScale`（0/0.5/1/1.5/2）。
2. 点击回弹：模仿 `refs/openscreen/src/lib/cursor/nativeCursor.ts:290-331`
   - `progress = 1 - age/260ms`，`elapsed = 1 - progress`；
   - `elapsed < 0.38` → `1 - sin(π·elapsed/0.38)·intensity·0.24`（按下去）
   - 之后 → `1 + sin(π·(elapsed-0.38)/0.62)·intensity·0.16`（回弹）
3. 阴影：`shadowColor rgba(0,0,0,.35)`，`offsetY 2`，`blur 3`（同 `cursorRenderer.ts:74-80`），保证白底可见。
4. 运动模糊**不做**（P1 不做，pixi 的 `MotionBlurFilter` 无对应实现；可用 `ctx.filter=blur()` 拉低质量，不值）。
5. 光标类型：本期固定用箭头；`text`/`pointer`/`crosshair` 由 `setting.cursorTheme` 手工指定，
   **不做**自动识别（Windows 需要 `GetCursorInfo` 每次采样带光标句柄，采样线程可加，但本机实测收益低，留 P2）。

### 5.5 涟漪

参照 `refs/beam/packages/engine/src/cursor/cursor-ripple.ts:18-70`：

- 生命期 500ms；半径 `2 + size·(1-(1-p)³)`；透明度线性衰减。
- 三种样式：`single`（单环）/ `double`（错峰 18% 的第二环）/ `solid`（环 + 内芯）。
- 只对 `down` 且非拖动（同一位置按住超过 400ms 视为拖拽，不画涟漪）——避免拖拽时刷屏。
- 半径以**输出像素**计，不受相机缩放影响（否则放大后涟漪巨大）。

### 5.6 自动缩放

分三步，全部纯函数：

**Step 1 动作聚类**（照搬 Beam `zoom-actions.ts:19-47` + `zoom-shot-planner.ts:8-13`）

```
CLICK = {down 且非双击}
每个点击 → 一个 action{startMs, endMs(按下到抬起), focus, box}
聚类: 相邻间隔 ≤ 2500ms 且 组跨度 ≤ 8000ms → 合并
      合并后包围盒按档位试算: extent = max(box.w, box.h) + 2*0.12
      depth = 最小档位满足 extent * scale[depth] ≤ 1
      若 depth < 2 且间隔 < 500ms（连点）→ 仍然合并
镜头: start = max(0, first - 500)，end = min(duration, max(last + 500, start + 1000))
```

**Step 2 强度曲线**（照搬 OpenScreen `zoomRegionUtils.ts:41-64`）

```
zoomInEnd = start + 500
leadIn    = zoomInEnd - 1522.6  (TRANSITION_WINDOW_MS * 1.5)
leadOut   = end + 1015.05
t < leadIn → 0；leadIn..zoomInEnd → easeOutScreenStudio(progress)；end 之后 → 1 - ease(progress)
easeOutScreenStudio(t) = cubic-bezier(.16,1,.3,1)
```

**Step 3 弹簧 + 钳制**（`zoomSpring.ts:39-85`、`focusUtils.ts:17-90`）

```
spring 配置: stiffness 320, damping 40, mass 0.92, restDelta 5e-4, restSpeed 0.015
每轴独立追目标；越过目标立即吸附并清零速度（`stepAxis`）→ 又快又不抖
焦点钳制: margin = min(0.5, ratio / (2*scale))；ratio = 输出宽高比 / 内容宽高比（同比例时 =1）
软钳制: 边界内 12% 做三次曲线缓入，避免"顶到边"的硬停顿
```

**多镜头衔接**（OpenScreen 额外能力，本期采用）：
相邻两镜头间隔 ≤ 1500ms 时，用一个 1000ms 的 `cubic-bezier(.1,0,.2,1)` 平移在两者之间过渡，
而不是"先缩回去再推近"。实现见 `getConnectedRegionTransition`（`zoomRegionUtils.ts:201-252`）。

> 本期只做**点击驱动**的缩放（自动）；"跟随光标持续缩放"（OpenScreen 的 `auto-follow-camera`
> 那一套，`AUTO_FOLLOW_*` 常量在 `constants.ts:12-22`）不做——它需要更细的遥测与更激进的手感调校，
> 且容易让观众晕。P2 可作为开关加回。

### 5.7 设置项（`DEFAULT_SETTINGS` 扩展，`index.js:103`）

```js
effects: {
  cursor: 'on',            // on | off —— 是否合成光标（关掉则视频里没有光标）
  cursorScale: 1,          // 0.5 | 1 | 1.5 | 2
  clickRipple: 'single',   // none | single | double | solid
  clickSound: true,        // 合成点击音（WebAudio，无素材）
  autoZoom: 'click',       // off | click
  zoomStrength: 1,         // 0.5 | 1 | 1.5 —— 对 depth 做乘算，clamp 1.1–2.2
}
record: { fps: 24, outputFps: 30 }   // outputFps 仅在特效开启时生效
```

设置页（`src/client.body.js:1201` `SettingsPage`）新增「画面效果」分组，5 个控件 + 1 个说明。
**归一化与迁移**：旧 settings.json 没有 `effects` 字段 → `normalizeSettings` 合并默认值即可
（`index.js:187`），不做版本号。

### 5.8 失败降级

| 场景 | 行为 |
|---|---|
| `mouse.ps1` 起不来（老系统 / 极少数环境） | manifest `mouse.available=false`，导出退化为"无光标、无缩放"，界面提示一次 |
| 遥测为空但有录制 | 同上，不报错 |
| 采集帧率 < 10 | 自动缩放仍可用，但提示"帧率过低，缩放可能不流畅" |
| 编码器不支持 H.264 | 沿用现有 WebM 回退（`client.body.js:907-912`） |

---

## 6. 与现有代码的接口变更

| 接口 | 变更 | 兼容性 |
|---|---|---|
| `POST /record/start` | 接受 `cursor: bool`、`outputFps`（可选） | 缺省即可，无破坏 |
| `GET /record/status` | 返回 `mouse: {available, samples}` 计数 | 只增字段 |
| `stopSession()` manifest | 新增 `mouse: {available, t0Wall, samples: [...]}`、`firstWallMs` | 客户端已按可选处理 |
| `meta.json` | 新增 `firstWallMs` | 只增字段 |
| `frames.jsonl` | 不变 | — |
| CLI `vsr record` | 新增 `--no-cursor` / `--no-zoom` | 默认行为变化：**新增光标与缩放**，README 需更新 |

**体积**：60Hz × 60s ≈ 3600 条 ≈ 180KB JSON；10 分钟 ≈ 1.8MB。可接受，不需要二进制化。

---

## 7. 源码引用索引

> 路径均相对 `C:\Users\75791\.dsh\im\refs\`。我方落点为 `plugins/vyra-screen-recorder/` 内路径。
> 许可：OpenScreen = MIT（保留版权与许可声明）；Beam = MPL-2.0（**只借鉴思路与常量，不拷贝文件**）。

### 7.1 OpenScreen（MIT）—— 主要蓝本

| 编号 | 参考位置 | 内容 | 我方落点 | 处理方式 |
|---|---|---|---|---|
| OS-01 | `openscreen/src/native/contracts.ts:30-47` | `CursorRecordingSample` / `NativeCursorAsset` 数据模型 | `lib/Mouse.cs` 输出 schema、`src/client.body.js` 插值器 | 结构照搬，字段名本地化（`k/b/dbl`） |
| OS-02 | `openscreen/src/lib/cursor/cursorPathSmoothing.ts:23-240` | 光标轨迹离线平滑：240Hz 重采样 + 弹簧 | `cursorSmoothPath()`（P1 可选，默认关闭） | 移植为纯函数 |
| OS-03 | `openscreen/src/lib/cursor/nativeCursor.ts:290-331` | 点击回弹进度与缩放曲线（260ms，压 24% / 弹 16%） | `cursorClickBounce()` | 移植，常量不变 |
| OS-04 | `openscreen/src/lib/cursor/nativeCursor.ts:480-510` | 光标投影到画面/舞台坐标 | `projectCursor()` | 移植 |
| OS-05 | `openscreen/src/lib/cursor/cursorThemes.ts:41-401` + `src/assets/cursors/*.svg` | 光标造型集合（26 个 SVG） | `assets/cursors/`（取 5 个） | **拷贝文件**，标注版权 |
| OS-06 | `openscreen/src/components/video-editor/videoPlayback/zoomRegionUtils.ts:41-64` | 缩放强度曲线（进 500ms 重叠、出 1015ms） | `zoomStrengthAt()` | 移植 |
| OS-07 | 同上 `:123-199` | 多区域取最强、自动焦点解析 | `dominantZoomAt()` | 移植 |
| OS-08 | 同上 `:201-252` | 相邻镜头 1000ms 平移衔接 | `connectedPan()` | 移植 |
| OS-09 | `openscreen/src/components/video-editor/videoPlayback/zoomSpring.ts:39-85` | 三轴弹簧、越目标吸附清零 | `zoomSpring` | 移植（自带实现，不依赖 `motion`） |
| OS-10 | `openscreen/src/components/video-editor/videoPlayback/motionSmoothing.ts:46-90` | 弹簧步进（半隐式欧拉等价） | 同上 | 用解析临界阻尼公式替代 `motion` 库 |
| OS-11 | `openscreen/src/components/video-editor/videoPlayback/motionSmoothing.ts:141-148` | 缩放弹簧参数 320/40/0.92 | 常量 | 照抄 |
| OS-12 | `openscreen/src/components/video-editor/videoPlayback/focusUtils.ts:17-90` | 焦点边界钳制 + 12% 软钳制 | `clampFocus()/softenFocus()` | 移植 |
| OS-13 | `openscreen/src/components/video-editor/videoPlayback/zoomTransform.ts:75-107` | 焦点→平移矩阵（`center - focus*scale`） | `cameraTransform()` | 移植 |
| OS-14 | `openscreen/src/components/video-editor/videoPlayback/constants.ts:4` | `TRANSITION_WINDOW_MS = 1015.05` | 常量 | 照抄（命名改为 `ZOOM_OUT_MS`） |
| OS-15 | `openscreen/src/components/video-editor/videoPlayback/cursorRenderer.ts:274-311` | 光标位置插值 | `cursorAt()` | 移植 |
| OS-16 | `openscreen/src/components/video-editor/videoPlayback/cursorFollowUtils.ts:89-114` | 时间校正的平滑因子 / 自适应因子 | P2 跟随光标时用 | 预留，不引入 |
| OS-17 | `openscreen/src/components/video-editor/videoPlayback/mathUtils.ts:1-60` | cubic-bezier、easeOutScreenStudio | `bezier()/easeOutStudio()` | 移植 |
| OS-18 | `openscreen/src/components/video-editor/types.ts:400-421` | `ZOOM_DEPTH_SCALES = 1.25/1.5/1.8/2.2/3.5/5` | 常量（取前 4 档） | 照抄 |
| OS-19 | `openscreen/src/lib/exporter/frameRenderer.ts:244,448,546-600` | 导出渲染顺序：背景→内容→光标→标注；相机与光标一致变换 | `encodeRecording` 绘制顺序 | 结构参考 |
| OS-20 | `openscreen/src/components/video-editor/videoPlayback/zoomRegionUtils.ts:8-10` | `CHAINED_ZOOM_PAN_GAP_MS=1500`、`ZOOM_IN_OVERLAP_MS=500` | 常量 | 照抄 |

### 7.2 Beam（MPL-2.0）—— 辅助参考

| 编号 | 参考位置 | 内容 | 我方落点 | 处理方式 |
|---|---|---|---|---|
| BM-01 | `beam/packages/engine/src/cursor/cursor-ripple.ts:18-70` | 涟漪三样式、生命期与缓动 | `rippleLayersAt()` | **只借鉴公式与常量**，重新实现（MPL 文件级隔离） |
| BM-02 | `beam/packages/engine/src/zoom/zoom-actions.ts:19-47` | 点击→动作；按下到抬起成一次手势 | `clickActions()` | 借鉴思路，重新实现 |
| BM-03 | `beam/packages/engine/src/zoom/zoom-shot-planner.ts:8-109` | 聚类（2500/8000ms）、最短保持 1000ms、按包围盒选档、避开已有镜头 | `planZoomShots()` | 借鉴思路，重新实现 |
| BM-04 | `beam/packages/engine/src/zoom/zoom-spring.ts:12-38` | 解析式临界阻尼弹簧 | `springStep()` | 借鉴（OpenScreen 的弹簧依赖 `motion` 库，我们用解析式） |
| BM-05 | `beam/packages/capture/src/cursor/telemetry.rs:19-63` | 按键事件携带坐标；双击 350ms + 4% 距离 | `lib/Mouse.cs` 的 dbl 判定 | 借鉴 |
| BM-06 | `beam/packages/engine/src/zoom/zoom-types.ts:19-26` | 档位表 | 与 OS-18 一致 | 交叉验证 |

### 7.3 许可落地

- `THIRD_PARTY_NOTICES.md` 增加 OpenScreen 条目（MIT 全文 + 版权行 + 使用文件清单）。
- `assets/cursors/` 下每个 SVG 保留原文件名与来源注释；`LICENSE` 不动（本项目 MIT）。
- Beam 仅借鉴算法，不复制文件；在 notices 里写"算法参考，未包含其代码"。

---

## 8. 测试与验收

| 层 | 手段 | 验收标准 |
|---|---|---|
| 纯函数 | `node --test test/effects.test.mjs` | 聚类/强度/钳制/涟漪/回弹各 ≥ 5 条用例（含边界：空样本、单点、跨镜头相邻、比例不同的视口） |
| 采集 | `node --test test/mouse.test.mjs`（调用 `mouse.ps1` 录 3 秒） | 至少 120 条样本；人为点击 3 次 → 3 个 `down`、`dbl` 判定正确 |
| 集成 | `scripts/smoke-recording.mjs` 扩展 | 生成 8 秒视频；断言 manifest 含 `mouse.available=true`；抽帧检查非纯色 |
| 人工 | 真机录一段"打开菜单→点按钮→切窗口" | 缩放不抖、光标不变形、点击有涟漪、音频口型对齐（无偏移感） |
| 回归 | 现有 `npm test` 全绿 | 截图/取字/CLI 不受影响 |

**性能基线**：1080p、30fps 输出、60 秒，导出时间 ≤ 采集时长的 1.5×（当前 8fps 约 0.6×）。

---

## 9. 风险

| 风险 | 影响 | 缓解 |
|---|---|---|
| 30fps 采集体积 | 10 分钟 1080p 可能 >2GB 临时文件 | 开特效时最长时长默认降到 5 分钟；设置页明示 |
| 导出耗时 ×3.75 | 用户等得久 | 进度条按输出帧数计；提供"关闭特效"退路 |
| 光标与画面差 1 帧 | 点击涟漪略提前/滞后 | 30fps 输出 + 60Hz 遥测，误差 ≤ 33ms；实测可接受 |
| GDI 窗口源窗口被遮挡 | 内容错位（已存在） | README 已知限制保留，不承诺修复 |
| DPI 混合屏（150% + 100%） | 光标位置偏移 | 沿用 `Per-Monitor V2`（`Screen.cs:167`）；遥测进程同样加载该类，实测验证 |
| 代码体积 | `client.body.js` 已 153KB | 新增约 12–15KB；可接受（构建仍是单文件） |

---

## 10. 决策清单（本设计采用的"推荐项"）

| 编号 | 问题 | 采用 | 备注 |
|---|---|---|---|
| D1 | 光标烘焙 | 改为导出时合成 | 用户已批准 |
| D2 | 采集方式 | 60Hz 轮询（C# 线程） | 不用全局钩子 |
| D3/D4 | 帧率 | 采集 24fps（默认），输出 30fps（仅特效开启） | 时长默认 5 分钟 |
| D5 | 代码组织 | 移植为 `src/client.body.js` 内纯函数模块 | 不引入 TS / pixi |
| D6 | 截图放大镜 | P2 | 本期不做 |
| D7 | 光标造型 | 拷贝 OpenScreen 5 个 SVG + MIT 署名 | 不做系统光标位图 |
| D8 | 缩放档位 | 1.25 / 1.5 / 1.8 / 2.2 | 自动选档 |
| D9 | 时间轴 | 不动现有音频逻辑 | 只加 `firstWallMs` |
| D10 | 点击音 | 做（WebAudio 合成，默认开） | 无素材依赖 |
| D11 | 拖拽涟漪 | 按住 >400ms 不画涟漪 | 避免刷屏 |

---

## 11. 分期

| 期 | 范围 | 产出 |
|---|---|---|
| **P0** | 遥测 + 关烤光标 + 光标合成 + 时间基准 + 设置项骨架 | 视频里有"不会缩放变形"的光标 |
| **P1** | 自动缩放（聚类/强度/弹簧/钳制/衔接）+ 涟漪 + 回弹 | 演示级效果 |
| **P2** | 截图放大镜 / 跟随光标缩放 / 重出片面板 / 自动光标类型 | 视需要 |

详细任务拆解见 [`../plans/2026-12-05-vyra-screen-recorder-cursor-effects.md`](../plans/2026-12-05-vyra-screen-recorder-cursor-effects.md)。
