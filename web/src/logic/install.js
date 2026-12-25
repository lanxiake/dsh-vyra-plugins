import { asPluginAddSpec } from './install-info.mjs'

/**
 * 真实可执行的一键安装方式。
 * 全量目录里 manual(7926) / script(79) / desktop(41) / pack(5) 没有可执行命令，
 * 不能再给它们兜底成 `dsh plugin --profile web add <package>` 伪造一键安装。
 * 口径与「可一键安装」筛选一致：method ∈ {dsh-plugin-add, npm-global, git-clone}
 * 且存在与该方式匹配的可执行 command / spec（dsh-plugin-add 可用合法 npm 包名作 spec）。
 */
export const ONE_CLICK_METHODS = new Set(['dsh-plugin-add', 'npm-global', 'git-clone'])

const PLUGIN_ADD = 'dsh plugin --profile web add '
const NPM_GLOBAL = /^npm\s+(?:install|i)\s+(?:-g|--global)\s+\S/i
const GIT_CLONE = /^git\s+clone\b/i

function clean(value) {
  return typeof value === 'string' ? value.trim() : ''
}

/** 仅返回与 installMethod 一致、真实可执行的命令；否则返回 ''。 */
export function installCommandOf(plugin) {
  const method = clean(plugin?.install?.method)
  if (!ONE_CLICK_METHODS.has(method)) return ''

  const command = clean(plugin?.install?.command)
  if (method === 'npm-global') return NPM_GLOBAL.test(command) ? command : ''
  if (method === 'git-clone') return GIT_CLONE.test(command) ? command : ''

  // dsh-plugin-add：spec 优先；无 spec 时 package 也是构建期声明的 npm 安装目标。
  for (const candidate of [clean(plugin?.install?.spec), clean(plugin?.package)]) {
    const safe = asPluginAddSpec(candidate)
    if (safe) return PLUGIN_ADD + safe
  }
  return ''
}

/** 方法层一键安装判定（用于 search.json 仅有 method 字段的轻量摘要卡）。 */
export function isOneClickMethod(method) {
  return ONE_CLICK_METHODS.has(clean(method))
}

/**
 * 一键安装判定：徽章、安装按钮与「可一键安装」筛选共用同一口径。
 * methodOnly=true 时只按方法判定，供不含 command/spec 的搜索摘要卡与筛选使用。
 */
export function isOneClickInstall(plugin, options = {}) {
  if (!isOneClickMethod(plugin?.install?.method)) return false
  return options.methodOnly || installCommandOf(plugin) !== ''
}

/** 手动安装判定：与一键安装互斥。 */
export function isManualInstall(plugin) {
  return !isOneClickInstall(plugin)
}
