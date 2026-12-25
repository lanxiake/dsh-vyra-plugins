import { useCallback, useEffect, useLayoutEffect, useState } from 'react'

const KEY = 'vyra-site.theme'
const MODES = ['auto', 'dark', 'light']

function readMode() {
  try {
    const saved = localStorage.getItem(KEY)
    if (MODES.includes(saved)) return saved
  } catch { /* 隐私模式可能禁用 storage */ }
  // 无存档时默认深色（与 index.html head 同步脚本一致）
  return 'dark'
}

function systemDark() {
  return window.matchMedia?.('(prefers-color-scheme: dark)').matches ?? true
}

function resolve(mode) {
  return mode === 'auto' ? (systemDark() ? 'dark' : 'light') : mode
}

function apply(theme) {
  const root = document.documentElement
  root.dataset.theme = theme
  root.style.colorScheme = theme
}

export function useTheme() {
  const [mode, setModeState] = useState(readMode)
  const [theme, setTheme] = useState(() => resolve(readMode()))

  useLayoutEffect(() => {
    const next = resolve(mode)
    apply(next)
    setTheme(next)
  }, [mode])

  useEffect(() => {
    if (mode !== 'auto') return undefined
    const mq = window.matchMedia('(prefers-color-scheme: dark)')
    const onChange = () => {
      const next = resolve('auto')
      apply(next)
      setTheme(next)
    }
    mq.addEventListener('change', onChange)
    return () => mq.removeEventListener('change', onChange)
  }, [mode])

  const setMode = useCallback((next) => {
    if (!MODES.includes(next)) return
    setModeState(next)
    try { localStorage.setItem(KEY, next) } catch { /* 忽略 */ }
  }, [])

  const toggle = useCallback(() => {
    setMode(theme === 'dark' ? 'light' : 'dark')
  }, [theme, setMode])

  return { theme, mode, setMode, toggle }
}
