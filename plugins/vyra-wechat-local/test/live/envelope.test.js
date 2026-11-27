// 侧车信封还原：Task 5 的 data 层会直接 import 这几个纯函数，所以单独测它们。
//
// 两条文本来路都要覆盖：
//   1. 工具返回 `_fail()` dict → 侧车包成 JSON 文本；
//   2. 工具抛异常 → `sidecar.py` 拼 `ERROR: <类型名>: <detail>`（**大多数失败的真实形态**）。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  envelopeFromError,
  isErrorEnvelope,
  parseErrorText,
  pickEnvelope,
  STAGE_BY_CODE,
  FIX_SUGGESTIONS,
} from '../../lib/live/envelope.js'
import { SidecarError } from '../../lib/sidecar.js'

const ENVELOPE = {
  ok: false,
  error_code: 'env_not_ready',
  detail: '微信未运行',
  suggestion: '先打开微信并登录',
  stage: 'env',
}

// `app.py:format_tool_error()` 的真实产物：`f"ERROR: {type(exc).__name__}: {detail}"`
const ERROR_ENV = 'ERROR: EnvError: 环境前置检查未通过：微信未运行'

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

test('parseErrorText 接受信封 JSON', () => {
  assert.deepEqual(parseErrorText(JSON.stringify(ENVELOPE)), ENVELOPE)
  assert.equal(parseErrorText('{"ok":true,"data":{}}'), null)
  assert.equal(parseErrorText(null), null)
})

test('parseErrorText 认得 ERROR: 形态，并按类型名给出 env_not_ready', () => {
  const parsed = parseErrorText(ERROR_ENV)
  assert.equal(parsed.ok, false)
  assert.equal(parsed.error_code, 'env_not_ready')
  assert.equal(parsed.stage, 'env')
  assert.equal(parsed.detail, '环境前置检查未通过：微信未运行')
  assert.equal(parsed.suggestion, FIX_SUGGESTIONS.env_not_ready)
})

test('ERROR: 里的 EnvError 前缀就是 env_not_ready，不论 detail 措辞', () => {
  for (const text of [
    'ERROR: EnvError: 未能从微信进程内存取到数据库密钥',
    'ERROR: EnvError: 未找到微信 4.x 数据目录',
    'ERROR: EnvError: LUMII_WECHAT_ACCOUNT=wxid_x 未匹配到账号数据目录',
  ]) {
    assert.equal(parseErrorText(text).error_code, 'env_not_ready', text)
  }
})

test('未知类型名但 detail 能认的，按 detail 归码', () => {
  assert.equal(parseErrorText('ERROR: RuntimeError: 未找到会话「小王」').error_code, 'internal_error')
  assert.equal(parseErrorText('ERROR: ValueError: text 为空').error_code, 'internal_error')
})

test('app.py 更具体的分支不会被通用规则抢走；建议不得指向会话列表', () => {
  // 上游 _code_of 会把这几条各归各的码；我们不搬那些码，但**必须**落 internal_error，
  // 绝不能判成 target_not_found —— 那会给用户一句「请先用会话列表工具确认名字」的错建议。
  for (const detail of ['菜单里未找到「发送」', '未找到要引用的消息']) {
    const parsed = parseErrorText(`ERROR: WeirdError: ${detail}`)
    assert.equal(parsed.error_code, 'internal_error', detail)
    assert.equal(parsed.stage, 'internal', detail)
    assert.equal(parsed.detail, detail, detail)
    assert.doesNotMatch(parsed.suggestion, /list_sessions|会话列表/, detail)
  }
})

test('环境未就绪的文案在类型名不认识时仍归 env_not_ready（上游先查这条）', () => {
  const out = envelopeFromError(new SidecarError('ERROR: OSError: 未找到微信 4.x 数据目录', { code: 'tool_error' }))
  assert.equal(out.error_code, 'env_not_ready')
  assert.equal(out.stage, 'env')
  assert.equal(out.detail, '未找到微信 4.x 数据目录')
})

