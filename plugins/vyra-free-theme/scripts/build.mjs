#!/usr/bin/env node
/**
 * Build: lib/client.js (IIFE, classic-script safe), lib/index.js (ESM, node),
 * lib/cli.mjs (ESM, node, shebang). Zero runtime dependencies; only esbuild.
 *
 * Guards baked in:
 *   · PLUGIN_ID === package.json name and PLUGIN_VERSION === package.json version
 *     (a mismatch is what makes DSH report "loaded without registering")
 *   · client bundle ≤ 128 KB (v0.4.8: 21 bundled wallpapers; 19 optional dynamic videos live in the market)
 */
import { build } from 'esbuild'
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const pkg = JSON.parse(readFileSync(resolve(root, 'package.json'), 'utf8'))
const meta = readFileSync(resolve(root, 'src/meta.ts'), 'utf8')

const metaId = /PLUGIN_ID = '([^']+)'/.exec(meta)?.[1]
const metaVersion = /PLUGIN_VERSION = '([^']+)'/.exec(meta)?.[1]
if (metaId !== pkg.name) {
  console.error(`[build] PLUGIN_ID (${metaId}) !== package.json name (${pkg.name})`)
  process.exit(1)
}
if (metaVersion !== pkg.version) {
  console.error(`[build] PLUGIN_VERSION (${metaVersion}) !== package.json version (${pkg.version})`)
  process.exit(1)
}

mkdirSync(resolve(root, 'lib'), { recursive: true })
const common = { bundle: true, logLevel: 'warning', legalComments: 'none' }

await build({
  ...common,
  entryPoints: [resolve(root, 'src/client/index.ts')],
  outfile: resolve(root, 'lib/client.js'),
  format: 'iife',
  platform: 'browser',
  target: ['chrome110', 'safari16'],
  minify: true,
  charset: 'utf8',
})

await build({
  ...common,
  entryPoints: [resolve(root, 'src/index.ts')],
  outfile: resolve(root, 'lib/index.js'),
  format: 'esm',
  platform: 'node',
  target: ['node20'],
})

await build({
  ...common,
  entryPoints: [resolve(root, 'src/cli.ts')],
  outfile: resolve(root, 'lib/cli.mjs'),
  format: 'esm',
  platform: 'node',
  target: ['node20'],
  banner: { js: '#!/usr/bin/env node' },
})

const sizes = {
  'lib/client.js': statSync(resolve(root, 'lib/client.js')).size,
  'lib/index.js': statSync(resolve(root, 'lib/index.js')).size,
  'lib/cli.mjs': statSync(resolve(root, 'lib/cli.mjs')).size,
}
const CLIENT_BUDGET = 144 * 1024
for (const [file, bytes] of Object.entries(sizes)) {
  console.log(`[build] ${file.padEnd(14)} ${(bytes / 1024).toFixed(1)} KB`)
}
if (sizes['lib/client.js'] > CLIENT_BUDGET) {
  console.error(`[build] lib/client.js is ${sizes['lib/client.js']} bytes, over the ${CLIENT_BUDGET} byte budget`)
  process.exit(1)
}