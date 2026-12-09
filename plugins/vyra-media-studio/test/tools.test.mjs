/**
 * Tests for the agent tools.
 *
 * The claim these tests make good on is that an agent cannot write what a form
 * would refuse: every case below drives a refusal through the tool surface, not
 * through the service, so a future refactor that gives tools their own path
 * fails here.
 *
 * @module dsh-vyra-media-studio/test/tools
 */

import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'

import { createSqliteBackend } from '../lib/backend/sqlite.js'
import { descriptor, openStore } from '../lib/store.js'
import { createService } from '../lib/service.js'
import { attachPipeline } from '../lib/pipeline.js'
import { TOOL_NAMES, createTools } from '../lib/tools.js'

let root
before(() => { root = mkdtempSync(join(tmpdir(), 'ms-tools-')) })
after(() => {
  try {
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 50 })
  } catch {
    // Windows may hold the WAL file briefly.
  }
})

/** A discovery adapter that never touches a real CLI. */
const stubReach = {
  async probe() { return { installed: false, channels: [], hint: '没装 Agent Reach' } },
  async search() { return { ok: false, blocked: '没装 Agent Reach' } },
  async read() { return { ok: false, blocked: '没装 Agent Reach' } },
}

async function harness(name) {
  const backend = createSqliteBackend({ file: join(root, `${name}.db`) })
  const store = await openStore(await backend.kv.open(descriptor))
  const service = createService(store)
  // The pipeline is attached here too: an agent half that reaches a stage the
  // service does not have would only be caught by a real conversation.
  Object.assign(service, attachPipeline(store, service, stubReach))
  const { account } = await service.saveAccount({
    name: '号', who: '行政岗', situation: '周一', step: '把表跑通', redLines: ['不写夸大承诺'],
  })
  const tools = createTools(service, stubReach)
  return { store, service, tools, accountId: account.id, close: () => backend.close() }
}

describe('tool surface', () => {
  it('exposes exactly the declared names', async () => {
    const h = await harness('t-names')
    assert.deepEqual(Object.keys(h.tools).sort(), [...TOOL_NAMES].sort())
    await h.close()
  })

  it('reports state', async () => {
    const h = await harness('t-state')
    const state = await h.tools.media_studio_state()
    assert.equal(state.ok, true)
    assert.equal(state.activeAccountId, h.accountId)
    await h.close()
  })
})

describe('the tools obey the same rules as the forms', () => {
  it('refuses a vague topic through the tool', async () => {
    const h = await harness('t-vague')
    const persona = await h.tools.media_studio_assets({
      action: 'save', kind: 'persona', value: { name: '行政', role: '行政' },
    })
    const result = await h.tools.media_studio_idea({
      action: 'create',
      value: {
        personaId: persona.item.id, audience: '职场人', problem: '效率低', angle: '演示',
      },
    })
    assert.equal(result.ok, false)
    assert.ok(result.fields.audience)
    assert.ok(result.fields.problem)
    await h.close()
  })

  it('refuses a hook over the limit through the tool', async () => {
    const h = await harness('t-hook')
    const result = await h.tools.media_studio_assets({
      action: 'save', kind: 'hook', value: { text: '一'.repeat(30), attention: 'gap' },
    })
    assert.equal(result.ok, false)
    await h.close()
  })

  it('refuses to complete a partial teardown through the tool', async () => {
    const h = await harness('t-teardown')
    const created = await h.tools.media_studio_teardown({ action: 'create', value: { title: '甲' } })
    const done = await h.tools.media_studio_teardown({ action: 'complete', id: created.item.id })
    assert.equal(done.ok, false)
    assert.ok(done.missing.length > 0)
    await h.close()
  })

  it('refuses to skip a draft state through the tool', async () => {
    const h = await harness('t-skip')
    const persona = await h.tools.media_studio_assets({ action: 'save', kind: 'persona', value: { name: '行政', role: '行政' } })
    const idea = await h.tools.media_studio_idea({
      action: 'create',
      value: { personaId: persona.item.id, audience: '每周一交报表的行政岗', problem: '数据要一条条粘', angle: '演示' },
    })
    const draft = await h.tools.media_studio_draft({ action: 'create', ideaId: idea.item.id })
    const jumped = await h.tools.media_studio_draft({ action: 'advance', id: draft.item.id, to: 'ready' })
    assert.equal(jumped.ok, false)
    await h.close()
  })

  it('answers a missing CLI with a blocked result instead of throwing', async () => {
    const h = await harness('t-reach')
    const probe = await h.tools.media_studio_discover({ action: 'probe' })
    assert.equal(probe.installed, false)
    const search = await h.tools.media_studio_discover({ action: 'search', query: '周报' })
    assert.equal(search.ok, false)
    assert.equal(search.blocked, true)
    await h.close()
  })

  it('reports an unknown action instead of failing silently', async () => {
    const h = await harness('t-unknown')
    const result = await h.tools.media_studio_idea({ action: 'nonsense' })
    assert.equal(result.ok, false)
    assert.match(result.errors.join(' '), /未知的 action/)
    await h.close()
  })

  /**
   * The scheduled-task handover, through the tool.
   *
   * An agent asked to "make collection run every morning" has to be able to
   * answer with the parameters for the host's scheduler. It also has to be
   * unable to create the task itself, which is why this returns data and the
   * tool surface has no `scheduleCreate` anywhere.
   */
  it('hands an agent the parameters for a scheduled task, without creating one', async () => {
    const h = await harness('t-schedule')
    const answer = await h.tools.media_studio_collect({ action: 'scheduleTask', everyMinutes: 1440, at: '09:00' })
    assert.equal(answer.ok, true, JSON.stringify(answer.errors))
    assert.match(answer.task.rrule, /FREQ=DAILY;BYHOUR=9;BYMINUTE=0/)
    assert.match(answer.task.prompt, /media_studio_collect/)
    assert.equal(answer.task.id, undefined, 'a pure answer must not look like a created task')
    await h.close()
  })

  it('refuses to describe a schedule when every source is manual', async () => {
    const h = await harness('t-schedule-none')
    const answer = await h.tools.media_studio_collect({ action: 'scheduleTask', everyMinutes: 0 })
    assert.equal(answer.ok, false)
    assert.match(answer.errors[0], /手动/)
    await h.close()
  })

  it('puts every source on one interval through the tool', async () => {
    const h = await harness('t-bulk')
    await h.tools.media_studio_collect({ action: 'add', kind: 'search', name: 'a', target: 'q1' })
    await h.tools.media_studio_collect({ action: 'add', kind: 'search', name: 'b', target: 'q2' })
    const answer = await h.tools.media_studio_collect({ action: 'bulkInterval', everyMinutes: 60 })
    assert.equal(answer.ok, true)
    assert.equal(answer.updated, 2)
    await h.close()
  })
})

