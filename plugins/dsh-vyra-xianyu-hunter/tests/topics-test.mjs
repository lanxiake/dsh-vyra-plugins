// topics.js：课题规范化、旧对象迁移、跨词合并去重、分类计数、判定缓存键。
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { normalizeTopic, migrateFromSubjects, mergeTopicItems, countClasses, judgeKey } from '../lib/topics.js'
import { createState } from '../lib/store.js'

/* 1. 规范化 */
const t = normalizeTopic({
  need: '微信小程序、APP、网站代发布',
  keywords: [{ word: '小程序代上架', subjectId: 'kw-1' }, { word: 'APP代上架', role: 'adjacent', enabled: false }],
})
assert.match(t.id, /^topic-/)
assert.equal(t.intent.core, '代发布', '没给意图时用规则意图')
assert.equal(t.intent.source, 'rule')
assert.match(t.intentHash, /^[0-9a-f]{8}$/)
assert.equal(t.stage, 'intake')
assert.equal(t.status, 'researching')
assert.equal(t.cadence, 'daily')
assert.equal(t.decision, null)
assert.equal(t.keywords[0].subjectId, 'kw-1')
assert.equal(t.keywords[1].enabled, false)
assert.equal(t.keywords[1].subjectId, '')
assert.throws(() => normalizeTopic({ need: '  ' }), /需求原话/)
assert.equal(normalizeTopic({ need: 'x 下载', stage: 'nope', cadence: '6h' }).stage, 'intake')

/* 2. 迁移：keyword → 单词课题；item/seller → 盯梢课题 */
const migrated = migrateFromSubjects([
  { id: 'kw-xhs', type: 'keyword', name: '小红书下载', cadence: 'manual', createdAt: '2026-12-01T00:00:00Z' },
  { id: 'seller-1', type: 'seller', name: '卖家「智趣」' },
])
assert.equal(migrated.length, 2)
assert.equal(migrated[0].id, 'topic-kw-xhs')
assert.equal(migrated[0].migratedFrom, 'kw-xhs')
assert.equal(migrated[0].cadence, 'off')
assert.equal(migrated[0].stage, 'analyze')
assert.equal(migrated[0].createdAt, '2026-12-01T00:00:00Z')
assert.deepEqual(migrated[0].keywords.map((k) => [k.word, k.subjectId]), [['小红书下载', 'kw-xhs']])
assert.equal(migrated[0].intent.core, '下载')
assert.deepEqual(migrated[1].watchTargets, [{ type: 'seller', subjectId: 'seller-1', name: '卖家「智趣」' }])
assert.equal(migrated[1].stage, 'track')
assert.deepEqual(migrateFromSubjects([]), [])

/* 3. 跨词合并去重 */
const merged = mergeTopicItems([
  { word: 'A', items: [{ itemId: '1', title: 'x' }, { itemId: '2', title: 'y' }] },
  { word: 'B', items: [{ item_id: '1', title: 'x' }, { itemId: '', title: '无 id 丢弃' }] },
])
assert.equal(merged.length, 2)
assert.deepEqual(merged[0].keywords, ['A', 'B'])
assert.equal(merged[0].itemId, '1')

/* 4. 计数与缓存键 */
assert.deepEqual(countClasses([{ class: 'direct' }, { class: 'direct' }, { class: 'irrelevant' }, { class: 'x' }]),
  { direct: 2, alternative: 0, irrelevant: 1 })
assert.equal(judgeKey({ id: 't', intentHash: 'abc' }, '1'), 't::abc::1')

/* 5. store：topics.json 是否存在决定要不要迁移 */
const st = createState({ dataDir: mkdtempSync(join(tmpdir(), 'xianyu-topics-store-')) })
assert.equal(st.hasTopics(), false)
st.saveTopics([t])
assert.equal(st.hasTopics(), true)
assert.equal(st.topics()[0].id, t.id)
st.saveJudgeCache({ k: { class: 'direct' } })
assert.deepEqual(st.judgeCache(), { k: { class: 'direct' } })
st.saveJudgeOverrides({ [t.id]: { 1: { class: 'irrelevant' } } })
assert.equal(st.judgeOverrides()[t.id]['1'].class, 'irrelevant')

console.log('topics-test ok')
