// 输入框（`src/live/pages/chat/composer.js`）的**纯逻辑**：不渲染 DOM，只管规矩。
//
// 这一层是「两次点击」的机械保证：
//   1. 没有**有效**预览时，确认按钮不能点（`previewMatches` + `canSend`）；
//   2. 正文改过一个字，旧预览立即作废——否则就成了「确认的是 A、发出去的是 B」；
//   3. 真发的失败里，`send_not_confirmed` **不给重试**（可能已经发出去了）。
//
// 组件本身只把这些接到界面上；渲染冒烟（`chat-page.mjs`）另测「它确实画出来了」。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  INITIAL_COMPOSER,
  SEND_NOTICE,
  canSend,
  composerState,
  previewLines,
  previewMatches,
  sendFailure,
} from '../../src/live/pages/chat/composer-logic.js'

test('canSend：要有会话、要有非空白正文', () => {
  assert.deepEqual(canSend({ talker: 'wxid_a', text: '在吗' }), { ok: true, reason: '' })
  assert.equal(canSend({ talker: '', text: '在吗' }).ok, false)
  assert.match(canSend({ talker: '', text: '在吗' }).reason, /会话/)
  assert.equal(canSend({ talker: 'wxid_a', text: '   ' }).ok, false)
  assert.match(canSend({ talker: 'wxid_a', text: '   ' }).reason, /写点什么/)
  assert.equal(canSend({}).ok, false)
})

test('预览比对的是「会话 + 正文逐字相同」', () => {
  const preview = { talker: 'wxid_a', text: '在吗', name: '小王' }
  assert.equal(previewMatches(preview, { talker: 'wxid_a', text: '在吗' }), true)
  // 改一个字 / 改会话 / 只改空白：都不是同一条消息，必须重新预览。
  assert.equal(previewMatches(preview, { talker: 'wxid_a', text: '在吗？' }), false)
  assert.equal(previewMatches(preview, { talker: 'wxid_a', text: '在吗 ' }), false)
  assert.equal(previewMatches(preview, { talker: 'wxid_b', text: '在吗' }), false)
  assert.equal(previewMatches(null, { talker: 'wxid_a', text: '在吗' }), false)
})

test('状态机：预览成功才能进入「可确认」，编辑一次就退回「作废」', () => {
  let state = composerState(INITIAL_COMPOSER, { type: 'preview.start' })
  assert.equal(state.status, 'previewing')
  state = composerState(state, { type: 'preview.ok', preview: { talker: 'a', text: 'hi' } })
  assert.equal(state.status, 'previewed')
  // 编辑：预览还在（屏幕上要留着让用户看见改了什么），但状态变成 `stale`。
  state = composerState(state, { type: 'edit' })
  assert.equal(state.status, 'stale')
  assert.deepEqual(state.preview, { talker: 'a', text: 'hi' })
})

test('状态机：预览失败回到「没预览」并带回错误；发送中不可再发', () => {
  const failed = composerState(INITIAL_COMPOSER, { type: 'preview.fail', error: new Error('目标对不上') })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.preview, null, '预览没通过就不能留下「可以发」的凭证')
  assert.ok(failed.error)

  const sending = composerState(
    composerState(INITIAL_COMPOSER, { type: 'preview.ok', preview: {} }),
    { type: 'send.start' },
  )
  assert.equal(sending.sending, true)

  const done = composerState(sending, { type: 'send.ok' })
  assert.equal(done.status, 'sent')
  assert.equal(done.preview, null, '发完清空预览，别让它还能被再点一次')
})

test('状态机：发送失败保留预览（user_busy 什么都没发，用户改都不改就能再点）', () => {
  const previewed = composerState(INITIAL_COMPOSER, { type: 'preview.ok', preview: { talker: 'a', text: 'hi' } })
  const failed = composerState(previewed, { type: 'send.fail', error: new Error('你在用键鼠') })
  assert.equal(failed.status, 'failed')
  assert.equal(failed.sending, false)
  assert.deepEqual(failed.preview, previewed.preview)
})

test('状态机：怪输入不炸（桩里可能读到 undefined）', () => {
  for (const state of [undefined, null, 42, 'x']) {
    assert.equal(composerState(state, { type: 'noop' }).status, 'idle')
    assert.equal(composerState(state, { type: 'edit' }).status, 'idle')
  }
})

test('预览块：显示「发给谁」与「原样正文」', () => {
  const lines = previewLines({ talker: 'wxid_a', text: '第一行\n第二行', name: '小王' })
  assert.deepEqual(lines.map((line) => line.label), ['发给', '内容'])
  assert.equal(lines[0].value, '小王')
  assert.equal(lines[1].value, '第一行\n第二行', '正文原样（换行不能被压平）')
  // 拿不到名字就显示 talker——比空着强。
  assert.equal(previewLines({ talker: 'wxid_a', text: 'hi' })[0].value, 'wxid_a')
  assert.equal(previewLines({ talker: 'wxid_a', text: 'hi' }, () => '')[0].value, 'wxid_a')
  assert.deepEqual(previewLines(null), [])
})

test('发送失败的文案：send_not_confirmed 单独说「可能已经发出去了」，并且不给重试', () => {
  const err = Object.assign(new Error('回车已按，库里没看到这条'), { code: 'send_not_confirmed' })
  const outcome = sendFailure(err, true)
  assert.match(outcome.title, /可能已经发出去了/)
  assert.match(outcome.hint, /先别重发/)
  assert.equal(outcome.retryable, false, '重发就是给对方发第二遍')
  // 同一条失败如果发生在**预览**阶段，就不该这么说——那时根本没有消息发出去的可能。
  assert.equal(sendFailure(err, false).title, '没有发出去')
})

test('发送失败的文案：user_busy 可以重试（一个字都没发），并保留侧车的建议', () => {
  const err = Object.assign(new Error('你在用键鼠'), { code: 'user_busy', suggestion: '隔一阵再发' })
  const outcome = sendFailure(err, true)
  assert.match(outcome.title, /没发/)
  assert.equal(outcome.retryable, true)
})

test('发送失败的文案：环境问题与参数错不给「重试」，未知码用侧车建议兜底', () => {
  for (const code of ['env_not_ready', 'bad_args']) {
    assert.equal(sendFailure({ code }, true).retryable, false, `${code} 重试也是白试`)
  }
  const unknown = sendFailure({ code: 'tool_error', suggestion: '换个说法再试' }, true)
  assert.equal(unknown.retryable, true)
  assert.equal(unknown.hint, '换个说法再试')
  // 连码都没有（桩里读到空）也不能炸。
  assert.ok(sendFailure(null, true).title)
})

test('「真发会抢前台」这句话是明说的（且在点之前）', () => {
  assert.match(SEND_NOTICE, /不可撤回/)
  assert.match(SEND_NOTICE, /前台/)
})
