/*
 * dsh-whale-room — 注入引导脚本（经典脚本，内联在 DSH 页面 body 开头）。
 *
 * Host 会先写入 `globalThis.__DSH_WHALE_ROOM_BOOT__`，这里只做一件事：
 * 以 `<script type="module">` 加载宿主层运行时入口（runtime/entries/main.js）。
 * 引导本身不做 DOM 改动、不阻塞解析；模块入口负责背景 iframe、透明化与浮窗。
 */
(function () {
  'use strict'

  const boot = globalThis.__DSH_WHALE_ROOM_BOOT__
  if (!boot || boot.enabled === false) return
  if (globalThis.__WHALE_ROOM_BOOTED__) return
  globalThis.__WHALE_ROOM_BOOTED__ = true

  function start() {
    if (document.querySelector('script[data-whale-room-runtime]')) return
    const script = document.createElement('script')
    script.type = 'module'
    script.src = `${boot.runtimeUrl}/entries/main.js`
    script.dataset.whaleRoomRuntime = '1'
    script.addEventListener('error', () => {
      try {
        console.warn('[dsh-whale-room] runtime module failed to load')
      } catch {
        /* 日志失败不影响应用 */
      }
    })
    ;(document.body || document.head || document.documentElement).appendChild(script)
  }

  if (document.body) start()
  else document.addEventListener('DOMContentLoaded', start, { once: true })
})()