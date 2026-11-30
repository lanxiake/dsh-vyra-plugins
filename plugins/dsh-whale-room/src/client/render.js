/**
 * 面板内容的 DOM 构造器。
 *
 * 抽成独立模块的原因：能力（capabilities）需要它来画内容，但能力不应该
 * 依赖 overlay —— 否则会形成「overlay 需要 layout（含能力），能力需要
 * overlay 的 render」的循环。
 *
 * 只有四个函数，没有状态，谁都可以用。
 */

export function createRender() {
  return {
    /**
     * 一张可点的卡片。
     *
     * 有 onClick 用 <button>（键盘可达），没有用 <div>（不可点）。
     * 这是无障碍的底线：**能点就必须能用 Tab 到**。
     */
    card({ title, sub, onClick, isStatic = false }) {
      const el = document.createElement(isStatic || !onClick ? 'div' : 'button')
      if (el.tagName === 'BUTTON') el.type = 'button'
      el.className = 'dsh-whale-room-card'
      if (isStatic || !onClick) el.dataset.static = 'true'
      el.innerHTML = '<div class="dsh-whale-room-card-title"></div>' +
                     '<div class="dsh-whale-room-card-sub"></div>'
      el.querySelector('.dsh-whale-room-card-title').textContent = title ?? ''
      el.querySelector('.dsh-whale-room-card-sub').textContent = sub ?? ''
      if (onClick && !isStatic) el.addEventListener('click', onClick)
      return el
    },

    note(text) {
      const el = document.createElement('div')
      el.className = 'dsh-whale-room-note'
      el.textContent = String(text ?? '')
      return el
    },

    empty(text) {
      const el = document.createElement('div')
      el.className = 'dsh-whale-room-note dsh-whale-room-empty'
      el.textContent = String(text ?? '')
      return el
    },

    loading(text) {
      const el = document.createElement('div')
      el.className = 'dsh-whale-room-note dsh-whale-room-loading'
      el.textContent = String(text ?? '读取中…')
      el.setAttribute('aria-busy', 'true')
      return el
    },
  }
}