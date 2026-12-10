/**
 * 群聊消息的 **Markdown 解析器**（纯数据，不碰 DOM、不碰 React）。
 *
 * ## 为什么要它
 *
 * 成员在群里说的话就是模型的原生输出，而模型的输出**天生是 Markdown**。
 * 2026-12-10 用户报「AGENT群聊中也需要支持MD格式数据的友好渲染」。
 *
 * 修之前气泡是 `message.text` 直接当字符串塞进 `div`，靠 CSS 的 `white-space:pre-wrap`
 * 保住换行。于是真实的群消息在界面上长这样：
 *
 *     ## 失败路径审查：plugins/dsh-vyra-agent-team
 *     **1. `lib/tools/member.js:679` 终态上报的「结果没交回去」是软错误**
 *
 * 井号和星号原样露出来。一份 7681 字的审查报告，读者得自己在脑子里做 Markdown 解析。
 *
 * ## 实测：真实群消息里到底用了哪些语法
 *
 * 从 `events/<teamId>.jsonl` 里 88 条真实 `group` 消息统计（`scripts/md-usage-report.mjs`）：
 *
 * | 语法 | 出现次数 |
 * |---|---|
 * | 行内代码 `` `x` `` | 1705 |
 * | 粗体 `**x**` | 572 |
 * | 无序列表 `-` | 124 |
 * | 有序列表 `1.` | 103 |
 * | 标题 `#` | 56 |
 * | 表格分隔行 | 46 |
 * | 分隔线 `---` | 30 |
 * | 引用 `>` | 3 |
 * | 斜体 `*x*` | 2 |
 * | 链接 `[x](y)` | 1 |
 *
 * 那个排序就是本模块的优先级：**行内代码与粗体是绝对主力**，标题/列表/表格紧随其后。
 * 代码围栏实测 0 次，但仍然支持 —— 它只要几行，缺了整段会花掉。
 *
 * ## 三条设计约束
 *
 * 1. **只产出数据**：解析结果是普通的对象树，`node --test` 能直接断言。
 *    渲染（把 token 变成 vnode）在 `index.js`，本模块不知道 React 存在。
 * 2. **流式安全**：消息是**可能被截断**的（长文本会被服务端截断，用户也可能正打着字）。
 *    所以任何不完整的构造都必须优雅退化成文本 —— 未闭合的围栏当普通段落，
 *    未闭合的 `**` 当字面星号。**解析器永远不抛异常**。
 * 3. **不生成 HTML**：渲染层用 `h()` 逐个造元素。没有 `innerHTML`，也就没有
 *    "模型输出里夹一段 `<script>`" 这条路。链接另做协议白名单。
 *
 * @module dsh-vyra-agent-team/client/markdown
 */

/** 允许出现在 `href` 里的协议（其余一律当纯文本渲染）。 */
const SAFE_PROTOCOLS = Object.freeze(['http:', 'https:', 'mailto:'])

const isRecord = (value) => value !== null && typeof value === 'object'

/**
 * 把一个链接目标收敛成可安全点击的 href。
 *
 * ## 为什么必须做
 *
 * 消息正文是**模型生成的**。模型完全可能输出 `[点我](javascript:alert(1))`，
 * 而这意味着"用户点一下就在宿主页面里执行任意脚本" —— 那条消息可能来自任何
 * 注入进上下文的文本（网页摘要、别人转发的内容）。所以只放行三种协议。
 *
 * 相对路径也放行（`./docs/x.md`、`#anchor`）：它们不会执行代码，且模型给
 * 本地文件路径时很常见。
 *
 * @param {string} raw
 * @returns {string | null} 可用就返回 href，否则 `null`（调用方当纯文本渲染）。
 */
export function safeHref(raw) {
  if (typeof raw !== 'string') return null
  const href = raw.trim()
  if (href === '') return null
  // 相对路径 / 锚点：不含协议分隔符，或明确以 # / . / 开头的。
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/u.test(href)) {
    // 但要挡掉 `//evil.example` 这种协议相对写法。
    if (href.startsWith('//')) {
      try {
        const url = new URL('https:' + href)
        return SAFE_PROTOCOLS.includes(url.protocol) ? url.href : null
      } catch {
        return null
      }
    }
    return href
  }
  try {
    const url = new URL(href)
    return SAFE_PROTOCOLS.includes(url.protocol) ? url.href : null
  } catch {
    return null
  }
}

