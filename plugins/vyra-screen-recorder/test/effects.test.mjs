// 画面效果纯函数测试：缩放聚类 / 强度曲线 / 视野钳制 / 弹簧 / 涟漪 / 光标插值。
//
// 这些函数只依赖传入的时间，不碰 DOM，所以直接在 vm 沙箱里取出 __test 调用；
// 断言的是"给定输入必须得到什么"，不是"源码里有没有这句话"。
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'

const here = path.dirname(fileURLToPath(import.meta.url))
const code = readFileSync(path.join(here, '..', 'client.js'), 'utf8')

function load() {
  let factory = null
  const fake = () => ({
    id: '', style: {}, textContent: '', className: '',
    setAttribute() {}, appendChild() {}, addEventListener() {}, removeEventListener() {},
  })
  const sandbox = {
    console,
    TextEncoder,
    TextDecoder,
    setTimeout,
    clearTimeout,
    setInterval: () => 0,
    clearInterval() {},
    fetch: async () => ({ ok: true, text: async () => '{"ok":true}', headers: { get: () => '0' } }),
    navigator: { language: 'zh-CN' },
    localStorage: { getItem: () => null, setItem() {} },
    Image: class { set src(_value) {} },
    Blob: class { constructor() { this.size = 0 } },
    URL: { createObjectURL: () => 'blob:x', revokeObjectURL() {} },
    requestAnimationFrame: (fn) => setTimeout(fn, 0),
    window: {
      __ModuleLoader__: { load: (value) => { factory = value.factory } },
      addEventListener() {}, removeEventListener() {}, innerWidth: 1280, innerHeight: 800, devicePixelRatio: 1,
    },
    document: {
      getElementById: () => null,
      createElement: fake,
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
  return module.__test
}

const T = load()

// vm 沙箱里的对象/数组来自另一个 realm，deepStrictEqual 会因原型不同而失败。
// 统一 JSON 往返成当前 realm 的普通对象再比较。
function plain(value) { return value === null ? null : JSON.parse(JSON.stringify(value)) }

// 一条典型的点击轨迹：两次点击隔着 3 秒，中间有移动。
const TRACK = [
  { t: 0, cx: 0.20, cy: 0.20, k: 'move' },
  { t: 500, cx: 0.22, cy: 0.21, k: 'move' },
  { t: 1000, cx: 0.30, cy: 0.30, k: 'down', b: 'left' },
  { t: 1080, cx: 0.30, cy: 0.30, k: 'up', b: 'left' },
  { t: 4000, cx: 0.70, cy: 0.70, k: 'down', b: 'left' },
  { t: 4080, cx: 0.70, cy: 0.70, k: 'up', b: 'left' },
]

test('三次贝塞尔在端点与中点的取值', () => {
  assert.equal(T.cubicBezier(0.16, 1, 0.3, 1, 0), 0)
  assert.equal(T.cubicBezier(0.16, 1, 0.3, 1, 1), 1)
  const mid = T.cubicBezier(0.16, 1, 0.3, 1, 0.5)
  assert.ok(mid > 0.5 && mid < 1, '缓出曲线中点应当已经走了过半，实际 ' + mid)
})

test('时间轴换算：按 t0Wall 与 firstWallMs 的差对齐', () => {
  const mouse = { available: true, t0Wall: 1000, samples: [{ t: 1500, cx: 0.1, cy: 0.2, k: 'move' }] }
  const shifted = T.shiftCursorTrack(mouse, 1200)
  assert.equal(shifted.length, 1)
  // 样本 1500 的墙钟时刻是 1000+1500=2500；首帧在 1200，故视频时间 1300。
  assert.equal(shifted[0].t, 1300)
})

test('无遥测时 shiftCursorTrack 返回 null，导出要能降级', () => {
  assert.equal(T.shiftCursorTrack(null, 0), null)
  assert.equal(T.shiftCursorTrack({ available: false }, 0), null)
  assert.equal(T.shiftCursorTrack({ available: true, samples: [] }, 0), null)
})

test('光标插值：端点钳制、中点线性', () => {
  assert.deepEqual(plain(T.cursorAtAt(TRACK, -500)), { cx: 0.20, cy: 0.20 })
  assert.deepEqual(plain(T.cursorAtAt(TRACK, 99999)), { cx: 0.70, cy: 0.70 })
  const mid = T.cursorAtAt(TRACK, 750)
  assert.ok(Math.abs(mid.cx - 0.26) < 1e-9 && Math.abs(mid.cy - 0.255) < 1e-9, JSON.stringify(mid))
})

test('clickActions 把 down..up 配成一个动作，并取包围盒中心', () => {
  const actions = T.clickActions(TRACK)
  assert.equal(actions.length, 2)
  assert.equal(actions[0].startMs, 1000)
  assert.equal(actions[0].endMs, 1080)
  assert.equal(actions[0].dragged, false)
  assert.ok(Math.abs(actions[0].cx - 0.30) < 1e-9)
  assert.equal(actions[1].startMs, 4000)
})

test('按住超过 400ms 且位移明显 → 判拖拽，不产生缩放', () => {
  const drag = [
    { t: 0, cx: 0.10, cy: 0.10, k: 'down', b: 'left' },
    { t: 500, cx: 0.40, cy: 0.40, k: 'move' },
    { t: 900, cx: 0.40, cy: 0.40, k: 'up', b: 'left' },
  ]
  const actions = T.clickActions(drag)
  assert.equal(actions.length, 1)
  assert.equal(actions[0].dragged, true)
  assert.equal(T.planZoomShots(actions, 5000).length, 0)
})

test('planZoomShots：稀疏两次点击得到两个镜头，每个至少 1 秒', () => {
  const shots = T.planZoomShots(T.clickActions(TRACK), 8000)
  assert.equal(shots.length, 2)
  for (const shot of shots) {
    assert.ok(shot.endMs - shot.startMs >= 1000, '镜头时长 ' + (shot.endMs - shot.startMs))
    assert.equal(shot.depth, 0)
    assert.equal(shot.scale, T.ZOOM_DEPTH_SCALES[0])
  }
  assert.equal(shots[0].startMs, 500)
  assert.equal(shots[1].startMs, 3500)
})

test('planZoomShots：相邻连点合并成一个镜头', () => {
  const burst = [
    { t: 1000, cx: 0.2, cy: 0.2, k: 'down', b: 'left' },
    { t: 1050, cx: 0.2, cy: 0.2, k: 'up', b: 'left' },
    { t: 1400, cx: 0.25, cy: 0.22, k: 'down', b: 'left' },
    { t: 1450, cx: 0.25, cy: 0.22, k: 'up', b: 'left' },
    { t: 1800, cx: 0.30, cy: 0.25, k: 'down', b: 'left' },
    { t: 1850, cx: 0.30, cy: 0.25, k: 'up', b: 'left' },
  ]
  const shots = T.planZoomShots(T.clickActions(burst), 8000)
  assert.equal(shots.length, 1)
  assert.equal(shots[0].clicks, 3)
})

test('planZoomShots：动作范围大时自动降档到更浅的倍数', () => {
  const far = [
    { t: 1000, cx: 0.1, cy: 0.1, k: 'down', b: 'left' },
    { t: 1050, cx: 0.1, cy: 0.1, k: 'up', b: 'left' },
    { t: 1300, cx: 0.9, cy: 0.9, k: 'down', b: 'left' },
    { t: 1350, cx: 0.9, cy: 0.9, k: 'up', b: 'left' },
  ]
  const shots = T.planZoomShots(T.clickActions(far), 8000)
  assert.equal(shots.length, 1)
  assert.ok(shots[0].depth > 0, '远距离两点应当降到比 1.25 更浅（下标更大）')
})

test('zoomStrengthAt：进入前 0、保持段 1、结束后回落', () => {
  const shot = { startMs: 3000, endMs: 6000, scale: 1.5, focus: { cx: 0.3, cy: 0.3 } }
  // 进入窗口从 start+500-1522.6 开始，之后 1522.6ms 内爬升。
  assert.equal(T.zoomStrengthAt(shot, 0), 0)
  const ramping = T.zoomStrengthAt(shot, 2500)
  assert.ok(ramping > 0 && ramping < 1, '进入过程应当是中间值，实际 ' + ramping)
  // 进入段在 zoomInEnd = start+500 处才到 1，此前是 0.99 量级的收尾。
  assert.ok(T.zoomStrengthAt(shot, 3000) > 0.98)
  assert.equal(T.zoomStrengthAt(shot, 3500), 1)
  assert.equal(T.zoomStrengthAt(shot, 6000), 1)
  const late = T.zoomStrengthAt(shot, 6500)
  assert.ok(late > 0 && late < 1, '退出过程应当是中间值，实际 ' + late)
  assert.equal(T.zoomStrengthAt(shot, 9000), 0)
})

test('focusBounds：倍数越大，可移动范围越大（视野越小，能挪的位置越多）', () => {
  const shallow = T.focusBounds(1.25, 1, 1)
  const deep = T.focusBounds(2.2, 1, 1)
  assert.ok(deep.minX < shallow.minX)
  assert.ok(deep.maxX > shallow.maxX)
  // 1.25 倍时焦点下界 = 1/(2*1.25) = 0.4
  assert.ok(Math.abs(shallow.minX - 0.4) < 1e-9)
  assert.ok(Math.abs(deep.minX - 1 / (2 * 2.2)) < 1e-9)
})

test('softenFocus 把越界焦点拉回边界内', () => {
  const focus = T.softenFocus({ cx: -2, cy: 3 }, 2, 1, 1)
  const bounds = T.focusBounds(2, 1, 1)
  assert.ok(focus.cx >= bounds.minX - 1e-9 && focus.cx <= bounds.maxX + 1e-9)
  assert.ok(focus.cy >= bounds.minY - 1e-9 && focus.cy <= bounds.maxY + 1e-9)
})

test('cameraTargetAt：无镜头时是 1 倍居中', () => {
  assert.deepEqual(plain(T.cameraTargetAt([], 1000, 1, 1)), { scale: 1, focus: { cx: 0.5, cy: 0.5 } })
})

test('cameraTargetAt：镜头保持段达到目标倍数', () => {
  const shots = [{ startMs: 1000, endMs: 4000, scale: 1.5, focus: { cx: 0.5, cy: 0.5 } }]
  const target = T.cameraTargetAt(shots, 2500, 1, 1)
  assert.ok(Math.abs(target.scale - 1.5) < 1e-6, '实际 ' + target.scale)
  assert.ok(Math.abs(target.focus.cx - 0.5) < 1e-6)
})

test('cameraTransform：焦点在中心时按中心缩放（平移量抵消放大偏移）', () => {
  const view = T.cameraTransform({ cx: 0.5, cy: 0.5 }, 2, 1920, 1080)
  assert.equal(view.scale, 2)
  // 以中心为焦点放大时，内容左上角外移 (1 - s) * w / 2。
  assert.ok(Math.abs(view.x + 960) < 1e-9)
  assert.ok(Math.abs(view.y + 540) < 1e-9)
  assert.equal(T.cameraTransform({ cx: 0.5, cy: 0.5 }, 1, 1920, 1080).x, 0)
})

test('cameraTransform：放大后焦点仍落在屏幕中心', () => {
  const view = T.cameraTransform({ cx: 0.3, cy: 0.7 }, 1.8, 1920, 1080)
  // 画面点 (0.3*1920, 0.7*1080) 变换后应当等于画布中心。
  const px = 0.3 * 1920 * view.scale + view.x
  const py = 0.7 * 1080 * view.scale + view.y
  assert.ok(Math.abs(px - 960) < 1e-6 && Math.abs(py - 540) < 1e-6, px + ',' + py)
})

test('弹簧：逼近目标且不过冲（临界阻尼）', () => {
  const axis = T.createSpringAxis(1)
  let value = 1
  for (let i = 0; i < 120; i += 1) value = T.stepSpringAxis(axis, 2, 1000 / 30)
  assert.ok(Math.abs(value - 2) < 0.01, '两秒内应当收敛到 2，实际 ' + value)
  // 过冲检查：过程中不许明显超过目标。
  const axis2 = T.createSpringAxis(1)
  let max = 1
  for (let i = 0; i < 120; i += 1) max = Math.max(max, T.stepSpringAxis(axis2, 2, 1000 / 30))
  assert.ok(max <= 2.05, '临界阻尼不应过冲，峰值 ' + max)
})

test('snapCamera 直接把相机放到目标，避免开头飞过去', () => {
  const camera = { scale: T.createSpringAxis(1), x: T.createSpringAxis(0.5), y: T.createSpringAxis(0.5) }
  const snapped = T.snapCamera(camera, { scale: 1.5, focus: { cx: 0.3, cy: 0.4 } })
  assert.equal(snapped.scale, 1.5)
  assert.equal(camera.scale.velocity, 0)
  assert.equal(camera.x.value, 0.3)
})

test('涟漪：生命期 0.5s，半径单调扩散，透明度单调下降', () => {
  assert.equal(T.rippleLayersAt(-1, 54, 'single').length, 0)
  assert.equal(T.rippleLayersAt(600, 54, 'single').length, 0)
  assert.equal(T.rippleLayersAt(100, 54, 'none').length, 0)
  const early = T.rippleLayersAt(50, 54, 'single')[0]
  const late = T.rippleLayersAt(400, 54, 'single')[0]
  assert.ok(late.radius > early.radius)
  assert.ok(late.opacity < early.opacity)
})

test('涟漪 double 样式在 18% 之后出现第二环', () => {
  assert.equal(T.rippleLayersAt(10, 54, 'double').length, 1)
  assert.equal(T.rippleLayersAt(200, 54, 'double').length, 2)
})

test('点击回弹：先压缩再回弹，260ms 后归 1', () => {
  const pressed = T.clickBounce(50, 3)
  assert.ok(pressed < 1, '按下阶段应当缩小，实际 ' + pressed)
  const rebound = T.clickBounce(200, 3)
  assert.ok(rebound > 1, '回弹阶段应当放大，实际 ' + rebound)
  assert.equal(T.clickBounce(261, 3), 1)
  assert.equal(T.clickBounce(100, 0), 1)
})

test('空输入不炸：所有效果函数都能吃空数组', () => {
  assert.equal(T.clickActions([]).length, 0)
  assert.equal(T.planZoomShots([], 0).length, 0)
  assert.equal(T.cursorAtAt([], 0), null)
})
