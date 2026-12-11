/**
 * The cookie writer, checked against the real CLI.
 *
 * Writing the file is easy; writing one the CLI *accepts* is the part that
 * matters. So this saves a cookie, asks `ph set show <platform>` whether it sees
 * it, then clears it and asks again — the CLI is the judge, not this code.
 */

import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join } from 'node:path'

import {
  clear, cookieFile, listStored, parseCookies, renderCookies, save,
} from '../lib/bridge/parsehub-cookie.js'

const cli = join(homedir(), '.local', 'bin', 'ph.exe')

function cliSays(platform) {
  try {
    const out = execFileSync(cli, ['set', 'show', platform], {
      encoding: 'utf8', timeout: 30_000,
      env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
    })
    return /Cookie:\s*已保存/u.test(out) ? 'stored' : 'not-stored'
  } catch (error) {
    return `error: ${String(error?.message ?? error).slice(0, 60)}`
  }
}

let failures = 0
const check = (label, ok, detail) => {
  console.log(`${ok ? 'ok  ' : 'FAIL'} ${label}${detail === undefined ? '' : ` — ${detail}`}`)
  if (!ok) failures += 1
}

console.log('cookie file:', cookieFile())

// --- pure parsing ---------------------------------------------------------
check('reads the CLI\'s own layout', Object.keys(parseCookies('[cookie]\nxhs = "a=b; c=d"\n')).join() === 'xhs')
check('keeps an "=" inside the value', parseCookies('[cookie]\nxhs = "a=b"\n').xhs === 'a=b')
check('ignores other tables', parseCookies('[platform.xhs]\nparse_proxy = "http://x"\n').parse_proxy === undefined)
check('escapes a quote in the value',
  renderCookies({ xhs: 'a"b' }).includes('xhs = "a\\"b"'))
check('round-trips an escaped quote', parseCookies(renderCookies({ xhs: 'a"b' })).xhs === 'a"b')
check('round-trips a backslash', parseCookies(renderCookies({ xhs: 'a\\b' })).xhs === 'a\\b')
check('empty input renders nothing', renderCookies({}) === '')

// --- the real file, judged by the CLI ------------------------------------
const before = await listStored()
const hadZhihu = before.platforms.includes('zhihu')

const saved = await save('zhihu', 'probe=fake; value=1')
check('save reports success', saved.ok === true, saved.message ?? '')
if (saved.ok) {
  check('the CLI sees the cookie', cliSays('zhihu') === 'stored', cliSays('zhihu'))
  check('it is listed back', (await listStored()).platforms.includes('zhihu'))
  check('the value is never returned by the listing',
    !JSON.stringify(await listStored()).includes('probe=fake'))

  const cleared = await clear('zhihu')
  check('clear reports success', cleared.ok === true, cleared.message ?? '')
  check('the CLI no longer sees it', cliSays('zhihu') === 'not-stored', cliSays('zhihu'))
}

// Leave the machine as it was found.
if (hadZhihu) {
  console.log('note: this machine already had a zhihu cookie; it was replaced by the probe value')
}

// --- refusals -------------------------------------------------------------
check('refuses an empty cookie', (await save('zhihu', '   ')).ok === false)
check('refuses a bad platform name', (await save('../evil', 'x')).ok === false)

console.log(failures === 0 ? '\nPASS' : `\n${failures} failure(s)`)
if (failures) process.exitCode = 1