describe('a full loop through the tools', () => {
  it('takes a topic to attribution', async () => {
    const h = await harness('t-loop')
    const persona = await h.tools.media_studio_assets({ action: 'save', kind: 'persona', value: { name: '行政', role: '行政' } })
    const hook = await h.tools.media_studio_assets({ action: 'save', kind: 'hook', value: { text: '两小时的表现在五分钟', attention: 'gap' } })
    const idea = await h.tools.media_studio_idea({
      action: 'create',
      value: { personaId: persona.item.id, audience: '每周一交报表的行政岗', problem: '三个后台的数据要一条条粘', angle: '演示' },
    })
    assert.equal(idea.ok, true)

    const draft = await h.tools.media_studio_draft({ action: 'create', ideaId: idea.item.id })
    await h.tools.media_studio_draft({ action: 'update', id: draft.item.id, value: { addHookId: hook.item.id } })
    for (const to of ['outline', 'draft', 'ready']) {
      const step = await h.tools.media_studio_draft({ action: 'advance', id: draft.item.id, to })
      assert.equal(step.ok, true, `advance to ${to}`)
    }

    const scheduled = await h.tools.media_studio_publish({ action: 'schedule', draftId: draft.item.id, day: '2026-12-10' })
    assert.equal(scheduled.ok, true)
    await h.tools.media_studio_publish({
      action: 'plan', id: scheduled.item.id,
      value: { tags: { topic: '效率', problem: '周报怎么汇总', audience: '行政' } },
    })
    const published = await h.tools.media_studio_publish({ action: 'go', id: scheduled.item.id, value: { url: '' } })
    assert.equal(published.ok, true)

    await h.tools.media_studio_publish({
      action: 'metrics', id: scheduled.item.id, round: 'day24',
      metrics: { exposure: 5000, clicks: 120, completions: 40, interactions: 6 },
    })
    const diagnosis = await h.tools.media_studio_attribute({ action: 'diagnose', publishId: scheduled.item.id })
    assert.equal(diagnosis.ok, true)
    assert.equal(diagnosis.verdict.layer, 'click')

    const applied = await h.tools.media_studio_attribute({
      action: 'apply', publishId: scheduled.item.id, targets: ['evidence'],
    })
    assert.equal(applied.ok, true)
    assert.equal(h.store.get('accounts', h.accountId).facts.length, 1)

    const today = await h.tools.media_studio_today()
    assert.equal(today.ok, true)
    await h.close()
  })
})