/**
 * dsh-job-hunter — 宿主半边（host half）
 *
 * MVP 只做一件事：把打包在 skills/job-hunter/ 里的 SKILL.md 注册进
 * DSH 的 skill 目录。零依赖、零工具、零出网；V2 才引入 docx 解析
 * 与岗位跟踪工具。
 *
 * 设计约束（沿用 dsh-free-media 实测结论）：
 * 1. 不 import 任何 @deepseek-ai/* 包。第三方插件的模块位于
 *    <profile>/node_modules/<pkg>/lib/，宿主包不在那里，顶层 import
 *    会 ERR_MODULE_NOT_FOUND 并连累整个启动。只用 node 内置模块。
 * 2. 注册一律 try/catch：任何一个注册失败都不该连累插件加载。
 */

import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import path from 'node:path'

/** Stable Loader identity. */
export const name = 'job-hunter'

/** 本插件只消费 skills 服务。 */
export const inject = ['skills']

/** 插件包根目录（lib/ 的上一级）。 */
const PACKAGE_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

/** skill 自身目录：SKILL.md 正文里的 references/... 相对路径以这里为基准。 */
const SKILL_DIR = path.join(PACKAGE_ROOT, 'skills', 'job-hunter')

const SKILL_NAME = 'job-hunter'
const FALLBACK_DESCRIPTION = '求职调研全流程：读简历 → 采集约束 → 四路并行调研 → 带来源的报告。'

/**
 * 拆出 SKILL.md 的 YAML frontmatter。
 * 只认 `key: value` 单行标量（值里的冒号不受影响，取第一个冒号切分），
 * 够用且不引入 yaml 依赖。带引号的值去引号。
 */
export function splitFrontmatter(raw) {
  const m = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(raw)
  if (!m) return { frontmatter: {}, body: raw }
  const frontmatter = {}
  for (const line of m[1].split(/\r?\n/)) {
    const km = /^([A-Za-z][\w-]*):\s?(.*)$/.exec(line)
    if (km) frontmatter[km[1]] = km[2].replace(/^["'](.*)["']$/, '$1')
  }
  return { frontmatter, body: raw.slice(m[0].length) }
}

export function apply(ctx) {
  // ---- 注册 skill（这是「装完即用」的主体）----
  try {
    const skillFile = path.join(SKILL_DIR, 'SKILL.md')
    const raw = readFileSync(skillFile, 'utf8')
    const { frontmatter, body } = splitFrontmatter(raw)
    ctx.skills.register({
      name: frontmatter.name || SKILL_NAME,
      description: frontmatter.description || FALLBACK_DESCRIPTION,
      ...(frontmatter.whenToUse ? { whenToUse: frontmatter.whenToUse } : {}),
      content: body,
      source: 'bundled',
      provider: SKILL_NAME,
      // 让 skill 正文里的相对路径（references/*.md）落到本包的 skill 目录。
      resourceBase: { kind: 'directory', path: SKILL_DIR },
    })
  } catch (e) {
    ctx.logger?.warn?.(`[job-hunter] 注册 skill 失败：${e.message}`)
  }
}
