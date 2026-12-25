// __VYRA_CARDSHOP_AD_UI_START__
// 自动生成：scripts/build-promo-inline.mjs 的内联 UI 片段。
// 依赖宿主注入的 React.createElement（h）与 globalThis.__vyraCardshopAd__。
;(() => {
  'use strict'

  const STYLE_ID = 'vyra-cardshop-ad-ui-styles'

  /** 样式：全部走 CSS 变量，深浅色自动适配 */
  const CSS = `
.vyaad {
  --vyaad-bg: var(--vscode-editorWidget-background, var(--color-bg-elevated, #ffffff));
  --vyaad-fg: var(--vscode-foreground, var(--color-text-primary, #1f2937));
  --vyaad-muted: var(--vscode-descriptionForeground, var(--color-text-secondary, #6b7280));
  --vyaad-border: var(--vscode-editorWidget-border, var(--color-border-default, rgba(0,0,0,.1)));
  --vyaad-accent: var(--color-accent, #0e4a5a);
  --vyaad-accent-fg: #ffffff;
  box-sizing: border-box;
  font-family: inherit;
  color: var(--vyaad-fg);
}
.vyaad *, .vyaad *::before, .vyaad *::after { box-sizing: border-box; }
.vyaad__label {
  display: inline-block; font-size: 10px; line-height: 1; padding: 3px 5px;
  border-radius: 4px; background: var(--vyaad-border); color: var(--vyaad-muted);
  letter-spacing: .04em; flex: none;
}
.vyaad__close {
  appearance: none; border: 0; background: transparent; color: var(--vyaad-muted);
  font-size: 16px; line-height: 1; padding: 4px 6px; cursor: pointer; border-radius: 6px; flex: none;
}
.vyaad__close:hover { background: var(--vyaad-border); color: var(--vyaad-fg); }
.vyaad__cta {
  appearance: none; border: 0; cursor: pointer; background: var(--vyaad-accent);
  color: var(--vyaad-accent-fg); font-size: 12px; padding: 6px 12px; border-radius: 8px; white-space: nowrap; flex: none;
  text-decoration: none; display: inline-block; line-height: 1.2;
}
.vyaad__cta:hover { filter: brightness(1.08); }
/* 市场推荐（市场列表筛选栏上方）：单行小胶囊，不铺满整行、不抢主按钮的视觉重量 */
.vyaad-banner {
  display: flex; align-items: center; gap: 8px; padding: 5px 8px 5px 12px;
  width: fit-content; max-width: 100%;
  background: var(--vyaad-bg); border: 1px solid var(--vyaad-border);
  border-radius: 999px; box-shadow: 0 2px 10px rgba(0,0,0,.07);
  font-size: 12px; line-height: 1.4;
}
.vyaad-banner .vyaad__label {
  background: transparent; border: 0; padding: 0 2px 0 0; font-size: 11px;
  color: var(--vyaad-muted); letter-spacing: 0;
}
.vyaad-banner__body { min-width: 0; flex: 0 1 auto; display: flex; align-items: baseline; gap: 8px; overflow: hidden; }
.vyaad-banner__row { display: flex; align-items: baseline; gap: 8px; min-width: 0; }
.vyaad-banner__title { font-size: 12px; font-weight: 500; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
a.vyaad-banner__title { color: inherit; text-decoration: none; }
a.vyaad-banner__title:hover { text-decoration: underline; }
.vyaad-banner__price { font-size: 12px; font-weight: 600; color: var(--vyaad-accent); flex: none; }
.vyaad-banner__text { font-size: 11px; color: var(--vyaad-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; flex: 0 1 auto; }
.vyaad-banner .vyaad__cta {
  background: transparent; color: var(--vyaad-accent); font-size: 12px; font-weight: 500;
  padding: 2px 2px; border-radius: 6px; text-decoration: none;
}
.vyaad-banner .vyaad__cta:hover { text-decoration: underline; filter: none; }
.vyaad-banner .vyaad__close { font-size: 11px; padding: 2px 8px; border-radius: 999px; }
@media (max-width: 760px) { .vyaad-banner__text { display: none; } }
.vyaad-popup-mask {
  position: fixed; inset: 0; background: rgba(0,0,0,.38); display: flex;
  align-items: center; justify-content: center; z-index: 2147483000; padding: 16px;
}
.vyaad-popup {
  position: relative; width: min(360px, 100%); background: var(--vyaad-bg); color: var(--vyaad-fg);
  border-radius: 10px; border: 1px solid var(--vyaad-border); padding: 18px 18px 16px;
  box-shadow: 0 18px 48px rgba(0,0,0,.22);
}
.vyaad-popup__head { display: flex; align-items: center; gap: 8px; margin-bottom: 10px; }
.vyaad-popup__title { font-size: 16px; font-weight: 600; margin: 0 0 6px; }
.vyaad-popup__text { font-size: 13px; color: var(--vyaad-muted); margin: 0 0 14px; line-height: 1.5; }
.vyaad-popup__facts { display: flex; flex-wrap: wrap; gap: 6px; margin: 0 0 14px; }
.vyaad-popup__fact { font-size: 11px; padding: 4px 8px; border-radius: 999px; background: var(--vyaad-border); color: var(--vyaad-fg); }
.vyaad-popup__actions { display: flex; align-items: center; gap: 10px; }
.vyaad-popup__skip { appearance: none; border: 0; background: transparent; color: var(--vyaad-muted); font-size: 12px; cursor: pointer; padding: 6px 0; }
.vyaad-popup__close { position: absolute; top: 8px; right: 8px; }
`

  /** 幂等注入样式；无 document 时静默跳过 */
  function installStyles() {
    if (typeof document === 'undefined') return
    if (document.getElementById(STYLE_ID)) return
    const el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = CSS
    document.head.appendChild(el)
  }

  /** 用户点击广告 CTA：新窗口打开，不自动下单 */
  function openAd(url) {
    if (!url) return
    try {
      if (typeof window !== 'undefined' && window.open) {
        window.open(url, '_blank', 'noopener,noreferrer')
      }
    } catch { /* 弹窗被拦截时静默 */ }
  }

  /** 事实徽章：折扣 / 省钱 / 日均 */
  function factsOf(ad) {
    const out = []
    if (ad.discount != null) out.push(ad.discount + ' 折')
    if (ad.saving != null && ad.saving > 0) out.push('省 ¥' + ad.saving)
    if (ad.perDay != null) out.push('约 ¥' + ad.perDay + '/天')
    return out
  }

  /** 价格文案：¥13.44 / ¥8.5 */
  function priceText(ad) {
    if (!ad || ad.price == null || ad.price === '') return ''
    const n = Number(ad.price)
    if (!isFinite(n)) return ''
    return '¥' + String(n.toFixed(2)).replace(/\.00$/, '').replace(/(\.\d)0$/, '$1')
  }

  /** 用宿主的 h 造两个组件 */
  function makeAdComponents(React) {
    // 关键：h 必须在组件闭包里，不能依赖外层作用域
    const h = (React && React.createElement) || React
    const { useState, useCallback } = React || {}
    if (typeof h !== 'function') {
      throw new Error('[vyra-cardshop-ad] 需要 React.createElement 造组件')
    }

    function useActions(ad, promo, onClose) {
      const [closed, setClosed] = useState(false)
      const close = useCallback((kind) => {
        setClosed(true)
        if (kind === 'skip' && promo && typeof promo.setOff === 'function') {
          try { promo.setOff(true) } catch { /* ignore */ }
        }
        if (typeof onClose === 'function') onClose(kind, ad)
      }, [promo, ad, onClose])
      const go = useCallback(() => openAd(ad && ad.url), [ad])
      return { closed, close, go }
    }

    /** 推荐位：单行小胶囊，纯文字 + 链接（标题与「去看看」都是真 <a href>），不带图片，可点「隐藏」 */
    function AdBanner(props) {
      installStyles()
      const { ad, promo, onClose } = props
      const { closed, close, go } = useActions(ad, promo, onClose)
      if (!ad || closed) return null
      const price = priceText(ad)
      const facts = factsOf(ad)
      const sub = facts.length ? facts.join(' · ') : ad.text || ''
      const goLink = (e) => { if (e && typeof e.preventDefault === 'function') e.preventDefault(); go() }
      const linkProps = (extra) => Object.assign({
        href: ad.url,
        target: '_blank',
        rel: 'noopener noreferrer',
        onClick: goLink,
      }, extra)
      return h('div', { className: 'vyaad vyaad-banner', role: 'complementary', 'aria-label': '推荐' },
        h('span', { className: 'vyaad__label', key: 'l' }, '推荐'),
        h('div', { className: 'vyaad-banner__body', key: 'b' },
          ad.url
            ? h('a', linkProps({ className: 'vyaad-banner__title', key: 't', title: '打开商品页' }), ad.title)
            : h('span', { className: 'vyaad-banner__title', key: 't' }, ad.title),
          price ? h('span', { className: 'vyaad-banner__price', key: 'p' }, price) : null,
          sub ? h('span', { className: 'vyaad-banner__text', key: 'x' }, sub) : null,
        ),
        ad.url
          ? h('a', linkProps({ className: 'vyaad__cta', key: 'c' }), ad.cta || '去看看')
          : h('button', { className: 'vyaad__cta', key: 'c', type: 'button', onClick: go }, ad.cta || '去看看'),
        h('button', {
          className: 'vyaad__close', key: 'x', type: 'button', title: '隐藏推荐', 'aria-label': '隐藏推荐',
          onClick: () => close('close'),
        }, '隐藏'),
      )
    }

    /** 居中弹窗 */
    function AdPopup(props) {
      installStyles()
      const { ad, promo, onClose } = props
      const { closed, close, go } = useActions(ad, promo, onClose)
      if (!ad || closed) return null
      const p = priceText(ad)
      const facts = (p ? [p] : []).concat(factsOf(ad))
      const goLink = (e) => { if (e && typeof e.preventDefault === 'function') e.preventDefault(); go() }
      return h('div', { className: 'vyaad vyaad-popup-mask', role: 'dialog', 'aria-modal': 'true' },
        h('div', { className: 'vyaad vyaad-popup', key: 'card' },
          h('button', {
            className: 'vyaad__close vyaad-popup__close', key: 'x', type: 'button', title: '关闭', 'aria-label': '关闭',
            onClick: () => close('close'),
          }, '×'),
          h('div', { className: 'vyaad-popup__head', key: 'h' }, h('span', { className: 'vyaad__label', key: 'l' }, '推荐')),
          h('h3', { className: 'vyaad-popup__title', key: 't' }, ad.title),
          ad.text ? h('p', { className: 'vyaad-popup__text', key: 'x' }, ad.text) : null,
          facts.length ? h('div', { className: 'vyaad-popup__facts', key: 'f' },
            facts.map((f, i) => h('span', { className: 'vyaad-popup__fact', key: String(i) }, f)),
          ) : null,
          h('div', { className: 'vyaad-popup__actions', key: 'a' },
            ad.url
              ? h('a', {
                  className: 'vyaad__cta', key: 'go', href: ad.url, target: '_blank', rel: 'noopener noreferrer', onClick: goLink,
                }, ad.cta || '去看看')
              : h('button', { className: 'vyaad__cta', key: 'go', type: 'button', onClick: go }, ad.cta || '去看看'),
            h('button', { className: 'vyaad-popup__skip', key: 's', type: 'button', onClick: () => close('skip') }, '不再显示'),
          ),
        ),
      )
    }

    return { AdBanner, AdPopup }
  }

  globalThis.__vyraCardshopAdUi__ = { makeAdComponents, installStyles, openAd }
})();
// __VYRA_CARDSHOP_AD_UI_END__

