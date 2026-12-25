// Host half: the market itself is a browser-side view — the index documents are
// ordinary JSON served with `Access-Control-Allow-Origin`, the client fetches
// them directly, and every plugin change goes through the Host's own
// `remote.pluginManager` / `remote.pluginMarket` namespaces. No Host route,
// service, or storage belongs here.
//
// The one Host job is the skills: everything under `skills/` is copied into
// `~/.dsh/skills`. `vyra-market-guide` teaches a user's agent how to search and
// install plugins; `vyra-ad-guide` is the ONE promo rule shared by every plugin
// that carries an ad slot (same file name + same text everywhere, so installing
// several plugins still means one quota, one off-switch, one scene preference).
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const name = 'dsh-plugin-market'
export const inject = []

/** The guide skill this plugin drops into the harness' skills directory. */
export const GUIDE_SKILL = 'vyra-market-guide'
/** The promo rule shared by every plugin with an ad slot (same file in every plugin). */
export const AD_SKILL = 'vyra-ad-guide'

export function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return path.join(os.homedir(), '.dsh')
}

/** CRLF (and a stray BOM) out, LF in: what a skill file should look like. */
function normaliseNewlines(text) {
  return String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

/** Skill folders shipped inside this package (`skills/<name>/SKILL.md`). */
function skillNames() {
  const root = path.join(import.meta.dirname, 'skills')
  try {
    return fs.readdirSync(root, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && fs.existsSync(path.join(root, entry.name, 'SKILL.md')))
      .map((entry) => entry.name)
      .sort()
  } catch {
    return []
  }
}

/**
 * Install (or refresh) every skill this plugin ships: the market guide plus the
 * shared `vyra-ad-guide` promo rule.
 *
 * Written only when the text changed: rewriting on every boot would bump the
 * mtime and make the harness reload a skill that did not move.
 */
export function installGuideSkill(logger) {
  const names = skillNames()
  if (names.length === 0) {
    const reason = 'skills/ 下没有 SKILL.md'
    logger?.warn?.(`dsh-vyra-plugin-market: 技能目录缺失（${reason}）`)
    return { ok: false, reason }
  }
  const files = []
  let changed = false
  let primaryFile = null
  for (const skill of names) {
    let text
    try {
      text = normaliseNewlines(fs.readFileSync(
        path.join(import.meta.dirname, 'skills', skill, 'SKILL.md'), 'utf8',
      ))
    } catch (error) {
      const reason = String(error?.message ?? error)
      logger?.warn?.(`dsh-vyra-plugin-market: 技能 ${skill} 读取失败（${reason}）`)
      continue
    }
    const dir = path.join(resolveDshHome(), 'skills', skill)
    const file = path.join(dir, 'SKILL.md')
    try {
      fs.mkdirSync(dir, { recursive: true })
      let current = null
      try { current = normaliseNewlines(fs.readFileSync(file, 'utf8')) } catch { /* first install */ }
      const didChange = current !== text
      if (didChange) fs.writeFileSync(file, text)
      files.push({ name: skill, file, changed: didChange })
      if (didChange) changed = true
      if (skill === GUIDE_SKILL) primaryFile = file
    } catch (error) {
      const reason = String(error?.message ?? error)
      logger?.warn?.(`dsh-vyra-plugin-market: 无法安装技能 ${skill}（${reason}）`)
    }
  }
  if (files.length === 0) return { ok: false, reason: '没有技能写入成功' }
  return {
    ok: true,
    file: primaryFile ?? files[0].file,
    changed,
    files,
  }
}

export function apply(ctx) {
  installGuideSkill(ctx?.logger ?? console)
}