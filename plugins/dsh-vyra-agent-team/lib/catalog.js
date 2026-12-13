/**
 * **可配置目录**：给编辑器列出这台机器上真实存在的能力、技能和 MCP 服务。
 *
 * ## 为什么需要它
 *
 * 编辑器原来只有「能力」一栏是可视化的，工具 / 技能 / MCP 只能靠手打名字：
 *
 * | 字段 | 以前 | 用户实际要做的 |
 * |---|---|---|
 * | `capabilities` | 有复选框 | 点选 |
 * | `denyTools` | **手打工具名** | 从列表里挑 |
 * | `skills` | **手打技能名** | 从列表里挑 |
 * | MCP | **完全没有** | 逐台服务开关 |
 *
 * 手打名字的问题不是"不方便"，而是**打错了不报错**：写 `read_file` 进去，名册照样保存，
 * 到了那一轮模型才发现没有这个工具。所以这里把"这台机器上到底有什么"读出来给前端。
 *
 * ## 三类目录的来源（都走宿主已有的服务，不自己扫盘）
 *
 * | 类别 | 来源 | 读不到时 |
 * |---|---|---|
 * | 能力 | `members/capabilities.js` 的静态目录 | 不可能失败 |
 * | 工具 | `ctx.tools.definitions()` | `[]` + `unavailable: true` |
 * | 技能 | `ctx.skills.snapshot()` | `[]` + `unavailable: true` |
 * | MCP | 从工具名 `mcp__<server>__<tool>` 反推分组 | `[]`（见下） |
 *
 * MCP 没有单独的清单服务是**故意的**：宿主把 MCP 工具注册进同一个工具表，所以"哪些服务在"
 * 只能从工具名反推。`ctx.mcpManager.list()` 也能给，但它列的是**已配置**的服务（含没启用的），
 * 而这里要的是"现在真的能用哪些"—— 两者不是一回事，混用会让面板显示一个其实拿不到的工具。
 *
 * ## 读不到时给 `unavailable` 而不是空数组
 *
 * `[]` 与"服务没装 / 还在启动"在界面上长得一样，但用户该做的事完全不同：前者是"这台机器就是
 * 没有"，后者是"等一下再看"。所以每类都带上 `unavailable`，编辑器据此显示"暂时读不到"而不是
 * 一个让人以为"没东西可选"的空列表。
 *
 * @module dsh-vyra-agent-team/lib/catalog
 */

import { CAPABILITIES } from './members/capabilities.js'

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const filled = (value) => typeof value === 'string' && value.trim() !== ''

/** MCP 工具名的前缀（宿主约定：`mcp__<server>__<tool>`）。 */
const MCP_PREFIX = 'mcp__'

/**
 * 从工具名反推它属于哪个 MCP 服务。
 *
 * `mcp__playwright__browser_click` → `playwright`；
 * `mcp__mcp__app_get` → `mcp`（服务名本身可能带 `__`，所以只切第一个）；
 * 不是 MCP 工具 → `''`。
 *
 * @param {unknown} name
 * @returns {string}
 */
export function mcpServerOf(name) {
  if (!filled(name) || !name.startsWith(MCP_PREFIX)) return ''
  const rest = name.slice(MCP_PREFIX.length)
  const cut = rest.indexOf('__')
  return cut > 0 ? rest.slice(0, cut) : ''
}

/**
 * 把工具清单按"普通工具 / MCP 服务"分开。
 *
 * @param {Array<{ name: string, description?: string }>} tools
 * @returns {{ plain: Array<object>, servers: Array<{ name: string, toolCount: number, tools: string[] }> }}
 */
export function splitTools(tools) {
  const plain = []
  const byServer = new Map()
  for (const tool of Array.isArray(tools) ? tools : []) {
    if (!isRecord(tool) || !filled(tool.name)) continue
    const server = mcpServerOf(tool.name)
    if (server === '') {
      plain.push(tool)
      continue
    }
    if (!byServer.has(server)) byServer.set(server, [])
    byServer.get(server).push(tool.name)
  }
  const servers = [...byServer.entries()]
    .map(([name, names]) => ({ name, toolCount: names.length, tools: [...names].sort() }))
    .sort((left, right) => left.name.localeCompare(right.name))
  return { plain, servers }
}

