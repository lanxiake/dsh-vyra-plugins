import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

/**
 * 现场问题：在手机上发起的对话，插件里看不到自己发的消息，连会话都不在列表里。
 *
 * 根因链：
 *   WebSocket 会话分页接口 `/r/Conversation/listNewestPagination` 报
 *   ConnectionClosedError（多连接互踢），但 chats() 用 `except: pass` 把它吞了，
 *   然后静默回退到 HTTP 版 list_chats —— HTTP 版只能拿到几条系统会话，
 *   真实买家会话（含刚发消息的那个）全部丢失，且前端完全看不出发生了降级。
 */

const WORKER = readFileSync(fileURLToPath(new URL('../vendor/worker.py', import.meta.url)), 'utf8')
const CHAT_SYNC = readFileSync(fileURLToPath(new URL('../lib/chat-sync.js', import.meta.url)), 'utf8')

test('chats() 不能静默吞掉 WebSocket 失败', () => {
  // 找到 chats 函数体
  const m = WORKER.match(/def chats\(fetch_num: int = 200\)[\s\S]*?\n(?=async def|def )/)
  assert.ok(m, '找不到 chats() 定义')
  const body = m[0]
  assert.doesNotMatch(
    body,
    /except\s+Exception\s*:\s*#\s*noqa: BLE001\s*—?\s*回退到有界版本\s*\n\s*pass/,
    'WS 失败必须记录原因，不能用裸 pass 静默回退',
  )
  assert.match(body, /degraded|fallback_reason|reason/i, 'chats() 必须回报降级/原因，让上层能察觉')
})

test('降级时 chats() 要在返回值里标记出来', () => {
  const m = WORKER.match(/def chats\(fetch_num: int = 200\)[\s\S]*?\n(?=async def|def )/)
  assert.ok(m, '找不到 chats()')
  assert.match(m[0], /["']degraded["']/, '返回体要有 degraded 标记')
})
