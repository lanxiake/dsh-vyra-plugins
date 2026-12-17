// 可执行逻辑测试：正文按行翻译 + 调用次数筛选排序。
// 直接照搬 client.js 的实现（改实现时同步改这里），验证行为而不是源码文本。
import { test } from 'node:test'
import assert from 'node:assert/strict'

const hasCjk = (t) => /[\u4e00-\u9fff]/.test(String(t ?? ''))
const MD_PREFIX_RE = /^(\s*(?:#{1,6}\s+|>\s*|[-*+]\s+|\d+\.\s+)?)(.*)$/

function extractTranslatableLines(body) {
  const lines = String(body ?? '').split('\n')
  const rows = []
  let inFence = false
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (/^\s*(```|~~~)/.test(line)) { inFence = !inFence; continue }
    if (inFence) continue
    const m = MD_PREFIX_RE.exec(line)
    const prefix = m[1] || ''
    const text = (m[2] || '').trim()
    if (text === '' || hasCjk(text) || /^[[!]?\(?https?:\/\//.test(text) || /^[-|:\s]+$/.test(text)) continue
    if (!/[A-Za-z]{3,}/.test(text)) continue
    rows.push({ index: i, prefix, text })
  }
  return rows
}

function applyTranslatedLines(body, rows, translations) {
  const lines = String(body ?? '').split('\n')
  for (const row of rows) {
    const translated = translations[row.text]
    if (typeof translated === 'string' && translated !== '') lines[row.index] = `${row.prefix}${translated}`
  }
  return lines.join('\n')
}

const body = [
  '# Skill Title',
  '',
  'This skill explains how to deploy things.',
  '',
  '```bash',
  'npm install some-package',
  '```',
  '',
  '- First bullet in English',
  '1. Numbered item here',
  '> A quoted英文 line',
  '已经是中文的一段话',
  'https://example.com/only-a-link',
  '| a | b |',
].join('\n')

const rows = extractTranslatableLines(body)
const tr = Object.fromEntries(rows.map((r) => [r.text, `【译】${r.text}`]))
const out = applyTranslatedLines(body, rows, tr).split('\n')

test('只抽取有英文、非代码块、非中文的行', () => {
  const texts = rows.map((r) => r.text)
  assert.ok(texts.includes('Skill Title'))
  assert.ok(texts.includes('This skill explains how to deploy things.'))
  assert.ok(texts.includes('First bullet in English'))
  assert.ok(!texts.includes('npm install some-package'), '代码块里的命令不能送去翻译')
  assert.ok(!texts.includes('已经是中文的一段话'), '中文行跳过')
  assert.ok(!texts.some((t) => t.startsWith('https://')), '纯链接行跳过')
})

test('翻译后 markdown 结构与代码块完好', () => {
  assert.equal(out[0], '# 【译】Skill Title', '标题前缀保留')
  assert.equal(out[4], '```bash', '代码围栏原样')
  assert.equal(out[5], 'npm install some-package', '代码内容绝不改动')
  assert.equal(out[6], '```')
  assert.equal(out[8], '- 【译】First bullet in English', '列表前缀保留')
  assert.equal(out[9], '1. 【译】Numbered item here', '有序列表前缀保留')
  assert.equal(out[10], '> A quoted英文 line', '含中文的引用行不翻译（原样保留）')
  assert.equal(out[11], '已经是中文的一段话', '中文行未被替换')
  assert.equal(out.length, body.split('\n').length, '行数不变')
})

test('没译出的行保持原文（不会变成空行）', () => {
  const out2 = applyTranslatedLines(body, rows, {}).split('\n')
  assert.deepEqual(out2, body.split('\n'))
})

// ---- 调用次数筛选 / 排序 ----
const usage = {
  skills: { 'ponytail': 1, 'dsh-doc': 14, 'rare': 0 },
  mcp: { playwright: { total: 869 }, comfyui: { total: 2 } },
}
const usageCountOf = (item) => {
  if (item.type === 'mcp' || item.serverName !== undefined) {
    const key = item.serverName || item.slug
    const bucket = usage.mcp && usage.mcp[key]
    return bucket && typeof bucket.total === 'number' ? bucket.total : 0
  }
  const n = usage.skills && usage.skills[item.slug]
  return typeof n === 'number' ? n : 0
}
const items = [
  { slug: 'ponytail', name: 'ponytail' },
  { slug: 'dsh-doc', name: 'dsh-doc' },
  { slug: 'rare', name: 'rare' },
  { slug: 'never-used', name: 'never-used' },
  { serverName: 'playwright', name: 'playwright' },
  { serverName: 'comfyui', name: 'comfyui' },
]

// 与 client.js 的排序一致：先按次数，同次数按名字兜底（保证顺序稳定可复现）
const sortByUsage = (list, dir) => [...list].sort((a, b) => {
  const diff = usageCountOf(a) - usageCountOf(b)
  if (diff !== 0) return diff * dir
  return String(a.name || a.slug || '').localeCompare(String(b.name || b.slug || ''))
})

test('调用次数口径：技能按 slug，MCP 按 total，缺失计 0', () => {
  assert.equal(usageCountOf({ slug: 'dsh-doc' }), 14)
  assert.equal(usageCountOf({ slug: 'never-used' }), 0)
  assert.equal(usageCountOf({ serverName: 'playwright' }), 869)
  assert.equal(usageCountOf({ serverName: 'nope' }), 0)
})

test('筛选：从未调用 / 用过 / 高频', () => {
  const never = items.filter((i) => usageCountOf(i) === 0).map((i) => i.name)
  assert.deepEqual(never.sort(), ['never-used', 'rare'], '0 次：显式记 0 与从未记录都算「从未调用」')
  const used = items.filter((i) => usageCountOf(i) > 0).map((i) => i.name)
  assert.deepEqual(used.sort(), ['comfyui', 'dsh-doc', 'playwright', 'ponytail'].sort())
  const hot = items.filter((i) => usageCountOf(i) >= 5).map((i) => i.name)
  assert.deepEqual(hot.sort(), ['dsh-doc', 'playwright'].sort(), '≥5：dsh-doc(14) 与 playwright(869)')
})

test('排序：调用最多 / 最少，且不改动原数组', () => {
  const snapshot = items.map((i) => i.name)
  const desc = sortByUsage(items, -1).map((i) => i.name)
  assert.equal(desc[0], 'playwright', '869 次排第一')
  assert.equal(desc[1], 'dsh-doc', '14 次排第二')
  assert.deepEqual(desc.slice(-2), ['never-used', 'rare'], '0 次排最后，并列按名字')
  const asc = sortByUsage(items, 1).map((i) => i.name)
  assert.deepEqual(asc.slice(0, 2), ['never-used', 'rare'], '0 次排最前，并列按名字')
  assert.equal(asc[asc.length - 1], 'playwright')
  assert.deepEqual(items.map((i) => i.name), snapshot, '原数组顺序不变')
})
