/**
 * The side-bar glyph.
 *
 * A framed page with a rising mark: the studio turns one piece of work into the
 * next, so the icon shows a page and an upward step rather than a film reel or
 * a pen. Size and colour come from the host, so it inherits the theme.
 *
 * @module dsh-vyra-media-studio/client/ui/icon
 */

import { createElement } from 'react'

/**
 * @param {{ size?: number, className?: string }} props - the host's size hint.
 */
export function Icon({ size = 18, className }) {
  return createElement(
    'svg',
    {
      width: size,
      height: size,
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