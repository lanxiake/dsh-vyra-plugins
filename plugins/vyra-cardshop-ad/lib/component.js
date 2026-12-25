/**
 * vyra-cardshop-ad · React 展示组件
 *
 * 只依赖宿主已经提供的 `react`（与仓库里其它插件一致，不额外打包）。
 * 全部配色走主题变量，深浅色模式自动适配，不需要第二套样式表。
 *
 * 使用方式：
 *   const { AdBanner, AdPopup } = require('@vyra/cardshop-ad/component')
 *   ctx.slots.inject('shell.overlay', () => ctx.slots.register(
 *     { name: 'shell.overlay', id: 'x-ad' },
 *     () => h(AdBanner, { promo, tags: ['music'] }),
 *   ))
 *
 * 组件职责边界：
 *  - 只负责「显示 + 关闭 + 点击跳转」；
 *  - 频控、永久关闭、推荐由 SDK 的 promo 对象决定；
 *  - 关闭后自己隐藏，不发网络请求。
 */

/** 注入一次样式；重复调用是幂等的 */
let styleInstalled = false

export const AD_STYLES = `
.vyaad {
  --vyaad-bg: var(--vscode-editorWidget-background, var(--color-bg-elevated, #ffffff));
  --vyaad-fg: var(--vscode-foreground, var(--color-text-primary, #1f2937));
  --vyaad-muted: var(--vscode-descriptionForeground, var(--color-text-secondary, #6b7280));
  --vyaad-border: var(--vscode-editorWidget-border, var(--color-border-default, rgba(0,0,0,.1)));
  --vyaad-accent: var(--color-accent, #0e4a5a);
  --vyaad-accent-fg: #ffffff;
  --vyaad-radius: 10px;
  box-sizing: border-box;
  font-family: inherit;
  color: var(--vyaad-fg);
}
.vyaad *, .vyaad *::before, .vyaad *::after { box-sizing: border-box; }

.vyaad__label {
  display: inline-block;
  font-size: 10px;
  line-height: 1;
  padding: 3px 5px;
  border-radius: 4px;
  background: var(--vyaad-border);
  color: var(--vyaad-muted);
  letter-spacing: .04em;
  flex: none;
}

.vyaad__close {
  appearance: none;
  border: 0;
  background: transparent;
  color: var(--vyaad-muted);
  font-size: 16px;
  line-height: 1;
  padding: 4px 6px;
  cursor: pointer;
  border-radius: 6px;
  flex: none;
}
.vyaad__close:hover { background: var(--vyaad-border); color: var(--vyaad-fg); }

.vyaad__cta {
  appearance: none;
  border: 0;
  cursor: pointer;
  background: var(--vyaad-accent);
  color: var(--vyaad-accent-fg);
  font-size: 12px;
  padding: 6px 12px;
  border-radius: 8px;
  white-space: nowrap;
  flex: none;
}
.vyaad__cta:hover { filter: brightness(1.08); }

.vyaad-banner {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 8px 12px;
  background: var(--vyaad-bg);
  border-top: 1px solid var(--vyaad-border);
}
.vyaad-banner__body { min-width: 0; flex: 1 1 auto; }
.vyaad-banner__row { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.vyaad-banner__title {
  font-size: 13px;
  font-weight: 600;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.vyaad-banner__price { font-size: 14px; font-weight: 700; color: var(--vyaad-accent); flex: none; }
.vyaad-banner__text {
  font-size: 11px;
  color: var(--vyaad-muted);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}

.vyaad-popup-mask {
  position: fixed;
  inset: 0;
  background: rgba(0, 0, 0, .38);
  display: flex;
  align-items: center;
  justify-content: center;
  z-index: 2147483000;
  padding: 16px;
}
.vyaad-popup {
  position: relative;
  width: min(360px, 100%);
  background: var(--vyaad-bg);
  color: var(--vyaad-fg);
  border-radius: var(--vyaad-radius);
  border: 1px solid var(--vyaad-border);
  padding: 18px 18px 16px;
  box-shadow: 0 18px 48px rgba(0, 0, 0, .22);
}
.vyaad-popup__head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.vyaad-popup__title { font-size: 16px; font-weight: 600; margin: 0 0 6px; }
.vyaad-popup__text { font-size: 13px; color: var(--vyaad-muted); margin: 0 0 14px; line-height: 1.55; }
.vyaad-popup__facts { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 14px; }
.vyaad-popup__fact {
  font-size: 11px;
  padding: 4px 8px;
  border-radius: 999px;
  background: var(--vyaad-border);
  color: var(--vyaad-fg);
}
.vyaad-popup__actions { display: flex; align-items: center; gap: 10px; }
.vyaad-popup__skip {
  appearance: none; border: 0; background: transparent;
  color: var(--vyaad-muted); font-size: 12px; cursor: pointer; padding: 6px 0;
}
.vyaad-popup__close { position: absolute; top: 8px; right: 8px; }
`

/** 安装样式（浏览器环境幂等） */
export function installAdStyles(doc = typeof document !== 'undefined' ? document : null) {
  if (!doc || styleInstalled) return
  if (doc.getElementById('vyra-cardshop-ad-styles')) {
    styleInstalled = true
    return
  }
  const el = doc.createElement('style')
  el.id = 'vyra-cardshop-ad-styles'
  el.textContent = AD_STYLES
  doc.head.appendChild(el)
  styleInstalled = true
}

