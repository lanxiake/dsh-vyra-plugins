// AI Agent 页的「微信能力前言」（用户第 3 条）。
//
// 用户的反馈是：「发起聊天恢复的内容也不对，没有任何和微信相关的能力」。
//
// 根因：`promptFor` 以前只拼「记忆 + 提及的人 + 用户原文」，**一个字都没提微信**。
// Agent 手里虽然挂着 `read_history` / `search_messages`，却不知道自己该用；
// 它只会回一句通用的「你好，有什么可以帮你的吗」——用户看到的就是「没有微信能力」。
//
// 这条测试钉住四件事：
//   1. 每条 prompt 开头都说明了「当前是哪个号」；
//   2. 点名了真实的工具名（不是泛泛的「我能读微信」）；
//   3. 明确要求「先读真实数据、读不到就如实说」，不许编；
//   4. 明确不许在这里发消息。
//
// 跑法：node --test test/live/ai-preamble.test.js
import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdtempSync } from 'node:fs'
import { createRequire } from 'node:module'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { reactStubPlugin } from './react-stub-plugin.mjs'

const require = createRequire(import.meta.url)
const root = fileURLToPath(new URL('../../', import.meta.url))
const ROOT_NM = fileURLToPath(new URL('../../node_modules/', import.meta.url))
const PROFILE_NM = process.env.DSH_PROFILE_DIR ? join(process.env.DSH_PROFILE_DIR, 'node_modules') : ''

function tryRequire(name) {
  for (const base of [PROFILE_NM, fileURLToPath(new URL('../../node_modules/', import.meta.url))]) {
    if (!base) continue
    try {
      return require(`${base}/${name}`)
    } catch {
      // 换下一个
    }
  }
  return null
}

const esbuild = tryRequire('esbuild')
const skip = !esbuild ? '没有 esbuild（构建期依赖，装上才跑）' : false

/** 把 AI 页打成一个 CJS 包（react external），取出要测的纯函数。 */
const built = new Map()
async function bundle(entry) {
  if (built.has(entry)) return built.get(entry)
  const outDir = mkdtempSync(join(ROOT_NM, '.wl-ai-preamble-'))
  const outfile = join(outDir, 'm.cjs')
  await esbuild.build({
    entryPoints: [join(root, entry)],
    bundle: true,
    format: 'cjs',
    platform: 'node',
    outfile,
    logLevel: 'silent',
    plugins: [reactStubPlugin],
  })
  const mod = require(outfile)
  built.set(entry, mod)
  return mod
}

test('wechatPreamble 说明了当前账号，并点名真实工具', { skip }, async () => {
  const { wechatPreamble } = await bundle('src/live/pages/ai/index.js')
  assert.equal(typeof wechatPreamble, 'function', 'ai/index.js 必须导出 wechatPreamble')

  // 没有账号时什么都不加（不能凭空说「你在读某某号」）。
  assert.equal(wechatPreamble({}), '')
  assert.equal(wechatPreamble({ account: '' }), '')

  const text = wechatPreamble({ account: 'wxid_demo', nickname: '小明' })
  assert.match(text, /wxid_demo/, '要写明当前是哪个号（多开时 talker 只在这个号里有效）')
  assert.match(text, /小明/, '有昵称就把昵称也带上')

  // 点名真实存在的工具——只写中文说明，Agent 还是不知道该调什么。
  for (const tool of ['read_history', 'search_messages', 'list_sessions', 'export_chat', 'before_ts']) {
    assert.match(text, new RegExp(tool), `前言里要点名 ${tool}`)
  }

  // 两条硬规矩，缺一条用户就会拿到「编出来的答案」或「莫名其妙被发了消息」。
  assert.match(text, /读真实数据|先去读/, '必须要求先读真实数据，不许编')
  assert.match(text, /如实说/, '读不到要如实说，不能把失败说成「没有消息」')
  assert.match(text, /不要在这里发消息/, '明确不许在 AI 页发送消息')
})

test('系统提示词与用户消息**分开**：前言走 system，用户原文走 user', { skip }, async () => {
  // 用户第 2 条：「系统提示词作为了用户的消息发送给 AGENT 了，这部分应该放在系统提示词中」。
  //
  // 这条测试以前断言的是反过来的事——「微信前言必须在 promptFor 的最前面」。
  // 那条断言的意图是对的（Agent 要知道自己在哪），但**放错了位置**：
  // 拼进用户消息意味着模型看到的是一条用户说的话，会话记录里也画成用户气泡。
  //
  // 现在拆成两个函数，这条测试钉住的是**拆开**：
  //   `systemPromptFor()` → 前言，由 DSH 0.4 的 `systemPrompt.section` 安装；
  //   `promptFor()`       → 只剩"这一句要带的上下文 + 用户原文"。
  const { promptFor, systemPromptFor } = await bundle('src/live/pages/ai/index.js')
  assert.equal(typeof promptFor, 'function', 'ai/index.js 必须导出 promptFor')
  assert.equal(typeof systemPromptFor, 'function', 'ai/index.js 必须导出 systemPromptFor（系统提示词的唯一出处）')

  const system = systemPromptFor({ account: 'wxid_demo', nickname: '演示号' })
  assert.ok(system.startsWith('## 你在哪里'), '系统提示词必须包含「你在哪里」那一段')
  assert.match(system, /wxid_demo/, '系统提示词里要说清是哪个号')
  assert.match(system, /不要在这里发消息/, '那条禁发消息的规矩要留在系统提示词里')

  const prompt = promptFor({
    text: '上周谁找我',
    mentions: [],
    memory: [],
    quote: (value) => JSON.stringify(String(value ?? '')),
  })
  // **关键**：用户消息里不能再出现前言。
  assert.doesNotMatch(prompt, /## 你在哪里/,
    '用户消息里不该再有微信能力前言——它已经移到系统提示词了')
  assert.ok(prompt.trimEnd().endsWith('上周谁找我'), '用户原文在最后')
})
