import { useEffect, useState } from 'react'
import { subscribeAnnounce } from '../../hooks/useAnnounce.js'

/** 屏幕阅读器播报区域，视觉隐藏但可被辅助技术读取。 */
export default function LiveRegion() {
  const [message, setMessage] = useState('')

  useEffect(() => subscribeAnnounce(setMessage), [])

  return (
    <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
      {message}
    </div>
  )
}
