// 「从别的页跳进来」的目标 → 聊天页的「选中会话」。**纯函数**，不依赖 React（可单测）。
//
// 为什么单独一个文件：跳转目标只有 `{ talker, name }` 两个真的有的字段，而聊天页认的会话是
// 一个对象（`{ talker, name, last, unread, ts }`）。这个转换要能被测试直接拿来钉
// （`chat-page.mjs` 用例 12），而页面模块本身 import 了 React、在 node 里拿不到。

/**
 * @param {object|null|undefined} target `navigate.js` 的 `goTo('chat', …)` 留下的目标
 * @returns {{talker: string, name: string, last: string, unread: number, ts: number}|null}
 *   没有 `talker`（空串、不是字符串）时返回 `null`（= 不选中任何会话）
 */
export function targetConversation(target) {
  if (!target || typeof target.talker !== 'string' || !target.talker) return null
  return {
    talker: target.talker,
    name: typeof target.name === 'string' && target.name ? target.name : target.talker,
    // 其余键给空值：标题与 `Composer` 只用 `talker` / `name`，消息流只认 `talker`。
    // **不等会话列表读完再补**：列表可能读失败，那个会话也可能早沉到列表下面——
    // 用户点的是「看聊天」，不是「先等列表」。
    last: '',
    unread: 0,
    ts: 0,
  }
}
