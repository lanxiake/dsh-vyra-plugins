// Self-check for the panel's search matcher, mirroring client.js's searchTerms /
// matchesAllTerms verbatim. Run: node plugins/vyra-skill-mcp-manager/test/search-matcher.check.mjs
import assert from 'node:assert/strict'

const hasCjk = (t) => /[\u4e00-\u9fff]/.test(t)

function searchTerms(text) {
  const terms = []
  for (const raw of String(text ?? '').toLowerCase().trim().split(/\s+/).filter(Boolean)) {
    const words = [raw]
    if (hasCjk(raw) && raw.length >= 2) {
      for (let i = 0; i + 1 < raw.length; i += 1) words.push(raw.slice(i, i + 2))
    }
    terms.push({ raw, words: [...new Set(words)] })
  }
  return terms
}

function matchesAllTerms(haystack, terms) {
  if (terms.length === 0) return true
  const text = String(haystack ?? '').toLowerCase()
  return terms.every((term) => term.words.some((word) => text.includes(word)))
}

// The exact haystack displayItems builds for an installed skill: no `source` key.
const haystack = (item) => `${item.name || ''} ${item.slug || ''} ${item.serverName || ''} ${item.description || ''}`
const hit = (item, q) => matchesAllTerms(haystack(item), searchTerms(q))

const ponytail = { slug: 'ponytail', name: 'ponytail', description: '最简解法' }
assert.ok(hit(ponytail, 'ponytail'), '英文 slug 能搜到')
assert.ok(hit(ponytail, 'PONYTAIL'), '大小写不敏感')
assert.ok(hit({ slug: 'x', name: 'x', description: '只读读取各平台内容' }, '平台'), '中文描述能搜到')
assert.ok(hit({ slug: 'x', name: 'x', description: '内容决策工作台' }, '决策'), '中文双字滑窗')
assert.ok(!hit(ponytail, 'ponytail nonexistentword'), '多词项必须全中')
assert.ok(hit(ponytail, ''), '空查询返回全部')
assert.ok(hit(ponytail, '   '), '纯空格等价空查询')

// Known miss (documented, not asserted as desired): `source` is not in the haystack,
// so searching by source label ("插件提供") finds nothing even though every card shows it.
assert.ok(!hit({ slug: 'x', name: 'x', sourceLabel: '插件提供' }, '插件提供'), '按来源标签搜不到（已知限制）')

console.log('search-matcher self-check: ok')
