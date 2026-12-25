import { useEffect, useMemo, useState } from 'react'

/**
 * 图标三层兜底（93.8% 无图标是主路径）：
 * 1) 远程图 lazy/async/no-referrer + 中性底板
 * 2) 加载失败或 3s 超时 → 确定性首字母块（按 plugin.name 哈希映射到 6 色低饱和调色板）
 * 3) 无字符 → 通用插件字形
 */
const PALETTE = [
  { bg: '#E4EEF7', fg: '#16364F' },
  { bg: '#E5F2EC', fg: '#154532' },
  { bg: '#F5ECDD', fg: '#4C3315' },
  { bg: '#ECE8F6', fg: '#332454' },
  { bg: '#F6E8EA', fg: '#4D222B' },
  { bg: '#E6EFF2', fg: '#1B3C47' },
]

function hashOf(text) {
  let h = 5381
  for (let i = 0; i < text.length; i++) h = ((h << 5) + h + text.charCodeAt(i)) >>> 0
  return h
}

function firstChar(text) {
  const trimmed = String(text ?? '').trim()
  if (trimmed === '') return ''
  return Array.from(trimmed)[0].toUpperCase()
}

export default function PluginIcon({ src, name, title, size = 'card', className = '' }) {
  const [remoteFailed, setRemoteFailed] = useState(false)

  useEffect(() => {
    setRemoteFailed(false)
  }, [src])

  useEffect(() => {
    if (!src || remoteFailed) return undefined
    const timer = setTimeout(() => setRemoteFailed(true), 3000)
    return () => clearTimeout(timer)
  }, [src, remoteFailed])

  const colors = useMemo(() => PALETTE[hashOf(String(name ?? '')) % PALETTE.length], [name])
  const char = useMemo(() => firstChar(title) || firstChar(name), [title, name])
  const showImage = Boolean(src) && !remoteFailed

  return (
    <span
      className={`plugin-icon plugin-icon-${size}${showImage ? '' : ' is-fallback'} ${className}`.trim()}
      aria-hidden="true"
      style={showImage ? undefined : { backgroundColor: colors.bg, color: colors.fg }}
    >
      {showImage ? (
        <img
          src={src}
          alt=""
          loading="lazy"
          decoding="async"
          referrerPolicy="no-referrer"
          onError={() => setRemoteFailed(true)}
        />
      ) : char ? (
        <span className="plugin-icon-char">{char}</span>
      ) : (
        <svg className="plugin-icon-glyph" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" aria-hidden="true">
          <path d="M9 3h6v3a2 2 0 0 0 4 0V3h2v6h-3a2 2 0 0 0 0 4h3v6h-6v-3a2 2 0 0 0-4 0v3H3v-6h3a2 2 0 0 0 0-4H3V3h6z" />
        </svg>
      )}
    </span>
  )
}
