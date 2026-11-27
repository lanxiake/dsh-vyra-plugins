// 客户端入口：设置页（「PC微信」）+ 微信 Live 面板，一起注册。
//
// 由 `scripts/build-client.mjs` 打包成插件根目录的 `client.js`；**那是唯一的发布产物**，
// 别手改它。React 由 DSH 宿主的模块表提供（构建里标成 external）。
//
// 样式：两份 CSS 都在这一处注入成 `data-wechat-live` 的 `<style>`，`ctx.effect` 返回时移除。
// 插件样式进的是宿主同一个 document，所以每个类名都带 `wl-` 前缀。
import liveCss from './styles.css'
import { registerLive } from './index.js'
import { WechatPage, ChatIcon } from '../settings/index.js'

const STYLE_MARK = 'wechat-live'
const STYLE_ID = `${STYLE_MARK}: styles`

function installStyles() {
  const style = document.createElement('style')
  style.dataset.wechatLive = STYLE_MARK
  style.textContent = liveCss
  document.head.appendChild(style)
  return () => style.remove()
}

const plugin = {
  inject: ['slots'],
  apply(ctx) {
    const disposers = []
    const track = (fn) => {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
    }

    // 宿主没给 `effect` 时（老版本）也照常挂样式：宁可留一份，也别让面板没样式。
    if (typeof ctx.effect === 'function') ctx.effect(installStyles, STYLE_ID)
    else track(installStyles)

    // ---- 「PC微信」设置页（两个座位，原有行为不变） ----
    track(() => ctx.slots.inject('settings.section', () => ctx.slots.register(
      { name: 'settings.section', id: 'wechat-local', order: 41, label: 'PC微信' },
      WechatPage,
    )))
    track(() => ctx.slots.inject('settings.section.icon', () => ctx.slots.register(
      { name: 'settings.section.icon', id: 'wechat-local' },
      ChatIcon,
    )))

    // ---- 微信 Live 的三个座位 ----
    registerLive(ctx, track)

    return () => {
      for (const dispose of disposers) dispose()
    }
  },
}

export default plugin
