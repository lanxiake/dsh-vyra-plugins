# 实施计划：录屏光标遥测 · 自动缩放 · 点击特效

> 日期：2026-12-05 ｜ 状态：**待批准**
> 设计依据：[2026-12-05-vyra-screen-recorder-cursor-effects-design.md](../specs/2026-12-05-vyra-screen-recorder-cursor-effects-design.md)
> 仓库：`dsh-vyra-plugins` ｜ 插件：`plugins/vyra-screen-recorder`
> 分支：从**当前 HEAD**（`feat/dsh-vyra-agent-team`，插件目录干净）切 `feat/recorder-cursor-effects`
> —— 不要从 `master` 切：master 缺少 `ab88d417`「选区预框 + 悬浮停止条」，会丢掉现有功能。

---

## 0. 开工前检查

```bash
cd C:/myself/projects/my/open-source/dsh-vyra-plugins
git status --short plugins/vyra-screen-recorder      # 期望：无输出
git worktree add .worktrees/recorder-cursor-effects -b feat/recorder-cursor-effects HEAD
```

先跑一遍基线，记住当前绿的状态：

```bash
cd plugins/vyra-screen-recorder
npm test          # 应全绿
npm run check
```

---

## 1. 任务总览

| 阶段 | 任务 | 主要文件 | 依赖 |
|---|---|---|---|
| P0 | T1 遥测采集 C# + PS 脚本 | `lib/Mouse.cs`、`lib/mouse.ps1` | — |
| P0 | T2 时间基准与帧侧改动 | `lib/frames.ps1`、`lib/Screen.cs`、`native/wgcrec/Program.cs` | — |
| P0 | T3 宿主接线与 manifest | `index.js` | T1、T2 |
| P0 | T4 导出侧光标合成 + 设置项 | `src/client.body.js`、`index.js` | T3 |
| P1 | T5 效果纯函数库 | `src/client.body.js`（新 `effects` 段） | — |
| P1 | T6 自动缩放接入编码循环 | `src/client.body.js` | T4、T5 |
| P1 | T7 涟漪 + 点击音 | `src/client.body.js` | T5 |
| P1 | T8 设置页「画面效果」组 | `src/client.body.js` | T4 |
| P1 | T9 测试、Readme、许可证 | `test/*`、`README.md`、`THIRD_PARTY_NOTICES.md` | 全部 |

每个任务都按「改 → 自测 → 提交」走。建议一次提交一个任务，避免大 diff。

---

## P0

### T1 光标遥测采集

**新增 `lib/Mouse.cs`**（C# 5 兼容，供 `Load-CSharpType` 编译；`Screen.cs` 的静态构造已设 Per-Monitor V2，
同一进程加载即继承）

接口：

```csharp
public static class MouseTracker
{
    // 启动后台线程；矩形用虚拟桌面物理像素。
    public static void Start(string file, int x, int y, int w, int h, int hz);
    // 停止线程、flush、写 done 行。可重复调用。
    public static void Stop();
}
```

实现要点：

1. 首行写 header：`{"v":1,"t0Wall":<Unix ms>,"rect":[x,y,w,h],"hz":60}`。
2. 循环（`Thread.Sleep(1000/hz)`，用 `Stopwatch` 计算实际间隔）：
   - `GetCursorPos` → 换算 `cx=(px-x)/w`、`cy=(py-y)/h`（不裁剪，保留负值）。
   - 位置或可见性变化 → 追加 `{"t":ms,"cx":..,"cy":..,"k":"move"}`。
   - 三个按钮各查 `GetAsyncKeyState`；`0x8000` 上升沿 → `down`，下降沿 → `up`；
     `down` 附 `"b":"left|right|middle"`；左键按 `GetDoubleClickTime()`（上限 500ms）+ 4% 对角距离判 `"dbl":true`。
   - **只在状态变化时写**，避免 60Hz 全量写盘（静止时几乎不产生数据）。
