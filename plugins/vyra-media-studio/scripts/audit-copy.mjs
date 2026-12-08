/**
 * Fail the build when user-facing copy drifts back into machine voice.
 *
 * The de-AI pass on this plugin was a one-off edit; without a check it will
 * erode the first time somebody adds a page in a hurry. The markers below are
 * the ones that actually appeared here, not a generic style guide:
 *
 * - an em dash, which welds an explanation onto its conclusion and eats width
 *   in a 208px menu;
 * - "系统" used as a speaker, which describes how the software works instead of
 *   telling the person what to do;
 * - `A · B · C` subtitles, which give nouns but not a point;
 * - empty states that only say something is empty, and error messages that say
 *   an operation failed without naming the box.
 *
 * Only **string literals** are scanned. Comments and documentation are prose
 * about the code, and dashes belong there.
 */
import { readFileSync, readdirSync, statSync } from 'node:fs'
import { join } from 'node:path'

/** Every string literal in a JS source, with comments already removed. */
function literals(source) {
  let out = ''
  let i = 0
  let inBlock = false
  let inLine = false
  let inString = null
  while (i < source.length) {
    const ch = source[i]
    const next = source[i + 1]
    if (inBlock) {
      if (ch === '*' && next === '/') { inBlock = false; i += 2; continue }
      if (ch === '\n') out += '\n'
      i += 1
      continue
    }
    if (inLine) {
      if (ch === '\n') { inLine = false; out += '\n' }
      i += 1
      continue
    }
    if (inString) {
      if (ch === '\\') { out += source.slice(i, i + 2); i += 2; continue }
      if (ch === inString) inString = null
      out += ch
      i += 1
      continue
    }
    if (ch === '/' && next === '*') { inBlock = true; i += 2; continue }
    if (ch === '/' && next === '/') { inLine = true; i += 2; continue }
    if (ch === '"' || ch === "'" || ch === '`') { inString = ch; out += ch; i += 1; continue }
    i += 1
  }

  const found = []
  const re = /'([^'\\\n]*(?:\\.[^'\\\n]*)*)'|"([^"\\\n]*(?:\\.[^"\\\n]*)*)"|`([^`\\]*(?:\\.[^`\\]*)*)`/g
  let line = 1
  let last = 0
  for (const match of out.matchAll(re)) {
    line += out.slice(last, match.index).split('\n').length - 1
    last = match.index
    found.push({ text: match[1] ?? match[2] ?? match[3] ?? '', line })
  }
  return found
}

const CJK = /[\u4e00-\u9fff]/

const RULES = [
  ['em-dash', /——/, '破折号把结论和解释焊在一起，换成句号或逗号'],
  ['system-speaking', /系统(会|不会|自己|检测到|自动)/, '别让「系统」当主语，直接对用户说'],
  ['label-chain', /^[^·]{2,12} · [^·]{2,12}$/, '`A · B` 形式的副标题只给名词不给重点，写成一句话'],
  ['empty-state-noop', /^(暂无数据|暂时是空的|还没有内容|暂无内容)[。.!]?$/, '空态要给一个动作，或者一个状态结论'],
  ['vague-failure', /^(操作失败|校验失败|参数错误|处理失败)[。.]?$/, '报错要说清是哪一格、为什么、怎么改'],
]

/** Phrases that were actually rewritten in this plugin. A regression is a bug. */
const RETIRED = [
  '全系统的源头',
  '五层框架 · 填满才算拆完',
  '受众 · 角度 · 来源都可追',
  '漏斗归因 · 分开回写',
  '该动手了',
  '系统不会自己往画像里塞事实',
  '这条流水线现在堵在哪',
  '从这里读外面的内容',
  '要写清是谁 + 什么处境',
]

/** A dash inside a URL, a regex or a CSS value is not prose. */
const ALLOW = [
  /^https?:/,
  /^\//,
  /^-?\d/,
]

function walk(dir, out = []) {
  for (const name of readdirSync(dir)) {
    if (name === 'node_modules' || name === 'dist') continue
    const path = join(dir, name)
    if (statSync(path).isDirectory()) walk(path, out)
    else if (name.endsWith('.js')) out.push(path)
  }
  return out
}

const files = [...walk('client'), ...walk('lib')]
const problems = []

for (const file of files) {
  const found = literals(readFileSync(file, 'utf8'))
  for (const { text, line } of found) {
    if (!CJK.test(text)) continue
    if (ALLOW.some((re) => re.test(text))) continue
    for (const [kind, re, why] of RULES) {
      if (re.test(text)) problems.push({ file, line, kind, why, text })
    }
    for (const phrase of RETIRED) {
      if (text.includes(phrase)) {
        problems.push({ file, line, kind: 'retired-phrase', why: '这句话上一轮改掉了，别改回来', text })
      }
    }
  }
}

if (problems.length === 0) {
  console.log(`copy ok: ${files.length} files, no machine-voice markers in any string literal`)
} else {
  console.log(`${problems.length} finding(s) across ${files.length} files\n`)
  for (const p of problems) {
    console.log(`${p.file}:${p.line}  [${p.kind}]`)
    console.log(`  ${p.text.slice(0, 120)}`)
    console.log(`  → ${p.why}\n`)
  }
  process.exitCode = 1
}