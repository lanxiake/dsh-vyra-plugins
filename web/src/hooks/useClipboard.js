import { useCallback, useEffect, useRef, useState } from 'react'
import { announce } from './useAnnounce.js'

/**
 * 复制命令，只有真实成功才返回 true 并播报「已复制」。
 * execCommand 兜底严格判断返回值，不假报成功。
 */
export async function copyText(text) {
  if (!text) return false
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch { /* 落到 execCommand 兜底 */ }

  try {
    const ta = document.createElement('textarea')
    ta.value = text
    ta.setAttribute('readonly', '')
    ta.style.position = 'fixed'
    ta.style.top = '-9999px'
    document.body.appendChild(ta)
    ta.select()
    ta.setSelectionRange(0, ta.value.length)
    const ok = document.execCommand('copy')
    document.body.removeChild(ta)
    return ok === true
  } catch {
    return false
  }
}

export function useCopy(resetMs = 1800) {
  const [copied, setCopied] = useState(false)
  const [failed, setFailed] = useState(false)
  const timerRef = useRef(null)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const copy = useCallback(async (text, successMessage, failMessage) => {
    clearTimeout(timerRef.current)
    const ok = await copyText(text)
    setCopied(ok)
    setFailed(!ok)
    announce(ok ? (successMessage ?? '') : (failMessage ?? ''))
    timerRef.current = setTimeout(() => {
      setCopied(false)
      setFailed(false)
    }, resetMs)
    return ok
  }, [resetMs])

  return { copied, failed, copy }
}
