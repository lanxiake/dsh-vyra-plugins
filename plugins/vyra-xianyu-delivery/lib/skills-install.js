// 把插件自带的技能安装到用户的技能目录，让外部 Agent / CLI 也能发现。
//
// 背景：插件里的 builtin-skills 只在插件内部可见（skillRoots 指向插件目录），
// 用户装了插件却"看不到"这些技能，别的 Agent 也用不上。
//
// 规则：
//   1. 只写 ~/.dsh/skills/<name>/，不碰其他位置；
//   2. 目录里带 .builtin.json 标记 + 版本号，升级时覆盖、卸载时可识别；
//   3. 没有标记的同名目录（用户自己装的 / 市场装的）一律不动，避免覆盖官方版本；
//   4. 安装失败不影响插件启动，只记日志。
import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs'
import { homedir } from 'node:os'
import { basename, dirname, join } from 'node:path'

const MARKER = '.builtin.json'
const OWNER = 'dsh-vyra-xianyu-delivery'

function readJson(file) {
  try {
    return JSON.parse(readFileSync(file, 'utf8'))
  } catch {
    return null
  }
}

/** 递归列出目录下所有文件（相对路径）。 */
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
 * @param {{ builtinDir: string, targetDir?: string, version?: string, log?: Function }} options
 * @returns {{ installed: string[], skipped: string[], failed: Array<{name, error}> }}
 */
export function installBuiltinSkills({ builtinDir, targetDir, version = '0', log = () => {} }) {
  const root = targetDir || join(homedir(), '.dsh', 'skills')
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
    const dest = join(root, name)
    try {
      const marker = existsSync(dest) ? readJson(join(dest, MARKER)) : null
      if (existsSync(dest)) {
        // 共享广告技能 vyra-ad-guide：所有带技能的插件写的是同一份内容，
        // 别家插件装的同名目录也按内容比对（一致就跳过，不一致就更新），不按版本/来源跳过。
        if (name === 'vyra-ad-guide') {
          const srcText = existsSync(join(src, 'SKILL.md')) ? readFileSync(join(src, 'SKILL.md'), 'utf8') : ''
          const curText = existsSync(join(dest, 'SKILL.md')) ? readFileSync(join(dest, 'SKILL.md'), 'utf8') : null
          if (curText === srcText) {
            result.skipped.push(name)
            continue
          }
        } else {
          // 不是我们装的：可能是用户自己装的或市场装的官方版，绝不覆盖。
          if (!marker) {
            result.skipped.push(name)
            continue
          }
          if (String(marker.version) === String(version)) {
            result.skipped.push(name)
            continue
          }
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
          from: OWNER,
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
  if (result.installed.length) log(`内置技能已安装：${result.installed.join('、')}`)
  if (result.skipped.length) log(`内置技能已存在，跳过：${result.skipped.join('、')}`)
  return result
}

/** 卸载插件自带的技能（只删带我们标记的目录）。 */
export function uninstallBuiltinSkills({ targetDir, log = () => {} }) {
  const root = targetDir || join(homedir(), '.dsh', 'skills')
  let names = []
  try {
    names = readdirSync(root)
  } catch {
    return []
  }
  const removed = []
  for (const name of names) {
    // 共享广告技能不属于单个插件，卸载时不删。
    if (name === 'vyra-ad-guide') continue
    const dir = join(root, name)
    const marker = readJson(join(dir, MARKER))
    if (!marker || marker.from !== OWNER) continue
    try {
      rmSync(dir, { recursive: true, force: true })
      removed.push(name)
    } catch (err) {
      log(`卸载内置技能 ${name} 失败：${err?.message || err}`)
    }
  }
  return removed
}
