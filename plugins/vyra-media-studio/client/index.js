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
import { Icon } from './ui/icon.js'

/** The key every registration for this plugin shares. */
const KEY = 'media-studio'

/** The side bar position, after the media desk. */
const ORDER = 6

/**
 * Register the panel and its side-bar entry.
 * @param {object} ctx - the client context.
 */
export function apply(ctx) {
  const translate = (value) => (typeof ctx.i18n?.t === 'function' ? ctx.i18n.t(value) : value)

  ctx.slots.inject('main', () => ctx.slots.register({ name: 'main', key: KEY }, MediaStudioApp))

  // The side-bar entry is registered immediately and only its disposal is
  // deferred: if the host ran the registration inside `ctx.effect`, a host that
  // evaluates effects lazily would never show the entry at all.
  const dispose = ctx.slots.inject('sidebar.panellist', () => ctx.slots.register(
    {
      name: 'sidebar.panellist',
      id: KEY,
      order: ORDER,
      label: () => translate('内容决策'),
    },
    Icon,
  ))

  if (typeof dispose === 'function') ctx.effect(() => dispose, 'dsh-vyra-media-studio: sidebar entry')
}

/** The services this client half requires from the host. */
export const inject = ['slots']