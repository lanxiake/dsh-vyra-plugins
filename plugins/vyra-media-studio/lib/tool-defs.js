/**
 * The tool definitions the host registers, separate from what they do.
 *
 * A definition is the object `ctx.tools.register` takes: `{ name, description,
 * parameters, output, execute }`. Keeping the schema here rather than beside the
 * implementation keeps the wording the model reads — which is what decides
 * whether it reaches for the tool at all — in one reviewable place.
 *
 * @module dsh-vyra-media-studio/lib/tool-defs
 */

import { createTools } from './tools.js'

/** A JSON-schema string member. */
const str = (description) => ({ type: 'string', description })

/** A JSON-schema object member, permissive about which keys are present. */
const obj = (description, properties = {}) => ({
  type: 'object',
  description,
  properties,
  additionalProperties: true,
})

/** A JSON-schema array of strings. */
const strs = (description) => ({ type: 'array', description, items: { type: 'string' } })

/**
 * Build the tool definitions over one service.
 *
 * @param {object} service - from `createService`.
 * @param {object} reach - the discovery adapter.
 * @returns {Array<object>} definitions for `ctx.tools.register`.
 */
export function buildToolDefs(service, reach) {
  const tools = createTools(service, reach)

  /** Wrap an implementation so a throw becomes a tool result, not a failed turn. */
  const wrap = (call) => async (input) => {
    try {
      return await call(input ?? {})
    } catch (error) {
      return { ok: false, errors: [error?.message ?? String(error)] }
    }
  }

  const accountArg = str('账号 id；省略时用当前选中的账号')

  return [
    {
      name: 'media_studio_state',
      description: '读「内容决策」工作区的现状：当前账号、各表条数、定位句。不知道从哪里开始时先调它。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: { schema: obj('工作区状态') },
      execute: wrap(() => tools.media_studio_state()),
    },
    {
      name: 'media_studio_assets',
      description: '读或改四类可复用资产：受众（persona）、角度（angle）、钩子（hook）、系列（series）。'
        + '受众要带「他会搜的原话」；钩子不超过 25 字。校验不过会返回具体哪一格不合格。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'save', 'delete'], description: 'list 读，save 建或改，delete 删' },
          kind: { type: 'string', enum: ['persona', 'angle', 'hook', 'series'] },
          id: str('要改或删的资产 id；save 时不传即为新建'),
          accountId: accountArg,
          value: obj('资产字段：persona{name,role,situation,words,pains} / angle{name,type,hook} / hook{text,attention,supports} / series{name,goal}'),
        },
        required: ['action', 'kind'],
        additionalProperties: false,
      },
      output: { schema: obj('结果') },
      execute: wrap((input) => tools.media_studio_assets(input)),
    },
    {
      name: 'media_studio_discover',
      description: '把外面看到的爆款或线索收进来。search 走 Agent Reach 搜关键词；read 读一条链接；'
        + 'save 处理用户手动粘贴的内容。抓不到时会返回 blocked 和原因，不要当成成功。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['probe', 'search', 'read', 'save', 'list'] },
          query: str('搜索关键词'),
          channel: { type: 'string', description: 'xiaohongshu / bilibili / web 等' },
          url: str('要读的链接'),
          value: obj('save 时的线索字段：{title,url,excerpt,platform}'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('线索或失败原因') },
      execute: wrap((input) => tools.media_studio_discover(input)),
    },
    {
      name: 'media_studio_teardown',
      description: '五层拆解一条内容：人群 / 钩子 / 结构 / 动作 / 分发。每层要有落点句，五层齐了才能 complete；'
        + 'complete 会产出结构模型，之后可以用 split 按受众一次生成多条选题。'
        + 'complete 失败时返回 missing，照着补。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'create', 'saveLayer', 'complete', 'split', 'delete'] },
          id: str('拆解 id'),
          layer: { type: 'string', enum: ['audience', 'hook', 'structure', 'action', 'distribution'] },
          value: obj('create 时 {title, discoveryId}；saveLayer 时是该层的字段'),
          personaIds: strs('split 时要生成选题的受众 id 列表'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('拆解结果或还缺哪几处') },
      execute: wrap((input) => tools.media_studio_teardown(input)),
    },
    {
      name: 'media_studio_idea',
      description: '选题池。新建选题必须给受众、人群描述、具体问题、角度 —— 写「职场人」「效率低」会被拒绝，'
        + '并返回哪一格不合格。支持 list / create / update / delete / status。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'create', 'update', 'delete', 'status'] },
          id: str('选题 id'),
          ids: strs('批量操作时的选题 id 列表'),
          status: { type: 'string', enum: ['todo', 'writing', 'published'] },
          search: str('按文字搜索人群/问题/角度'),
          value: obj('选题字段：{personaId, audience, problem, angle, source, structureRef, priority}'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('选题或字段错误') },
      execute: wrap((input) => tools.media_studio_idea(input)),
    },
    {
      name: 'media_studio_draft',
      description: '工单：由选题派生的内容工作项。状态只能逐级推进 idea→outline→draft→ready→published。'
        + 'dispatch 返回交给「自媒体工作台」的写作包；collect 按标签把成稿读回来。没有钩子不能派工。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'create', 'update', 'advance', 'desk', 'dispatch', 'collect', 'delete'] },
          id: str('工单 id'),
          ideaId: str('create 时由哪条选题派生'),
          to: { type: 'string', enum: ['outline', 'draft', 'ready', 'published'] },
          value: obj('update 时 {title, body, addHookId, removeHookId}'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('工单或写作包') },
      execute: wrap((input) => tools.media_studio_draft(input)),
    },
    {
      name: 'media_studio_publish',
      description: '发布：schedule 排期、plan 填六步与三档标签、go 登记发布（会跑敏感词检查）、'
        + 'metrics 录两轮读数（完读不能大于点击，点击不能大于曝光）、comment 录评论洞察。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'week', 'check', 'schedule', 'plan', 'go', 'metrics', 'comment', 'delete'] },
          id: str('发布记录 id'),
          draftId: str('排期或检查时的工单 id'),
          day: { type: 'string', description: 'YYYY-MM-DD；week 时是那周的任意一天' },
          round: { type: 'string', enum: ['firstHour', 'day24'] },
          metrics: obj('{exposure, clicks, completions, interactions}', {
            exposure: { type: 'number' }, clicks: { type: 'number' },
            completions: { type: 'number' }, interactions: { type: 'number' },
          }),
          value: obj('plan 时 {tags:{topic,problem,audience}, steps:[]}；go 时 {url}；comment 时 {text,kind}'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('发布记录或检查结果') },
      execute: wrap((input) => tools.media_studio_publish(input)),
    },
    {
      name: 'media_studio_attribute',
      description: '归因：diagnose 看这条卡在漏斗哪一层（和账号自己的基线比），'
        + 'apply 把结论写回 —— targets 可选 evidence（画像事实，影响未来选题评分）'
        + '和 priority（同源选题优先级，影响眼前排产），两个都不选就是只存档。'
        + '每条回写可单独 undo。不要替用户决定写回哪个，先说结论让他选。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['diagnose', 'apply', 'undo', 'list'] },
          publishId: str('要归因的发布记录 id'),
          targets: strs('apply 时选 evidence / priority；空数组表示只存档'),
          conclusion: str('这回学到了什么；不给则用诊断建议'),
          id: str('undo 时的归因记录 id'),
          targetId: str('undo 时要撤销的那一条回写的目标 id'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('诊断或回写记录') },
      execute: wrap((input) => tools.media_studio_attribute(input)),
    },
    {
      name: 'media_studio_today',
      description: '「今天该做什么」：六级流程各积压多少、该写哪条（按优先级）、哪条缺数据、'
        + '以及账号是不是已经一周没发布了。不知道从哪开始，先调它。',
      parameters: {
        type: 'object',
        properties: { accountId: accountArg },
        additionalProperties: false,
      },
      output: { schema: obj('今日摘要') },
      execute: wrap((input) => tools.media_studio_today(input)),
    },
  ]
}