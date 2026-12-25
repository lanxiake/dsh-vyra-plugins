// 把插件自带的技能安装到用户的技能目录（~/.dsh/skills/<name>/），让 DSH 里的 AI 助手、
// 面板「AI 助手」会话和其他 Agent / CLI 都能发现并操作卡券插件。
//
// 规则：
//   1. 只写 ~/.dsh/skills/<name>/（默认），不碰其他位置；
//   2. 目录里带 .builtin.json 标记 + 版本号，升级时覆盖、卸载时可识别；
//   3. 没有本插件标记的同名目录（用户自己装的 / 市场装的）一律不动；
//   4. 安装失败不影响插件启动。
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { basename, dirname, join } from 'node:path'

const MARKER = '.builtin.json'
export const BUILTIN_SKILL_OWNER = 'dsh-vyra-card-voucher'

function readJson(file) {
  try { return JSON.parse(readFileSync(file, 'utf8')) } catch { return null }
}

function walk(dir, prefix = '') {
  const out = []
  for (const name of readdirSync(join(dir, prefix))) {
    const rel = prefix ? join(prefix, name) : name
    if (statSync(join(dir, rel)).isDirectory()) out.push(...walk(dir, rel))
    else out.push(rel)
  }
  return out
}

/**
 * @param {{ builtinDir: string, targetDir: string, version?: string, log?: Function }} options
 * @returns {{ installed: string[], skipped: string[], failed: Array<{name,error}> }}
 */
export function installBuiltinSkills({ builtinDir, targetDir, version = '0', log = () => {} }) {
  const result = { installed: [], skipped: [], failed: [] }
  let names = []
  try {
    names = readdirSync(builtinDir).filter((n) => statSync(join(builtinDir, n)).isDirectory())
  } catch (err) {
    log(`读取内置技能目录失败：${err?.message || err}`)
    return result
  }
  for (const name of names) {
    const src = join(builtinDir, name)
    const dest = join(targetDir, name)
    try {
      const marker = existsSync(dest) ? readJson(join(dest, MARKER)) : null
      if (existsSync(dest)) {
        // 共享广告技能 vyra-ad-guide：所有带技能的插件写的是同一份内容，
        // 别家插件装的同名目录也按内容比对（一致就跳过，不一致就更新），不按版本/来源跳过。
        if (name === 'vyra-ad-guide') {
          const srcText = existsSync(join(src, 'SKILL.md')) ? readFileSync(join(src, 'SKILL.md'), 'utf8') : ''
          const curText = existsSync(join(dest, 'SKILL.md')) ? readFileSync(join(dest, 'SKILL.md'), 'utf8') : null
          if (curText === srcText) { result.skipped.push(name); continue }
        } else {
          if (!marker || marker.from !== BUILTIN_SKILL_OWNER) { result.skipped.push(name); continue }
          if (String(marker.version) === String(version)) { result.skipped.push(name); continue }
        }
      }
      mkdirSync(dest, { recursive: true })
      for (const rel of walk(src)) {
        const target = join(dest, rel)
        mkdirSync(dirname(target), { recursive: true })
        copyFileSync(join(src, rel), target)
      }
      // 共享广告技能不属于单个插件：不写归属标记，卸载任一插件也不删它。
      if (name !== 'vyra-ad-guide') {
        writeFileSync(join(dest, MARKER), JSON.stringify({
          from: BUILTIN_SKILL_OWNER,
          name: basename(dest),
          version: String(version),
          installedAt: new Date().toISOString(),
        }, null, 2))
      }
      result.installed.push(name)
    } catch (err) {
      result.failed.push({ name, error: String(err?.message || err) })
      log(`安装内置技能 ${name} 失败：${err?.message || err}`)
    }
  }
  if (result.installed.length) log(`内置技能已安装：${result.installed.join('、')} → ${targetDir}`)
  return result
}

/** 卸载本插件安装的内置技能（只删带本插件标记的目录）。 */
export function uninstallBuiltinSkills({ targetDir, log = () => {} }) {
  let names = []
  try { names = readdirSync(targetDir) } catch { return [] }
  const removed = []
  for (const name of names) {
    // 共享广告技能不属于单个插件，卸载时不删。
    if (name === 'vyra-ad-guide') continue
    const dir = join(targetDir, name)
    const marker = readJson(join(dir, MARKER))
    if (!marker || marker.from !== BUILTIN_SKILL_OWNER) continue
    try { rmSync(dir, { recursive: true, force: true }); removed.push(name) } catch (err) { log(`卸载内置技能 ${name} 失败：${err?.message || err}`) }
  }
  return removed
}