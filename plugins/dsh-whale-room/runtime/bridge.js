/**
 * DSH 原生功能桥的运行时客户端。
 *
 * 桥由 Bundle client（src/client/index.js）挂到 `window.__DSH_WHALE_ROOM_BRIDGE__`，
 * 这里只负责等它就绪、把动作调用包装成「永不抛错、返回 { ok, ... }」的结果，
 * 这样宿主层 UI 不必关心 DSH 内部服务是否可用。
 */

export const BRIDGE_READY_EVENT = 'whale-room:bridge-ready'
export const BRIDGE_GLOBAL = '__DSH_WHALE_ROOM_BRIDGE__'

/** 等桥就绪；超时返回 null（不阻塞页面，动作退化为 no-op）。 */
export function waitForBridge(timeoutMs = 8000) {
  const existing = globalThis[BRIDGE_GLOBAL]
  if (existing && existing.version >= 1) return Promise.resolve(existing)

  return new Promise((resolve) => {
    let timer = 0
    let poll = 0
    const done = (bridge) => {
      clearTimeout(timer)
      clearInterval(poll)
      window.removeEventListener(BRIDGE_READY_EVENT, onReady)
      resolve(bridge)
    }
    const onReady = () => {
      const bridge = globalThis[BRIDGE_GLOBAL]
      if (bridge && bridge.version >= 1) done(bridge)
    }
    window.addEventListener(BRIDGE_READY_EVENT, onReady)
    poll = setInterval(onReady, 150)
    timer = setTimeout(() => done(null), timeoutMs)
  })
}

export function createBridge() {
  let bridge = null
  let pending = null

  const ready = () => {
    if (bridge) return Promise.resolve(bridge)
    if (!pending) {
      pending = waitForBridge().then((found) => {
        // 不缓存 null：冷启动时 Bundle client 可能晚于运行时 8s 才挂好桥，
        // 后续调用需要重新等待，否则整个会话都会 bridge-missing（侧栏/任务面板/设置全部失效）。
        pending = null
        if (found) bridge = found
        return found
      })
    }
    return pending
  }

  return {
    ready,
    get connected() {
      return bridge !== null
    },
    /** 调用原生动作：永远返回对象，失败带 reason，调用方按需提示。 */
    async call(name, ...args) {
      const found = bridge ?? (await ready())
      const fn = found?.actions?.[name]
      if (typeof fn !== 'function') return { ok: false, reason: 'bridge-missing' }
      try {
        const result = await fn(...args)
        if (result && typeof result === 'object') return result
        return { ok: result !== false }
      } catch (error) {
        console.warn(`[dsh-whale-room] bridge action "${name}" failed:`, error)
        return { ok: false, reason: String(error?.message ?? error) }
      }
    },
  }
}