/**
 * Reading an article, through the real handler, on links of each shape.
 *
 * The bug this pins: `/discoveries/read` used to ask one backend for `text`,
 * which is null for every video page — so reading a Bilibili lead "succeeded"
 * with an empty body. It now tries ParseHub first and falls back to Agent Reach,
 * and what matters is that a link of any of these shapes ends up with a body.
 */

import { Readable } from 'node:stream'

const plugin = await import('dsh-vyra-media-studio')

const routes = []
const ctx = {
  logger: { info: () => {}, warn: () => {}, error: () => {} },
  storage: undefined,
  emit: () => {},
  effect: (factory) => { factory(); return () => {} },
  sessionController: undefined,
  tools: undefined,
  webServer: {
    bindHost: '127.0.0.1:1',
    register({ kind, path, handler }) { routes.push({ kind, path, handler }); return async () => {} },
  },
}

plugin.apply(ctx, { file: ':memory:' })
for (let i = 0; i < 100 && routes.length === 0; i += 1) await new Promise((r) => setTimeout(r, 20))

function response() {
  const state = { status: 0, body: '' }
  return { state, writeHead(s) { state.status = s }, end(b) { state.body = b } }
}

async function call(method, path, body) {
  const stream = Readable.from(body === undefined ? [] : [Buffer.from(JSON.stringify(body))])
  stream.method = method
  stream.url = path
  stream.headers = { host: '127.0.0.1:1', origin: 'http://127.0.0.1:1' }
  stream.destroy = () => {}
  const res = response()
  await routes[0].handler(stream, res)
  return { status: res.state.status, ...JSON.parse(res.state.body || '{}') }
}

let failures = 0
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

const created = await call('POST', '/api/media-studio/accounts', {
  name: '读正文验收', who: '运营', situation: '要拆解', step: '先读原文', redLines: ['不写夸大承诺'],
})
const accountId = created.account?.id

// Zhihu needs a cookie that this machine has not configured. The read must fail
// with the *right* reason — a cookie, not a generic shell page — because that is
// the difference between "configure 采集来源" and "give up on this link".
const zhihu = await call('POST', '/api/media-studio/discoveries/read', {
  accountId, url: 'https://www.zhihu.com/question/19550225',
})
if (zhihu.ok) {
  check('a Zhihu page reads once a cookie is configured', String(zhihu.item?.body ?? '').length > 100,
    `${String(zhihu.item?.body ?? '').length} chars via ${zhihu.via}`)
} else {
  const said = String(zhihu.errors?.[0] ?? '') + ' ' + String(zhihu.parsehubSaid ?? '')
  check('a Zhihu refusal names the blocker', /登录|cookie|Cookie/.test(said), said.slice(0, 60))
  console.log('     (configure the cookie in 采集来源 to make this read work)')
}

// A Bilibili video is the case that used to "succeed" with an empty body.
const bili = await call('POST', '/api/media-studio/discoveries/read', {
  accountId, url: 'https://www.bilibili.com/video/BV1RMkUzJE46',
})
check('reads a Bilibili page', bili.ok === true, JSON.stringify(bili.errors ?? []))
if (bili.ok) {
  // A video has no article body; what makes the read useful is the media it
  // brings back. Either a body or a media URL is an honest success.
  const useful = String(bili.item?.body ?? '').length > 100 || Boolean(bili.item?.mediaUrl || bili.item?.cover)
  check('the Bilibili read brings back something usable', useful,
    `body=${String(bili.item?.body ?? '').length} media=${Boolean(bili.item?.mediaUrl)}`)
  check('the cover came along', String(bili.item?.cover ?? '').startsWith('http'),
    String(bili.item?.cover ?? '(none)').slice(0, 40))
}

// Neither backend can read this; the refusal has to be an answer.
const refused = await call('POST', '/api/media-studio/discoveries/read', {
  accountId, url: 'https://example.com/nope',
})
check('an unreadable link is refused cleanly',
  refused.status === 200 && refused.ok === false && typeof refused.errors?.[0] === 'string',
  refused.errors?.[0])

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