3. 拖拽判定留给消费端（按住 >400ms 且位移 >1% → 视作拖拽）。
4. 用 `FileStream` + `StreamWriter{AutoFlush=true}`；异常写 `error.log` 后退出，不抛到 PowerShell。

**新增 `lib/mouse.ps1`**：

```powershell
param([Parameter(Mandatory=$true)][string]$Out, [int]$X=0,[int]$Y=0,[int]$W=0,[int]$H=0,
      [int]$Hz=60, [string]$StopFile='')
# 加载 Screen.cs（只为 DPI）+ Mouse.cs，起 Start，循环等 StopFile 或超时，Stop，写 DONE
```

> DPI 注意：`mouse.ps1` 必须**先**加载 `Screen.cs`（其静态构造改进程 DPI 感知），**再**加载 `Mouse.cs`。
> 否则 `GetCursorPos` 在 150% 缩放下返回 DPI 虚拟化坐标，和帧对不上。

**自测**：

```powershell
pwsh -File lib/mouse.ps1 -Out $env:TEMP\m.jsonl -X 0 -Y 0 -W 1920 -H 1080 -Hz 60
# 手动移动并点击 3 次，Ctrl+C 后检查：
#  - 行数 > 60/s
#  - 3 组 left down/up
#  - 快速双击产生 "dbl":true
```

**验收**：60Hz 下静止 5s 产生 <20 行；移动 5s 产生 ≥ 250 行。

---

### T2 时间基准与帧侧改动

| 文件 | 改动 |
|---|---|
| `lib/frames.ps1:20-21` | 钳制 `4..15` → `4..30` |
| `lib/frames.ps1:103` | `CaptureToJpeg(..., $true)` → `$false` |
| `lib/frames.ps1` | 首帧成功后把 `firstWallMs` 补写进 `meta.json`（现有 `meta.json` 在循环前写，见 `:59`；改为首帧后重写一次，或用追加键 `frames.jsonl` 首行 `{"firstWallMs":…}`，二选一，推荐后者：不重写 meta） |
| `native/wgcrec/Program.cs:169` | 同上，`WriteMeta` 带上 `firstWallMs`（首帧时更新） |
| `native/wgcrec/Program.cs` | **不**改 `IsCursorCaptureEnabled`（保持无光标） |

统一约定：**`frames.jsonl` 的第一行如果是 `{"firstWallMs":N}`，消费端跳过它当元数据**。
改 `readFrames()`（`index.js:553`）容忍这种行。

**自测**：录 2 秒，`README` 里的手工命令：

```powershell
pwsh -File lib/frames.ps1 -OutDir $env:TEMP\f1 -Fps 30 -MaxSeconds 2
# meta.json 无 "firstWallMs" 也可，frames.jsonl 首行是 firstWallMs 即可
# 抽查任意一张 jpg：无鼠标指针
```

**验收**：30fps 下 2 秒产出 ≥ 55 帧；帧内无光标；首行元数据可被 `readFrames` 跳过。

---

### T3 宿主接线

`index.js`：

1. `startSession()`（`:1021`）
   - `fps` 默认 `8 → 24`，`MAX_FPS` 保持 30。
   - 新增 `includeCursor = payload.cursor !== false && process.platform === 'win32'`。
   - 在 `includeSystemAudio` 分支之后、`startFrames` **之前**起 `mouse.ps1`：
     `runPowerShell('mouse.ps1', ['-Out', dir/mouse.jsonl, '-X',…, '-StopFile', dir/mouse.stop, '-Hz','60'])`；
     等 `READY`（`waitReady`，已有）。
     —— **必须读 `meta.json` 拿实际矩形**：`startFrames` 后 `readMeta` 已知 `region`；
     做法：先起帧采集 → `readMeta` → 若 `mouse.available` 需要矩形，则用 `meta.region` 起 `mouse.ps1`。
     两路启动间隔 ≤50ms，由 `t0Wall` 校准吸收。
