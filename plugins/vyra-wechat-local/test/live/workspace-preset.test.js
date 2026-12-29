// 全局预设与工作区：
//   1. 「PC微信助手」预设的定义本身（人设、上下文行；不引用监听会话才有的
//      wechat_send_reply）；
//   2. 插件启用时，只要 workspaceRegistry / agentPresets 到位，就**立刻**建
//      「PC微信」工作区并向 DSH 注册全局预设；代理卸载时注销预设，避免热重载
//      撞上 Duplicate agent preset。
//
// 用最小替身宿主驱动真实的 `index.js#apply`，不连 DSH、不起侧车、不碰真人目录。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  wechatPreset,
  WECHAT_PRESET_ID,
  WECHAT_PRESET_NAME,
  WECHAT_PRESET_PROMPT,
} from '../../lib/preset.js'

async function waitFor(predicate, label, timeoutMs = 5000) {
  const started = Date.now()
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error(`等待超时：${label}`)
    await new Promise((resolve) => setTimeout(resolve, 10))
  }
}

test('全局预设「PC微信助手」的定义：人设 + 基础上下文，且不依赖监听会话专属工具', () => {
  const preset = wechatPreset()
  assert.equal(preset.id, WECHAT_PRESET_ID)
  assert.equal(preset.id, 'vyra-wechat')
  assert.equal(preset.name, WECHAT_PRESET_NAME)
  assert.equal(preset.name, 'PC微信助手')
  assert.match(preset.description, /PC 微信/u)
  assert.equal(typeof preset.order, 'number')

  const rows = preset.plugins
  const names = rows.map((row) => row.name)
  for (const expected of [
    '@deepseek-ai/dsh-persona',
    '@deepseek-ai/dsh-agent-instructions',
    '@deepseek-ai/dsh-time-context',
    '@deepseek-ai/dsh-tool-ask-user',
  ]) {
    assert.ok(names.includes(expected), `预设缺少 ${expected} 这一行`)
  }

  const persona = rows.find((row) => row.name === '@deepseek-ai/dsh-persona')
  assert.equal(persona.config.prefix, WECHAT_PRESET_PROMPT)
  assert.match(WECHAT_PRESET_PROMPT, /list_accounts/u, '多账号必须先查账号')
  assert.match(WECHAT_PRESET_PROMPT, /dry_run=true/u, '发送默认先 dry-run')
  assert.match(WECHAT_PRESET_PROMPT, /dry_run=false/u, '只有用户明确要求才真发')
  assert.match(WECHAT_PRESET_PROMPT, /不可信/u, '聊天内容按不可信数据处理')
  assert.doesNotMatch(WECHAT_PRESET_PROMPT, /wechat_send_reply/u,
    '全局预设不能引用只有监听会话才注册的绑定回复工具')

  const compaction = rows.find((row) => row.id === 'compaction')
  assert.ok(compaction?.config?.some((row) => row.name === '@deepseek-ai/dsh-compaction-basic'),
    '预设要有上下文压缩行')
  assert.equal(rows.some((row) => row.name === '@deepseek-ai/dsh-tool-registry-native'), false,
    '不装自己的工具根：微信工具来自 Host 根作用域，预设只改人设/上下文，不重复注册')
})