/**
 * 读一份完整的可配置目录。
 *
 * @param {object} rt - 运行时（要 `rt.ctx` 才能查宿主服务）。
 * @param {object} [options]
 * @param {Function} [options.warn] - 记警告（服务读不到时说清楚是哪一类）。
 * @returns {Promise<{
 *   capabilities: Array<{ id: string, label: string, hint: string }>,
 *   tools: Array<{ name: string, description: string }>,
 *   skills: Array<{ name: string, description: string, source: string }>,
 *   mcpServers: Array<{ name: string, toolCount: number, tools: string[] }>,
 *   unavailable: { tools: boolean, skills: boolean },
 * }>}
 */
export async function readCatalog(rt, options = {}) {
  const warn = typeof options.warn === 'function' ? options.warn : () => undefined
  const ctx = isRecord(rt) && isRecord(rt.ctx) ? rt.ctx : null

  // ① 能力：静态目录，不可能失败。
  //
  //    文案给**两种语言**（`caps` 本身是 `{ zh, en }`），由客户端按当前语言挑 ——
  //    服务端不该猜用户在看哪种语言，那会让"切了语言但能力名没变"。
  const capabilities = CAPABILITIES.map((capability) => ({
    id: capability.id,
    label: isRecord(capability.label)
      ? { zh: String(capability.label.zh ?? capability.id), en: String(capability.label.en ?? capability.id) }
      : { zh: capability.id, en: capability.id },
    // 这项能力会放出哪些工具 —— 编辑器用它做副标题（"文件读写 · read / write / edit"）。
    tools: Array.isArray(capability.tools) ? [...capability.tools] : [],
  }))

  // ② 工具 + MCP：从工具注册表读。
  let tools = []
  let mcpServers = []
  let toolsUnavailable = false
  try {
    const registry = ctx !== null && typeof ctx.get === 'function' ? ctx.get('tools') : undefined
    const definitions = registry !== undefined && typeof registry.definitions === 'function'
      ? registry.definitions()
      : []
    const rows = (Array.isArray(definitions) ? definitions : [])
      .filter((tool) => isRecord(tool) && filled(tool.name))
      .map((tool) => ({
        name: String(tool.name),
        description: String(tool.description ?? '').split('\n')[0].slice(0, 200),
      }))
      .sort((left, right) => left.name.localeCompare(right.name))
    const split = splitTools(rows)
    tools = split.plain
    mcpServers = split.servers
  } catch (error) {
    toolsUnavailable = true
    warn(`读不出工具目录（编辑器只能手填工具名）：${String(error?.message ?? error)}`)
  }

  // ③ 技能：读技能目录快照。`snapshot()` 的形状在不同版本上略有差异（`skills` / `items` /
  //    直接是数组），三种都认 —— 认不出就如实报"读不到"，不编一个空清单。
  let skills = []
  let skillsUnavailable = false
  try {
    const service = ctx !== null && typeof ctx.get === 'function' ? ctx.get('skills') : undefined
    if (service === undefined || typeof service.snapshot !== 'function') {
      skillsUnavailable = true
    } else {
      const snap = await service.snapshot({ signal: AbortSignal.timeout(5_000) })
      const items = snap?.skills ?? snap?.items ?? snap
      skills = (Array.isArray(items) ? items : [])
        .filter((entry) => isRecord(entry) && filled(entry.name))
        .map((entry) => ({
          name: String(entry.name),
          description: String(entry.description ?? '').split('\n')[0].slice(0, 200),
          source: filled(entry.source) ? String(entry.source) : '',
        }))
        .sort((left, right) => left.name.localeCompare(right.name))
    }
  } catch (error) {
    skillsUnavailable = true
    warn(`读不出技能目录（编辑器只能手填技能名）：${String(error?.message ?? error)}`)
  }

  return {
    capabilities,
    tools,
    skills,
    mcpServers,
    unavailable: { tools: toolsUnavailable, skills: skillsUnavailable },
  }
}
