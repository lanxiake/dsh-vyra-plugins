/**
 * The `dsh_pilot` class entry, kept behind a file boundary.
 *
 * `index.js` holds the bundle-level facts (config schema, discovery file, RPC
 * endpoint, skill registration); the one `export default` a subpath entry needs
 * lives here so `./core` can serve `core.js` without two default exports
 * fighting over one specifier. `cordis.patch.yml` still mounts the package
 * root (`name: 'dsh-vyra-dsh-pilot'` → `./index.js`), so nothing about the
 * bundle changes.
 *
 * That is a packaging convenience, not a second implementation: everything it
 * re-exports is defined once, in `core.js`, and the boundary the plugin
 * rests on (FORBIDDEN, ACTIONS, dispatch) has exactly one home.
 */
export {
  ACTIONS,
  FORBIDDEN,
  createPilot,
  present,
  presentDeep,
  requireService,
  resolveAction,
} from './core.js'

export { default as apply } from './index.js'