/**
 * 解析行内语法。
 *
 * 支持的构造，按优先级（先认长记号，否则 `**` 会被 `*` 抢先吃掉）：
 *
 * | 输入 | token |
 * |---|---|
 * | `` `code` `` | `{ kind: 'code', text }` |
 * | `**strong**` | `{ kind: 'strong', spans }` |
 * | `*em*` / `_em_` | `{ kind: 'em', spans }` |
 * | `~~del~~` | `{ kind: 'del', spans }` |
 * | `[text](href)` | `{ kind: 'link', href, spans }` |
 * | 行尾两个空格 / 反斜杠 | `{ kind: 'break' }` |
 * | 其余 | `{ kind: 'text', text }` |
 *
 * **未闭合的记号按字面输出** —— 流式追加时 `**` 先到、`**` 后到，中间那几帧
 * 不能把整段变成空白。
 *
 * @param {unknown} input
 * @returns {Array<object>}
 */
export function parseInline(input) {
  const text = typeof input === 'string' ? input : (input === null || input === undefined ? '' : String(input))
  if (text === '') return []
  return inlineSpans(text)
}

/**
 * @param {string} text
 * @returns {Array<object>}
 */
function inlineSpans(text) {
  /** @type {Array<object>} */
  const out = []
  let buffer = ''

  const flushText = () => {
    if (buffer === '') return
    out.push({ kind: 'text', text: buffer })
    buffer = ''
  }

  let i = 0
  const push = (token) => {
    flushText()
    out.push(token)
  }

  while (i < text.length) {
    const ch = text[i]

    // 反斜杠转义：`\*` 就是字面星号
    if (ch === '\\' && i + 1 < text.length) {
      const next = text[i + 1]
      if ('\\`*_{}[]()#+-.!>|~'.includes(next)) {
        buffer += next
        i += 2
        continue
      }
    }

    // 硬换行：行尾两个空格 + 换行。软换行由渲染层的 white-space 处理。
    if (ch === '\n') {
      if (buffer.endsWith('  ')) {
        buffer = buffer.slice(0, -2)
        flushText()
        out.push({ kind: 'break' })
        i += 1
        continue
      }
      buffer += ch
      i += 1
      continue
    }

    // 行内代码：内容不做任何解析（所以 `**` 在代码里就是星号）
    if (ch === '`') {
      const close = text.indexOf('`', i + 1)
      // 单反引号才有意义；` ` 空内容也接受（当字面）
      if (close > i + 1) {
        const body = text.slice(i + 1, close)
        // 代码里不能有换行（跨行的反引号多半是错配），那就当字面。
        if (!body.includes('\n')) {
          push({ kind: 'code', text: body })
          i = close + 1
          continue
        }
      }
    }

    // 粗体 **x**
    if (ch === '*' && text[i + 1] === '*') {
      const close = findEmphasisClose(text, i + 2, '**')
      if (close > -1) {
        const body = text.slice(i + 2, close)
        if (body.trim() !== '') {
          push({ kind: 'strong', spans: inlineSpans(body) })
          i = close + 2
          continue
        }
      }
    }

    // 删除线 ~~x~~
    if (ch === '~' && text[i + 1] === '~') {
      const close = findEmphasisClose(text, i + 2, '~~')
      if (close > -1) {
        const body = text.slice(i + 2, close)
        if (body.trim() !== '') {
          push({ kind: 'del', spans: inlineSpans(body) })
          i = close + 2
          continue
        }
      }
    }

    // 斜体 *x* —— 必须**不是** `**`（上面已处理），且左边界不能是字母数字
    if (ch === '*') {
      const prev = i === 0 ? '' : text[i - 1]
      if (!/[A-Za-z0-9]/u.test(prev) && text[i + 1] !== '*' && text[i + 1] !== ' ' && text[i + 1] !== '\n') {
        const close = findEmphasisClose(text, i + 1, '*')
        if (close > -1) {
          const body = text.slice(i + 1, close)
          if (body.trim() !== '' && !body.includes('\n')) {
            push({ kind: 'em', spans: inlineSpans(body) })
            i = close + 1
            continue
          }
        }
      }
    }

    // 斜体 _x_（下划线版）：同样的边界规则，避免吃掉 snake_case
    if (ch === '_') {
      const prev = i === 0 ? '' : text[i - 1]
      const next = text[i + 1] ?? ''
      if (!/[A-Za-z0-9]/u.test(prev) && next !== '' && next !== '_' && next !== ' ') {
        const close = text.indexOf('_', i + 1)
        if (close > -1) {
          const body = text.slice(i + 1, close)
          const after = text[close + 1] ?? ''
          if (body.trim() !== '' && !body.includes('\n') && !/[A-Za-z0-9]/u.test(after)) {
            push({ kind: 'em', spans: inlineSpans(body) })
            i = close + 1
            continue
          }
        }
      }
    }

    // 链接 [text](href)
    if (ch === '[') {
      const close = text.indexOf('](', i + 1)
      if (close > -1) {
        const label = text.slice(i + 1, close)
        const parenEnd = text.indexOf(')', close + 2)
        if (parenEnd > -1 && !label.includes('\n')) {
          const rawHref = text.slice(close + 2, parenEnd)
          const href = safeHref(rawHref)
          if (href !== null) {
            push({ kind: 'link', href, spans: inlineSpans(label) })
            i = parenEnd + 1
            continue
          }
          // 不安全的 href：**整段按字面输出**，不给可点的东西
          buffer += text.slice(i, parenEnd + 1)
          i = parenEnd + 1
          continue
        }
      }
    }

    buffer += ch
    i += 1
  }

  flushText()
  return out
}

