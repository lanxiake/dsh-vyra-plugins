// 年度报告的**「说得最多的话」**：这一年里**原样反复说过的那几句整话**，按次数从多到少排成一张表。
//
// ## 它数的是什么（这一点必须说清楚）
//
// 它是**整句**的重复次数，**不是词频**。侧车那边（`vendor/wechat/vyra_live.py` 的
// `tool_reports` → `top_words`）只把「归一之后一字不差的整条消息」并到一起，出现 ≥2 次才进来——
// 不切词、不做子串、不做字 n-gram。所以这里每一条都是真有人**原样发过**的那一整条消息，
// 说不出「天天气」这种语料里没人说过的话。
//
// 这套东西曾经想自己「学一个词表」再切词，两轮都倒了（不知道词边界、又只有聊天记录，同一个
// 证据既支持 `天气` 是一个词、也支持 `天天气` 是一个词），**不要重新引入离线中文分词**。
//
// ## 为什么不是「云」（终审 C5）
//
// 以前这里画的是词云：字号按次数分档、颜色按「谁说得更多」分档，标题写着「高频词」。但这些
// 条目是**整句**——一句十几个字的「你在干嘛呀今天天气怎么样」缩到云里的小字号根本读不出来，
// 而「高频词」这个说法还让人以为看到的是词。现在换成一张**按次数排序的列表**：整句原样占一行，
// 次数写在右边，字号一律一样。读者一眼能认出「原来我这一天把这句话发了 37 遍」。
//
// ## 规矩
//
//   1. **只用 DSH 主题令牌**：颜色全在 `styles.css` 里用 `--dsw-alias-*`，这个文件一个色值都没有。
//   2. **没有就是 `null`**：页面画一句「这一年没有反复说过的短语」，不画一张空表。
//   3. **每一条都有确切次数**：`<title>` 与右边的小字给出「我 N · 对方 M」——名次只给顺序。
//   4. 单双人报告共用这一个组件：单人报告里 `mine`/`theirs` 是「我发的 / 对方发的」，双人报告里
//      是两个人在**同一个会话**里说的，口径一样。
import { h } from '../react.js'
import { wordRows } from '../../../lib/live/reports.js'

/** 这一块数的是什么（标题下的那一句）。**不许**读成词频——所以写死在这里，几处复用。 */
export const PHRASE_UNIT_NOTE = '数的是「原样说过的那一整句」重复了几次，不是词频。'

/**
 * @param {object} props
 * @param {Array<{word: string, mine: number, theirs: number}>} props.words 每一行的 `word` 就是那一整句
 * @param {string} [props.leftLabel] 「我」那一侧的名字（单人报告是「我」，双人是名字）
 * @param {string} [props.rightLabel] 对方那一侧的名字
 * @param {number} [props.limit]
 * @param {boolean} [props.partial] 侧车说还有更多（`wordsPartial`）
 */
export function WordCloud({ words, leftLabel = '我', rightLabel = '对方', limit, partial }) {
  const rows = wordRows(words, limit ? { limit } : undefined)
  if (rows.length === 0) return null
  return h('div', { className: 'wl-wordcloud', 'data-words': String(rows.length) },
    h('ol', { className: 'wl-wordcloud-words', 'aria-label': '这一年说得最多的几句整话' },
      rows.map((row, index) => h('li', {
        key: row.word,
        className: 'wl-wordcloud-word',
        // 这一行是**第几名**（不是频率权重）：列表读起来要知道顺序。
        'data-rank': String(index + 1),
        'data-word': row.word,
        'data-total': String(row.total),
        title: `${row.word}：${leftLabel} ${row.mine} 次 · ${rightLabel} ${row.theirs} 次`,
      },
        h('span', { className: 'wl-wordcloud-text' }, row.word),
        h('span', { className: 'wl-wordcloud-count' },
          `${row.total} 次`,
          h('span', { className: 'wl-wordcloud-split' }, `${leftLabel} ${row.mine} · ${rightLabel} ${row.theirs}`))))),
    h('p', { className: 'wl-chart-caption' },
      partial ? '这里只列了说得最多的那些，后面还有。' : '',
      PHRASE_UNIT_NOTE,
      '「次」是这句原样发过几次；后面小字是这句话各是谁说的。'))
}
