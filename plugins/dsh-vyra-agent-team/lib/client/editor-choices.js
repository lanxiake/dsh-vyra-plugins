/**
 * 编辑器的**三组多选**：能力 / 工具 / 技能 / MCP，以及它们的纯数据转换。
 *
 * ## 为什么单独一层
 *
 * 这三组的"选中集合 → 请求体"的转换是有规则的东西（空数组要显式发、未知名要保留并告警、
 * MCP 是一个服务 = 一批工具名），而 DOM 不是。分开之后 `node --test` 能直接驱动规则，
 * 不必建 DOM。
 *
 * ## 与 `vyra-agent-manager` 的关系
 *
 * 它是同类面板的既有实现（同一套宿主服务），所以这里**对齐它的语义**：
 *
 * | 概念 | agent-manager | 这里 |
 * |---|---|---|
 * | 全局工具 | `meta.tools`（`tools.definitions()`） | `catalog.tools` |
 * | 技能 | `meta.skills`（`skills.snapshot()`） | `catalog.skills` |
 * | MCP | 从工具名 `mcp__<server>__<tool>` 反推 | `catalog.mcpServers` |
 * | 屏蔽 | `denyTools` + `denyMcp`（两份） | `denyTools` 一份（名册只有这一个字段） |
 *
 * ## 一个刻意的差异：MCP 的落点
 *
 * 名册的 Bot 记录里只有 `denyTools`（没有 `denyMcp`），所以"MCP 服务开关"最终要落成
 * **该服务下所有工具名**的集合。`toggleMcp` 做的就是这件事 —— 关掉一台服务 = 把它的
 * 全部工具名加进 `denyTools`；打开 = 把它们全部移出。
 *
 * 这样做的代价是：MCP 服务新增一个工具时，旧记录里那份"屏蔽清单"不含它（新工具默认可用）。
 * 那是**正确**的默认 —— 用户关的是"我此刻不信任这台服务的这些动作"，不是"永远屏蔽这个
 * 服务名"。真正的"按服务屏蔽"需要名册加字段，不在这次范围内。
 *
 * @module dsh-vyra-agent-team/client/editor-choices
 */

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const strOf = (value) => (typeof value === 'string' ? value : '')

/** MCP 工具名前缀（与 `lib/catalog.js` 同一常量语义）。 */
const MCP_PREFIX = 'mcp__'

/**
 * 从工具名反推 MCP 服务名（与 `lib/catalog.js` 的 `mcpServerOf` 同一规则）。
 *
 * 客户端也要这一份：用户在编辑器里取消勾选某个工具时，要能判断"它属于哪台服务"，
 * 以便同步服务级的勾选态。两处规则必须一致 —— 不一致的表现是"服务勾着，工具却全没勾"。
 *
 * @param {unknown} name
 * @returns {string}
 */
export function mcpServerOf(name) {
  const text = strOf(name)
  if (!text.startsWith(MCP_PREFIX)) return ''
  const rest = text.slice(MCP_PREFIX.length)
  const cut = rest.indexOf('__')
  return cut > 0 ? rest.slice(0, cut) : ''
}

/**
 * 能力列表 → 复选框行。
 *
 * @param {object[]} catalog
 * @param {string[]} picked
 * @param {string} language - `zh` / `en`
 * @returns {Array<{ id: string, label: string, sub: string, picked: boolean }>}
 */
export function capabilityChoices(catalog, picked, language) {
  const chosen = new Set(Array.isArray(picked) ? picked : [])
  const locale = language === 'en' ? 'en' : 'zh'
  return (Array.isArray(catalog) ? catalog : [])
    .filter((row) => isObject(row) && strOf(row.id) !== '')
    .map((row) => {
      const label = isObject(row.label) ? strOf(row.label[locale]) || row.id : strOf(row.label) || row.id
      const tools = Array.isArray(row.tools) ? row.tools : []
      return {
        id: String(row.id),
        label,
        // 副标题写"这项能力放出哪些工具"——用户才知道勾了它会多出什么。
        sub: tools.length === 0 ? '' : tools.join(' · '),
        picked: chosen.has(String(row.id)),
      }
    })
}

/**
 * 工具列表 → 复选框行（**排除 MCP 工具**，它们归服务那一组）。
 *
 * @param {object[]} tools - `catalog.tools`
 * @param {string[]} denied - 已屏蔽的工具名
 * @returns {Array<{ name: string, description: string, denied: boolean }>}
 */
export function toolChoices(tools, denied) {
  const off = new Set(Array.isArray(denied) ? denied : [])
  return (Array.isArray(tools) ? tools : [])
    .filter((tool) => isObject(tool) && strOf(tool.name) !== '')
    // 双保险：目录已经在服务端把 MCP 拆出去了，但万一混进来也不能重复列。
    .filter((tool) => mcpServerOf(tool.name) === '')
    .map((tool) => ({
      name: String(tool.name),
      description: strOf(tool.description),
      denied: off.has(String(tool.name)),
    }))
}

