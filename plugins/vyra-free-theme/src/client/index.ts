/**
 * Browser half entry — registers with DSH's module loader.
 *
 * Contract (learned the hard way, see NOTICE.md “borrowed patterns”):
 *   · lib/client.js is executed as a classic script → must be a single IIFE,
 *     no import/export at top level (esbuild `format: 'iife'` guarantees it)
 *   · the factory must return an object with an `apply` method (or a function)
 *   · `exports.inject = ['slots']`; optional services (theme, layout) are
 *     attached via ctx.inject([...]) so an older host degrades instead of hanging
 */
import { PLUGIN_ID } from '../meta.js'
import { L } from './lang.js'
import { UI_CSS } from './style.js'
import { WALLPAPER_CSS, mountWallpaper } from './wallpaper.js'
import { adoptHostThemePreference, hydrateLocalSnapshot, init, refreshWallpaper, setHostThemeService, snap, teardown, watchColorMode } from './store.js'
import { createSettingsComponent } from './ui-settings.js'
import { createSwitcherComponent } from './ui-switcher.js'
import { mountCareToast } from './ui-care.js'
import { mountBootAnimation, BOOT_ANIMATION_CSS } from './boot-animation.js'

interface SlotApi {
  inject(name: string, fn: () => unknown): unknown
  register(meta: Record<string, unknown>, component: unknown): unknown
}

interface ClientContext {
  effect?(fn: () => void | (() => void), label?: string): unknown
  on?(event: string, fn: (...args: unknown[]) => void): unknown
  inject?(names: string[], fn: (scope: Record<string, any>) => void): unknown
  slots?: SlotApi
}

interface ModuleLoader {
  load(spec: { id: string; factory: (require: (name: string) => any) => unknown }): void
}

const g = globalThis as unknown as { __ModuleLoader__?: ModuleLoader; window?: unknown }
const loader = g.__ModuleLoader__

if (loader && typeof loader.load === 'function') {
  loader.load({
    id: PLUGIN_ID,
    factory: require => {
      const React = require('react')
      const Settings = createSettingsComponent(React)
      const Switcher = createSwitcherComponent(React)
      const exports: Record<string, unknown> = {}
      Object.defineProperty(exports, Symbol.toStringTag, { value: 'Module' })
      exports.inject = ['slots']
      exports.apply = (ctx: ClientContext) => {
        if (typeof document === 'undefined') return

        // 开机动画必须最先挂：先读本地状态，立刻盖上全屏层，再做壁纸 / 主题。
        hydrateLocalSnapshot()
        const bootStyle = document.createElement('style')
        bootStyle.id = 'vyra-theme-boot-css'
        bootStyle.textContent = BOOT_ANIMATION_CSS
        document.head.appendChild(bootStyle)
        const unmountBootAnimation = mountBootAnimation()

        const uiStyle = document.createElement('style')
        uiStyle.id = 'vyra-theme-ui-css'
        uiStyle.textContent = `${UI_CSS}\n${WALLPAPER_CSS}`
        document.head.appendChild(uiStyle)

        const unmountWallpaper = mountWallpaper()
        const unmountCareToast = mountCareToast()

        const start = () => {
          void init()
          const unwatchMode = watchColorMode()
          return () => {
            unwatchMode()
            unmountBootAnimation()
            unmountCareToast()
            unmountWallpaper()
            teardown()
            uiStyle.remove()
            bootStyle.remove()
          }
        }
        if (typeof ctx.effect === 'function') ctx.effect(start, `${PLUGIN_ID}: engine`)
        else start()

        // Official token layer: surfaces follow the active pack (and stay translucent with a wallpaper).
        ctx.inject?.(['theme'], scope => {
          const service = scope?.theme
          if (!service || typeof service.overrideTokens !== 'function') return
          const attach = () => setHostThemeService(service)
          if (typeof scope.effect === 'function') scope.effect(attach, `${PLUGIN_ID}: host tokens`)
          else attach()
        })

        // DSH broadcasts theme/change on preference changes and OS light/dark flips.
        // Refresh the wallpaper layer, and mirror preference edits made in DSH's own
        // 通用设置 › 外观 row into our state (so the settings segmented control and the
        // header switcher stay in sync). Do NOT call overrideTokens()/setTheme() from
        // here — `overrideTokens()` itself emits `theme/change` and would recurse.
        if (typeof ctx.on === 'function') {
          const onThemeChange = (snapshot?: unknown) => {
            if (!snap.ready) return
            refreshWallpaper()
            const pref = (snapshot as { preference?: unknown } | null | undefined)?.preference
            adoptHostThemePreference(pref)
          }
          if (typeof ctx.effect === 'function') ctx.effect(() => ctx.on?.('theme/change', onThemeChange), `${PLUGIN_ID}: theme change`)
          else ctx.on('theme/change', onThemeChange)
        }

        // Settings › 主题与壁纸 (one section at the end of the settings list).
        ctx.slots?.inject('settings.section', () =>
          ctx.slots!.register(
            { name: 'settings.section', id: `${PLUGIN_ID}.theme`, order: 55, label: () => L('主题与壁纸', 'Theme & Wallpaper') },
            Settings,
          ),
        )
        // Header utilities: the quick switcher next to the conversation header buttons.
        ctx.slots?.inject('conversation.session.header.utilities', () =>
          ctx.slots!.register(
            { name: 'conversation.session.header.utilities', id: `${PLUGIN_ID}.switcher`, order: 100, label: 'Vyra' },
            Switcher,
          ),
        )
      }
      return exports
    },
  })
}