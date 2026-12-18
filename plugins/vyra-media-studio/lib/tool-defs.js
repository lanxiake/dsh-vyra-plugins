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
import { renderToolResult } from './tool-render.js'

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
 * @param {object} [ctx] - the host context, for the model-backed search filter.
 * @returns {Array<object>} definitions for `ctx.tools.register`.
 */
export function buildToolDefs(service, reach, ctx) {
  const tools = createTools(service, reach, ctx)

  /** Wrap an implementation so a throw becomes a tool result, not a failed turn. */
  const wrap = (call) => async (input) => {
    try {
      return await call(input ?? {})
    } catch (error) {
      return { ok: false, errors: [error?.message ?? String(error)] }
    }
  }

  const accountArg = str('账号 id。不传就用当前选中的那个')

  return [
    {
      name: 'media_studio_state',
      description: '看看「内容决策」工作区现在什么样：在用哪个账号、各张表里有多少条、定位句写的什么。不知从哪下手就先调它。',
      parameters: { type: 'object', properties: {}, additionalProperties: false },
      output: { schema: obj('工作区状态'), render: renderToolResult },
      execute: wrap(() => tools.media_studio_state()),
    },
    {
      name: 'media_studio_assets',
      description: '四类能反复用的资产：受众 persona、角度 angle、钩子 hook、系列 series，读、存、删都走这里。'
        + '受众要带上他自己会搜的那句话，钩子别超过 25 字。哪一格没填对，会告诉你具体是哪一格。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'save', 'delete'], description: 'list 读，save 建或改，delete 删' },
          kind: { type: 'string', enum: ['persona', 'angle', 'hook', 'series'] },
          id: str('要改或要删的资产 id。save 时不传就是新建一条'),
          accountId: accountArg,
          value: obj('资产字段：persona{name,role,situation,words,pains} / angle{name,type,hook} / hook{text,attention,supports} / series{name,goal}'),
        },
        required: ['action', 'kind'],
        additionalProperties: false,
      },
      output: { schema: obj('结果'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_assets(input)),
    },
    {
      name: 'media_studio_discover',
      description: '把外面刷到的东西收进来。search 用 Agent Reach 搜关键词，read 读一条链接，'
        + 'save 则是把用户手动粘过来的内容存下。真抓不到的时候会返回 blocked 和原因，别当成功处理。',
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
      output: { schema: obj('线索或失败原因'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_discover(input)),
    },
    {
      name: 'media_studio_teardown',
      description: '把一条内容拆成五层：人群、钩子、结构、动作、分发。每层都得写落点句，五层齐了才能 complete。'
        + 'complete 会吐出结构模型，拿到之后 split 能按受众一次生成好几条选题。'
        + 'complete 没成功会告诉你 missing，缺什么补什么。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'create', 'saveLayer', 'complete', 'split', 'delete'] },
          id: str('拆解 id'),
          layer: { type: 'string', enum: ['audience', 'hook', 'structure', 'action', 'distribution'] },
          value: obj('create 传 {title, discoveryId}；saveLayer 传这一层的字段'),
          personaIds: strs('split 时按这些受众 id 生成选题'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('拆解结果或还缺哪几处'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_teardown(input)),
    },
    {
      name: 'media_studio_idea',
      description: '选题池。新建一条选题要写清受众、人群、具体问题和角度。填「职场人」「效率低」这种会被退回来，'
        + '并指出是哪一格不行。动作用 list、create、update、delete、status。',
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
      output: { schema: obj('选题或字段错误'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_idea(input)),
    },
    {
      name: 'media_studio_draft',
      description: '工单是从选题派生出来的一条内容。状态只能一级一级往前走：idea→outline→draft→ready→published。'
        + 'dispatch 把写作包交给「自媒体工作台」，collect 再按标签把成稿读回来。没钩子不让派工。',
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
      output: { schema: obj('工单或写作包'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_draft(input)),
    },
    {
      name: 'media_studio_publish',
      description: '发布这一环：schedule 排期，plan 填六步清单和三档标签，go 登记发布（会先跑一遍敏感词检查），'
        + 'metrics 录两轮数（完读不能超过点击，点击不能超过曝光），comment 记评论里看出来的东西。',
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
      output: { schema: obj('发布记录或检查结果'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_publish(input)),
    },
    {
      name: 'media_studio_attribute',
      description: '归因。diagnose 看这条卡在漏斗哪一层，比的是这个号自己的基线。'
        + 'apply 把结论写回去，targets 可以选 evidence 写进画像事实（以后的选题评分都受影响），'
        + '也可以选 priority 调同源选题的优先级（影响眼前排产），两个都不选就只是存个档。'
        + '每条回写都能单独 undo。写回哪个别替用户定，先把结论说清楚让他挑。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['diagnose', 'apply', 'undo', 'list'] },
          publishId: str('要归因的发布记录 id'),
          targets: strs('apply 时选 evidence / priority；空数组表示只存档'),
          conclusion: str('这一轮学到了什么。不传就用诊断给出的建议'),
          id: str('undo 时的归因记录 id'),
          targetId: str('undo 时要撤销哪一条回写，传它的目标 id'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('诊断或回写记录'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_attribute(input)),
    },
    {
      name: 'media_studio_today',
      description: '今天该干嘛：六级流程各堵了多少、优先级最高的该写哪条、哪条还缺数，还有这号是不是一周没发了。'
        + '不知从哪下手就先调它。',
      parameters: {
        type: 'object',
        properties: { accountId: accountArg },
        additionalProperties: false,
      },
      output: { schema: obj('今日摘要'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_today(input)),
    },
    {
      name: 'media_studio_collect',
      description: '采集源：订阅地址、关键词、命令行、MediaCrawler、外部推送五种，能同时用。'
        + 'providers 先看这台机器能用哪几种；add 加一个，run 跑一次，runAll 全跑。'
        + '跑完会说找到几条、入库几条；没成功会说原因，别把 0 条当成成功。'
        + '遇到 guided 那种（结果是 task），照着任务做完，用 push 把行推回来。'
        + '想让它每天自动跑：先 scheduleTask 拿到定时任务的参数，再用宿主的定时任务工具建。'
        + '本插件没有自己的定时器，别在这儿找开关。'
        + 'bulkInterval 把所有源的间隔一次改掉。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['providers', 'list', 'add', 'update', 'remove', 'run', 'runAll', 'push', 'scheduleTask', 'bulkInterval'],
          },
          sourceId: str('要改、要删、要跑或要推的源 id'),
          kind: {
            type: 'string',
            enum: ['feed', 'search', 'cli', 'mediacrawler', 'adapter', 'manual'],
            description: 'feed 订阅地址；search 走 Agent Reach；cli 调本机命令；mediacrawler 出任务；adapter 别人推',
          },
          name: str('源的名字'),
          target: str('feed 填地址，search/cli 填关键词，adapter 填外部标识'),
          command: str('cli 源的命令模板，{query} 换成关键词，{limit} 换成条数，输出要 JSON 或一行一个 JSON'),
          platform: str('限定平台，可空'),
          keywords: strs('只要提到这些的；空着就全收'),
          blocked: strs('不要这些'),
          enabled: { type: 'boolean', description: '停用就不会被 runAll 带上' },
          everyMinutes: {
            type: 'number',
            description: '多久跑一次，分钟。0 表示只在被要求时跑。scheduleTask 和 bulkInterval 也用它',
          },
          onlyScheduled: {
            type: 'boolean',
            description: 'runAll 用。true 时只跑设了间隔的源。定时任务要传 true，否则会连只手动的源一起跑',
          },
          at: str('定时任务在几点跑，24 小时制，例如 09:00。只对 scheduleTask 有用'),
          items: {
            type: 'array',
            description: 'push 时推的行，每项 {title, url, platform, excerpt, stats}；title 和 url 至少给一个',
            items: obj('一行线索'),
          },
          payload: obj('push 时也可以直接给 {items: [...]}'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('源列表或一次运行的结果'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_collect(input)),
    },
    {
      name: 'media_studio_research',
      description: '研究：patterns 会从已经发出去的数据里算结论（样本不够会自己说不够，不会硬下结论）；'
        + 'createQuestion 提一个问题，addFinding 记一条带原文的发现，toIdea 把发现变成选题。'
        + '结论要能追回原话和样本数，别自己编。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: ['patterns', 'list', 'createQuestion', 'updateQuestion', 'removeQuestion', 'addFinding', 'removeFinding', 'toIdea'],
          },
          researchId: str('研究项目 id'),
          findingId: str('发现 id'),
          title: str('研究项目名字'),
          question: str('要回答的问题，要具体到能用一条发现回答'),
          conclusion: str('查清之后的结论；没查清就空着'),
          claim: str('这条发现是什么，一句话'),
          quote: str('原文，照抄，别概括'),
          sourceKind: { type: 'string', enum: ['discovery', 'teardown', 'url', 'manual'] },
          sourceRef: str('从别处来的发现要指出是哪一条'),
          sourceLabel: str('出处叫什么'),
          confidence: { type: 'string', enum: ['high', 'medium', 'low'] },
          personaId: str('这条选题面向哪个受众'),
          audience: str('人群描述，写具体身份和处境'),
          problem: str('具体问题'),
          angle: str('切入角度'),
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结论、研究项目或选题'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_research(input)),
    },
    {
      name: 'media_studio_package',
      description: '加工与发布包：outline 用工单背后的结构模型把大纲铺好（已经写了内容会拒绝覆盖），'
        + 'build 按平台打一个发布包并跑发布前检查，queue 看排期，copyOut 拿可以粘出去的文字。'
        + 'publish 是人在平台上发完之后回来登记的那一步，它走完整发布门禁，不会替你发。'
        + '这里不会替你发布，这个插件没有平台登录，最后一步是人复制粘贴。',
      parameters: {
        type: 'object',
        properties: {
          action: {
            type: 'string',
            enum: [
              'outline', 'saveOutline', 'preview', 'list', 'build', 'update',
              'remove', 'queue', 'copyOut', 'publish',
            ],
          },
          draftId: str('工单 id'),
          packageId: str('发布包 id；publish 用它'),
          url: str('publish 时填：发出去的那条链接。空着也能登记，但平台页上就查不回来了'),
          tags: {
            type: 'object',
            description: 'publish 时的三级标签 {topic, problem, audience}。不填就从选题推，推不齐会告诉你缺哪个',
          },
          platform: str('发到哪个平台，例如 小红书 / 抖音 / B站'),
          sections: { type: 'array', description: 'saveOutline 时的大纲，每项 {hint, text}', items: obj('一节') },
          patch: obj('update 时要改的字段：title / body / tags / scheduledAt / status'),
          status: { type: 'string', enum: ['draft', 'ready', 'published', 'archived'] },
          accountId: accountArg,
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('大纲、发布包或排期队列'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_package(input)),
    },
    {
      name: 'media_studio_feed_write',
      description: '把这一轮抓到的热点写进「今日热点」的卡片。一次调用 = 一期，面板按期分组，'
        + '所以别在一轮里分几次写。带上 summary（这期综述）和 items（10 到 12 条）。'
        + '每条至少要有标题；摘要写一句话说清发生了什么，别展开议论。'
        + '搜不到东西或者没搜就什么都别写。空着一期比编一期强。',
      parameters: {
        type: 'object',
        properties: {
          summary: str('这一期的综述，不超过 120 字，点出最值得注意的一两个趋势'),
          items: {
            type: 'array',
            description: '这一期的条目，每项 {title, summary, source, href}',
            items: obj('一条热点：{title, summary, source, href}', {
              title: str('标题'),
              summary: str('一句话说清发生了什么'),
              source: str('来源站点，例如 36氪 / 机器之心'),
              href: str('原文链接'),
            }),
          },
          source: { type: 'string', enum: ['agent', 'cron', 'manual'], description: '谁触发的这一轮' },
          accountId: accountArg,
        },
        required: ['items'],
        additionalProperties: false,
      },
      output: { schema: obj('写进去的那一期，或者为什么没写'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_feed_write(input)),
    },
    {
      name: 'media_studio_feed_read',
      description: '回读前面几期已经推过的条目。同一件事的同一篇稿子不要再推一遍；'
        + '同一个事有新进展可以推，但摘要里要写明是进展，别当成新事件。',
      parameters: {
        type: 'object',
        properties: {
          limit: { type: 'number', description: '读最近几期，默认 5' },
          accountId: accountArg,
        },
        additionalProperties: false,
      },
      output: { schema: obj('最近几期的条目'), render: renderToolResult },
      execute: wrap((input) => tools.media_studio_feed_read(input)),
    },
  ]
}