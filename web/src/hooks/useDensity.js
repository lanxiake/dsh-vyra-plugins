import { useEffect, useState } from 'react'

const KEY = 'vyra-site.density'
const listeners = new Set()

function read() {
  try {
    const saved = localStorage.getItem(KEY)
    if (saved === '3' || saved === '4') return saved
  } catch { /* 忽略 */ }
  return '3'
}

let current = read()

function apply(value) {
  document.documentElement.dataset.density = value
  try { localStorage.setItem(KEY, value) } catch { /* 忽略 */ }
}

apply(current)

export function setDensity(value) {
  if (value !== '3' && value !== '4') return
  current = value
  apply(value)
  listeners.forEach((listener) => listener(value))
}

export function useDensity() {
  const [density, setLocal] = useState(current)
  useEffect(() => {
    listeners.add(setLocal)
    return () => listeners.delete(setLocal)
  }, [])
  return [density, setDensity]
}
