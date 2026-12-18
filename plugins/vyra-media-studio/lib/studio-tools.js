/**
 * 轻量中枢的 Agent 工具：灵感、作品、经验各一个。
 *
 * 工具和页面走同一套服务，页面上被拒绝的输入，Agent 也绕不过去。右下角助手浮窗
 * 里的「左聊右改」就是靠 `media_studio_work` 的 get / update 实现的。
 *
 * @module dsh-vyra-media-studio/lib/studio-tools
 */

import { fail } from './outcome.js'
import { renderToolResult } from './tool-render.js'

/** JSON Schema 的字符串字段。 */
const str = (description) => ({ type: 'string', description })

/** JSON Schema 的字符串数组字段。 */
const strs = (description) => ({ type: 'array', description, items: { type: 'string' } })

/** JSON Schema 的宽松对象字段。 */
const obj = (description, properties = {}) => ({ type: 'object', description, properties, additionalProperties: true })

/**
 * 构造工具定义。
 * @param {{ studio: object, runner: object }} deps - 工作区和研究引擎。
 * @returns {object[]} 交给 `ctx.tools.register` 的定义。
 */
export function buildStudioToolDefs({ studio, runner }) {
  const { inspirations, works, lessons } = studio

  /** 把异常变成工具结果，而不是让整轮对话失败。 */
  const wrap = (call) => async (input) => {
    try {
      return await call(input ?? {})
    } catch (error) {
      return { ok: false, errors: [error?.message ?? String(error)] }
    }
  }

  /** 作品列表里只给摘要，避免一次塞太多正文。 */
  const brief = (work) => ({
    id: work.id,
    topic: work.topic,
    title: work.title,
    stage: work.stage,
    research: work.research.status,
    references: work.references.length,
    updatedAt: work.updatedAt,
  })

  /** 不认识的动作。 */
  const unknown = (action) => fail(`不认识的 action：${action}`)

  return [
    {
      name: 'media_studio_inspiration',
      description: '「内容决策」里的灵感。add 记一条灵感（text 必填，可以带 link、tags；research 为 true 时会顺手转成作品，并在后台自动研究）；'
        + 'list 翻已有灵感，可以按关键词 q 或标签 tag 筛。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['add', 'list'] },
          text: str('灵感原文，一句话就够'),
          link: str('顺手附上的链接，可选'),
          tags: strs('标签，可选'),
          research: { type: 'boolean', description: '为 true 时记下后立刻在后台研究' },
          q: str('list 时的关键词'),
          tag: str('list 时只看这个标签'),
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结果'), render: renderToolResult },
      execute: wrap(async (input) => {
        if (input.action === 'list') {
          return { ok: true, items: inspirations.list({ q: input.q, tag: input.tag }).slice(0, 30) }
        }
        if (input.action !== 'add') return unknown(input.action)
        const added = await inspirations.add(input)
        if (!added.ok || input.research !== true) return added
        const work = await works.fromInspiration(added.item.id)
        if (!work.ok) return work
        return { ok: true, item: inspirations.get(added.item.id) ?? added.item, work: brief(work.item), research: await runner.start(work.item.id) }
      }),
    },
    {
      name: 'media_studio_work',
      description: '「内容决策」里的作品：一篇内容的参考、写作思路、正文和复盘都在这里。'
        + 'list 看有哪些作品（可以按 stage 筛：idea / researched / drafting / published）；get 读一篇的全部内容；'
        + 'update 改 title、topic、body、stage 或 plan（angles、outline、titles、hooks 都是字符串数组）。用户在对话里让你改稿时，先 get 再 update body；'
        + 'research 在后台开始自动研究，过一会儿再 get 看 research.status；add_reference 往参考库加一条链接。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'get', 'update', 'research', 'add_reference'] },
          id: str('作品 id；list 以外的动作都要传'),
          stage: str('list 时只看这个阶段'),
          q: str('list 时的关键词'),
          patch: obj('update 要改的字段：title、topic、body、stage、plan'),
          url: str('add_reference 的链接'),
          title: str('add_reference 的标题，可选'),
          note: str('add_reference 的备注，可选'),
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结果'), render: renderToolResult },
      execute: wrap(async (input) => {
        if (input.action === 'list') return { ok: true, items: works.list({ stage: input.stage, q: input.q }).map(brief) }
        if (input.action === 'get') {
          const item = works.get(input.id)
          return item ? { ok: true, item } : fail('作品不存在，先用 list 看看有哪些')
        }
        if (input.action === 'update') return works.update(input.id, input.patch ?? {})
        if (input.action === 'research') return runner.start(input.id)
        if (input.action === 'add_reference') return works.addReference(input.id, { url: input.url, title: input.title, note: input.note })
        return unknown(input.action)
      }),
    },
    {
      name: 'media_studio_lesson',
      description: '经验库：复盘沉淀下来的「有效」和「避免」两类经验，会自动带进之后的研究和写作。'
        + 'list 读；add 记一条（text 4 到 200 字，kind 是 keep 或 avoid）。记之前先问用户要不要记。',
      parameters: {
        type: 'object',
        properties: {
          action: { type: 'string', enum: ['list', 'add'] },
          text: str('一条能照着做的经验'),
          kind: { type: 'string', enum: ['keep', 'avoid'] },
          fromWorkId: str('来自哪篇作品，可选'),
        },
        required: ['action'],
        additionalProperties: false,
      },
      output: { schema: obj('结果'), render: renderToolResult },
      execute: wrap(async (input) => {
        if (input.action === 'list') return { ok: true, items: lessons.list() }
        if (input.action === 'add') return lessons.add({ text: input.text, kind: input.kind, fromWorkId: input.fromWorkId })
        return unknown(input.action)
      }),
    },
  ]
}