/**
 * 找一处强调记号的闭合位置（跳过反向转义的）。
 *
 * @param {string} text
 * @param {number} from
 * @param {string} marker
 * @returns {number} 闭合处的下标；找不到返回 -1。
 */
function findEmphasisClose(text, from, marker) {
  let at = from
  while (at < text.length) {
    const found = text.indexOf(marker, at)
    if (found === -1) return -1
    if (text[found - 1] === '\\') {
      at = found + marker.length
      continue
    }
    // 内容里含换行的强调不认（跨段多半是错配）
    if (text.slice(from, found).includes('\n\n')) return -1
    return found
  }
  return -1
}

const FENCE = /^ {0,3}(```+|~~~+)\s*([^\s`]*)\s*$/u
const HEADING = /^ {0,3}(#{1,6})\s+(.*)$/u
const RULE = /^ {0,3}(?:-{3,}|\*{3,}|_{3,}|\+{3,})\s*$/u
const QUOTE = /^ {0,3}>\s?(.*)$/u
const UL_ITEM = /^(\s*)[-*+]\s+(.*)$/u
const OL_ITEM = /^(\s*)(\d{1,9})[.)]\s+(.*)$/u
const TABLE_DIVIDER = /^\s*\|?\s*:?-{1,}:?\s*(?:\|\s*:?-{1,}:?\s*)*\|?\s*$/u

/**
 * 把一个表格行拆成单元格。
 *
 * 首尾的 `|` 是可选的；`\|` 是单元格内的字面竖线。
 *
 * @param {string} line
 * @returns {string[]}
 */
function splitTableRow(line) {
  let body = line.trim()
  if (body.startsWith('|')) body = body.slice(1)
  if (body.endsWith('|') && !body.endsWith('\\|')) body = body.slice(0, -1)
  /** @type {string[]} */
  const cells = []
  let cell = ''
  for (let i = 0; i < body.length; i += 1) {
    const ch = body[i]
    if (ch === '\\' && body[i + 1] === '|') {
      cell += '|'
      i += 1
      continue
    }
    if (ch === '|') {
      cells.push(cell.trim())
      cell = ''
      continue
    }
    cell += ch
  }
  cells.push(cell.trim())
  return cells
}

/**
 * 解析一个完整的块级 Markdown 文档。
 *
 * 块的种类见 {@link parseBlocks} 的返回值说明。**任何输入都不会抛异常** ——
 * 畸形输入退化成段落，这是渲染路径上唯一可接受的行为。
 *
 * @param {unknown} input
 * @returns {Array<{
 *   kind: 'paragraph' | 'heading' | 'code' | 'list' | 'table' | 'quote' | 'rule',
 *   level?: number, spans?: Array<object>, text?: string, lang?: string,
 *   ordered?: boolean, start?: number, items?: Array<Array<object>>,
 *   header?: Array<Array<object>>, align?: string[], rows?: Array<Array<Array<object>>>,
 * }>}
 */
