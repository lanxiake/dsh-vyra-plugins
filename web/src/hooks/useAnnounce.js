/** 全局 aria-live 播报：结果数、复制状态等无需层层透传。 */
const EVENT = 'vyra:announce'

export function announce(message) {
  if (!message) return
  window.dispatchEvent(new CustomEvent(EVENT, { detail: String(message) }))
}

export function subscribeAnnounce(listener) {
  const handler = (event) => listener(event.detail)
  window.addEventListener(EVENT, handler)
  return () => window.removeEventListener(EVENT, handler)
}
