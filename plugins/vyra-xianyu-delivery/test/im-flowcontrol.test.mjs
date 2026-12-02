import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * 现场问题（2026-12-01 13:16）：手机上新发的消息，插件里看不到。
 *
 * 平台侧根因是 IM 流控——`/r/Conversation/listNewestPagination` 返回
 * {"code":400,"reason":"The request has been flow controled","code":"400600001"}。
 * 但插件让它变得更糟，有两处：
 *
 *   1. 会话列表有**两套实现**：CLI 的 chats() 和 serve 的 _chats()。
 *      上一轮只修了前者，插件真实走的 im.chats -> serve._chats 完全没受益。
 *   2. serve 的 _chats 被流控时返回空列表，上层回退到 HTTP 版
 *      （只有 6 条系统会话），界面上看不出「被限流」这件事，
 *      表现为「消息就是丢了」。
 */

const WORKER = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')

/** 取出 serve 里 _chats 的定义体 */
function chatsImpl() {
  const start = WORKER.indexOf('async def _chats(')
  assert.ok(start > 0, '找不到 serve 的 _chats 实现')
  const rest = WORKER.slice(start)
  const end = rest.indexOf('async def _history(')
  assert.ok(end > 0, '找不到 _chats 的结束边界')
  return rest.slice(0, end)
}

test('serve 的 _chats 在流控时不许静默返回空列表', () => {
  const body = chatsImpl()
  assert.match(
    body,
    /flow_controlled["']?\s*:\s*(True|_is_flow_control)/,
    '_chats 必须把 flow_controlled 标出来，上层才知道是限流而不是没消息',
  )
  assert.match(body, /im_error/, '_chats 必须回报具体错误原因')
})

test('IM 会话列表只有一个实现，serve 与 CLI 不许各写一套', () => {
  // CLI 版本的 chats() 必须复用 serve 的那条逻辑（regardless of 具体形态，
  // 关键是不要出现两份完全独立的解析代码）。
  const cliChats = WORKER.match(/def chats\(fetch_num: int = 200\)[\s\S]*?\n(?=async def|def )/)
  assert.ok(cliChats, '找不到 CLI 的 chats()')
  assert.match(
    WORKER,
    /def _conversation_row\(/,
    '会话条目解析应抽成共享函数，避免 CLI 与 serve 两套实现各自漂移',
  )
  // serve 侧必须真的用上它，而不是留一份旧的解析代码。
  const chatsBody = chatsImpl()
  assert.match(
    chatsBody,
    /_conversation_row\(/,
    'serve 的 _chats 必须调用共享解析函数',
  )
})
