/**
 * Build the browser half into the single CommonJS file the host evaluates.
 *
 * The host reads the package's `./client` export as a string and hands it to
 * the page's module table, so the artifact must be one self-contained file with
 * `react` left external and resolved by the host at runtime. This mirrors what
 * `dsh-vyra-media-desk` ships as `dist/client.js`.
 *
 * Run from the plugin directory: `node scripts/build-client.mjs`.
 *
 * @module dsh-vyra-media-studio/scripts/build-client
 */

import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import * as esbuild from 'esbuild'

const here = dirname(fileURLToPath(import.meta.url))
const root = join(here, '..')

mkdirSync(join(root, 'dist'), { recursive: true })

await esbuild.build({
  entryPoints: [join(root, 'client', 'index.js')],
  outfile: join(root, 'dist', 'client.js'),
  bundle: true,
  format: 'cjs',
  platform: 'browser',
  target: ['chrome120'],
  jsx: 'transform',
  // React comes from the page's module table; bundling it would create a second
  // copy and break hooks.
  external: ['react', 'react-dom'],
  legalComments: 'none',
  logLevel: 'info',
})

console.log('built dist/client.js')