// 聊天页的头像：**我的、对方的、群里别人的，三者不能混**（用户第 1 条）。
//
// 用户原话：
//   「选择一个对话，我的头像和好友的头像变成一样了」  ← 单聊里我拿到了好友的头像
//   「如果打开的是群聊，群里面的用户头像就都没有显示了」← 群里一律不给图
//
// 这两条是同一个函数的两个分支写错，而且都能在**纯函数层面**钉死：给定「谁发的」，
// 头像 URL 里的 `talker` 必须正好是那个人。
//
// 跑法：node --test test/live/chat-avatar.test.js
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

/**
 * 把聊天页打成一个 CJS 包，取出 `messageAvatar` 这个纯函数。
 *
 * 它是从 `MessageRow` 里**抽出来**的：头像该用谁去取，是这个页面里最容易写错、
 * 也最容易测的一行。放在组件里就只能靠渲染去猜，抽出来之后一条断言就够了。
 */
const built = new Map()
async function bundle(entry) {
  if (built.has(entry)) return built.get(entry)
  const outDir = mkdtempSync(join(ROOT_NM, '.wl-avatar-'))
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

test('messageAvatar：我 → 当前账号，对方 → 会话，群里别人 → senderId', { skip }, async () => {
  const { messageAvatar } = await bundle('src/live/pages/chat/index.js')
  assert.equal(typeof messageAvatar, 'function', 'chat/index.js 要导出 messageAvatar')

  const account = 'wxid_me'
  const direct = { talker: 'wxid_friend', name: '朋友' }
  const group = { talker: '123@chatroom', name: '一个群' }

  // 1) 单聊：我发的 → 我的账号。
  assert.equal(
    messageAvatar({ account, conversation: direct, message: { fromMe: true } }),
    'wxid_me',
    '我发的消息要用**我自己**的头像',
  )
  // 2) 单聊：对方发的 → 会话本身。
  assert.equal(
    messageAvatar({ account, conversation: direct, message: { fromMe: false } }),
    'wxid_friend',
    '对方发的要用对方的头像',
  )
  // 这两条必须不同——以前它们是同一个值（用户看到「我和好友头像一样」）。
  assert.notEqual(
    messageAvatar({ account, conversation: direct, message: { fromMe: true } }),
    messageAvatar({ account, conversation: direct, message: { fromMe: false } }),
  )

  // 3) 群：我发的 → 我的账号（不是群 id）。
  assert.equal(
    messageAvatar({ account, conversation: group, message: { fromMe: true } }),
    'wxid_me',
    '群里我发的用我自己的头像，**不能**用群号（那会画成群头像）',
  )
  // 4) 群：别人发的 → 他的 senderId（真实 wxid）。
  assert.equal(
    messageAvatar({
      account,
      conversation: group,
      message: { fromMe: false, sender: '钟钟钟欧尼', senderId: 'wxid_zhong' },
    }),
    'wxid_zhong',
    '群里别人要用 senderId 取头像（展示名查不到图）',
  )
  // 5) 群里拿不到 senderId（引擎没解出 wxid）→ 空串，由 Avatar 画名字首字。
  assert.equal(
    messageAvatar({ account, conversation: group, message: { fromMe: false, sender: '某人' } }),
    '',
    '没有 wxid 时不要硬凑：空串让 Avatar 画首字块',
  )
  // 6) 绝不许落到群号上。
  assert.notEqual(
    messageAvatar({ account, conversation: group, message: { fromMe: true } }),
    '123@chatroom',
  )
})
