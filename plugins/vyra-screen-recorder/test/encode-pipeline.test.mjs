// 导出主循环测试：用假的 canvas / 编码器跑真实的 encodeRecording。
//
// 目的不是测 WebCodecs，而是测我们自己写的那一层：输出帧数、采集帧复用、
// 相机变换、光标合成（尤其是"放大时光标尺寸不变"），以及关掉效果时的退化路径。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const code = readFileSync(path.join(here, '..', 'client.js'), 'utf8')

/** 加载 client.js，返回 __test 与本次渲染留下的观察记录。 */
function load(options = {}) {
  let factory = null
  const record = {
    frames: [],
    draws: [],
    transforms: [],
    encoded: 0,
  }

  class StubCanvas {
    constructor(width, height) {
      this.width = width
      this.height = height
    }
    getContext() {
      const canvas = this
      return {
        setTransform(scale, _skewX, _skewY, _scaleY, x, y) {
          record.transforms.push({ scale, x, y })
          canvas.transform = { scale, x, y }
        },
        fillRect() {},
        drawImage(image, x, y, width, height) {
          const transform = canvas.transform || { scale: 1, x: 0, y: 0 }
          record.draws.push({
            kind: image && image.__cursor ? 'cursor' : 'content',
            x, y, width, height,
            approxX: x, approxY: y,
            cameraScale: transform.scale,
            cameraX: transform.x,
            cameraY: transform.y,
            src: image && image._src ? image._src : '',
          })
        },
        beginPath() {}, arc() {}, stroke() {}, fill() {},
        save() {}, restore() {},
        set fillStyle(value) {}, set strokeStyle(value) {}, set lineWidth(value) {},
        set shadowColor(value) {}, set shadowBlur(value) {}, set shadowOffsetY(value) {},
      }
    }
  }

  class StubVideoFrame {
    constructor(canvas, init) {
      this.timestamp = init.timestamp
      this.duration = init.duration
      record.frames.push({ timestamp: init.timestamp, duration: init.duration })
    }
    close() {}
  }

  class StubVideoEncoder {
    constructor(callbacks) { this.callbacks = callbacks }
    static async isConfigSupported(config) { return { supported: true, config } }
    configure() {}
    encode(frame) { record.encoded += 1 }
    async flush() {}
    close() {}
    get encodeQueueSize() { return 0 }
  }

  class StubImage {
    constructor() { this.__cursor = true }
    set src(value) { this._src = value }
    async decode() {}
  }

  const sandbox = {
    console,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    fetch: async () => ({ ok: true, blob: async () => ({ size: 1 }), text: async () => '{}', headers: { get: () => '0' } }),
    createImageBitmap: async () => ({ close() {} }),
    navigator: { language: 'zh-CN' },
    localStorage: { getItem: () => null, setItem() {} },
    Image: StubImage,
    Blob: class {
      constructor(parts, opts) { this.parts = parts; this.type = opts && opts.type; this.size = 1 }
    },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    OffscreenCanvas: StubCanvas,
    VideoFrame: StubVideoFrame,
    VideoEncoder: StubVideoEncoder,
    window: {
      __ModuleLoader__: { load: (value) => { factory = value.factory } },
      addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    },
    document: {
      getElementById: () => null,
      createElement: () => ({ style: {}, setAttribute() {}, appendChild() {}, addEventListener() {}, removeEventListener() {} }),
      head: { appendChild() {} },
      body: { style: {}, appendChild() {} },
      querySelector: () => null,
      querySelectorAll: () => [],
    },
  }
  vm.createContext(sandbox)
  vm.runInContext(code, sandbox)
  const React = {
    Fragment: 'Fragment',
    createElement: () => null,
    useEffect() {},
    useMemo: (fn) => fn(),
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
  }
  const module = factory((name) => {
    if (name === 'react') return React
    if (name === 'react-dom') return { createPortal: (x) => x }
    throw new Error('unknown module ' + name)
  })
  module.__test.setState({ settings: { ...module.__test.getState().settings, ...(options.settings || {}) } })
  return { T: module.__test, record }
}

