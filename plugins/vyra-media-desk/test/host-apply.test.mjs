// 插件装载自检：apply(ctx) 后工具和技能都注册到宿主，HTTP 路由照常注册。
// 用假 ctx 模拟 Cordis 的 inject / effect，不启动真实宿主。
import assert from 'node:assert/strict'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import plugin from '../src/host.js'

const root = await mkdtemp(join(tmpdir(), 'media-desk-host-'))
process.env.DSH_HOME = root

const calls = { tools: [], skills: [], routes: [] }
const service = (name) => ({
  tools: { register: (def) => { calls.tools.push(def); return () => {} } },
  skills: { register: (def) => { calls.skills.push(def); return () => {} } },
  webServer: { register: (route) => { calls.routes.push(route); return () => {} } },
  connection: { requestRejection: () => undefined },
}[name])

const ctx = {
  inject(names, fn) {
    for (const name of names) fn({ [name]: service(name), effect: (register) => { register() } })
  },
  effect(fn) { fn() },
  get(name) { return service(name) },
  webServer: service('webServer'),
  connection: service('connection'),
}
plugin.apply(ctx)
assert.equal(calls.routes.length, 1, 'HTTP route registered')
assert.equal(calls.routes[0].path, '/media-desk')
assert.equal(calls.tools.length, 1, 'media_desk tool registered')
assert.equal(calls.tools[0].name, 'media_desk')
assert.equal(calls.skills.length, 1, 'runtime skill registered')
assert.equal(calls.skills[0].name, 'media-desk')
assert.equal(typeof calls.skills[0].source, 'string')
assert.equal(typeof calls.skills[0].content, 'string')
assert.ok(calls.skills[0].invocation === undefined, 'invocation omitted so both model and user can invoke')

// 工具真的能读写：用注册到的同一个实例调 state
const state = await calls.tools[0].execute({ action: 'state' })
assert.equal(state.ok, true)
assert.ok(state.state.items.length > 0, 'fake ctx reads a fresh seeded state')

await rm(root, { recursive: true, force: true })
console.log('media-desk host apply tests passed')
