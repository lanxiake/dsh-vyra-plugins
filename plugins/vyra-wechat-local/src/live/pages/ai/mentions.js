// 输入框里的 **@ 提及**：找光标前面那个还没写完的 `@查询`，以及把它换成「@名字 」。
//
// 规矩照 WeFlow 的 `AgentMentions.tsx`（只取它认的那几条，不做它没有的）：
//
//   1. 光标前最后一个 `@` 之后**不能有空白 / 标点 / 换行**——有了就说明那个 `@` 已经写完了；
//   2. `@` 前面紧挨着字母 / 数字 / `.` / `_` / `+` / `-` 时不算提及（那是邮箱或标识符里的一半，
//      比如 `a@b.com`、`foo@1.2`）；
//   3. `@` 与光标之间是**查询**（可能是空串：刚敲下 `@`，弹出全表）。
//
// 选中之后插入的是 `@显示名 `（前后各补一个空格，不把相邻的字粘上去），并把光标放到插入的
// 名字之后。查询是**纯函数**，页面只负责拿它去过滤联系人、把选中的那个插回输入框。
//
// 为什么显示名而不是 `wxid`：这一段是**给人看、也给人改**的输入框；`wxid` 出现在正文里
// 既难读又长。真正交给 Agent 的是「@名字」+ 页面的「提到的人」清单（见 `mentionsOf`），
// 两侧不靠名字去猜身份——名字可以是重复的。

/** `@` 之后允许出现在查询里的字符：不能是空白、括号、常见标点。 */
const QUERY_STOP = /[@\s[\]{}()（）【】，,。.!！?？;；:："'“”‘’\r\n]/u

/** `@` 前一个字符是这些时不算提及（邮箱 / 标识符的一半）。 */
const IDENTIFIER_BEFORE = /[A-Za-z0-9_.+-]/u

/**
 * 光标前那个还没写完的提及。→ `{ start, end, query }` 或 `null`。
 *
 * `start` / `end` 是**要被替换掉**的那一段（`@查询`，含 `@`）在整段文字里的位置。
 */
export function findActiveMentionQuery(text, caret) {
  const source = String(text ?? '')
  const position = Math.max(0, Math.min(Number.isInteger(caret) ? caret : source.length, source.length))
  const before = source.slice(0, position)
  const start = before.lastIndexOf('@')
  if (start < 0) return null
  const query = before.slice(start + 1)
  if (QUERY_STOP.test(query)) return null
  const previous = source[start - 1] ?? ''
  if (previous && IDENTIFIER_BEFORE.test(previous)) return null
  return { start, end: position, query }
}

/**
 * 把一个提及插进文字里（替换 `range` 那一段）。
 *
 * → `{ text, caret }`：`caret` 是插入之后光标该在哪（名字后面那一格）。前后补空格只在
 * 真的需要时补（紧贴着别的字就是需要）。
 */
export function insertMention(text, range, displayName) {
  const source = String(text ?? '')
  const name = String(displayName ?? '').trim()
  if (!name) return { text: source, caret: source.length }
  const start = Number.isInteger(range?.start) ? Math.max(0, Math.min(range.start, source.length)) : source.length
  const end = Number.isInteger(range?.end) ? Math.max(start, Math.min(range.end, source.length)) : start
  const before = source.slice(0, start)
  const after = source.slice(end)
  const leading = before && !/\s$/u.test(before) ? ' ' : ''
  const trailing = after && !/^\s/u.test(after) ? ' ' : ''
  const token = `${leading}@${name}${trailing || ' '}`
  return { text: `${before}${token}${after}`, caret: before.length + token.length }
}

/**
 * 输入框里还是**纯文字**的那些 `@名字` → 页面认得的提及目标。
 *
 * `targets` 是候选（`[{ username, displayName, kind }]`）。同一个名字可能对应好几个 target
 * （群/好友重名），那就**不猜**——那一条不算提及（`ambiguous`），页面把「有重名的没认出来」
 * 说出来，免得把一个名字悄悄绑到另一个人身上。
 *
 * @returns {{ mentions: Array<object>, ambiguous: string[] }}
 */
export function mentionsOf(text, targets) {
  const source = String(text ?? '')
  const list = Array.isArray(targets) ? targets : []
  const byName = new Map()
  for (const target of list) {
    const name = String(target?.displayName ?? '').trim()
    if (!name) continue
    const bucket = byName.get(name) ?? []
    bucket.push(target)
    byName.set(name, bucket)
  }
  // 长名字优先匹配，免得「@小李子」被「@小李」抢先认掉。
  const names = [...byName.keys()].sort((left, right) => right.length - left.length)
  const mentions = []
  const ambiguous = []
  const seen = new Set()
  let cursor = 0
  while (cursor < source.length) {
    const at = source.indexOf('@', cursor)
    if (at < 0) break
    const previous = source[at - 1] ?? ''
    if (previous && IDENTIFIER_BEFORE.test(previous)) {
      cursor = at + 1
      continue
    }
    const nameStart = at + 1
    const name = names.find((candidate) => {
      if (!source.startsWith(candidate, nameStart)) return false
      const next = source[nameStart + candidate.length] ?? ''
      // 名字后面紧跟着字母数字，说明那个名字只是更长一串的前缀。
      return !(/[A-Za-z0-9_]$/u.test(candidate) && /^[A-Za-z0-9_]/u.test(next))
    })
    if (!name) {
      cursor = at + 1
      continue
    }
    const bucket = byName.get(name) ?? []
    if (bucket.length > 1) {
      if (!ambiguous.includes(name)) ambiguous.push(name)
    } else if (!seen.has(bucket[0].username)) {
      seen.add(bucket[0].username)
      mentions.push(bucket[0])
    }
    cursor = nameStart + name.length
  }
  return { mentions, ambiguous }
}

/** 会话 id → 哪一类（与 `AgentMentions.classifyTarget` 同一条：群 / 公众号 / 好友）。 */
export function mentionKind(talker) {
  const id = String(talker ?? '')
  if (id.endsWith('@chatroom')) return 'group'
  if (id.startsWith('gh_')) return 'official'
  return 'person'
}

/** 一类提及的标签。 */
// 「群」写成「群聊」：参考界面（WeFlow）那条 @ 列表右侧就是「群聊」「好友」，
// 单字「群」跟在群名后面会被读成名字的一部分（「狮子河畔…交流群」+「群」）。
export const MENTION_KIND_LABELS = Object.freeze({ group: '群聊', official: '公众号', person: '好友' })
