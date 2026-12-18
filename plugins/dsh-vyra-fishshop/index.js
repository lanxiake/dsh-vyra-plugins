import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readFileSync, existsSync, mkdirSync, cpSync, rmSync } from 'node:fs'
import { homedir } from 'node:os'
import { createWorkerCli, workerAvailable } from './lib/worker.js'
import { createData } from './lib/data.js'
import { createFishshopTools } from './lib/tools.js'

let pluginVersion = '0'
try {
  pluginVersion = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version || '0'
} catch {
  pluginVersion = '0'
}

const here = dirname(fileURLToPath(import.meta.url))

export const name = 'dsh-vyra-fishshop'
export const inject = ['tools']

export function apply(ctx, config = {}) {
  const cfg = {
    readOnly: false,
    confirmWrites: false,
    dataFile: '',
    cliCommand: 'uv',
    ...config,
  }

  const log = (msg) => {
    try {
      if (ctx.logger?.info) ctx.logger.info(`fishshop: ${msg}`)
      else console.log(`fishshop: ${msg}`)
    } catch {
      // 日志失败不影响功能
    }
  }

  // worker 依赖闲鱼客服插件；没装就只注册数据工具，不炸启动。
  if (!workerAvailable()) {
    log('未找到 vyra-xianyu-delivery 的 worker.py，平台工具不可用（数据工具仍可用）。请安装并启用 dsh-vyra-xianyu-delivery。')
  }

  const cli = createWorkerCli({ command: cfg.cliCommand })
  const data = createData(cfg.dataFile || undefined)

  const tools = createFishshopTools({
    cli,
    data,
    guard: { readOnly: Boolean(cfg.readOnly) },
  })

  const disposers = tools.map((def) => ctx.tools.register(def))

  // 内置技能：把「怎么安全地操作与分析」直接给到 agent。
  const skillsDir = join(homedir(), '.dsh', 'skills')
  const builtinSkills = join(here, 'builtin-skills')
  const installedSkills = []
  try {
    if (existsSync(skillsDir)) {
      for (const name of ['fishshop-ops']) {
        const from = join(builtinSkills, name)
        const to = join(skillsDir, name)
        if (existsSync(from) && !existsSync(to)) {
          cpSync(from, to, { recursive: true })
          installedSkills.push(to)
        }
      }
    }
  } catch (err) {
    log(`技能安装失败（不影响工具）：${err?.message || err}`)
  }

  ctx.on('dispose', () => {
    for (const d of disposers) {
      try { d?.() } catch { /* 忽略 */ }
    }
    for (const p of installedSkills) {
      try { rmSync(p, { recursive: true, force: true }) } catch { /* 忽略 */ }
    }
  })

  log(`v${pluginVersion} 就绪：${tools.length} 个工具${cfg.readOnly ? '（只读模式）' : ''}`)
}
