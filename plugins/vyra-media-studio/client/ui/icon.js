/**
 * The side-bar glyph.
 *
 * A framed page with a rising mark: the studio turns one piece of work into the
 * next, so the icon shows a page and an upward step rather than a film reel or
 * a pen. Size and colour come from the host, so it inherits the theme.
 *
 * `size` is coerced rather than trusted: the host hands slot components a size
 * *hint* that is not always a number (it passes an object through on some
 * routes), and writing that straight into `width` renders the literal string
 * `[object Object]` and logs a DOM error on every paint.
 *
 * @module dsh-vyra-media-studio/client/ui/icon
 */

import { createElement } from 'react'

/** The size drawn when the host's hint is not a usable number. */
const FALLBACK_SIZE = 18

/**
 * @param {{ size?: number, className?: string }} props - the host's size hint.
 */
export function Icon({ size, className }) {
  const pixels = typeof size === 'number' && Number.isFinite(size) && size > 0
    ? size
    : FALLBACK_SIZE
  return createElement(
    'svg',
    {
      width: pixels,
      height: pixels,
      viewBox: '0 0 24 24',
      fill: 'none',
      stroke: 'currentColor',
      strokeWidth: 1.6,
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      className,
      'aria-hidden': true,
    },
    createElement('rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5 }),
    createElement('path', { d: 'M7.5 15.5l3.2-3.6 2.6 2.4 3.4-4.4' }),
    createElement('path', { d: 'M7.5 8.5h5' }),
  )
}