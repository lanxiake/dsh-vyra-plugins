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
  // The client `sessions` service, read once at activation.
  //
  // This is what lets the panel show its **own** conversation instead of
  // borrowing the page's. `ctx.get(name)` is the documented way to reach a host
  // service; `ctx[name]` is the fallback for a context that exposes it directly.
  //
  // It is read here rather than inside the component because the service exists
  // at activation, while the component may mount later. A missing service is not
  // an error: the panel then inherits the page's session, which is what it did
  // before this existed.
  const sessions = (() => {
    try {
      if (typeof ctx.get === 'function') {
        const got = ctx.get('sessions')
        if (got) return got
      }
      return ctx.sessions ?? null
    } catch {
      return null
    }
  })()

  // The studio page, plus — declared here, not filled — a session-scoped seat.
  //
  // That declaration is what makes the floating assistant possible. The
  // framework only hands `SessionProvider` and `renderFactorySlot` to a `main`
  // entry whose `children` lists a seat with `scope: 'session'`, and those two
  // are the only way to render the host's real transcript and composer inside
  // our own UI. The seat itself stays empty: what we want is the props, not a
  // place for someone to render into.
  ctx.slots.inject('main', () => ctx.slots.register(
    { name: 'main', key: KEY, children: { 'media-studio.assistant': { kind: 'single', scope: 'session' } } },
    (props) => MediaStudioApp({ ...props, sessions }),
  ))

  // The assistant lives in the frame-wide overlay rather than inside `main`:
  // `main` scrolls, and a `fixed` panel inside a scroll container is at the
  // mercy of whichever ancestor establishes a containing block. The panel
  // decides for itself when to show, from the studio page's own mount state.
  //
  // It receives the host kit through `MediaStudioApp`, which is the component
  // that gets `SessionProvider`/`renderFactorySlot` — the overlay registration
  // is a sibling and never sees those props.
  ctx.slots.inject('shell.overlay', () => ctx.slots.register(
    { name: 'shell.overlay', id: `${KEY}-assistant` },
    // The overlay entry only exists to be a seat; the assistant itself is drawn
    // by the studio app so it sits inside the tree that has the kit.
    () => null,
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