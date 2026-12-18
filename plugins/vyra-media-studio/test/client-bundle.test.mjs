/**
 * Verify the built client bundle against the host's loader contract.
 *
 * The host reads `dist/client.js` as text, runs it in the page, and expects it
 * to call `window.__ModuleLoader__.load({ id, factory })`. A bundle that does
 * not announce itself that way is ignored without an error — the plugin looks
 * installed and its panel never appears. This test fails loudly instead.
 *
 * @module dsh-vyra-media-studio/test/client-bundle
 */

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, it } from 'node:test'
import assert from 'node:assert/strict'

const here = dirname(fileURLToPath(import.meta.url))
const bundlePath = join(here, '..', 'dist', 'client.js')
const pkg = JSON.parse(readFileSync(join(here, '..', 'package.json'), 'utf8'))

/** A React stand-in: the bundle only calls `createElement`. */
const reactStub = { createElement: (type, props, ...children) => ({ type, props, children }), useState: () => [null, () => {}] }

/** The `require` the host's factory receives: the page's module table. */
function pageRequire(name) {
  if (name === 'react' || name === 'react-dom') return reactStub
  throw new Error(`unexpected external require: ${name}`)
}

/** Run the bundle in a fake page and return what the loader received. */
function loadInFakePage() {
  const loaded = []
  const sandbox = {
    window: {
      __ModuleLoader__: {
        load(entry) { loaded.push(entry) },
      },
    },
  }
  const fakeRequire = (name) => {
    if (name === 'react' || name === 'react-dom') return reactStub
    throw new Error(`unexpected external require: ${name}`)
  }
  // The bundle is a script, not a module: evaluate it with the page globals.
  const run = new Function('window', 'require', readFileSync(bundlePath, 'utf8'))
  run(sandbox.window, fakeRequire)
  return loaded
}

describe('client bundle · the loader contract', () => {
  it('announces itself through window.__ModuleLoader__.load', () => {
    const loaded = loadInFakePage()
    assert.equal(loaded.length, 1, 'the bundle must call the loader exactly once')
  })

  it('registers under the package name', () => {
    const [entry] = loadInFakePage()
    assert.equal(entry.id, pkg.name)
  })

  it('hands back an apply function and the slots injection', () => {
    const [entry] = loadInFakePage()
    const exports = entry.factory(pageRequire)
    assert.equal(typeof exports.apply, 'function')
    assert.deepEqual(exports.inject, ['slots', 'sessions'])
  })

  it('registers the panel, the assistant overlay, and the side-bar entry when applied', () => {
    const [entry] = loadInFakePage()
    const exports = entry.factory(pageRequire)

    const registered = []
    const effects = []
    const ctx = {
      slots: {
        inject(name, register) { register() },
        register(options, component) { registered.push({ ...options, component }) },
      },
      effect(factory) { effects.push(factory); return () => {} },
    }
    // A real client context throws at the property access of a service it was
    // not told to inject. A plain object returns `undefined` instead and hides
    // the failure, which is how `ctx.i18n?.t` reached the shipped bundle.
    Object.defineProperty(ctx, 'i18n', {
      get() { throw new Error('cannot get property "i18n" without inject') },
    })

    exports.apply(ctx)

    assert.equal(registered.length, 3, 'the page, the floating assistant, and the side-bar entry')
    assert.equal(registered[0].name, 'main')
    assert.equal(registered[0].key, 'media-studio')

    // The assistant goes in the frame-wide overlay, not into `main`: `main`
    // scrolls, and a fixed panel inside a scroll container drifts with it.
    assert.equal(registered[1].name, 'shell.overlay')
    assert.equal(registered[1].id, 'media-studio-assistant')
    assert.equal(typeof registered[1].component, 'function')

    assert.equal(registered[2].name, 'sidebar.panellist')
    assert.equal(registered[2].id, 'media-studio')
    // The label must not reuse the media-desk panel's name.
    assert.notEqual(registered[2].label(), '自媒体工作台')
    assert.equal(typeof registered[2].label(), 'string', 'the caption is a literal, never a service read')
  })
})