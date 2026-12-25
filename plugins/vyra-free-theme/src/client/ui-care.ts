/**
 * 情绪关怀浮层提示（toast）。
 *
 * 当宿主自动觉察到用户情绪（或 Agent 调用 `vft care`）并换好主题 + 壁纸后，
 * store 会把新出现的 `care:<emotion>` 历史转成 `snap.careToast`；这里把它渲染成
 * 页面顶部的一张轻量卡片，告诉用户「察觉到了什么情绪 / 换成了哪套主题壁纸 / 一句安慰」，
 * 9 秒后自动收起，也可点 × 关闭。不需要打开设置页也能看到反馈。
 */
import { L } from './lang.js'
import { snap, subscribe, wallpaperById, type CareToast } from './store.js'
import { esc } from './ui-settings.js'
import type { CareEmotion } from '../shared/care.js'

const CARE_ICON: Record<CareEmotion, string> = {
  sad: '🫂',
  anxious: '🌬️',
  tired: '🍵',
  angry: '🌙',
  happy: '☀️',
  calm: '🪷',
  lonely: '🏮',
  festive: '🎉',
  focused: '🎋',
  morning: '🌅',
}

export const CARE_TOAST_AUTO_HIDE_MS = 9000

function renderToast(el: HTMLElement, toast: CareToast): void {
  const pack = snap.packs.get(toast.themeId)
  const wp = wallpaperById(toast.wallpaperId)
  const themeName = pack ? `${pack.name}${pack.poem ? ` · ${pack.poem}` : ''}` : toast.themeId
  const icon = CARE_ICON[toast.emotion] ?? '🌿'
  // 用户可关闭自动换肤：提示里带一句设置入口，方便随时改回来。
  const meta = wp
    ? L(`已自动切换：${themeName} + ${wp.name}`, `Switched to ${themeName} + ${wp.name}`)
    : L(`已自动切换：${themeName}`, `Switched to ${themeName}`)
  el.innerHTML = `<span class="vyra-care-toast-ico" aria-hidden="true">${icon}</span>
    <div class="vyra-care-toast-body">
      <div class="vyra-care-toast-title">${esc(L(`情绪关怀 · ${toast.label}`, `Mood care · ${toast.label}`))}</div>
      <div class="vyra-care-toast-msg">${esc(toast.message)}</div>
      <div class="vyra-care-toast-meta">${esc(meta)}</div>
    </div>
    <button type="button" class="vyra-care-toast-close" aria-label="${esc(L('关闭提示', 'Dismiss'))}" data-vyra-care-close>×</button>`
}

export function mountCareToast(): () => void {
  if (typeof document === 'undefined' || !document.body) return () => {}
  const el = document.createElement('div')
  el.className = 'vyra-care-toast'
  el.setAttribute('role', 'status')
  el.setAttribute('aria-live', 'polite')
  document.body.appendChild(el)

  let shownId = ''
  let timer: number | null = null
  const hide = () => {
    el.classList.remove('is-on')
    if (timer !== null) {
      window.clearTimeout(timer)
      timer = null
    }
  }
  const render = () => {
    const toast = snap.careToast
    if (!toast || toast.id === shownId) return
    shownId = toast.id
    renderToast(el, toast)
    el.classList.add('is-on')
    if (timer !== null) window.clearTimeout(timer)
    timer = window.setTimeout(() => {
      el.classList.remove('is-on')
      timer = null
    }, CARE_TOAST_AUTO_HIDE_MS)
  }
  const onClick = (ev: MouseEvent) => {
    const target = ev.target as HTMLElement | null
    if (target?.closest?.('[data-vyra-care-close]')) hide()
  }
  el.addEventListener('click', onClick)
  render()
  const unsubscribe = subscribe(render)
  return () => {
    unsubscribe()
    hide()
    el.removeEventListener('click', onClick)
    el.remove()
  }
}