2. `stopSession()`（`:1099`）
   - 写 `mouse.stop`，`waitExit`。
   - 读 `mouse.jsonl` → `readMouse()`（新函数，解析 header + 行，容错半行）。
   - manifest 增加：
     ```js
     mouse: { available: true, t0Wall: 1796…, rect: [...], samples: [...] }
     ```
   - 失败则 `mouse: { available: false }`，**不**抛错。
3. 设置默认值（`:103`）：`fps: 24`、`effects: {...}`（设计 §5.7）。
4. `discardSession()` 同样写 `mouse.stop`。

**验收**：`curl` 或 CLI 录 3 秒，manifest 里 `mouse.samples.length > 0`，`available=true`。

---

### T4 导出侧光标合成

`src/client.body.js`：

1. 在 `encodeRecording`（`:895`）开头解析 `manifest.mouse`，构建 `CursorTrack`：
   ```js
   const track = buildCursorTrack(manifest.mouse, manifest.firstWallMs)  // → { samples:[{t,cx,cy,k,b,dbl}], has }
   ```
2. 循环改为**输出时间轴**驱动（设计 §5.3）。保持现有音频/封装逻辑不动。
3. `drawCursor(ctx, t, camera)`：
   - `cursorAt(track, t)` 线性插值 ± 二进制查找。
   - 位置：`x = (cx*W)*camera.scale + camera.x`，`y` 同理；**尺寸** `32 * dpr? * cursorScale`，不乘 `camera.scale`。
   - 资源加载：`new Image(); img.src = 'data:image/svg+xml;base64,'…`，第一次用前 `await img.decode()`。
   - 资源放 `assets/cursors/`，由宿主读文件转 dataURL 经 `/record/cursor-asset` 下发？**更简单**：
     直接把 5 个 SVG 以字符串内联进 `src/client.body.js` 底部常量表（每个 ~1.5KB，共 ~8KB）。
     → 不新增路由、不新增文件读取，`client.js` 自包含。
4. 设置项读取：`loadClientSettings()`（`:198`）后取 `settings.effects`。

**验收**：录一段带光标的视频，光标**尺寸恒定**、位置贴合真实指针（误差 ≤ 10px）；关闭 `effects.cursor` 后无光标。

---

## P1

### T5 效果纯函数库（全部进 `exports.__test`）

在 `src/client.body.js` 中新增一个独立段（放在 `encodeRecording` 之前），导出以下纯函数：

| 函数 | 职责 | 引用 |
|---|---|---|
| `bezier(x1,y1,x2,y2,t)` | 三次贝塞尔求值（牛顿迭代 + 二分兜底） | OS-17 `mathUtils.ts:13-59` |
| `easeOutStudio(t)` | `bezier(.16,1,.3,1)` | OS-17 |
| `clickActions(samples, opts)` | 遥测 → 点击动作（含拖拽抑制） | BM-02、BM-03 |
| `planZoomShots(actions, durationMs, opts)` | 聚类 → 镜头 `{startMs,endMs,focus,depth}` | BM-03 |
| `zoomStrengthAt(shot, t)` | 强度曲线（进 500 / 出 1015） | OS-06、OS-14 |
| `clampFocus(focus, scale, ratio)` / `softenFocus` | 视野钳制 + 12% 软钳制 | OS-12 |
| `cameraTransform(focus, scale, W, H)` | 焦点→(scale,x,y) | OS-13 |
| `springStep(axis, target, dt)` | 解析临界阻尼 | BM-04 |
| `rippleLayersAt(ageMs, size, style)` | 涟漪图层 | BM-01 |
| `clickBounce(ageMs, intensity)` | 光标按压回弹 | OS-03 |
| `cursorAt(track, t)` | 插值 | OS-15 |

约束：**纯函数，无 DOM、无 Image、无 state 外部依赖**；`springStep` 用对象传 `{value,velocity}`。

**验收**：每个函数 ≥ 4 条用例（`test/effects.test.mjs`），含边界。

---

### T6 自动缩放接入

在 T4 的输出循环里插相机：

