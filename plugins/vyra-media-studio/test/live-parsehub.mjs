/**
 * The ParseHub adapter against the installed CLI.
 *
 * Fixtures prove the parser; only a live run proves the *adapter* — the argument
 * shape, the JSON extraction, the UTF-8 handling, and the error mapping.
 */

import { mkdtempSync, rmSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { parse, platforms, download, normalizeParsed } from '../lib/bridge/parsehub.js'

let failures = 0
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

// 1. The platform list, which is what the settings page shows.
const listed = await platforms()
check('lists platforms', listed.installed === true && listed.platforms.length > 10, `${listed.platforms.length} platforms`)
check('knows Douyin', listed.platforms.some((p) => p.id === 'douyin'))
check('knows Zhihu', listed.platforms.some((p) => p.id === 'zhihu'))

// 2. A real parse.
const parsed = await parse('https://www.bilibili.com/video/BV1RMkUzJE46')
check('parses a bilibili link', parsed.ok === true, parsed.ok ? '' : parsed.blocked)
if (parsed.ok) {
  const item = parsed.item
  check('title survives UTF-8', item.title.length > 0 && !item.title.includes('\uFFFD'), item.title.slice(0, 30))
  check('platform identified', item.platform === 'bilibili', item.platform)
  check('kind identified', item.kind === 'video', item.kind)
  check('media URL present', item.mediaUrl.startsWith('https://'), item.mediaUrl.slice(0, 40))
  check('cover present', item.cover.startsWith('http'), item.cover.slice(0, 40))
  check('duration read', item.durationSeconds > 0, String(item.durationSeconds))
}

// 3. An unsupported link is refused with a reason, not a crash.
const unsupported = await parse('https://example.com/not-a-platform')
check('refuses an unsupported link', unsupported.ok === false && typeof unsupported.blocked === 'string', unsupported.blocked)

// 4. A missing CLI is a normal answer.
const missing = await parse('https://www.bilibili.com/video/BV1RMkUzJE46', { command: 'definitely-not-ph-xyz' })
check('reports a missing CLI without throwing', missing.ok === false && /没装 ParseHub/.test(missing.blocked))

// 5. Normalisation of a Zhihu-style article payload, which is the shape the
//    article preview and the teardown page will read.
const article = normalizeParsed({
  platform: 'zhihu',
  type: 'answer',
  title: '如何正确使用知乎',
  content: '# 标题\n\n正文段落',
  raw_url: 'https://www.zhihu.com/question/1/answer/2',
  media: { images: ['https://pic1.zhimg.com/a.jpg', ''] },
})
check('normalises an article body', article.body.includes('正文段落'))
check('drops empty image entries', article.images.length === 1, String(article.images.length))
check('a video payload has an empty body', normalizeParsed({ type: 'video', media: {} }).body === '')

// 6. Download actually writes a file.
const dir = mkdtempSync(join(tmpdir(), 'ms-ph-'))
try {
  const got = await download('https://www.bilibili.com/video/BV1RMkUzJE46', dir)
  if (got.ok) {
    const files = readdirSync(dir)
    check('download wrote a file', files.length > 0, files.join(', ').slice(0, 60))
  } else {
    // A download can legitimately fail (geo-blocking, expiry); say so rather
    // than counting it as a pass.
    console.log(`skip download — ${got.blocked}`)
  }
} finally {
  try { rmSync(dir, { recursive: true, force: true, maxRetries: 3 }) } catch { /* windows lock */ }
}

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
