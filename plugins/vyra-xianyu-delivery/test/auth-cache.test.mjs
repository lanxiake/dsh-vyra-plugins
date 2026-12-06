import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * 现场问题：扫码成功后面板仍显示「登录已过期」。
 *
 * 根因在 index.js 的登录 done 分支：它调用 authSnapshot() 拿昵称去归档，
 * 但 authSnapshot 有 30 秒缓存，此刻缓存里还是扫码前的 expired，
 * 于是既把过期态喂给界面，又把旧昵称写进归档。
 *
 * 这里直接约束源码契约：扫码成功后必须强制刷新登录态。
 * （authSnapshot 的缓存逻辑本身有 auth-cache.test.mjs 覆盖行为。）
 */

const INDEX = readFileSync(fileURLToPath(new URL('../index.js', import.meta.url)), 'utf8')

test('authSnapshot 支持 force 参数并在 force 时跳过缓存', () => {
  assert.match(
    INDEX,
    /async function authSnapshot\(\{[^}]*force[^}]*\}\s*=\s*\{\}\)/,
    'authSnapshot 必须接受 { force } 选项',
  )
  assert.match(
    INDEX,
    /if\s*\(!force\s*&&\s*!authCache\.loading[\s\S]{0,80}?\)\s*return authCache/,
    'force 为真时必须绕过 30 秒缓存',
  )
})

test('扫码完成的 done 分支强制刷新登录态', () => {
  // 取出 done 分支那几行
  const m = INDEX.match(/msg\.event === 'done'\)\s*\{([\s\S]*?)\n\s*\}\s*else if/)
  assert.ok(m, '找不到登录 done 分支')
  const body = m[1]
  assert.match(body, /authSnapshot\(\s*\{\s*force:\s*true\s*\}\s*\)/,
    'done 分支必须用 authSnapshot({ force: true })，否则会复用扫码前的过期缓存')
})