```js
const shots = planZoomShots(clickActions(track.samples), durationMs, {
  depths: [1.25,1.5,1.8,2.2], minHold: 1000, mergeGap: 2500, actionWindow: 8000, margin: 0.12,
})
const cam = createCameraState()        // {scale:{v,vel}, x:{…}, y:{…}}
每个输出帧：
  const target = cameraTargetAt(shots, tOut, W/H, ratio)   // 含 zoomStrengthAt + clampFocus + cameraTransform
  const spring = stepCameraSpring(cam, target, 1000/outputFps)
  ctx.setTransform(spring.scale, 0, 0, spring.scale, spring.x, spring.y)
  drawImage(bitmap)
```

- 首帧用 `resetZoomSpring()` 直接落到目标（避免开头从 1 倍"飞"过去）。
- 输出帧率：`effects.autoZoom !== 'off' ? 30 : manifest.fps`。
- 关闭缩放：跳过整段，`camera={scale:1,x:0,y:0}`。

**验收**：
- 3 次分散点击 → 3 个镜头；间隔 1s 的连点 → 1 个镜头。
- 放大时画面不越界（焦点钳制生效）。
- 镜头之间无"缩回去再推近"的顿挫（衔接窗口生效）。

---

### T7 涟漪 + 点击音

- 涟漪：对每个 `down`（非拖拽）生成 `{t, x, y}`；绘制时按 `rippleLayersAt(tOut - t, size, style)` 逐环 `arc()`。
- 点击音：`AudioContext` + 短促正弦扫频（`880→440Hz`，40ms，增益 0.06）叠加到音频轨；
  在 `mixAudio`（`:852`）之后、`AudioEncoder` 之前把 clicks 按 `t` 偏移混进去；无音频轨时也创建。
  **默认开**，可在设置关闭。

**验收**：点击处 0.5s 内有 1（或 2）个扩散环；有声时能在对应时间点听到短促音。

---

### T8 设置页

`SettingsPage`（`:1201`）新增「画面效果」分组：

| 控件 | 值 |
|---|---|
| 光标 | 显示 / 不显示 |
| 光标大小 | 0.5× / 1× / 1.5× / 2× |
| 点击涟漪 | 无 / 单环 / 双环 / 实心 |
| 点击音 | 开 / 关 |
| 自动缩放 | 关 / 跟随点击 |
| 缩放强度 | 0.5× / 1× / 1.5× |

宿主 `normalizeSettings()`（`index.js:187`）合并 `effects` 默认值；`/settings` 保存即可。

**验收**：改设置 → 重新录 → 效果变化；旧 settings.json 无 `effects` 时自动补默认值。

---

### T9 收尾

1. `test/effects.test.mjs`、`test/mouse.test.mjs`（集成，需 Windows）。
2. `scripts/smoke-recording.mjs` 增加 manifest 断言。
3. `README.md`：加「画面效果」章节、更新已知限制（帧率、时长、体积）、CLI 新参数。
4. `THIRD_PARTY_NOTICES.md`：OpenScreen（MIT）+ 光标 SVG 清单 + Beam 算法参考说明。
5. `package.json` 版本 `0.4.5 → 0.5.0`（新特性）。
6. `npm run check && npm test && npm run build:client`，提交。

---

## 2. 里程碑验收（整段）

录制"打开开始菜单 → 点设置 → 拖动窗口 → 切回"约 20 秒：

- [ ] 视频 30fps、画面流畅
- [ ] 光标始终 32px 逻辑尺寸，放大 1.8× 时仍不变形
- [ ] 三次点击各触发一次推近、一次涟漪
- [ ] 光标位置与真实鼠标误差 < 10px
- [ ] 音频与画面同步（无 ±200ms 偏移）
- [ ] 设置里关掉「自动缩放」后，输出与改动前观感一致（除了多出的合成光标）

---

## 3. 回滚

全部改在 `feat/recorder-cursor-effects` 分支；插件是 `link:` 安装，回退只需
`git checkout feat/dsh-vyra-agent-team -- plugins/vyra-screen-recorder` 后重启 DSH。
设置项兼容旧文件，不需要清理用户数据。
