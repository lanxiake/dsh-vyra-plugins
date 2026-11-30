# VP9 Alpha 兼容性实测报告

**日期**：2026-11-29
**结论**：Chrome 完全支持 VP9 alpha（`yuva420p`），可在 canvas 与 WebGL 中正常读取。
「Chrome 不解码 VP9 alpha」的说法**不成立**。

## 为什么这份报告必要

`scripts/bake-colorkey.py` 与 `build-assets.py` 的注释里写着：

> Chrome 的 `<video>` **不解码 VP9 的 alpha 通道**（实测：洋红背景上显示白底）。
> 而本地这份 ffmpeg 的 libvpx-vp9 也不支持 `yuva420p`（指定了会静默降级成 yuv420p）。
> 所以「带 alpha 的 webm」这条路两头都堵死。

基于这个判断，管线选择了「烘焙洋红色键 + shader 还原」的复杂方案。
实测后确认：**这个前提是错的**，两条路都没有堵死。

## 实测过程

### 环境

- Chrome（`C:/Program Files/Google/Chrome/Application/chrome.exe`）
- 素材：`assets/anim/shy.webm`，512×512，24fps，VP9 `yuva420p`
- 测试方式：`<video>` → `canvas.drawImage` → `getImageData` 读 alpha

### 结果

| 指标 | Chrome canvas | ffmpeg 解码 |
|---|---|---|
| 视频尺寸 | 512×512 | 512×512 |
| 加载状态 | readyState=4, canplay=true | — |
| 透明像素（α<40） | **63.2%** | 64.0% |
| 不透明像素（α>215） | **36.3%** | 35.7% |
| 半透明过渡 | 0.5% | — |
| 角落像素 RGBA | **`[0, 0, 0, 0]`** | α=0 |

角落像素 `[0,0,0,0]` 是决定性证据：alpha 通道被正确解码为 0，而不是 255。
如果是"不解码 alpha"，这里会是 `[r,g,b,255]`，且透明率应为 0%。

### 编码端也支持

`libvpx-vp9` 的 `-pix_fmt yuva420p` 正常工作，产物 alpha 有效（上述数据即证明）。
不存在"静默降级"的现象。

## 之前误判的可能原因

1. **直接在 `<video>` 元素上看**：`<video>` 元素本身不合成 alpha，它的背景是页面背景。
   在洋红/白背景页面上看，当然看不到透明 —— 但这不代表 alpha 没解码。
2. **用了 `about:blank`**：跨域会阻止 `drawImage` 读像素（SecurityError），
   误报成"加载失败"。
3. **未设置 `willReadFrequently`**：部分情况下 canvas 会走 GPU 路径，读回值异常。

正确做法：同源页面 + `ctx.getImageData()` + 检查角落像素 alpha。

## 两条路的成本对比

| | VP9 alpha | 洋红色键 |
|---|---|---|
| 素材阶段 | 直接输出 RGBA | 需 bake 一步（填洋红+边缘插值） |
| 运行时 | `alphaTest ≈ 0.02`，一行 | shader 里算「离洋红多远」，十余行 |
| 边缘质量 | 保留真实 alpha | 边缘需从颜色反推，半透明处有误差 |
| 兼容性 | Chrome/Safari/ffmpeg 均可 | 纯 RGB，任何编码器都行 |
| 风险 | 需要调 alpha 预乘设置 | 洋红溢出、深色区域反推不准 |

VP9 alpha 更简单且质量更高；洋红色键的优势是"绝不会因 alpha 不生效而整个变白"。

## 建议

**两条都保留，运行时自动检测**：

1. 优先尝试 VP9 alpha（素材是 `yuva420p`）
2. 若检测到 alpha 全为 255（说明解码不支持），自动降级到洋红色键
3. 检测方式：取首帧 canvas，若透明率 < 5% 则判定 alpha 未生效

这样既拿到画质，又保住兼容性兜底。

## 复现命令

```bash
# 起预览服务（同源，避免跨域）
node scripts/serve-preview.mjs --port 5180

# 测 alpha（脚本见 .tmp/chrome-alpha3.mjs 的逻辑）
# 1. video.src = '/assets/anim/shy.webm'
# 2. await oncanplay, play(), 等 600ms
# 3. canvas.drawImage(video)
# 4. getImageData → 统计 alpha 分布 + 读角落像素
```
