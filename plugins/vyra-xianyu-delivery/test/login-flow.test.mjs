import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * 2026-12-03 现场：扫码登录完成后，面板仍然「登录已过期，无法刷新」。
 *
 * 两个独立原因，缺一条修都还是会复发：
 *   A. 旧会话把 cookies.json 写回，覆盖掉刚扫到的新登录（行为测试见 cookie-guard.test.mjs）；
 *   B. 扫码流程「看到 unb 就算成功」——那时 session 还没落定，登录态当然还是过期。
 *
 * 这里约束源码契约，防止以后被改回去。
 */

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')
const CLI = readFileSync(fileURLToPath(new URL('../lib/cli.js', import.meta.url)), 'utf8')
const WORKER = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')

/**
 * 取出 Python 里一个顶层函数/类的源码片段（到下一个顶层定义为止）。
 * 不要用「函数签名 + 固定空行数」去写死匹配——worker.py 加了类型标注或
 * docstring 之后，那种正则就会静默变成空字符串，测试假失败。
 */
function slicePyFunc(src, startPattern) {
  const i = src.search(startPattern)
  if (i < 0) return ''
  return src.slice(i).split(/\n(?=def |async def |class )/)[0]
}

test('扫码登录期间关掉自动刷新（否则会用旧 cookie 覆盖新登录）', () => {
  const start = INDEX.match(/function startLogin\(timeoutSeconds = 180\)\s*\{([\s\S]*?)\n  \}\n/)
  assert.ok(start, '找不到 startLogin')
  const body = start[1]
  assert.match(body, /cli\.setLoginInFlight\?\.\(true\)/, '开扫码前必须挂起自动刷新')
  const exit = body.match(/child\.on\('exit', \(\) => \{([\s\S]*?)\n    \}\)/)?.[1] || ''
  assert.match(exit, /cli\.setLoginInFlight\?\.\(false\)/, '登录进程退出后必须恢复自动刷新')
  const cancel = INDEX.match(/function cancelLogin\(\)\s*\{([\s\S]*?)\n  \}/)?.[1] || ''
  assert.match(cancel, /cli\.setLoginInFlight\?\.\(false\)/, '取消登录也要恢复自动刷新')
  // cli 侧真的拦住了续期。两处都要检查：
  //   run() 的快速短路（不进入续期），以及 renew() 自己再拦一次
  //   （保活 tick 这类不经过 run() 的调用方也必须被挡住）。
  assert.match(CLI, /if \(!hasCookies\(\) \|\| refreshSuspended \|\| cooldownLeft\(\) > 0\) throw err/,
    'cli 必须在挂起时放弃自动续期')
  assert.match(CLI, /if \(refreshSuspended\) throw Object\.assign\(new Error\(`扫码登录进行中/,
    'renew() 本身也必须拒绝在扫码期间续期')
})

test('扫码结果必须带 verified，未生效时要告诉用户', () => {
  assert.match(INDEX, /verified:\s*msg\.verified !== false/, 'done 分支必须记录 verified')
  assert.match(INDEX, /扫码成功，但登录态还没生效/, '未生效时必须给出可读原因')
})

test('登录后清掉旧 IM token 并把缺少的昵称补齐', () => {
  const catchUp = INDEX.match(/async function catchUpAfterLogin\(unb = ''\)\s*\{([\s\S]*?)\n  \}/)?.[1] || ''
  assert.ok(catchUp, '找不到 catchUpAfterLogin')
  assert.match(catchUp, /im_token\.json/, '登录后必须清 im_token.json，否则 /reg 还在用旧 token')
  assert.match(catchUp, /enrichChatNicks\(/, '登录后要补会话昵称')
  // 先确认登录态再重连：面板不该等 IM 重连那么久才看到结果
  assert.ok(
    catchUp.indexOf('authSnapshot({ force: true })') < catchUp.indexOf('await restartIm()'),
    '必须先 authSnapshot 再 restartIm',
  )
})

test('token 层过期不算「登录已过期」，也不再让用户白扫一次码', () => {
  assert.match(WORKER, /_SESSION_EXPIRED_MARKERS\s*=/, '必须把会话层和 token 层分开')
  assert.match(WORKER, /_TOKEN_EXPIRED_MARKERS\s*=/, '必须有 token 层的标记')
  assert.doesNotMatch(
    WORKER.match(/_SESSION_EXPIRED_MARKERS = \(([\s\S]*?)\)/)?.[1] || '',
    /TOKEN_EXOIRED/,
    'token 过期不能算登录过期',
  )
  // worker.py 的 status 带返回类型标注和长 docstring，不能用 `def status()` 死写；
  // 按「从这个 def 到下一个顶层 def」整段取，才跟得上函数演进而不会假失败。
  const statusStart = WORKER.search(/def status\(\)/)
  const statusBody = statusStart >= 0
    ? WORKER.slice(statusStart).split(/\n(?=def |async def |class )/)[0]
    : ''
  assert.ok(statusBody.length > 0, '找不到 worker.py 的 status()')
  assert.match(statusBody, /state = "unknown"/, 'token 层失效归到 unknown，交给原地续期')
  assert.match(statusBody, /token_expired/, '必须回报 token_expired 供上层重试')
  // index.js 侧：token 过期再问一次，别急着报过期
  assert.match(INDEX, /s\?\.token_expired/, 'index.js 必须识别 token_expired 并重试一次')
})

test('扫码要等站点落定并验证，不能「看到 unb 就写盘」', () => {
  const login = WORKER.match(/async def _login_qr\(timeout: int = 180\)[\s\S]*?\n        finally:/)?.[0] || ''
  assert.ok(login, '找不到 _login_qr')
  assert.match(login, /_wait_login_effective\(/, '写盘前必须等登录态真正生效')
  assert.match(login, /"verified": bool\(verified\)/, 'done 事件必须带 verified')
  // 先验证再写盘：顺序反了就还是会把半成品写进 cookies.json
  assert.ok(
    login.indexOf('_wait_login_effective(') < login.indexOf('write_cookies_json('),
    '必须先验证再写 cookies.json',
  )
  assert.match(WORKER, /def _wait_login_effective\(/, '缺少登录态验证实现')
  assert.match(WORKER, /_probe_login\(/, '验证必须真的打一次接口')
})

test('刷新既有校验也有 CAS，绝不覆盖新登录', () => {
  // 按「def 到下一个顶层 def」取函数体，别用死写的参数签名或空行数量。
  const refresh = slicePyFunc(WORKER, /async def _refresh_session_once\(/)
  assert.ok(refresh, '找不到 _refresh_session_once')
  assert.match(refresh, /save_cookies_if_unchanged\(path, fresh, startup_digest\)/, '刷新写回必须带 CAS')
  assert.match(refresh, /probe\["ok"\]/, '刷新后必须验证，别把失效 cookie 写回去当成功')
  assert.match(refresh, /刷新后账号变了/, '刷新不能把账号换掉')
})

test('cookie 写回有登录身份守卫', () => {
  const persist = slicePyFunc(WORKER, /def _persist_cookies\(/)
  assert.ok(persist, '找不到 _persist_cookies')
  assert.match(persist, /_dsh_cookie_identity/, '写回前必须比对登录身份')
  assert.match(persist, /save_cookies_if_unchanged\(path, records, disk_digest\)/, '写回必须 CAS')
  assert.match(WORKER, /_prefer_goofish\(/, '同名 cookie 必须优先 .goofish.com')
})
