import { test } from 'node:test'
import assert from 'node:assert/strict'

import { archiveView, archivabilityOf, splitTeams } from '../lib/client/archive-view.js'

/**
 * 历史团队（P1 / §11.3 末条）。
 *
 * 这一层的全部意义是把两件事**分开**：能不能归档（此刻的状态）和已经归档了什么
 * （历史清单）。混在一起就会出现"归档了还在跑活的团队"，那比没有这个功能更糟。
 */

const team = (id, extra = {}) => ({ id, name: `团队 ${id}`, phase: 'running', archivedAt: null, openTaskCount: 0, createdAt: 1, ...extra })
const t = (key, vars) => (vars === undefined ? key : `${key}:${JSON.stringify(vars)}`)

test('★ 干净结束的团队可以归档', () => {
  const verdict = archivabilityOf(team('t_1'))
  assert.equal(verdict.canArchive, true)
  assert.equal(verdict.blockedBy, null)
})

test('★ 还有没完成任务 → 不让归档（否则用户以为它停了）', () => {
  const verdict = archivabilityOf(team('t_1', { openTaskCount: 3 }))
  assert.equal(verdict.canArchive, false)
  assert.equal(verdict.blockedBy, 'open-tasks')
  assert.match(verdict.blockedDetail, /3 \u6761/u)
})

test('★ 停在计划审阅 → 不让归档（那一份计划还没决定批不批）', () => {
  const verdict = archivabilityOf(team('t_1', { phase: 'staged' }))
  assert.equal(verdict.canArchive, false)
  assert.equal(verdict.blockedBy, 'staged')
})

test('★ 已经归档 → 不重复归档', () => {
  const verdict = archivabilityOf(team('t_1', { archivedAt: 123 }))
  assert.equal(verdict.canArchive, false)
  assert.equal(verdict.blockedBy, 'archived')
})

test('畸形输入不抛错（当成"不知道能不能归档"→ 不禁）', () => {
  for (const input of [null, undefined, {}, 42, 'x']) {
    const verdict = archivabilityOf(input)
    assert.equal(verdict.canArchive, true)
  }
})

test('★ splitTeams：按 archivedAt 切两栏，保留服务端顺序', () => {
  const teams = [
    team('a', { createdAt: 1 }),
    team('b', { createdAt: 2, archivedAt: 100 }),
    team('c', { createdAt: 3 }),
    team('d', { createdAt: 4, archivedAt: 300 }),
  ]
  const { active, archived } = splitTeams(teams)
  assert.deepEqual(active.map((item) => item.id), ['a', 'c'], '★ 在用的保持原顺序')
  assert.deepEqual(archived.map((item) => item.id), ['d', 'b'], '★ 历史按归档时间倒序（最近的在前）')
})

test('splitTeams：畸形输入给两栏空数组', () => {
  assert.deepEqual(splitTeams(null), { active: [], archived: [] })
  assert.deepEqual(splitTeams([null, 1, 'x']), { active: [], archived: [] })
})

test('★ archiveView：历史那一栏每行都可"拉回主列表"', () => {
  const view = archiveView([team('a'), team('b', { archivedAt: 200 })], { t })
  assert.equal(view.empty, false)
  assert.equal(view.rows.length, 1)
  assert.equal(view.rows[0].id, 'b')
  assert.equal(view.rows[0].canRestore, true)
  assert.equal(view.rows[0].restoreLabel, 'archive.restore')
  assert.equal(view.rows[0].when, '200')
  // 给人看的那一句从 `when`（原始时间戳）翻过来 —— 界面上不该出现裸的毫秒数。
  assert.equal(view.rows[0].whenText, `archive.archivedAt:{"when":"${new Date(200).toLocaleDateString()}"}`)
})

test('★ archiveView：标题与那句"归档不删数据"的说明都在（它是用户唯一的确认）', () => {
  const view = archiveView([], { t })
  assert.equal(view.title, 'archive.title')
  assert.match(view.hint, /^archive\.hint/u)
  // 归档没有二次确认对话框：那句 hint 就是确认。它一个字都不能少。
  assert.equal(view.hint, 'archive.hint')
})

test('★ archivabilityOf：已经归档过的原因与其它三种分得开（客户端据此不重复发请求）', () => {
  const verdict = archivabilityOf(team('t_1', { archivedAt: 123 }))
  assert.equal(verdict.blockedBy, 'archived')
  assert.equal(verdict.blockedDetail, '已经归档过了。')
})

test('archiveView：没有历史 → empty + 一句话', () => {
  const view = archiveView([team('a')], { t })
  assert.equal(view.empty, true)
  assert.equal(view.emptyText, 'archive.empty')
})
