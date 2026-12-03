/**
 * Ask the live service which request shapes its fence admits.
 *
 * A user clicking 安装 got `request refused by the workbench fence` from a page
 * served at `dsh-app://app/…` — the Electron custom protocol, not an http
 * origin. This sends the header shapes such a page can produce (an opaque
 * `null`, the custom scheme itself, a foreign site) alongside the two that must
 * keep working (no Origin, same-origin), and prints the status for each so the
 * rule that is refusing can be named instead of guessed at.
 *
 *   node scripts/workbench-fence-probe.mjs http://127.0.0.1:60739
 */

const base = (process.argv[2] ?? 'http://127.0.0.1:60739').replace(/\/$/, '')
const prefix = `${base}/vyra-workbench/api`
const origin = new URL(base).origin

const cases = [
  ['no Origin (an http same-origin GET)', {}],
  [`Origin: ${origin}`, { origin }],
  ['Origin: null (an opaque origin)', { origin: 'null' }],
  ['Origin: dsh-app://app (the desktop page)', { origin: 'dsh-app://app' }],
  ['Origin: https://evil.example', { origin: 'https://evil.example' }],
  ['Sec-Fetch-Site: cross-site, no Origin', { 'sec-fetch-site': 'cross-site' }],
  ['Sec-Fetch-Site: same-origin, no Origin', { 'sec-fetch-site': 'same-origin' }],
]

// A body the service accepts, so a 400 never masks a 403: activation is the
// cheapest write that touches nothing but state.
const body = JSON.stringify({ active: null, actor: 'probe' })

for (const [label, headers] of cases) {
  let status
  try {
    const response = await fetch(`${prefix}/apply`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json', ...headers },
      body,
      signal: AbortSignal.timeout(8000),
    })
    status = response.status
    const text = await response.text()
    console.log(`${String(status).padEnd(4)} ${label}${status === 200 ? '' : `  ${text.replace(/\s+/g, ' ').slice(0, 140)}`}`)
  } catch (error) {
    console.log(`ERR  ${label}  ${error?.message ?? error}`)
  }
}

// Reading is what the shelf does first, and it is reported as "service missing"
// when it answers 403 — the second symptom. Probe it the same way.
for (const [label, headers] of cases.filter(([, h]) => h.origin !== undefined)) {
  const response = await fetch(`${prefix}/state`, { headers: { accept: 'application/json', ...headers } })
    .catch(() => undefined)
  console.log(`${String(response?.status ?? 'ERR').padEnd(4)} GET /state  ${label}`)
}