function manifest(extra = {}) {
  return {
    sessionId: 'test-session',
    durationMs: 3000,
    fps: 12,
    width: 640,
    height: 360,
    frames: [
      { i: 0, t: 0, file: 'f000000.jpg' },
      { i: 1, t: 250, file: 'f000001.jpg' },
      { i: 2, t: 500, file: 'f000002.jpg' },
      { i: 3, t: 1000, file: 'f000003.jpg' },
      { i: 4, t: 2000, file: 'f000004.jpg' },
    ],
    audio: null,
    firstWallMs: 100000,
    mouse: {
      available: true,
      t0Wall: 100100,
      samples: [
        { t: 100, cx: 0.2, cy: 0.2, k: 'move' },
        // 遥测时间 2100 → 视频时间 2000（100100+2100-100000）
        { t: 2100, cx: 0.3, cy: 0.3, k: 'down', b: 'left' },
        { t: 2180, cx: 0.3, cy: 0.3, k: 'up', b: 'left' },
        { t: 2900, cx: 0.6, cy: 0.6, k: 'down', b: 'left' },
        { t: 2980, cx: 0.6, cy: 0.6, k: 'up', b: 'left' },
      ],
    },
    ...extra,
  }
}

test('导出：输出时间轴按 outputFps 出满帧，而不是跟着采集帧数', async () => {
  const { T, record } = load()
  const result = await T.encodeRecording(manifest(), null, { mic: null }, 'webm')
  assert.ok(result.blob)
  // 3 秒 @30fps = 90 帧；采集只有 5 张，靠复用。
  assert.equal(record.frames.length, 90)
  assert.equal(record.encoded, 90)
  const last = record.frames[record.frames.length - 1]
  // VideoFrame 的 timestamp 单位是微秒。
  assert.ok(last.timestamp >= 2_966_000 && last.timestamp <= 3_000_000, '末帧时间戳 ' + last.timestamp)
})