test('单字 *Error 类型名不被吞进 detail（防旧正则回归）', () => {
  // 旧的正则 `/(...Error|UnknownTalker)\s*:/` 会把 `ValueError:` 读成类型 `Value`，
  // 于是 detail 里多出 `Error: ` 前缀。这条用例专门钉住类型名被正确剥离。
  const parsed = parseErrorText('ERROR: ValueError: 无法解析响应')
  assert.equal(parsed.error_code, 'internal_error')
  assert.equal(parsed.detail, '无法解析响应')
  assert.doesNotMatch(parsed.detail, /Error/)
})

test('不以 Error 结尾的类型名（UnknownTalker）也整体剥离', () => {
  // 旧正则里 `UnknownTalker` 是**显式**列出的特例；换任何别的无 *Error 后缀类型都会漏。
  const parsed = parseErrorText('ERROR: SomeThing: 奇怪的内部状态')
  assert.equal(parsed.detail, '奇怪的内部状态')
  assert.equal(parsed.error_code, 'internal_error')
})

test('认不出的 ERROR: 形态落到 internal_error，原文一个字不丢', () => {
  const text = 'ERROR: KeyError: 某个谁也没预料到的内部结构缺字段'
  const parsed = parseErrorText(text)
  assert.equal(parsed.error_code, 'internal_error')
  assert.equal(parsed.stage, 'internal')
  assert.equal(parsed.detail, '某个谁也没预料到的内部结构缺字段')
})

test('stage 对五个码都有映射，且没有多余码', () => {
  assert.deepEqual(STAGE_BY_CODE, {
    env_not_ready: 'env',
    target_not_found: 'target',
    bad_args: 'args',
    not_archived: 'data',
    internal_error: 'internal',
  })
  assert.deepEqual(Object.keys(FIX_SUGGESTIONS).sort(), Object.keys(STAGE_BY_CODE).sort())
})

test('SidecarError 里的 JSON 信封被还原，suggestion 与 stage 都在', () => {
  const err = new SidecarError(JSON.stringify(ENVELOPE), { code: 'tool_error' })
  assert.deepEqual(envelopeFromError(err), ENVELOPE)
})

test('真实的 SidecarError（ERROR: 形态）还原出 error_code 与非空 stage', () => {
  // 这就是 format_tool_error 实际送出去的那一行。
  const err = new SidecarError(ERROR_ENV, { code: 'tool_error' })
  const out = envelopeFromError(err)
  assert.equal(out.ok, false)
  assert.equal(out.error_code, 'env_not_ready')
  assert.ok(out.stage && out.stage.length > 0, 'stage 不能为空')
  assert.equal(out.stage, 'env')
  assert.equal(out.detail, '环境前置检查未通过：微信未运行')
  assert.ok(out.suggestion && out.suggestion.length > 0, 'suggestion 不能为空')
})

test('EnvError 的 hint 跟在空行后面也不影响归码', () => {
  const withHint = 'ERROR: EnvError: 未能从微信进程内存取到数据库密钥\n\n先打开微信并点开一个会话'
  const out = envelopeFromError(new SidecarError(withHint, { code: 'tool_error' }))
  assert.equal(out.error_code, 'env_not_ready')
  assert.match(out.detail, /数据库密钥/)
})

test('完全不认识的文本：internal_error + 原文保留', () => {
  const err = new SidecarError('ERROR: WeirdThing: 完全没见过的失败形态', { code: 'tool_error' })
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'internal_error')
  assert.equal(out.stage, 'internal')
  assert.equal(out.detail, '完全没见过的失败形态')
})

test('不是 ERROR: 也不是 JSON 的 SidecarError 用自己的 code', () => {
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

test('其它异常兜底成 internal_error，原文保留', () => {
  assert.deepEqual(envelopeFromError(new Error('炸了')), {
    ok: false,
    error_code: 'internal_error',
    detail: '炸了',
  })
  assert.equal(envelopeFromError('字符串错误').ok, false)
})

test('没有 message 的对象也给出可读的 detail', () => {
  assert.deepEqual(envelopeFromError({ code: 'weird' }), {
    ok: false,
    error_code: 'weird',
    detail: '[object Object]',
  })
  assert.deepEqual(envelopeFromError({}), { ok: false, error_code: 'internal_error', detail: '[object Object]' })
})
