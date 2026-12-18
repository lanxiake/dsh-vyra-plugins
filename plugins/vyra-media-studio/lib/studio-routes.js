/**
 * 轻量中枢的 HTTP 路由，挂在 `/api/media-studio` 下。
 *
 * 每个处理函数都直接返回服务的 `{ ok, ... }` 结果：业务失败是 200 + `ok: false`，
 * 和插件其他路由保持一致。
 *
 * @module dsh-vyra-media-studio/lib/studio-routes
 */

import { fail } from './outcome.js'

/**
 * 构造路由定义。
 * @param {object} deps
 * @param {object} deps.studio - `createStudio` 返回的工作区。
 * @param {object} deps.runner - 研究引擎（`start`、`isRunning`）。
 * @param {object} deps.writer - 写作服务（`draft`、`revise`、`review`）。
 * @param {object} deps.desk - 工作台握手（`pack`、`collect`、`status`）。
 * @param {object} deps.reach - 搜索适配器，只用到 `probe`。
 * @returns {Array<[string, string, Function]>}
 */
export function studioRoutes({ studio, runner, writer, desk, reach }) {
  const { inspirations, works, lessons, settings } = studio

  /**
   * 查询 Agent Reach 是否可用；查询本身出错时也给出原因。
   */
  async function reachStatus() {
    try {
      return await reach.probe()
    } catch (error) {
      return { installed: false, channels: [], hint: String(error?.message ?? error) }
    }
  }

  return [
    ['GET', '/overview', () => studio.overview()],

    // ---------------------------------------------------------------- 灵感
    ['GET', '/inspirations', ({ query }) => ({
      ok: true,
      items: inspirations.list({ q: query?.q, tag: query?.tag }),
      tags: inspirations.tags(),
    })],
    ['POST', '/inspirations', async ({ body }) => {
      const added = await inspirations.add(body ?? {})
      if (!added.ok || body?.research !== true) return added
      const work = await works.fromInspiration(added.item.id)
      if (!work.ok) return { ...added, errors: work.errors }
      const research = await runner.start(work.item.id)
      return { ok: true, item: inspirations.get(added.item.id), work: work.item, research }
    }],
    ['PATCH', '/inspirations/:id', ({ params, body }) => inspirations.update(params.id, body ?? {})],
    ['DELETE', '/inspirations/:id', ({ params }) => inspirations.remove(params.id)],
    ['GET', '/inspirations/:id/related', ({ params }) => inspirations.related(params.id)],
    ['POST', '/inspirations/:id/work', async ({ params, body }) => {
      const work = await works.fromInspiration(params.id)
      if (!work.ok || body?.research !== true) return work
      return { ...work, research: await runner.start(work.item.id) }
    }],

    // ---------------------------------------------------------------- 作品
    ['GET', '/works', ({ query }) => ({ ok: true, items: works.list({ stage: query?.stage, q: query?.q }) })],
    ['POST', '/works', ({ body }) => works.create({ topic: body?.topic, title: body?.title })],
    ['GET', '/works/:id', ({ params }) => {
      const item = works.get(params.id)
      return item ? { ok: true, item, running: runner.isRunning(params.id) } : fail('作品不存在，可能已经删过了')
    }],
    ['PATCH', '/works/:id', ({ params, body }) => works.update(params.id, body ?? {})],
    ['DELETE', '/works/:id', ({ params }) => works.remove(params.id)],
    ['POST', '/works/:id/research', ({ params }) => runner.start(params.id)],
    ['POST', '/works/:id/references', ({ params, body }) => works.addReference(params.id, body ?? {})],
    ['DELETE', '/works/:id/references/:refId', ({ params }) => works.removeReference(params.id, params.refId)],
    ['POST', '/works/:id/draft', ({ params }) => writer.draft(params.id)],
    ['POST', '/works/:id/revise', ({ params, body }) => writer.revise(params.id, body?.instruction)],
    ['POST', '/works/:id/undo-body', ({ params }) => works.undoBody(params.id)],
    ['POST', '/works/:id/review', ({ params, body }) => works.saveReview(params.id, body ?? {})],
    ['POST', '/works/:id/review/ai', ({ params }) => writer.review(params.id)],
    ['POST', '/works/:id/desk', ({ params }) => desk.pack(params.id)],
    ['POST', '/works/:id/desk/collect', ({ params }) => desk.collect(params.id)],

    // ---------------------------------------------------------------- 经验
    ['GET', '/lessons', ({ query }) => ({ ok: true, items: lessons.list({ kind: query?.kind }) })],
    ['POST', '/lessons', ({ body }) => lessons.add({ text: body?.text, kind: body?.kind, fromWorkId: body?.fromWorkId })],
    ['DELETE', '/lessons/:id', ({ params }) => lessons.remove(params.id)],

    // ---------------------------------------------------------------- 设置
    ['GET', '/settings', () => ({ ok: true, settings: settings.get() })],
    ['PATCH', '/settings', ({ body }) => settings.save(body ?? {})],
    ['GET', '/settings/status', async () => ({ ok: true, reach: await reachStatus(), desk: desk.status() })],
  ]
}