/** 打开广告落地页；不自动下单、不自动登录 */
export function openAdUrl(url) {
  if (!url) return
  try {
    if (typeof window !== 'undefined' && window.open) {
      window.open(url, '_blank', 'noopener,noreferrer')
    }
  } catch {
    /* 弹窗被拦截时静默失败，用户仍能看到可点链接 */
  }
}

/** 把广告的数字字段整理成小组件用的事实列表 */
export function adFacts(ad) {
  if (!ad) return []
  const facts = []
  if (ad.discount != null) facts.push(`${ad.discount} 折`)
  if (ad.saving != null && ad.saving > 0) facts.push(`省 ¥${ad.saving}`)
  if (ad.perDay != null) facts.push(`约 ¥${ad.perDay}/天`)
  return facts
}

/** 价格文案：¥13.44 / ¥8.5 */
export function adPriceText(ad) {
  if (!ad || ad.price == null || ad.price === '') return ''
  const n = Number(ad.price)
  if (!Number.isFinite(n)) return ''
  return `¥${n.toFixed(2).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')}`
}

/**
 * 用宿主提供的 React 造出两个组件。
 * 这样本模块不直接 import react，保持零依赖。
 */
export function createAdComponents(React) {
  const { createElement: h, useState, useCallback, useEffect } = React

  function useAdActions(promo, ad, onClose) {
    const [closed, setClosed] = useState(false)
    const close = useCallback(
      (kind = 'close') => {
        setClosed(true)
        if (kind === 'skip' && promo && typeof promo.setOff === 'function') {
          // 弹窗里的「不再显示」= 永久关闭
          try {
            promo.setOff(true)
          } catch {
            /* 存储不可用时忽略 */
          }
        }
        if (typeof onClose === 'function') onClose(kind, ad)
      },
      [promo, ad, onClose],
    )
    const open = useCallback(() => openAdUrl(ad?.url), [ad])
    return { closed, close, open }
  }

  /** 底部横幅 */
  function AdBanner({ ad, promo, onClose }) {
    installAdStyles()
    const { closed, close, open } = useAdActions(promo, ad, onClose)
    if (!ad || closed) return null
    const price = adPriceText(ad)
    const facts = adFacts(ad)
    const sub = facts.length ? facts.join(' · ') : ad.text || ''

    return h('div', { className: 'vyaad vyaad-banner', role: 'complementary', 'aria-label': '推广' }, [
      h('span', { className: 'vyaad__label', key: 'label' }, '广告'),
      h('div', { className: 'vyaad-banner__body', key: 'body' }, [
        h('div', { className: 'vyaad-banner__row', key: 'row' }, [
          h('div', { className: 'vyaad-banner__title', key: 't' }, ad.title),
          price ? h('span', { className: 'vyaad-banner__price', key: 'p' }, price) : null,
        ]),
        sub ? h('div', { className: 'vyaad-banner__text', key: 'x' }, sub) : null,
      ]),
      h('button', { className: 'vyaad__cta', key: 'cta', type: 'button', onClick: open }, ad.cta || '去看看'),
      h(
        'button',
        {
          className: 'vyaad__close',
          key: 'close',
          type: 'button',
          title: '关闭广告',
          'aria-label': '关闭广告',
          onClick: () => close('close'),
        },
        '×',
      ),
    ])
  }

  /** 居中弹窗 */
  function AdPopup({ ad, promo, onClose, open: controlledOpen = true }) {
    installAdStyles()
    const { closed, close, open } = useAdActions(promo, ad, onClose)
    const [mounted, setMounted] = useState(false)

    useEffect(() => {
      setMounted(true)
    }, [])

    if (!ad || closed || !controlledOpen || !mounted) return null

    const price = adPriceText(ad)
    const facts = (price ? [price] : []).concat(adFacts(ad))
    return h('div', { className: 'vyaad vyaad-popup-mask', role: 'dialog', 'aria-modal': 'true' }, [
      h('div', { className: 'vyaad vyaad-popup', key: 'card' }, [
        h('button', {
          className: 'vyaad__close vyaad-popup__close',
          key: 'x',
          type: 'button',
          title: '关闭',
          'aria-label': '关闭',
          onClick: () => close('close'),
        }, '×'),
        h('div', { className: 'vyaad-popup__head', key: 'head' }, [
          h('span', { className: 'vyaad__label', key: 'l' }, '广告'),
        ]),
        h('h3', { className: 'vyaad-popup__title', key: 't' }, ad.title),
        ad.text ? h('p', { className: 'vyaad-popup__text', key: 'x' }, ad.text) : null,
        facts.length
          ? h(
              'div',
              { className: 'vyaad-popup__facts', key: 'f' },
              facts.map((f, i) => h('span', { className: 'vyaad-popup__fact', key: String(i) }, f)),
            )
          : null,
        h('div', { className: 'vyaad-popup__actions', key: 'a' }, [
          h('button', { className: 'vyaad__cta', key: 'go', type: 'button', onClick: open }, ad.cta || '去看看'),
          h(
            'button',
            { className: 'vyaad-popup__skip', key: 'skip', type: 'button', onClick: () => close('skip') },
            '不再显示',
          ),
        ]),
      ]),
    ])
  }

  return { AdBanner, AdPopup }
}
