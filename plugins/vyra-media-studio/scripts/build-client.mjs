/**
 * Build the browser half into the artifact the host's module loader evaluates.
 *
 * The host does not import this file: it reads it as text and runs it in the
 * page, so the file must announce itself through `window.__ModuleLoader__.load`
 * with the package id and a factory. A plain CommonJS bundle is silently
 * ignored — the plugin looks installed, the server half runs, and its panel
 * never appears. That is exactly how this was found.
 *
 * `react` and `react-dom` stay external: the factory receives them from the
 * page's module table, and bundling a second copy would break hooks.
 *
 * Run from anywhere: `node plugins/vyra-media-studio/scripts/build-client.mjs`.
 *
 * @module dsh-vyra-media-studio/scripts/build-client
 */

import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

/** Must equal the package name: the loader keys the factory by it. */
const PACKAGE_ID = 'dsh-vyra-media-studio'

/** esbuild lives in the workspace store, not in this package. */
function findEsbuild() {
  const store = join(root, '..', '..', 'node_modules', '.pnpm')
  if (!existsSync(store)) {
    throw new Error(`no pnpm store at ${store}; run pnpm install at the repo root`)
  }
  const match = readdirSync(store).filter((entry) => entry.startsWith('esbuild@')).sort().pop()
  if (!match) throw new Error('esbuild is not installed in the workspace store')
  // The package's `bin/esbuild` is a JS entry point; running it with `node`
  // avoids the shell-shim vs. native-binary difference between platforms.
  const bin = join(store, match, 'node_modules', 'esbuild', 'bin', 'esbuild')
  if (!existsSync(bin)) throw new Error(`esbuild entry not found at ${bin}`)
  return bin
}

mkdirSync(join(root, 'dist'), { recursive: true })

const raw = execFileSync(process.execPath, [
  findEsbuild(),
  join(root, 'client', 'index.js'),
  '--bundle',
  '--format=cjs',
  '--platform=browser',
  '--target=chrome120',
  '--external:react',
  '--external:react-dom',
], { encoding: 'utf8', maxBuffer: 32 * 1024 * 1024 })

// The wrapper the loader looks for. The body runs in its own module scope so
// `module.exports` carries `apply` and `inject` back to the host.
const wrapped = `window.__ModuleLoader__.load({id:${JSON.stringify(PACKAGE_ID)},factory:(require)=>{const module={exports:{}};const exports=module.exports;
${raw}
return module.exports}})
`

writeFileSync(join(root, 'dist', 'client.js'), wrapped, 'utf8')
// The package exports `./client` from the root; keep both copies identical so
// the host loads the same bundle however it resolves the client entry.
writeFileSync(join(root, 'client.js'), wrapped, 'utf8')
console.log(`built dist/client.js + client.js (${(wrapped.length / 1024).toFixed(1)} kb) for ${PACKAGE_ID}`)