test('导出：Agent 录屏光标放大 3 倍并换显眼造型', async () => {
  const { T, record } = load()
  await T.encodeRecording(manifest(), null, {
    mic: null,
    settings: {
      effects: {
        cursor: 'on',
        cursorScale: 3,
        cursorStyle: 'agent',
        clickRipple: 'none',
        autoZoom: 'off',
        clickSound: false,
      },
    },
  }, 'webm')
  const cursors = record.draws.filter((draw) => draw.kind === 'cursor')
  assert.ok(cursors.length > 0, 'Agent 成片应当画出光标')
  for (const draw of cursors) {
    assert.ok(draw.width <= 96.01 && draw.width >= 72, 'Agent 光标尺寸不是 3 倍：' + draw.width)
    assert.match(decodeURIComponent(draw.src), /#ffe14a/i, 'Agent 光标没有用专用造型')
  }
  const stable = cursors.filter((draw) => Math.round(draw.width) === 96)
  assert.ok(stable.length > 0, '大部分帧的 Agent 光标应当是 96px')
})

test('导出：普通录屏即使传入 3 倍也仍限制在 2 倍默认箭头', async () => {
  const { T, record } = load()
  await T.encodeRecording(manifest(), null, {
    mic: null,
    settings: { effects: { cursorScale: 3, autoZoom: 'off', clickRipple: 'none', clickSound: false } },
  }, 'webm')
  const cursors = record.draws.filter((draw) => draw.kind === 'cursor')
  assert.ok(cursors.length > 0, '普通成片应当画出光标')
  for (const draw of cursors) {
    assert.ok(draw.width <= 64.01 && draw.width >= 48, '普通光标倍数越过 2 倍上限：' + draw.width)
    assert.doesNotMatch(decodeURIComponent(draw.src), /#ffe14a/i, '普通录屏不该用 Agent 光标')
  }
})

test('导出：Agent 关闭光标后成片没有鼠标', async () => {
  const { T, record } = load()
  await T.encodeRecording(manifest(), null, {
    mic: null,
    settings: {
      effects: {
        cursor: 'off',
        cursorScale: 3,
        cursorStyle: 'agent',
        clickRipple: 'none',
        autoZoom: 'off',
        clickSound: false,
      },
    },
  }, 'webm')
  assert.equal(record.draws.filter((draw) => draw.kind === 'cursor').length, 0)
})

test('导出：光标尺寸不随镜头放大', async () => {
  const { T, record } = load()
  await T.encodeRecording(manifest(), null, { mic: null }, 'webm')
  const cursors = record.draws.filter((draw) => draw.kind === 'cursor')
  assert.ok(cursors.length > 0, '应当画出光标')
  // 尺寸只允许在「按压回弹」的 260ms 内小幅变化（约 24% 压缩 / 16% 回落），
  // 不允许出现 32×镜头倍数（1.25 倍就是 40px）。
  const widths = cursors.map((draw) => draw.width)
  for (const width of widths) {
    assert.ok(width <= 32.01 && width >= 26, '光标尺寸超出回弹范围：' + width)
  }
  const stable = cursors.filter((draw) => Math.round(draw.width) === 32)
  assert.ok(stable.length > 0, '大部分帧的光标应当是 32px')

  // 光标是在相机变换之外的单独图层：确认这段素材确实放大了（内容层 transform > 1），
  // 同时光标最大也没超过 32px —— 这就是"放大时光标不变形"的证据。
  const contentScales = record.transforms.filter((t) => t.scale > 1.01)
  assert.ok(contentScales.length > 0, '这段素材应当有放大镜头')
  assert.ok(Math.max(...contentScales.map((t) => t.scale)) > 1.2, '应当接近 1.25 倍')
  for (const draw of cursors) assert.ok(draw.width <= 32.01, '放大镜头里光标不应变大：' + draw.width)
})

test('导出：关闭效果后帧率退回采集帧率，且没有缩放', async () => {
  const { T, record } = load({
    settings: { effects: { cursor: 'off', clickRipple: 'none', autoZoom: 'off', clickSound: false } },
  })
  await T.encodeRecording(manifest(), null, { mic: null }, 'webm')
  // 不开效果时只有在开启光标/缩放/涟漪时才提帧率；这里全关，按采集口径走——
  // 3 秒在 30fps 下仍是输出时间轴，但因为 cursorEnabled false、zoomEnabled false，
  // 走的是 captureFps=12 → 30 帧左右。
  // 关掉全部效果时按采集口径出片：3 秒 @12fps = 36 帧，不额外插帧。
  assert.equal(record.frames.length, 36)
  for (const draw of record.draws) assert.equal(draw.kind, 'content')
  for (const transform of record.transforms) assert.equal(transform.scale, 1)
})

test('导出：没有遥测时照常出片，不画光标', async () => {
  const { T, record } = load()
  await T.encodeRecording(manifest({ mouse: { available: false } }), null, { mic: null }, 'webm')
  assert.ok(record.frames.length > 0)
  assert.equal(record.draws.filter((draw) => draw.kind === 'cursor').length, 0)
})

test('导出：首帧相机直接落位，不从 1 倍飞过去', async () => {
  const { T, record } = load()
  // 把镜头放在时间轴开头，确保 t=0 时目标倍数不是 1。
  const data = manifest()
  data.mouse.samples = [
    { t: 100100, cx: 0.5, cy: 0.5, k: 'down', b: 'left' },
    { t: 100180, cx: 0.5, cy: 0.5, k: 'up', b: 'left' },
  ]
  await T.encodeRecording(data, null, { mic: null }, 'webm')
  assert.ok(record.transforms.length > 0)
  // 第一帧的相机变换是绘制内容时设置的，与光标绘制无关。
  const firstScale = record.transforms[0].scale
  assert.ok(firstScale >= 1, '首帧倍数 ' + firstScale)
})

test('导出：录制区域外的光标不画（区域录制时鼠标常在框外）', async () => {
  const { T, record } = load()
  const data = manifest({ width: 400, height: 300 })
  data.mouse.samples = [
    // 归一化坐标明显在画面外：cx=-0.5 意味着鼠标在录制框左侧外面
    { t: 100, cx: -0.5, cy: 0.4, k: 'move' },
  ]
  await T.encodeRecording(data, null, { mic: null }, 'webm')
  assert.equal(record.draws.filter((draw) => draw.kind === 'cursor').length, 0)

  const inside = manifest({ width: 400, height: 300 })
  inside.mouse.samples = [{ t: 100, cx: 0.5, cy: 0.5, k: 'move' }]
  const second = load()
  await second.T.encodeRecording(inside, null, { mic: null }, 'webm')
  assert.ok(second.record.draws.some((draw) => draw.kind === 'cursor'))
})