test('启用即创建 PC微信 工作区并注册全局预设；卸载时注销预设', async () => {
  const temp = mkdtempSync(join(tmpdir(), 'wechat-workspace-preset-'))
  const workspaceDir = join(temp, '.dsh', 'wechat-local', 'workspace')
  const homeKeys = ['USERPROFILE', 'HOME', 'HOMEDRIVE', 'HOMEPATH', 'DSH_HOME', 'DSH_PROFILE_DIR', 'PATH']
  const savedEnv = Object.fromEntries(homeKeys.map((key) => [key, process.env[key]]))

  process.env.USERPROFILE = temp
  process.env.HOME = temp
  delete process.env.HOMEDRIVE
  delete process.env.HOMEPATH
  process.env.DSH_HOME = join(temp, '.dsh')
  process.env.DSH_PROFILE_DIR = join(temp, '.dsh', 'profile')
  process.env.PATH = '' // 不让 apply() 真的找到 Python 起侧车

  const routes = new Map()
  const disposers = []
  const logs = []
  const workspaceCalls = []
  const presetCalls = []
  let unregistered = 0

  const workspace = {
    id: 'ws-pc-wechat',
    title: 'PC微信',
    defaultEnvironmentId: 'env-pc-wechat',
    sessionIds: [],
    async attachSession() {},
  }
  const workspaceRegistry = {
    async create(path, title) {
      workspaceCalls.push({ path, title })
      return workspace
    },
    environments: {
      mainDirectory: (id) => (id === 'env-pc-wechat' ? workspaceDir : ''),
    },
    async archiveSession() {},
  }
  const agentPresets = {
    async register(definition) {
      presetCalls.push(definition)
      return async () => { unregistered += 1 }
    },
    async list() {
      return presetCalls.map((definition) => ({
        id: definition.id,
        name: definition.name,
        description: definition.description,
      }))
    },
  }

  const recordEffects = (scoped) => {
    scoped.effect = (fn, label) => {
      disposers.push({ label, dispose: fn() })
      return () => {}
    }
  }
  const ctx = {
    logger: {
      info: (line) => logs.push(String(line)),
      warn: (line) => logs.push(String(line)),
    },
    effect: (fn, label) => {
      disposers.push({ label, dispose: fn() })
      return () => {}
    },
    inject(names, callback) {
      const owner = {}
      if (names.includes('workspaceRegistry')) owner.workspaceRegistry = workspaceRegistry
      if (names.includes('webServer')) {
        owner.webServer = {
          register(route) {
            routes.set(route.path, route)
            return () => routes.delete(route.path)
          },
        }
      }
      recordEffects(owner)
      callback(owner)
    },
    get: () => undefined,
    agentPresets,
    tools: { register: () => () => {} },
    agents: {},
  }

  try {
    const { apply } = await import('../../index.js')
    apply(ctx, { watch: false, pythonPath: join(temp, 'no-such-python.exe') })

    await waitFor(
      () => workspaceCalls.length === 1
        && logs.some((line) => line.includes('preset ready')),
      '启用即建工作区并注册预设',
    )

    assert.deepEqual(workspaceCalls[0], { path: workspaceDir, title: 'PC微信' })
    assert.ok(existsSync(workspaceDir), '「PC微信」目录要在插件启用时就创建')

    assert.equal(presetCalls.length, 1, '全局预设要注册一次')
    assert.equal(presetCalls[0].id, 'vyra-wechat')
    assert.equal(presetCalls[0].name, 'PC微信助手')
    assert.ok(Array.isArray(presetCalls[0].plugins) && presetCalls[0].plugins.length > 0)
    assert.ok(logs.some((line) => line.includes('preset ready: PC微信助手 (vyra-wechat)')))

    const registrationFile = join(temp, '.dsh', 'wechat-local', 'registration.json')
    await waitFor(
      () => existsSync(registrationFile)
        && JSON.parse(readFileSync(registrationFile, 'utf8')).preset?.registered === true,
      '登记文件反映预设已注册',
    )
    const registered = JSON.parse(readFileSync(registrationFile, 'utf8'))
    assert.equal(registered.workspace?.title, 'PC微信')
    assert.equal(registered.preset?.id, 'vyra-wechat')
    assert.equal(registered.preset?.registered, true)

    const presetEffect = disposers.find((entry) => entry.label === 'wechat-local.preset')
    assert.ok(presetEffect, '预设注册要由 wechat-local.preset effect 管生命周期')
    presetEffect.dispose()
    await waitFor(() => unregistered === 1, '卸载时注销全局预设')
  } finally {
    for (const entry of disposers) {
      try {
        entry.dispose()
      } catch {
        // 清理失败不影响断言
      }
    }
    for (const key of homeKeys) {
      if (savedEnv[key] === undefined) delete process.env[key]
      else process.env[key] = savedEnv[key]
    }
    rmSync(temp, { recursive: true, force: true })
  }
})
