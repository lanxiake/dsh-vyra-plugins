// 年度报告的**短语云**：这一年里**原样反复说过的那几句整话**，字号按次数分档、颜色按「谁说得更多」分档。
//
// ## 它数的是什么（这一点必须说清楚）
//
// 它是**整句**的重复次数，**不是词频**。侧车那边（`vendor/wechat/vyra_live.py`）
// 只把「归一之后一字不差的整条消息」并到一起，出现 ≥2 次才进云——不切词、不做子串、
// 不做字 n-gram。所以云里的每一条都是真有人**原样发过**的那一整条消息，
// 说不出「天天气」这种语料里没人说过的话。
//
// 这套东西曾经想自己「学一个词表」再切词，两轮都倒了：不知道词边界、又只有聊天记录，
// 同一个证据既支持 `天气` 是一个词、也支持 `天天气` 是一个词。所以用户拍板换成整句。
//
// 为什么是「分档 + 排排站」而不是真的挤成一朵云：真词云要算碰撞、绕圈、缩放，
// 要一个布局库（这个插件的产物是一个封闭的 `client.js`，宿主不给任何图表依赖）。
// 这一页要回答的是「这一年我们反复说的那几句是什么」——**大字在前、小字在后、按行排满**，
// 读起来比一朵挤在一起的云快得多，而且每一句都点得到、读得到。
//
// ## 规矩
//
//   1. **只用 DSH 主题令牌**：五档字号是 CSS 里的 `.wl-wordcloud-word[data-scale]`，
//      三档色调（偏我 / 差不多 / 偏对方）是 `[data-tone]`，颜色全在 `styles.css` 里
//      用 `--dsw-alias-*`，这个文件里**一个色值都没有**。
//   2. **没有短语就是 `null`**：页面画一句「这一年没有反复说过的短语」，不画一个空框。
//   3. **每一条都有确切次数**：`<title>` 与旁边的小字给出「我 N · 对方 M」——字号只给形状。
//   4. 单双人报告共用这一个组件：单人报告里 `mine`/`theirs` 是「我发的 / 对方发的」，
//      双人报告里是两个人在**同一个会话**里说的，口径一样。
import { h } from '../react.js'
import { wordRows, wordScale, wordTone } from '../../../lib/live/reports.js'

/** 这一块数的是什么（标题下的那一句）。**不许**读成词频——所以写死在这里，三处复用。 */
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
    h('div', { className: 'wl-wordcloud-words', role: 'list', 'aria-label': '这一年反复说过的整句' },
      rows.map((row) => {
        const tone = wordTone(row)
        const scale = wordScale(row, rows)
        return h('span', {
          key: row.word,
          className: 'wl-wordcloud-word',
          role: 'listitem',
          'data-word': row.word,
          'data-scale': String(scale),
          'data-tone': tone.tone,
          'data-total': String(row.total),
          title: `${row.word}：${leftLabel} ${row.mine} 次 · ${rightLabel} ${row.theirs} 次`,
        },
          h('span', { className: 'wl-wordcloud-text' }, row.word),
          h('span', { className: 'wl-wordcloud-count', 'aria-hidden': 'true' }, String(row.total)))
      })),
    h('p', { className: 'wl-chart-caption' },
      partial ? '这里只列了反复次数最多的那些，后面还有。' : '',
      PHRASE_UNIT_NOTE,
      '小数字是这句原样说过几次；字号越大说得越多；颜色偏左多半是 ',
      leftLabel,
      ' 说的，偏右多半是 ',
      rightLabel,
      ' 说的。'))
}
