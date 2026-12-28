/**
 * 第十一轮反馈回归：
 *   1. 关掉光标显示后，自动缩放 / 点击涟漪 / 点击音仍要按点击工作：
 *      光标遥测不能跟着「显示光标」一起关掉
 *   2. 截图翻译在只读 messages、不读 options.system 的模型适配器（如 vyra-free）
 *      下也能拿到翻译指令，并且留足 max_tokens，不再报「模型没有返回译文」
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { __test as hostTest } from '../index.js'

const here = path.dirname(fileURLToPath(import.meta.url))
const root = path.join(here, '..')
const source = readFileSync(path.join(root, 'src', 'client.body.js'), 'utf8')
const host = readFileSync(path.join(root, 'index.js'), 'utf8')

function contextFor(llm) {
  const services = {
    llm,
    agentDefaultModel: { currentSelection: () => ({ provider: 'vyra-free', model: 'kilo-auto/free' }) },
    settings: { provider: 'vyra-free', model: 'kilo-auto/free' },
  }
  return { get: name => services[name] }
}

function toStream(chunks) {
  return (async function* () {
    for (const chunk of chunks) yield chunk
  })()
}

function mockLlm(respond) {
  const calls = []
  const llm = {
    async prepareCall(config, signal, configure) {
      const controls = configure(
        { maxTokens: config.maxTokens, temperature: config.temperature },
        { reasoning: { efforts: [{ id: 'low' }, { id: 'high' }] } },
      )
      return {
        config: { provider: config.provider, model: config.model, ...controls },
        stream(options) {
          calls.push(options)
          return toStream(respond(options, calls.length))
        },
      }
    },
    stream(options) {
      calls.push(options)
      return toStream(respond(options, calls.length))
    },
  }
  return { llm, calls }
}

test('关掉光标显示后仍加载遥测，自动缩放 / 点击涟漪 / 点击音不受影响', () => {
  const start = source.indexOf('async function encodeRecording(')
  const end = source.indexOf('async function encodeClip(', start)
  const section = source.slice(start, end > start ? end : source.length)
  assert.match(
    section,
    /const cursorSamples = shiftCursorTrack\(manifest\.mouse, manifest\.firstWallMs\)/,
    '光标遥测仍被「显示光标」开关拦住',
  )
  assert.doesNotMatch(section, /cursorEnabled \? shiftCursorTrack/, 'cursorEnabled 仍控制遥测加载')
  assert.match(section, /const hasCursor = cursorSamples !== null/, '缺少遥测可用标记')
  assert.match(section, /const actions = hasCursor \? clickActions\(cursorSamples\) : \[\]/, '点击动作没有基于遥测生成')
  assert.match(section, /const shots = zoomEnabled && hasCursor/, '自动缩放没有基于遥测生成')
  assert.match(section, /const cursorImage = hasCursor && cursorEnabled \? await loadCursorImage\(effects\.cursorStyle === 'agent' \? 'agent' : 'default'\) : null/, '光标图片仍无条件加载')
  assert.match(section, /if \(hasCursor && \(cursorEnabled \|\| rippleStyle !== 'none'\)\)/, '只画涟漪时没有调用绘制函数')
  assert.match(section, /clicks: clickSound && hasCursor \? actions\.filter\(action => !action\.dragged\) : \[\]/, '点击音没有基于遥测生成')
  assert.match(section, /const rippleClicks = hasCursor \? actions\.filter\(action => !action\.dragged\) : \[\]/, '涟漪点击没有基于遥测生成')
})

test('翻译方向固定：纯中文翻成英文，其它语言翻成简体中文', async () => {
  assert.equal(hostTest.isMostlyChinese('截图翻译测试'), true)
  assert.equal(hostTest.isMostlyChinese('你好，世界！'), true)
  assert.equal(hostTest.isMostlyChinese('Hello world'), false)
  assert.equal(hostTest.isMostlyChinese('Hello 你好'), false)
  assert.equal(hostTest.isMostlyChinese('12345'), false)
  assert.match(hostTest.translationInstruction('你好'), /翻译成英文/)
  assert.match(hostTest.translationInstruction('Hello'), /翻译成简体中文/)

  for (const [text, wanted] of [['你好世界', /英文/], ['Hello world', /简体中文/]]) {
    const { llm } = mockLlm((options) => {
      const system = options.messages.find(message => message.role === 'system')
      const instruction = system.content.map(block => block.text).join('')
      assert.match(instruction, wanted, '方向不对：' + text)
      return [
        { type: 'text-delta', text: text === '你好世界' ? 'Hello world' : '你好，世界' },
        { type: 'finish', reason: { kind: 'stop' } },
      ]
    })
    const result = await hostTest.translateWithModel(text, contextFor(llm))
    assert.ok(result.length > 0)
  }
})

test('翻译指令放进 messages 的 system 消息，不依赖会被适配器忽略的 options.system', async () => {
  const { llm, calls } = mockLlm((options) => {
    assert.equal(options.provider, 'vyra-free')
    assert.equal(options.model, 'kilo-auto/free')
    assert.equal('system' in options, false, '仍然依赖 options.system')
    const system = options.messages.find(message => message.role === 'system')
    assert.ok(system, 'messages 里缺少 system 消息')
    const systemText = system.content.map(block => block.text).join('')
    assert.match(systemText, /只输出译文本身/, 'system 消息里没有翻译指令')
    assert.ok(options.maxTokens >= 1024, 'maxTokens 太小，思考模型会只输出推理：' + options.maxTokens)
    return [
      { type: 'text-delta', text: '译文：截图翻译测试' },
      { type: 'block-end', block: { type: 'text', text: '截图翻译测试' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
  })
  const result = await hostTest.translateWithModel('截图翻译测试', contextFor(llm))
  assert.equal(result, '截图翻译测试')
  assert.equal(calls.length, 1)
  // prepareCall 里依然压低推理档位。
  assert.equal(calls[0].reasoningEffort, 'low')
})

test('第一轮模型只回推理/空内容时，第二轮把指令并进用户消息重试', async () => {
  const { llm, calls } = mockLlm((options, round) => {
    if (round === 1) {
      return [{ type: 'finish', reason: { kind: 'max-tokens' } }]
    }
    const user = options.messages.find(message => message.role === 'user')
    assert.ok(user, '第二轮缺少用户消息')
    const text = user.content.map(block => block.text).join('')
    assert.match(text, /只输出译文本身/, '第二轮没有把翻译指令并进用户消息')
    assert.match(text, /Retry me please/, '第二轮丢失了原文')
    assert.ok(options.maxTokens >= 4096, '第二轮没有给足 maxTokens：' + options.maxTokens)
    return [
      { type: 'text-delta', text: '请重试' },
      { type: 'finish', reason: { kind: 'stop' } },
    ]
  })
  const result = await hostTest.translateWithModel('Retry me please', contextFor(llm))
  assert.equal(result, '请重试')
  assert.equal(calls.length, 2)
  assert.equal(calls[0].messages[0].role, 'system')
  assert.equal(calls[1].messages[0].role, 'user')
})

test('没有 prepareCall 时走 llm.stream 兜底，同样带指令和低温', async () => {
  const calls = []
  const llm = {
    stream(options) {
      calls.push(options)
      return toStream([
        { type: 'text-delta', text: '“只输出译文”' },
        { type: 'finish', reason: { kind: 'stop' } },
      ])
    },
  }
  const result = await hostTest.translateWithModel('Only translation output', contextFor(llm))
  assert.equal(result, '只输出译文')
  assert.equal(calls.length, 1)
  assert.equal(calls[0].temperature, 0.2)
  assert.ok(calls[0].maxTokens >= 1024)
  assert.equal('system' in calls[0], false)
  assert.equal(calls[0].messages[0].role, 'system')
})

test('只有 block-end 整块文本的适配器也能拿到译文', async () => {
  const { llm } = mockLlm(() => [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'block-end', index: 0, block: { type: 'text', text: '开始录制' } },
    { type: 'finish', reason: { kind: 'stop' } },
  ])
  const result = await hostTest.translateWithModel('Start recording', contextFor(llm))
  assert.equal(result, '开始录制')
})

test('流报错时保留错误信息，不误报「模型没有返回译文」', async () => {
  const { llm } = mockLlm(() => [
    { type: 'finish', reason: { kind: 'error', failure: { message: 'upstream saturated' } } },
  ])
  await assert.rejects(
    () => hostTest.translateWithModel('Another sentence', contextFor(llm)),
    /upstream saturated/,
  )
  assert.match(host, /模型没有返回译文/, '路由层仍应处理空译文')
})
