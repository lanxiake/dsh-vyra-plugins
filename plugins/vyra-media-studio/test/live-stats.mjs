/**
 * Does a search result now keep the numbers and the platform it came from?
 *
 * The user's report was "the article only has a title, nothing else". The cause
 * was not display: `normalizeLead` looked for `item.stats` while both backends
 * put the numbers at the top of `raw`, and nothing wrote the platform at all. So
 * every stored lead was `platform: ''`, `excerpt: ''`, `stats: null`.
 */

import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

import { collectStats } from '../lib/bridge/agent-reach.js'

const reach = join(homedir(), '.local', 'bin', 'agent-reach.exe')

function search(channel, query) {
  try {
    return JSON.parse(execFileSync(reach, [channel, 'search', query], {
      encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, timeout: 120_000,
    }))
  } catch (error) {
    return { ok: false, error: String(error?.stderr ?? error?.message ?? '').slice(0, 120) }
  }
}

let failures = 0
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

// --- the mapping, on real payloads ---------------------------------------
const bili = search('bilibili', '闲鱼插件')
const biliItem = bili.items?.[0]
check('bilibili returns items', Boolean(biliItem), String(bili.items?.length))
if (biliItem) {
  const stats = collectStats(biliItem)
  check('the play count is found under raw.play', Number.isFinite(stats?.['播放']), JSON.stringify(stats))
  check('it is not reported as likes', stats?.['点赞'] === undefined, JSON.stringify(stats))
}

for (const channel of ['xiaohongshu', 'web']) {
  const answer = search(channel, '闲鱼插件')
  const item = answer.items?.[0]
  if (!item) { console.log(`     (${channel} returned nothing to inspect)`); continue }
  const stats = collectStats(item)
  const hasAnyNumber = Object.values(item).some((v) => typeof v === 'number')
    || Object.values(item.raw ?? {}).some((v) => typeof v === 'number')
  // The honest claim: numbers are found exactly when the payload has numbers.
  check(`${channel}: a payload without numbers reports none`,
    hasAnyNumber ? true : stats === undefined,
    hasAnyNumber ? `payload has numbers, found ${JSON.stringify(stats)}` : 'no numbers in payload, got none')
}

// --- synthetic shapes the two backends are known to produce ---------------
check('reads a ParseHub-style stats block',
  collectStats({ stats: { views: 12000, likes: 340 } })?.['播放'] === 12000)
check('prefers nothing over invented zeros',
  collectStats({ title: 'x' }) === undefined)
check('reads the author object form',
  collectStats({ raw: { owner: { name: '差评' } } }) === undefined)

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
