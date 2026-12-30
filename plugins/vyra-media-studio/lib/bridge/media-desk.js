/**
 * The handshake with `dsh-vyra-media-desk`.
 *
 * The two plugins split one job: this one decides what is worth making, the
 * desk makes it. Handing a draft over therefore has to survive the desk being
 * closed, busy, or absent — a decision tool that only works while another
 * plugin is running is not a decision tool.
 *
 * The desk stores one JSON document (`~/.dsh/media-desk/state.json`) holding
 * `items[]`, `people[]` and `angles[]`. Writer ownership matters here: the desk
 * owns that file and uses a three-way merge, so this module
 *
 * - **reads** the file only, comparing its mtime first so a stale read never
 *   overwrites a newer decision;
 * - **never writes** it directly. Handing a draft over is a request the desk
 *   performs, and when the desk is not running the request is queued in the
 *   draft itself (`deskId: null` plus a `pending` note) instead of guessing at
 *   its format.
 *
 * The link back is a tag: the desk's item schema has no `meta` field, and
 * adding one would mean editing another plugin. `studio:<draftId>` is written
 * into `tags`, which the desk already carries through every merge.
 *
 * @module dsh-vyra-media-studio/lib/bridge/media-desk
 */

import { existsSync, readFileSync, statSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

/** The tag prefix that identifies an item this plugin handed over. */
export const LINK_PREFIX = 'studio:'

/** The desk's state file, relative to the DSH home. */
export function stateFile(home = process.env.DSH_HOME || join(homedir(), '.dsh')) {
  return join(home, 'media-desk', 'state.json')
}

/**
 * Read the desk's state without assuming it exists.
 *
 * A missing file is a normal first-run state, not an error: the caller decides
 * what to tell the user.
 *
 * @param {{ home?: string }} [options]
 * @returns {{ present: boolean, state?: object, error?: string, mtimeMs?: number }}
 */
export function readDesk({ home } = {}) {
  const file = stateFile(home)
  if (!existsSync(file)) return { present: false }
  try {
    const info = statSync(file)
    const state = JSON.parse(readFileSync(file, 'utf8'))
    return { present: true, state, mtimeMs: info.mtimeMs }
  } catch (error) {
    return { present: true, error: error?.message ?? String(error) }
  }
}

/** Whether the desk is installed well enough to hand work to. */
export function deskStatus({ home } = {}) {
  const read = readDesk({ home })
  if (!read.present) {
    return { installed: false, reason: '没有找到自媒体工作台的数据（~/.dsh/media-desk/state.json），装好之后可以生成写作包贴过去' }
  }
  if (read.error) {
    return { installed: false, reason: `自媒体工作台的数据读不了：${read.error}` }
  }
  const items = Array.isArray(read.state?.items) ? read.state.items : []
  return {
    installed: true,
    items: items.length,
    people: Array.isArray(read.state?.people) ? read.state.people.length : 0,
    angles: Array.isArray(read.state?.angles) ? read.state.angles.length : 0,
  }
}

/** The tag that links a desk item to the draft that asked for it. */
export function linkTag(draftId) {
  return `${LINK_PREFIX}${draftId}`
}

/**
 * Find the desk item a draft was handed over as.
 *
 * Matching is by tag only: the desk renames a title while producing, so any
 * other key would stop matching the moment the writer touched it.
 *
 * @param {object} state - the desk's parsed state.
 * @param {string} draftId
 * @returns {object | undefined}
 */
export function findItem(state, draftId) {
  const tag = linkTag(draftId)
  const items = Array.isArray(state?.items) ? state.items : []
  return items.find((item) => Array.isArray(item?.tags) && item.tags.includes(tag))
}

/**
 * Pull the produced content back out of a desk item.
 *
 * The desk keeps both the original idea and what production made of it; the
 * produced text wins when present, because that is what the user will publish.
 *
 * @param {object} item - a desk item.
 * @returns {{ title: string, body: string, cover: string, storyboard: unknown, status: string }}
 */
export function collectFromItem(item) {
  const production = item?.production ?? {}
  return {
    title: String(production.title || item?.title || ''),
    body: String(production.article || production.script || item?.body || ''),
    cover: String(production.cover || production.coverText || ''),
    storyboard: production.storyboard ?? null,
    status: String(production.status || item?.status || 'idea'),
  }
}

/**
 * 作品交给工作台时的写作包。
 *
 * 写作包是纯文本：用户在工作台新建灵感卡时整段粘进去，
 * 最后一行的回链标签让 `findItem` 能按标签把成稿找回来。
 *
 * @param {{ work: object, profile?: object }} input
 * @returns {string}
 */
export function workPack({ work, profile = {} }) {
  const lines = [`【主题】${work.topic}`]
  if (work.title) lines.push(`【标题】${work.title}`)
  if (profile?.audience) lines.push(`【写给谁】${profile.audience}`)
  if (work.plan?.angles?.[0]) lines.push(`【切入角度】${work.plan.angles[0]}`)
  if (work.plan?.outline?.length) {
    lines.push('', '【大纲】')
    work.plan.outline.forEach((line, index) => lines.push(`${index + 1}. ${line}`))
  }
  if (work.plan?.hooks?.length) {
    lines.push('', '【开头候选】')
    for (const hook of work.plan.hooks) lines.push(`- ${hook}`)
  }
  if (work.body?.trim()) lines.push('', '【正文】', work.body.trim())
  if (profile?.redLines?.length) lines.push('', `【红线】${profile.redLines.join('；')}`)
  lines.push('', `【回链标签】${linkTag(work.id)}`)
  return lines.join('\n')
}