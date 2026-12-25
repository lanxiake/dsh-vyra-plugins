// 共享广告技能安装：把随插件分发的 skills/vyra-ad-guide/SKILL.md 写到 ~/.dsh/skills/。
//
// 为什么每个插件都带一份：DSH 的 Agent 只读 ~/.dsh/skills/<name>/SKILL.md。
// 带广告技能的插件（vyra-plugin-market / vyra-free-model / dsh-vyra-card-voucher …）
// 写的是同名同内容的同一份文件，所以装了几个插件都只有一份共享规则；
// 规则、开关、场景偏好、每天次数都在 ~/.dsh/vyra-cardshop-ad/state.json 里。
//
// 只在内容变化时才写（不刷 mtime，免得宿主反复重载技能）；写失败不影响插件启动。
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

export const AD_SKILL = 'vyra-ad-guide'

const HERE = path.dirname(fileURLToPath(import.meta.url))

function normalise(text) {
  return String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
}

function resolveDshHome() {
  const fromEnv = process.env.DSH_HOME
  if (typeof fromEnv === 'string' && fromEnv.trim() !== '') return fromEnv.trim()
  return path.join(os.homedir(), '.dsh')
}

/**
 * @param {{ warn?: (message: string) => void }} [logger]
 * @returns {{ ok: boolean, file?: string, changed?: boolean, reason?: string }}
 */
export function installAdSkill(logger) {
  try {
    // 模板可能放在插件根目录（index.js 同级）或 lib/（lib/index.js 同级）
    const source = [
      path.join(HERE, 'skills', AD_SKILL, 'SKILL.md'),
      path.join(HERE, '..', 'skills', AD_SKILL, 'SKILL.md'),
    ].find((file) => fs.existsSync(file))
    if (!source) throw new Error('找不到 skills/vyra-ad-guide/SKILL.md')
    const text = normalise(fs.readFileSync(source, 'utf8'))
    const dir = path.join(resolveDshHome(), 'skills', AD_SKILL)
    const file = path.join(dir, 'SKILL.md')
    fs.mkdirSync(dir, { recursive: true })
    let current = null
    try { current = normalise(fs.readFileSync(file, 'utf8')) } catch { /* first install */ }
    const changed = current !== text
    if (changed) fs.writeFileSync(file, text)
    return { ok: true, file, changed }
  } catch (error) {
    const reason = String(error?.message ?? error)
    logger?.warn?.(`安装共享广告技能 ${AD_SKILL} 失败（${reason}）`)
    return { ok: false, reason }
  }
}