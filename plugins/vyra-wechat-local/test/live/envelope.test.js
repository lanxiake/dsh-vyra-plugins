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
  // 码优先：`exited` 是客户端侧的码，原文 `code=1, signal=null` 对用户没有意义，
  // 换一句人话；码本身（页面据此决策）一字不改。
  assert.deepEqual(envelopeFromError(err), {
    ok: false,
    error_code: 'exited',
    detail: '微信侧车已退出',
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

// ---------------------------------------------------------------------------
// `err.code` 是权威：message 被改写过也不能把明确的码吞成 internal_error
//
// `data.js` 的 `once()` 会给侧车错误的 message 前面补一句上下文（「读取会话列表失败」），
// 补完就不再以 `ERROR: ` 开头。只按 message 判码的话，侧车没运行 / 超时这类**没有信封**的
// 失败会掉进 internal_error 兜底，页面于是显示「工具内部出错（多半是 bug）」——把一个
// 「去设置页点启动」的提示变成让用户去反馈 bug。
// ---------------------------------------------------------------------------

test('message 被补过上下文时，not_running 仍还原成 not_running', () => {
  const err = new SidecarError('侧车未运行（读取会话列表）', { code: 'not_running' })
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'not_running')
  assert.equal(out.detail, '微信侧车没在运行', '给用户一句人话，而不是内部原文')
})

test('timeout 不会因为 message 被改写而变成 internal_error', () => {
  const err = new SidecarError('侧车在 30000ms 内没有回应（读取「wxid_a」的历史）', { code: 'timeout' })
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'timeout')
  assert.match(out.detail, /侧车在 30000ms 内没有回应/, '认不出的客户端码仍保留原文')
})

test('侧车的码（bad_args 之外那三个）按码表补齐 stage 与建议', () => {
  const notFound = envelopeFromError(new SidecarError('找不到这个会话（读取历史）', { code: 'target_not_found' }))
  assert.equal(notFound.error_code, 'target_not_found')
  assert.equal(notFound.stage, 'target')
  assert.ok(notFound.suggestion)
  const env = envelopeFromError(new SidecarError('环境没就绪（读取会话列表）', { code: 'env_not_ready' }))
  assert.equal(env.error_code, 'env_not_ready')
  assert.equal(env.stage, 'env')
  assert.ok(env.suggestion)
})

test('tool_error 仍然交给 message 解析（码本身没有信息量）', () => {
  // `data.js` 上一层补了上下文时，message 以补语结尾，`ERROR: ` 前缀仍在开头——
  // 这种「前缀在、后缀多」的文本依旧要解析出侧车的码。
  const err = new SidecarError('ERROR: EnvError: 环境前置检查未通过：微信未运行（读取会话列表）', { code: 'tool_error' })
  assert.equal(envelopeFromError(err).error_code, 'env_not_ready')
})

test('信封对象优先于 err.code（信封自带最权威的码）', () => {
  const err = new SidecarError('ignored', { code: 'not_running' })
  Object.assign(err, ENVELOPE)
  assert.deepEqual(envelopeFromError(err), ENVELOPE)
})

// ---------------------------------------------------------------------------
// 侧车的失败信封**挂在异常上**（`media.js` 的 `failureOf` / `data.js` 的 `failureError`）
//
// 回归：以前只要信封里带了 `suggestion`，`envelopeFromError` 的第 1 步就当它是「抛出来的信封」
// 直接收下——`error_code` 是拿回来了，可 `stage` 丢了、`err.error_code` 这条更具体的码被
// `err.code`（`tool_error`）盖过。媒体路由因此把 `env_not_ready` 回成了 500。
// ---------------------------------------------------------------------------

test('异常上挂着的信封：error_code 优先于 err.code 的 tool_error', () => {
  const err = new SidecarError('图片 AES 密钥还没抓过', { code: 'tool_error' })
  err.error_code = 'env_not_ready'
  err.suggestion = '先在微信里点开一张图'
  err.stage = 'media'
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'env_not_ready', '工具层的 tool_error 不能盖过侧车的具体码')
  assert.equal(out.stage, 'media')
  // 媒体场景的 suggestion 走码表那句（更像「下一步做什么」）；侧车原话另存，不丢。
  assert.equal(out.suggestion_original, '先在微信里点开一张图', '异常自带的建议不能丢')
})

test('异常上挂着信封、但没有自带 suggestion 时，按码表补一句', () => {
  const err = new SidecarError('图没落到本地', { code: 'tool_error' })
  err.error_code = 'image_missing'
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'image_missing')
  assert.equal(out.detail, '图没落到本地')
})

// 挂着的 `error_code` **只盖过 `tool_error`**（复审 I4）：它不许顶掉已经认得出的客户端码，
// 也不许把异常自带的 suggestion 丢掉。
test('挂着的码不顶掉认得出的客户端码（not_running 仍给可读 detail）', () => {
  const err = new SidecarError('侧车进程不在了', { code: 'not_running' })
  err.error_code = 'env_not_ready'
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'not_running', `认出得的客户端码优先：${out.error_code}`)
  assert.equal(out.detail, '微信侧车没在运行', `可读的 detail 不能被顶掉：${out.detail}`)
})

test('挂着的 tool_error / internal_error 不丢 suggestion', () => {
  for (const carried of ['tool_error', 'internal_error']) {
    const err = new SidecarError('工具内部出错', { code: carried === 'tool_error' ? 'tool_error' : 'internal_error' })
    err.error_code = carried
    err.suggestion = '重启微信后重试'
    const out = envelopeFromError(err)
    assert.equal(out.suggestion, '重启微信后重试', `${carried} 的 suggestion 被丢了：${JSON.stringify(out)}`)
  }
})

test('媒体场景：码表那句更像「下一步」，侧车原话另存不丢', () => {
  const err = new SidecarError('图片 AES 密钥还没抓过', { code: 'tool_error' })
  err.error_code = 'env_not_ready'
  err.stage = 'media'
  err.suggestion = '运行 wechat-mcp.exe --image-key'
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'env_not_ready')
  assert.equal(out.stage, 'media')
  assert.doesNotMatch(out.suggestion, /wechat-mcp\.exe/u, `媒体场景该用码表那句：${out.suggestion}`)
  assert.equal(out.suggestion_original, '运行 wechat-mcp.exe --image-key', '侧车原话不能丢')
})

test('bad_args 的那句「怎么办」不许被吞：本仓库自己抛的（终审 C6）', () => {
  // `rpc.js` / `time-range.js` 的 `badArgs(detail, suggestion)` 抛的是普通 Error + `code`。
  // 以前 envelopeFromError 对 `bad_args` 一律 `return null`，于是页面上只剩「这两个日期用不了：
  // …」，办法那一句没了（超长范围的「最多 400 天，分成几段看」就是这样丢的）。
  const err = new Error('这段时间有 4018 天，超过了 400 天的上限')
  err.code = 'bad_args'
  err.suggestion = '自定义范围最多 400 天：它会去扫这期间每一张会话表，再长就等不完了。'
  const out = envelopeFromError(err)
  assert.equal(out.error_code, 'bad_args')
  assert.match(out.detail, /4018 天/u)
  assert.match(String(out.suggestion), /400 天/u, `bad_args 的 suggestion 被吞了：${JSON.stringify(out)}`)
  assert.match(String(out.suggestion), /会话表/u)
})
