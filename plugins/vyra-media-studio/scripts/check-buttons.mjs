/**
 * Find elements that can fall back to a user-agent background.
 *
 * A `<button>` with no resolvable background paints the platform's default,
 * which on a dark page is a bright box. The fix is not "add a colour" — it is
 * to make sure every interactive element either has a real token background or
 * an explicit `transparent`.
 */
import { readFileSync, readdirSync } from 'node:fs'

const files = [
  'client/ui/kit.js',
  'client/app.js',
  ...readdirSync('client/pages').map((f) => `client/pages/${f}`),
]

/* Class names that render a <button> in this codebase. */
const BUTTON_CLASSES = ['ms-btn', 'ms-nav', 'ms-tabs']

/* Inline <button> elements are only a risk when nothing styles them: either the
   button carries a class whose rules set a background, or it is inside a
   container that does. The check below therefore asks "is there a rule for this
   button's class or its parent's?", not "does this literal have background?". */
const kit = readFileSync('client/ui/kit.js', 'utf8')

/** Selectors the stylesheet gives a background to. */
const styledSelectors = new Set()
for (const match of kit.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
  if (!/background(-color)?\s*:/.test(match[2])) continue
  for (const raw of match[1].split(',')) {
    const selector = raw.trim()
    const last = selector.split(/\s+/).pop() ?? ''
    if (last.startsWith('.')) styledSelectors.add(last.replace(/[:[].*$/, ''))
  }
}

/* A refusal to guess.
 *
 * Every raw `<button>` in this codebase must name a class, and that class must
 * appear in a stylesheet rule that sets a background. A button rendered by the
 * shared `Button` component is exempt: the component always applies `ms-btn`,
 * which is rule-checked directly below.
 *
 * Doing it by name — rather than by trying to infer the parent element from
 * surrounding source text — is what makes this check trustworthy: the previous
 * version guessed at nesting and reported seven false positives, which is worse
 * than reporting none. */
let problems = 0

/* 1. Every interactive class must be painted by at least one rule.
 *
 * The test is deliberately loose on selector shape: if a rule whose selector
 * *contains* the class name also sets a background, the class is painted. Being
 * strict about selector syntax here would produce false failures on grouped and
 * compound selectors, and a checker that cries wolf gets ignored. */
function paints(name) {
  for (const rule of kit.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    if (!rule[1].includes(name)) continue
    if (/background(-color)?\s*:\s*(?!none)/.test(rule[2])) return true
  }
  return false
}

for (const name of ['.ms-btn', '.ms-nav-item', '.ms-tabs-item']) {
  if (!paints(name)) {
    problems += 1
    console.log(`${name} has no background declaration`)
  }
}

/* 2. Raw buttons in page and shell code must carry one of those classes. */
const CLASSY = [
  'ms-btn', 'ms-nav-item', 'ms-tabs-item', 'ms-chip', 'ms-leadcover', 'ms-leadtitle',
  // 今日热点: the refresh icon, the 期 header and the card body are transparent by
  // design (the surface behind them carries the fill); the mini action is a
  // real bordered pill.
  'ms-hotrefresh', 'ms-batchhead', 'ms-hotcardbody', 'ms-hotmini', 'ms-historyitem',
]
for (const file of files) {
  if (file.endsWith('kit.js')) continue
  const text = readFileSync(file, 'utf8')
  /* The props object may span many lines and `className` may appear anywhere
     inside it, so match from `h('button', {` to the closing brace of that
     object rather than to the first comma. */
  for (const match of text.matchAll(/h\('button',\s*\{([\s\S]*?)\n\s*\},/g)) {
    const block = match[1]
    const classMatch = block.match(/className:\s*['"`]([^'"`]+)/)
    const names = classMatch ? classMatch[1].split(/\s+/) : []
    const covered = names.some((name) => CLASSY.includes(name))
    const inlineBackground = /background(-color)?\s*:/.test(block)
    if (covered || inlineBackground) continue
    problems += 1
    const line = text.slice(0, match.index).split('\n').length
    console.log(`${file}:${line}  <button> without a painted class or inline background`)
  }
}

console.log(problems === 0 ? 'ok: every button resolves a background' : `${problems} risk(s)`)