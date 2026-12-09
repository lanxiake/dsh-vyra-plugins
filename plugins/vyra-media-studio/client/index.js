/**
 * The browser half of the media studio.
 *
 * Two registrations make the workspace reachable: a keyed `main` panel that owns
 * the eight pages, and one `sidebar.panellist` entry that opens it. Both follow
 * `plugins/vyra-media-desk/dist/client.js`, which is the only verified shape in
 * this repository.
 *
 * The bundle is a CommonJS module the host evaluates: React arrives from the
 * browser module table, and everything else here is plain code.
 *
 * @module dsh-vyra-media-studio/client
 */

import { createElement } from 'react'

import { MediaStudioApp } from './app.js'
import { AssistantPanel } from './panel/panel.js'
import { Icon } from './ui/icon.js'

/** The key every registration for this plugin shares. */
const KEY = 'media-studio'

/** The side bar position, after the media desk. */
const ORDER = 6

/**
 * The side-bar caption. Literal, like the verified media-desk shape: a client
 * half may not read a service it did not inject, and this package injects only
 * `slots`. An optional-chain `ctx.i18n?.t` still throws at the property access
 * itself, which aborted web boot while the required sidebar entry loaded.
 */
const LABEL = '内容决策'

/**
 * Register the panel and its side-bar entry.
 * @param {object} ctx - the client context.
 */
export function apply(ctx) {
  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: KEY }, MediaStudioApp))

  // The assistant lives in the frame-wide overlay rather than inside `main`:
  // `main` scrolls, and a `fixed` panel inside a scroll container is at the
  // mercy of whichever ancestor establishes a containing block. The panel
  // decides for itself when to show, from the studio page's own mount state.
  ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', id: `${KEY}-assistant` },
    () => createElement(AssistantPanel, null),
  ))

  // The side-bar entry is registered immediately and only its disposal is
  // deferred: if the host ran the registration inside `ctx.effect`, a host that
  // evaluates effects lazily would never show the entry at all.
  const dispose = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
    {
      name: 'sidebar.panellist',
      id: KEY,
      order: ORDER,
      label: () => LABEL,
    },
    Icon,
  ))

  if (typeof dispose === 'function') ctx.effect(() => dispose, 'dsh-vyra-media-studio: sidebar entry')
}

/** The services this client half requires from the host. */
export const inject = ['slots']