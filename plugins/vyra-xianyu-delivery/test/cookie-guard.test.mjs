import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

/**
 * 现场故障（2026-12-03）：扫码登录成功后面板一直「登录已过期、无法刷新」。
 *
 * 根因不是扫码没成功，而是 **旧会话把 cookies.json 覆盖回去了**：
 * worker 每次 mtop 失败都会把内存里的 cookie jar 写回文件，而一个更早启动的
 * worker（长连/轮询）手里还是过期会话，写回就把刚扫到的登录换成了旧的。
 *
 * 这里用真实的 worker.py 验证这条守卫：
 *   1. 盘上已经是「新登录」（cookie2 变了）→ 旧会话一个字都不许写；
 *   2. 同一个登录只是 token 轮换 → 允许写回（否则又会「十分钟就过期」）。
 */

const WORKER = fileURLToPath(new URL('../vendor/worker.py', import.meta.url))

const PROBE = String.raw`
import importlib.util, json, sys

spec = importlib.util.spec_from_file_location("xy_worker", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

class Cookie:
    def __init__(self, name, value):
        self.name, self.value, self.domain, self.path = name, value, ".goofish.com", "/"

class Jar:
    def __init__(self, items):
        self._items = [Cookie(n, v) for n, v in items]
    def __iter__(self):
        return iter(self._items)
    def get(self, name, default=""):
        for cookie in self._items:
            if cookie.name == name:
                return cookie.value
        return default

class Http:
    def __init__(self, items):
        self.cookies = Jar(items)

class Session:
    def __init__(self, items, identity):
        self.http = Http(items)
        self.cookie_records = [
            {"name": n, "value": v, "domain": ".goofish.com", "path": "/"} for n, v in items
        ]
        self._dsh_cookie_identity = identity

payload = json.loads(sys.argv[2])
items = list(payload["cookies"].items())
session = Session(items, tuple(payload["identity"]))
mod._persist_cookies(session)
flat, digest = mod._read_cookie_state()
print(json.dumps({"ok": True, "flat": flat, "digest": digest}, ensure_ascii=False))
`

function uvAvailable() {
  const probe = spawnSync('uv', ['--version'], { encoding: 'utf8', windowsHide: true })
  return probe.status === 0
}

function setupHome(cookies) {
  const home = mkdtempSync(join(tmpdir(), 'xianyu-cookie-guard-'))
  mkdirSync(join(home, '.goofish-cli'), { recursive: true })
  writeFileSync(
    join(home, '.goofish-cli', 'cookies.json'),
    JSON.stringify(cookies.map(([name, value]) => ({ name, value, domain: '.goofish.com', path: '/' }))),
    'utf8',
  )
  const script = join(home, 'probe.py')
  writeFileSync(script, PROBE, 'utf8')
  return { home, script, cookieFile: join(home, '.goofish-cli', 'cookies.json') }
}

function runProbe({ home, script }, payload) {
  const result = spawnSync(
    'uv',
    ['run', '--with', 'goofish-cli', 'python', script, WORKER, JSON.stringify(payload)],
    {
      encoding: 'utf8',
      windowsHide: true,
      env: {
        ...process.env,
        HOME: home,
        USERPROFILE: home,
        NO_COLOR: '1',
        PYTHONIOENCODING: 'utf-8',
        GOOFISH_NO_CHROME_BOOTSTRAP: '1',
      },
    },
  )
  const line = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || ''
  try {
    return JSON.parse(line)
  } catch {
    throw new Error(`probe 没有返回 JSON：${result.stdout}\n${result.stderr}`)
  }
}

test('a stale session must never overwrite a freshly scanned login', { skip: !uvAvailable() && 'uv 不可用' }, () => {
  const env = setupHome([
    ['unb', 'U1'],
    ['cookie2', 'NEW_SESSION'],
    ['_m_h5_tk', 'newtoken'],
    ['tracknick', '新登录'],
  ])
  const out = runProbe(env, {
    // 旧会话：同一个账号，但 cookie2 是上一次登录的
    cookies: { unb: 'U1', cookie2: 'OLD_SESSION', _m_h5_tk: 'oldtoken' },
    identity: ['U1', 'OLD_SESSION'],
  })
  assert.equal(out.ok, true)
  // 盘上必须还是新登录：cookie2 / token / 昵称都没被旧会话改掉
  assert.equal(out.flat.cookie2, 'NEW_SESSION', '旧会话不得改掉新登录的 session')
  assert.equal(out.flat._m_h5_tk, 'newtoken', '旧会话不得把过期 token 写回')
  assert.equal(out.flat.tracknick, '新登录')
})

