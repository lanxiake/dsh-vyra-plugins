# 第三方组件

## webm-muxer

- 版本：5.1.4
- 作者：Vanilagy
- 许可证：MIT
- 仓库：https://github.com/Vanilagy/webm-muxer
- 随包文件：`vendor/webm-muxer.js`、`vendor/webm-muxer-LICENSE.txt`

本插件用它把 WebCodecs 编出的 VP9 / Opus 分片封装成单个 `.webm`。
许可证全文见 `vendor/webm-muxer-LICENSE.txt`。

## mp4-muxer

- 版本：5.2.2
- 作者：Vanilagy
- 许可证：MIT
- 仓库：https://github.com/Vanilagy/mp4-muxer
- 随包文件：`vendor/mp4-muxer.js`、`vendor/mp4-muxer-LICENSE.txt`

本插件用它把 WebCodecs 编出的 H.264 / AAC 分片封装成单个 `.mp4`。
许可证全文见 `vendor/mp4-muxer-LICENSE.txt`。

## OpenScreen（录屏特效算法）

- 仓库：https://github.com/siddharthvaddem/openscreen
- 许可证：MIT
- 版权：Copyright (c) 2025 Siddharth Vaddem

本项目参考并移植了以下部分（改写为单文件、无 pixi 依赖的实现）：

| 本插件位置 | 来源 |
|---|---|
| `src/client.body.js` 中 `cubicBezier` / `easeOutStudio` | `src/components/video-editor/videoPlayback/mathUtils.ts` |
| `zoomStrengthAt`（进入 500ms 重叠、退出 1015ms） | `src/components/video-editor/videoPlayback/zoomRegionUtils.ts` |
| `ZOOM_DEPTH_SCALES`（1.25 / 1.5 / 1.8 / 2.2） | `src/components/video-editor/types.ts` |
| `focusBounds` / `softenFocus`（视野钳制 + 12% 软边界） | `src/components/video-editor/videoPlayback/focusUtils.ts` |
| `cameraTransform`（焦点 → 平移矩阵） | `src/components/video-editor/videoPlayback/zoomTransform.ts` |
| `ZOOM_SPRING`（320 / 40 / 0.92） | `src/components/video-editor/videoPlayback/motionSmoothing.ts` |
| 镜头衔接（间隔 ≤1.5s 时 1s 平移） | `src/components/video-editor/videoPlayback/zoomRegionUtils.ts` |
| `clickBounce`（按压 24% / 回弹 16%，260ms） | `src/lib/cursor/nativeCursor.ts` |
| 光标 SVG（`assets/cursors/` 内 4 个，内联进 `client.js`） | `src/assets/cursors/Cursor=*.svg`，逐字复制 |

MIT 许可证全文：

```
MIT License

Copyright (c) 2025 Siddharth Vaddem

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## Beam（点击聚类与涟漪算法参考）

- 仓库：https://github.com/BeamRecorder/Beam
- 许可证：MPL-2.0
- 说明：**仅参考算法思路与常量**（点击聚类间隔 2.5s / 动作窗口 8s / 最短保持 1s、
  涟漪 0.5s 生命期与三种样式、临界阻尼弹簧公式、双击判定 350ms + 4% 距离），
  未复制其任何源文件。

## 鼠标轨迹"未使用"说明

光标遥测（`lib/Mouse.cs`）是我方实现，使用 Win32 `GetCursorPos` / `GetAsyncKeyState`
轮询，不依赖上述项目。
