// 侧车信封还原：Task 5 的 data 层会直接 import 这几个纯函数，所以单独测它们。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { envelopeFromError, isErrorEnvelope, parseErrorText, pickEnvelope } from '../../lib/live/envelope.js'
import { SidecarError } from '../../lib/sidecar.js'

const ENVELOPE = {
  ok: false,
  error_code: 'env_not_ready',
  detail: '微信未运行',
  suggestion: '先打开微信并登录',
  stage: 'env',
}

test('isErrorEnvelope 只认真是的失败信封', () => {
  assert.equal(isErrorEnvelope(ENVELOPE), true)
  assert.equal(isErrorEnvelope({ ok: true }), false)
  assert.equal(isErrorEnvelope([ENVELOPE]), false)
  assert.equal(isErrorEnvelope(null), false)
  assert.equal(isErrorEnvelope('{"ok":false}'), false)
})

test('pickEnvelope 只留标准字段，ok 固定 false', () => {
  assert.deepEqual(pickEnvelope({ ...ENVELOPE, secret: 'x' }), ENVELOPE)
})

test('parseErrorText 接受信封 JSON，拒绝别的文本', () => {
  assert.deepEqual(parseErrorText(JSON.stringify(ENVELOPE)), ENVELOPE)
  assert.equal(parseErrorText('侧车未运行'), null)
  assert.equal(parseErrorText('ERROR: EnvError: 微信未运行'), null)
  assert.equal(parseErrorText('{"ok":true,"data":{}}'), null)
  assert.equal(parseErrorText(null), null)
})

test('SidecarError 里的信封被还原，suggestion 与 stage 都在', () => {
  const err = new SidecarError(JSON.stringify(ENVELOPE), { code: 'tool_error' })
  assert.deepEqual(envelopeFromError(err), ENVELOPE)
})

test('不带信封的 SidecarError 用它自己的 code', () => {
  const err = new SidecarError('侧车进程退出（code=1, signal=null）', { code: 'exited' })
  assert.deepEqual(envelopeFromError(err), {
    ok: false,
    error_code: 'exited',
    detail: '侧车进程退出（code=1, signal=null）',
  })
})

test('抛出的直接是信封对象时也认', () => {
  assert.deepEqual(envelopeFromError(ENVELOPE), ENVELOPE)
})

test('其它异常兜底成 internal_error', () => {
  assert.deepEqual(envelopeFromError(new Error('炸了')), {
    ok: false,
    error_code: 'internal_error',
    detail: '炸了',
  })
  assert.equal(envelopeFromError('字符串错误').ok, false)
})
