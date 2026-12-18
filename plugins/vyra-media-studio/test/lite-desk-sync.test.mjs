import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createInspirationService } from '../lib/inspirations.js'
import { createSettingsService } from '../lib/settings.js'
import { createWorkService } from '../lib/works.js'
import { createDeskSync } from '../lib/desk-sync.js'
import { workPack } from '../lib/bridge/media-desk.js'
import { freshStore } from './helpers/studio-harness.mjs'

/** 组装环境，`home` 是一个临时的 DSH 目录。 */
async function setup() {
  const { store, close } = await freshStore()
  const home = mkdtempSync(join(tmpdir(), 'ms-desk-'))
  const inspirations = createInspirationService(store)
  const works = createWorkService(store, { inspirations })
  const settings = createSettingsService(store)
  const desk = createDeskSync({ works, settings, home })
  /** 写入工作台的状态文件。 */
  const writeDesk = (state) => {
    mkdirSync(join(home, 'media-desk'), { recursive: true })
    writeFileSync(join(home, 'media-desk', 'state.json'), JSON.stringify(state), 'utf8')
  }
  return {
    works, settings, desk, writeDesk,
    close: async () => { await close(); rmSync(home, { recursive: true, force: true }) },
  }
}

test('workPack · 包含主题、大纲、正文、红线和回链标签', () => {
  const text = workPack({
    work: { id: 'w1', topic: '周报', title: '标题', plan: { angles: ['反模板'], outline: ['痛点'], hooks: ['钩子'] }, body: '正文' },
    profile: { audience: '打工人', redLines: ['不夸大'] },
  })
  for (const expected of ['【主题】周报', '【标题】标题', '【写给谁】打工人', '1. 痛点', '- 钩子', '【正文】', '【红线】不夸大', 'studio:w1']) {
    assert.ok(text.includes(expected), expected)
  }
})

test('desk · pack 记下回链标签', async () => {
  const { works, desk, close } = await setup()
  const { item } = await works.create({ topic: '周报' })
  const answer = await desk.pack(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.tag, `studio:${item.id}`)
  assert.equal(works.get(item.id).deskTag, `studio:${item.id}`)
  assert.equal((await desk.pack('nope')).ok, false)
  await close()
})

test('desk · 工作台没装、没找到条目时说明原因', async () => {
  const { works, desk, writeDesk, close } = await setup()
  const { item } = await works.create({ topic: '周报' })
  assert.equal(desk.status().installed, false)
  assert.match((await desk.collect(item.id)).errors[0], /没有找到自媒体工作台/u)
  writeDesk({ items: [] })
  assert.match((await desk.collect(item.id)).errors[0], new RegExp(`studio:${item.id}`, 'u'))
  await close()
})

test('desk · 取回时替换正文和标题，旧正文进入备份', async () => {
  const { works, desk, writeDesk, close } = await setup()
  const { item } = await works.create({ topic: '周报' })
  await works.update(item.id, { body: '我的草稿' })
  writeDesk({ items: [{ tags: [`studio:${item.id}`], production: { title: '工作台标题', article: '工作台正文', status: 'done' } }] })
  const answer = await desk.collect(item.id)
  assert.equal(answer.ok, true)
  assert.equal(answer.item.body, '工作台正文')
  assert.equal(answer.item.title, '工作台标题')
  assert.equal(answer.item.bodyBackup, '我的草稿')
  assert.equal(answer.status, 'done')
  await close()
})
