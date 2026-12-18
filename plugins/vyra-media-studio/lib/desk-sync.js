/**
 * 作品和「自媒体工作台」之间的握手。
 *
 * 沿用插件一直以来的约定：只读工作台的状态文件，从不直接写它。交过去靠用户
 * 粘贴写作包，取回靠回链标签匹配。
 *
 * @module dsh-vyra-media-studio/lib/desk-sync
 */

import {
  collectFromItem, deskStatus, findItem, linkTag, readDesk, workPack,
} from './bridge/media-desk.js'
import { fail } from './outcome.js'

/**
 * 创建工作台握手服务。
 * @param {object} deps
 * @param {object} deps.works - 作品服务。
 * @param {object} deps.settings - 设置服务。
 * @param {string} [deps.home] - DSH 目录；不传时用 `DSH_HOME` 或 `~/.dsh`。
 */
export function createDeskSync({ works, settings, home } = {}) {
  /**
   * 生成写作包，并记下回链标签。
   * @param {string} id - 作品 id。
   */
  async function pack(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const tag = linkTag(id)
    const saved = work.deskTag === tag ? { ok: true, item: work } : await works.setDeskTag(id, tag)
    if (!saved.ok) return saved
    return { ok: true, pack: workPack({ work: saved.item, profile: settings.get().profile }), tag, item: saved.item }
  }

  /**
   * 从工作台按回链标签取回标题和正文。
   * @param {string} id - 作品 id。
   */
  async function collect(id) {
    const work = works.get(id)
    if (!work) return fail('作品不存在，可能已经删过了')
    const read = readDesk({ home })
    if (!read.present) return fail('没有找到自媒体工作台的数据，先在那边装上并打开一次')
    if (read.error) return fail(`自媒体工作台的数据读不了：${read.error}`)
    const item = findItem(read.state, id)
    if (!item) return fail(`自媒体工作台里还没有这条内容。新建灵感卡时带上标签 ${linkTag(id)}`)
    const got = collectFromItem(item)
    if (!got.body && !got.title) return fail('工作台那边还没写出内容，写完再来取')
    const result = got.body
      ? await works.replaceBody(id, got.body, { title: got.title })
      : await works.update(id, { title: got.title })
    return result.ok ? { ...result, status: got.status } : result
  }

  return { pack, collect, status: () => deskStatus({ home }) }
}