test('token rotation on the same login is still persisted', { skip: !uvAvailable() && 'uv 不可用' }, () => {
  const env = setupHome([
    ['unb', 'U1'],
    ['cookie2', 'SAME_SESSION'],
    ['_m_h5_tk', 'oldtoken'],
  ])
  const out = runProbe(env, {
    cookies: { unb: 'U1', cookie2: 'SAME_SESSION', _m_h5_tk: 'rotated-token' },
    identity: ['U1', 'SAME_SESSION'],
  })
  assert.equal(out.ok, true)
  assert.equal(out.flat._m_h5_tk, 'rotated-token', '同一登录的 token 轮换必须落盘，否则十分钟就过期')
  assert.equal(out.flat.cookie2, 'SAME_SESSION')
})

test('a logged-out state is not resurrected by a stale session', { skip: !uvAvailable() && 'uv 不可用' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'xianyu-cookie-gone-'))
  mkdirSync(join(home, '.goofish-cli'), { recursive: true })
  const script = join(home, 'probe.py')
  writeFileSync(script, PROBE, 'utf8')
  const out = runProbe({ home, script }, {
    cookies: { unb: 'U1', cookie2: 'OLD_SESSION', _m_h5_tk: 'oldtoken' },
    identity: ['U1', 'OLD_SESSION'],
  })
  assert.equal(out.ok, true)
  // 文件不存在时不允许写回：否则「退出登录」会被后台进程偷偷恢复。
  assert.equal(out.flat && Object.keys(out.flat).length, 0, 'cookies.json 不该被创建')
  assert.throws(() => readFileSync(join(home, '.goofish-cli', 'cookies.json')))
})

// ---- 扫码登录的判定与写盘顺序 ----

const LOGIN_PROBE = String.raw`
import importlib.util, json, sys

spec = importlib.util.spec_from_file_location("xy_worker", sys.argv[1])
mod = importlib.util.module_from_spec(spec)
spec.loader.exec_module(mod)

guest = [{"name": "cookie2", "value": "guest"}, {"name": "_m_h5_tk", "value": "guest"}]
logged_in = guest + [{"name": "unb", "value": "U1"}]
changed = [{"name": "cookie2", "value": "guest"}, {"name": "_m_h5_tk", "value": "guest"}, {"name": "unb", "value": "U2"}]

ordered = mod._prefer_goofish([
    {"name": "cookie2", "value": "from-taobao", "domain": ".taobao.com", "path": "/"},
    {"name": "cookie2", "value": "from-goofish", "domain": ".goofish.com", "path": "/"},
    {"name": "unb", "value": "U", "domain": "", "path": "/"},
])
print(json.dumps({
    "ok": True,
    "guest_ready": mod._login_cookies_ready(guest, None),
    "logged_in_ready": mod._login_cookies_ready(logged_in, None),
    "unchanged_unb": mod._login_cookies_ready(logged_in, {"unb": "U1"}),
    "changed_unb": mod._login_cookies_ready(changed, {"unb": "U1"}),
    "preferred": [r["value"] for r in ordered],
}, ensure_ascii=False))
`

test('only a new unb counts as a successful scan, and goofish cookies win', { skip: !uvAvailable() && 'uv 不可用' }, () => {
  const home = mkdtempSync(join(tmpdir(), 'xianyu-login-gate-'))
  const script = join(home, 'login_probe.py')
  writeFileSync(script, LOGIN_PROBE, 'utf8')
  const result = spawnSync('uv', ['run', '--with', 'goofish-cli', 'python', script, WORKER], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, HOME: home, USERPROFILE: home, NO_COLOR: '1', PYTHONIOENCODING: 'utf-8' },
  })
  const line = String(result.stdout || '').trim().split(/\r?\n/).filter(Boolean).pop() || ''
  const out = JSON.parse(line)

  // 游客态也有 cookie2 / _m_h5_tk，不能当成登录成功。
  assert.deepEqual(out.guest_ready, [false, '尚未登录（没有 unb）'])
  assert.deepEqual(out.logged_in_ready, [true, ''])
  // unb 没变 = 手机上还没确认，不能关窗口
  assert.equal(out.unchanged_unb[0], false)
  assert.match(out.unchanged_unb[1], /unb 未变化/)
  assert.equal(out.changed_unb[0], true)
  // 同名 cookie 必须让 .goofish.com 的排最后（摊平成 {name: value} 时它才生效）
  assert.equal(out.preferred[1], 'from-taobao')
  assert.equal(out.preferred[2], 'from-goofish')
})