/**
 * MCP 服务 → 开关行。
 *
 * ## "这台服务算不算开着"的判据
 *
 * **不是**"有一个工具没被屏蔽"，而是"**所有**工具都没被屏蔽"：关掉一台服务 = 把它的
 * 全部工具加进 `denyTools`，所以只要还剩一个可用，这台服务就是"部分开着"。
 *
 * 三态（全开 / 部分 / 全关）都是真实状态，界面上要能看出来 —— 只画成开关会让"部分开着"
 * 显示成"开"，用户以为自己关掉了。
 *
 * @param {object[]} servers - `catalog.mcpServers`
 * @param {string[]} denied
 * @returns {Array<{ name: string, toolCount: number, denied: number, total: number, state: 'on'|'partial'|'off', tools: string[] }>}
 */
export function mcpChoices(servers, denied) {
  const off = new Set(Array.isArray(denied) ? denied : [])
  return (Array.isArray(servers) ? servers : [])
    .filter((server) => isObject(server) && strOf(server.name) !== '')
    .map((server) => {
      const tools = (Array.isArray(server.tools) ? server.tools : []).map(String)
      const deniedCount = tools.filter((name) => off.has(name)).length
      const total = tools.length
      const state = total === 0 || deniedCount === 0 ? 'on' : deniedCount >= total ? 'off' : 'partial'
      return {
        name: String(server.name),
        toolCount: total,
        denied: deniedCount,
        total,
        state,
        tools,
      }
    })
}

/**
 * 技能列表 → 复选框行。
 *
 * @param {object[]} skills - `catalog.skills`
 * @param {string[]} picked
 * @returns {Array<{ name: string, description: string, source: string, picked: boolean }>}
 */
export function skillChoices(skills, picked) {
  const chosen = new Set(Array.isArray(picked) ? picked : [])
  return (Array.isArray(skills) ? skills : [])
    .filter((skill) => isObject(skill) && strOf(skill.name) !== '')
    .map((skill) => ({
      name: String(skill.name),
      description: strOf(skill.description),
      source: strOf(skill.source),
      picked: chosen.has(String(skill.name)),
    }))
}

/**
 * 目录里**没有**、但记录里已经选着的名字。
 *
 * ## 为什么必须显示它们
 *
 * 用户装过一个技能、配好了 Bot，然后卸载了那个技能。如果编辑器只列目录里有的，那个名字
 * 会**静默消失**，用户既看不到"它还在配置里"，也没法把它删掉 —— 而它下一轮就会被当成
 * 一个不存在的技能。
 *
 * 所以另开一组"已配置但不在当前目录"，可取消、不再可新选。
 *
 * @param {string[]} configured - 记录里的值
 * @param {Array<{ name: string }>} catalogRows - 目录里的行（`name` 字段）
 * @returns {string[]} 孤儿名字（按字母序）
 */
export function orphanNames(configured, catalogRows) {
  const known = new Set((Array.isArray(catalogRows) ? catalogRows : [])
    .map((row) => (isObject(row) ? strOf(row.name) : ''))
    .filter((name) => name !== ''))
  return (Array.isArray(configured) ? configured : [])
    .map(String)
    .filter((name) => name !== '' && !known.has(name))
    .sort((left, right) => left.localeCompare(right))
}

/**
 * 三组选择 → 请求体里的四个字段。
 *
 * ## 为什么要显式发空数组
 *
 * 用户把能力**全部取消勾选**，就是要清空它。不发这个字段等于"保持原样"，界面上看起来
 * 没生效 —— 这类"点了没反应"最难查，因为请求成功了。
 *
 * ## 为什么要排序去重
 *
 * 同一个 Bot 在两个标签页里编辑时，两边的顺序可能不同。排序之后再比较/存储，能避免
 * "内容一样但每次保存都算一次改动"。
 *
 * @param {{ capabilities?: string[], skills?: string[], deniedTools?: string[] }} input
 * @returns {{ capabilities: string[], skills: string[], denyTools: string[] }}
 */
export function editorPayload(input) {
  const unique = (list) => [...new Set((Array.isArray(list) ? list : []).map(String).filter((item) => item !== ''))].sort()
  return {
    capabilities: unique(input?.capabilities),
    skills: unique(input?.skills),
    denyTools: unique(input?.deniedTools),
  }
}

/**
 * 切换一台 MCP 服务：整组加入或移出 `denyTools`。
 *
 * @param {string[]} denied - 当前屏蔽清单
 * @param {string[]} serverTools - 这台服务下的全部工具名
 * @param {'on'|'partial'|'off'} state - 当前状态（决定点了之后往哪个方向走）
 * @returns {string[]} 新的屏蔽清单（已排序去重）
 */
export function toggleMcp(denied, serverTools, state) {
  const current = new Set((Array.isArray(denied) ? denied : []).map(String))
  const tools = (Array.isArray(serverTools) ? serverTools : []).map(String)
  // "开着的（含部分）"→ 点它要**全关**；"全关"→ 点它要**全开**。
  const turnOff = state !== 'off'
  for (const name of tools) {
    if (turnOff) current.add(name)
    else current.delete(name)
  }
  return [...current].filter((name) => name !== '').sort()
}
