/**
 * 悬浮助手的路由。
 *
 * 面板是一扇通往真实 DSH 会话的窗口：读记录、发消息、停止、重来、列出历史会话、
 * 切换会话。轻量版只有一个工作区，所以所有调用都落在同一个固定的会话键上。
 * 宿主没有 `sessionController` 时 `chat` 为空，每条路由都如实回答不可用，
 * 面板据此显示说明，而不是在发送时才报错。
 *
 * @module dsh-vyra-media-studio/lib/api
 */

/** 面板会话在 chat 状态文件里的键。 */
export const CHAT_KEY = 'studio'

/** 新建会话时用的标题。 */
export const CHAT_TITLE = '内容决策'

/** 宿主没有会话服务时的统一回答。 */
const NO_CHAT = {
  ok: false,
  unavailable: true,
  errors: ['这个宿主没有提供会话服务，浮层对话暂时不可用'],
}

/**
 * 调一次会话服务；服务缺失或抛错都变成可读的失败。
 * @param {object | undefined} chat
 * @param {(chat: object) => Promise<object>} run
 */
async function chatCall(chat, run) {
  if (!chat) return NO_CHAT
  try {
    return await run(chat)
  } catch (error) {
    return { ok: false, errors: [String(error?.message ?? error)] }
  }
}

/**
 * 生成聊天路由表。
 * @param {object | undefined} chat - `createPanelChat` 的返回值；宿主没有会话服务时传 `undefined`。
 * @returns {Array<[string, string, Function]>}
 */
export function chatRoutes(chat) {
  return [
    ['GET', '/chat/state', () => chatCall(chat, (c) => c.state(CHAT_KEY, CHAT_TITLE))],
    ['POST', '/chat/send', ({ body }) => chatCall(chat, (c) => c.send(CHAT_KEY, CHAT_TITLE, body?.text))],
    ['POST', '/chat/stop', () => chatCall(chat, (c) => c.stop(CHAT_KEY))],
    ['POST', '/chat/reset', () => chatCall(chat, (c) => c.reset(CHAT_KEY))],
    ['GET', '/chat/sessions', () => chatCall(chat, (c) => c.list(CHAT_KEY))],
    ['POST', '/chat/use', ({ body }) => chatCall(chat, (c) => c.use(CHAT_KEY, body?.sessionId))],
  ]
}
