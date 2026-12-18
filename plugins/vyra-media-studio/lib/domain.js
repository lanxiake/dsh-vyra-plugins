/**
 * 领域声明：插件拥有的每张表，以及每条记录允许的形状。
 *
 * store 在写入前和打开介质时都会按这里的 schema 校验，缺失字段按默认值补齐，
 * 所以读到的记录总是完整的。
 *
 * v3 的四张表（灵感、作品、经验、设置）是现在真正在用的数据。八步闭环时代的
 * 旧表只保留表名和宽松校验，让 `migrate-v3.js` 还能读到旧数据；不会再有代码写它们。
 *
 * @module dsh-vyra-media-studio/domain
 */

import { array, boolean, minInteger, nonEmpty, nullable, object, oneOf, record, string } from './schema.js'

/** The ISO-8601 timestamp every time-shaped field carries. */
export const isoTimestamp = string()

/** A record identifier. */
export const id = nonEmpty()

const date = () => ({ schema: isoTimestamp })

/**
 * v2 留下的旧表名。
 *
 * 表名必须保留：介质打开时按 descriptor 的表清单加载数据，旧库里这些表还有数据，
 * 迁移要读它们。校验放宽成「任何对象」，因为已经没有代码会往里写。
 */
export const LEGACY_TABLES = [
  'accounts', 'personas', 'angles', 'hooks', 'series', 'sources', 'discoveries', 'research', 'findings',
  'teardowns', 'materials', 'ideas', 'drafts', 'packages', 'publishes', 'attributions', 'feeds', 'trash',
]

/** 旧表的宽松校验：只要是对象就接受。 */
const legacyRow = record(() => [])

/** 设置表里唯一那一行的 id。 */
export const SETTINGS_ID = 'default'

/** 作品的四个阶段，可以自由切换，不做逐级限制。 */
export const workStage = oneOf(['idea', 'researched', 'drafting', 'published'])

/** 一次自动研究的状态。 */
export const researchStatus = oneOf(['idle', 'running', 'done', 'failed', 'interrupted'])

/**
 * 一份完整的空研究记录。
 * @returns {object} 每个字段都有值，读的人不会碰到半截结构。
 */
export function emptyResearch() {
  return { status: 'idle', step: '', error: '', notices: [], terms: [], summary: '', startedAt: null, finishedAt: null }
}

/**
 * 一份空的写作思路。
 * @returns {{ angles: string[], outline: string[], titles: string[], hooks: string[] }}
 */
export function emptyPlan() {
  return { angles: [], outline: [], titles: [], hooks: [] }
}

/**
 * 研究设置的默认值。
 * @returns {{ autoDefault: boolean, maxTerms: number, sources: string[] }}
 */
export function defaultResearchSettings() {
  return { autoDefault: false, maxTerms: 2, sources: ['web'] }
}

/**
 * 设置行的默认值：什么都不填也能直接用。
 * @returns {object}
 */
export function defaultSettings() {
  return {
    id: SETTINGS_ID,
    profile: { who: '', audience: '', style: '', platforms: [], redLines: [] },
    research: defaultResearchSettings(),
    migratedAt: null,
  }
}

/** 默认空串的字符串字段。 */
const textField = () => ({ schema: string(), default: '' })

/** 默认空列表的字符串数组字段。 */
const listField = () => ({ schema: array(string()), default: () => [] })

/** 可选的非负整数数据项。 */
const metricField = () => ({ schema: minInteger(0), optional: true })

export const inspirationSchema = object({
  id: { schema: id },
  text: { schema: nonEmpty() },
  link: textField(),
  tags: listField(),
  workId: { schema: nullable(string()), default: null },
  legacyRef: { schema: string(), optional: true },
  createdAt: date(),
  updatedAt: date(),
})

export const referenceSchema = object({
  id: { schema: id },
  origin: { schema: oneOf(['search', 'manual', 'history']), default: 'search' },
  title: { schema: nonEmpty() },
  url: textField(),
  source: textField(),
  excerpt: textField(),
  takeaway: textField(),
  highlight: textField(),
})

const researchBlock = object({
  status: { schema: researchStatus, default: 'idle' },
  step: textField(),
  error: textField(),
  notices: listField(),
  terms: listField(),
  summary: textField(),
  startedAt: { schema: nullable(isoTimestamp), default: null },
  finishedAt: { schema: nullable(isoTimestamp), default: null },
})

const planBlock = object({
  angles: listField(),
  outline: listField(),
  titles: listField(),
  hooks: listField(),
})

export const reviewSchema = object({
  url: textField(),
  platform: textField(),
  publishedAt: { schema: nullable(isoTimestamp), default: null },
  metrics: {
    schema: object({
      views: metricField(),
      likes: metricField(),
      saves: metricField(),
      comments: metricField(),
      shares: metricField(),
    }),
    default: () => ({}),
  },
  notes: textField(),
  summary: textField(),
})

export const workSchema = object({
  id: { schema: id },
  inspirationId: { schema: nullable(string()), default: null },
  topic: { schema: nonEmpty() },
  title: textField(),
  stage: { schema: workStage, default: 'idea' },
  research: { schema: researchBlock, default: emptyResearch },
  references: { schema: array(referenceSchema), default: () => [] },
  plan: { schema: planBlock, default: emptyPlan },
  body: textField(),
  bodyBackup: textField(),
  deskTag: { schema: nullable(string()), default: null },
  review: { schema: nullable(reviewSchema), default: null },
  legacyRef: { schema: string(), optional: true },
  createdAt: date(),
  updatedAt: date(),
})

export const lessonSchema = object({
  id: { schema: id },
  text: { schema: nonEmpty() },
  kind: { schema: oneOf(['keep', 'avoid']), default: 'keep' },
  fromWorkId: { schema: nullable(string()), default: null },
  legacyRef: { schema: string(), optional: true },
  createdAt: date(),
})

export const settingsSchema = object({
  id: { schema: id },
  profile: {
    schema: object({
      who: textField(),
      audience: textField(),
      style: textField(),
      platforms: listField(),
      redLines: listField(),
    }),
    default: () => defaultSettings().profile,
  },
  research: {
    schema: object({
      autoDefault: { schema: boolean(), default: false },
      maxTerms: { schema: minInteger(1), default: 2 },
      sources: { schema: array(string()), default: () => ['web'] },
    }),
    default: defaultResearchSettings,
  },
  migratedAt: { schema: nullable(isoTimestamp), default: null },
})

/** 领域里的全部表；旧表在前，只读不写。 */
export const TABLES = {
  ...Object.fromEntries(LEGACY_TABLES.map((table) => [table, legacyRow])),
  inspirations: inspirationSchema,
  works: workSchema,
  lessons: lessonSchema,
  settings: settingsSchema,
}

/** The domain name; doubles as the database file name and the storage unit name. */
export const DOMAIN_NAME = 'media_studio'

/**
 * The current record-format version.
 *
 * 2 added `sources`, `research`, `findings` and `packages`, plus optional
 * fields on discoveries, drafts and publishes. Every addition carries a
 * default, so a version-1 store opens and upgrades in place without a
 * migration step: the validator fills what an old record did not have.
 * 3 added `inspirations`, `works`, `lessons` and `settings` for the lite
 * workspace. The v2 tables keep their names with a permissive schema so their
 * rows can still be migrated; nothing writes to them any more.
 */
export const DOMAIN_VERSION = 3

/** Generate a record identifier. */
export function newId() {
  return globalThis.crypto.randomUUID()
}

/** The current time, in the one format every timestamp field uses. */
export function now() {
  return new Date().toISOString()
}