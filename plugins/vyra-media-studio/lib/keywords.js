/**
 * 判断两段文字是不是在说同一件事。
 *
 * 不引入分词库：中文按相邻两字切分，英文和数字按单词切分，再算重合度。
 * 用来给「相关灵感」和「研究时翻历史」排序，够用且没有依赖。
 *
 * @module dsh-vyra-media-studio/lib/keywords
 */

/** 出现频率太高、不代表主题的两字词。 */
const STOP_GRAMS = new Set([
  '怎么', '如何', '什么', '一个', '这个', '那个', '就是', '可以', '自己', '我们', '你们', '他们', '为什么', '没有', '还是',
])

/**
 * 提取一段文字的关键词集合。
 * @param {string} text - 任意文字。
 * @returns {Set<string>} 小写的英文单词和中文两字词。
 */
export function keywordsOf(text) {
  const raw = String(text ?? '').toLowerCase()
  const out = new Set()
  for (const word of raw.match(/[a-z0-9][a-z0-9+#.-]+/gu) ?? []) out.add(word)
  for (const run of raw.match(/[一-鿿]+/gu) ?? []) {
    for (let index = 0; index + 1 < run.length; index += 1) {
      const gram = run.slice(index, index + 2)
      if (!STOP_GRAMS.has(gram)) out.add(gram)
    }
  }
  return out
}

/**
 * 两段文字的关键词重合度。
 * @param {string | Set<string>} a
 * @param {string | Set<string>} b
 * @returns {number} 0 到 1；以较短一方的关键词数为分母，短灵感也能匹配上长文章。
 */
export function overlapScore(a, b) {
  const left = a instanceof Set ? a : keywordsOf(a)
  const right = b instanceof Set ? b : keywordsOf(b)
  if (left.size === 0 || right.size === 0) return 0
  let shared = 0
  for (const word of left) if (right.has(word)) shared += 1
  return shared / Math.min(left.size, right.size)
}

/**
 * 按和 `query` 的相关度给条目排序。
 * @template T
 * @param {string} query - 拿来比较的文字。
 * @param {T[]} items - 候选条目。
 * @param {(item: T) => string} textOf - 取条目文字的方法。
 * @param {{ limit?: number, min?: number }} [options] - 最多返回几条、最低分数线。
 * @returns {Array<{ item: T, score: number }>}
 */
export function rankRelated(query, items, textOf, { limit = 5, min = 0.2 } = {}) {
  const wanted = keywordsOf(query)
  return (Array.isArray(items) ? items : [])
    .map((item) => ({ item, score: overlapScore(wanted, keywordsOf(textOf(item))) }))
    .filter((entry) => entry.score >= min)
    .sort((a, b) => b.score - a.score)
    .slice(0, limit)
}