export function parseBlocks(input) {
  const text = typeof input === 'string' ? input : (input === null || input === undefined ? '' : String(input))
  if (text.trim() === '') return []

  const lines = text.replace(/\r\n?/gu, '\n').split('\n')
  /** @type {Array<object>} */
  const blocks = []
  /** @type {string[]} */
  let paragraph = []

  const flushParagraph = () => {
    if (paragraph.length === 0) return
    const joined = paragraph.join('\n').replace(/[ \t]+$/gmu, '')
    paragraph = []
    if (joined.trim() === '') return
    blocks.push({ kind: 'paragraph', spans: inlineSpans(joined) })
  }

  let i = 0
  while (i < lines.length) {
    const line = lines[i]

    // 空行：段落断点
    if (line.trim() === '') {
      flushParagraph()
      i += 1
      continue
    }

    // 代码围栏：未闭合就吃到文末（流式追加时这是唯一合理的选择）
    const fence = FENCE.exec(line)
    if (fence !== null) {
      flushParagraph()
      const marker = fence[1]
      const lang = fence[2] ?? ''
      i += 1
      /** @type {string[]} */
      const body = []
      while (i < lines.length) {
        if (lines[i].trim().startsWith(marker[0].repeat(marker.length)) && FENCE.test(lines[i])) break
        body.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1 // 跳过闭合行
      blocks.push({ kind: 'code', lang, text: body.join('\n') })
      continue
    }

    const heading = HEADING.exec(line)
    if (heading !== null) {
      flushParagraph()
      blocks.push({ kind: 'heading', level: heading[1].length, spans: inlineSpans(heading[2].trim()) })
      i += 1
      continue
    }

    if (RULE.test(line)) {
      flushParagraph()
      blocks.push({ kind: 'rule' })
      i += 1
      continue
    }

    // 引用：连续的 > 行合成一块，内容仍按行内解析
    if (QUOTE.test(line)) {
      flushParagraph()
      /** @type {string[]} */
      const quoted = []
      while (i < lines.length) {
        const q = QUOTE.exec(lines[i])
        if (q === null) break
        quoted.push(q[1])
        i += 1
      }
      blocks.push({ kind: 'quote', spans: inlineSpans(quoted.join('\n')) })
      continue
    }

    // 表格：当前行像表头、下一行是分隔行
    if (line.includes('|') && i + 1 < lines.length && TABLE_DIVIDER.test(lines[i + 1]) && lines[i + 1].includes('-')) {
      flushParagraph()
      const headerCells = splitTableRow(line).map((cell) => inlineSpans(cell))
      const align = splitTableRow(lines[i + 1]).map((cell) => {
        const left = cell.startsWith(':')
        const right = cell.endsWith(':')
        if (left && right) return 'center'
        if (right) return 'right'
        return 'left'
      })
      i += 2
      /** @type {Array<Array<Array<object>>>} */
      const rows = []
      while (i < lines.length && lines[i].trim() !== '' && lines[i].includes('|')) {
        rows.push(splitTableRow(lines[i]).map((cell) => inlineSpans(cell)))
        i += 1
      }
      blocks.push({ kind: 'table', header: headerCells, align, rows })
      continue
    }

    // 列表：同一类型的连续项合成一块（有序/无序互不混）
    const ul = UL_ITEM.exec(line)
    const ol = OL_ITEM.exec(line)
    if (ul !== null || ol !== null) {
      flushParagraph()
      const ordered = ol !== null
      const start = ordered ? Number.parseInt(ol[2], 10) : 1
      /** @type {Array<Array<object>>} */
      const items = []
      while (i < lines.length) {
        const cur = lines[i]
        const u = UL_ITEM.exec(cur)
        const o = OL_ITEM.exec(cur)
        if (ordered && o !== null) {
          items.push(inlineSpans(o[3].trim()))
          i += 1
          continue
        }
        if (!ordered && u !== null) {
          items.push(inlineSpans(u[2].trim()))
          i += 1
          continue
        }
        // 续行（缩进的非空行）并入上一项：模型常把一段长说明写在条目下面。
        if (cur.trim() !== '' && /^\s+/u.test(cur) && items.length > 0) {
          const last = items[items.length - 1]
          last.push({ kind: 'text', text: '\n' })
          last.push(...inlineSpans(cur.trim()))
          i += 1
          continue
        }
        break
      }
      blocks.push({ kind: 'list', ordered, start, items })
      continue
    }

    // 普通段落行（含缩进行：宁可当段落，也别吞掉内容）
    paragraph.push(line.trimStart())
    i += 1
  }

  flushParagraph()
  return blocks
}

/**
 * 一段文本里有没有"值得按 Markdown 渲染"的东西。
 *
 * 渲染层用它做**快路径**：绝大多数消息是纯中文句子，逐条走完整解析器没必要。
 * 判据刻意保守 —— 只要有任意一个记号就返回 `true`，把判断交给解析器。
 *
 * 注意：换行**不算** Markdown 记号（普通气泡靠 `white-space` 就够了），
 * 否则几乎每条消息都要进解析器。
 *
 * @param {unknown} input
 * @returns {boolean}
 */
export function looksLikeMarkdown(input) {
  const text = typeof input === 'string' ? input : ''
  if (text === '') return false
  // ★ 分隔线（`---` / `***` / `___`）必须单独列一项：它长度 ≥3 且**不含空白**，
  //   任何别的记号都覆盖不到它。第一版漏了这一条 —— 真实语料里 30 处 `---` 会
  //   全部退化成字面三个减号（用例"真实语料"红了一次才发现）。
  if (/(?:^|\n)\s*(?:-{3,}|\*{3,}|_{3,})\s*(?:\n|$)/u.test(text)) return true
  return /(?:^|\n)\s*(?:#{1,6}\s|[-*+]\s|\d{1,9}[.)]\s|>|\||```|~~~)|`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\n]+\)|~~[^~\n]+~~/u.test(text)
}
