// 用**真实 RPC 数据**核对「画像列表显示的是人名，不是 wxid / 未命名」。
//
// 用户第 1 条：「画像列表需要展示用户名称，不是微信 ID，当前展示的是未命名」。
//
// 这条脚本把真实的 `distill.list` 答复喂给页面自己的 `profilesOf` + `profileLabel`，
// 逐行打印「scope → 显示成什么」。数据是真的，函数是页面在用的那两个，不模拟。
//
// 跑法：node scripts/probe-profile-names.mjs [baseUrl]
import { createRequire } from 'node:module'
import { mkdtempSync } from 'node:fs'
import { dirname, join } from 'node:path'

const require = createRequire(import.meta.url)
const NM = 'C:/Users/75791/.dsh/profiles/desktop/node_modules'
const BASE = process.argv[2] || 'http://127.0.0.1:61650'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  const body = await res.json()
  if (!body.ok) throw new Error(`${op}: ${body.error_code} ${body.detail ?? ''}`)
  return body.data
}

const esbuild = require(join('C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local/node_modules/esbuild'))
const outDir = mkdtempSync(join(dirname(NM), 'node_modules', '.wl-probe-'))
const outfile = join(outDir, 'profile.cjs')
await esbuild.build({
  entryPoints: ['C:/myself/projects/my/open-source/dsh-vyra-plugins/plugins/vyra-wechat-local/src/live/pages/profile/index.js'],
  bundle: true,
  format: 'cjs',
  platform: 'node',
  outfile,
  logLevel: 'silent',
  external: ['react', 'react-dom', 'react-dom/*', 'react/*'],
})
const { profilesOf, profileLabel } = require(outfile)

const accounts = await rpc('accounts')
const answer = await rpc('distill.list', { account: accounts.active })
const { profiles } = profilesOf(answer)

console.log(`画像 ${profiles.length} 份（账号 ${accounts.active}）\n`)
let blank = 0
for (const row of profiles) {
  const shown = profileLabel(row)
  const ok = shown !== '未命名' && shown !== row.scope
  if (!ok) blank += 1
  console.log(`${ok ? '✓' : '✗'} ${row.scope.padEnd(26)} → ${shown}`)
}
console.log(`\n显示成「未命名」或 wxid 的：${blank} / ${profiles.length}`)
process.exitCode = blank === 0 ? 0 : 1
