/**
 * 面板组件的**渲染冒烟**：真的把 `BotPanel` 当函数跑一遍，看它会不会抛。
 *
 * ## 为什么必须有一条这样的用例
 *
 * 2026-12-04 真机整块面板崩了，控制台只有一行：
 *
 * ```
 * ReferenceError: now is not defined
 *     at AgentTeamBotPanel (index.js:1858)
 * slot entry crashed in 'main'
 * ```
 *
 * 原因是我在聊天视图里引用了 `now`，而 `now` 是**另一个组件**（`TeamPanel`）里的
 * `useState` —— 换了函数作用域就不存在。原有的三道闸都没拦住它：
 *
 * - 模块加载时的语法检查：合法 JS，不报错；
 * - `client-tdz-guard.test.mjs`：只查"先用了后声明的 const"，这是**未声明**的标识符；
 * - 所有纯函数用例：它们从不调用组件本体。
 *
 * 所以这条用例不测"长什么样"，只测**组件能不能跑完**。它不需要 React 或 jsdom：
 * 组件体是普通函数，`h` / hooks 都是注入的，桩给够就能执行到渲染分支里。
 *
 * ## 为什么桩要"改写"两处状态
 *
 * 组件从 `data.state()` 与 `uiSnapshot()` 里拿数据，这两样都在 `apply()` 的闭包里，
 * 外面拿不到。桩的判据是**形状**（不依赖内部名称）：
 * - 有 `receivedAt` + `listed` 的那份是数据源状态 → 塞一份有 Bot、有在跑主对话的快照；
 * - 有 `botId`/`view`/`editor`/`chatBotId` 的那份是界面状态 → 直接给到「群聊」。
 *
 * 这样每个分支都会真的跑到，而 `now` 这类"只在某个分支里出现"的未声明变量就会被逮到。
 */
import assert from 'node:assert/strict'
import { test } from 'node:test'

import { apply, SLOT_MAIN, SLOT_SIDEBAR } from '../lib/client/index.js'

/** 最小的 `h`：形状够渲染层用（它只拼对象，不碰 DOM）。 */
const h = (type, props, ...children) => ({ type: type, props: props ?? {}, children })

const isRecord = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)

/** 这一份是不是"界面状态"（`uiSnapshot()`）。 */
const isUiState = (value) => isRecord(value) && 'view' in value && 'chatBotId' in value && 'previewBotId' in value

/** 这一份是不是"数据源状态"（`data.state()`）。 */
const isSourceState = (value) => isRecord(value) && 'receivedAt' in value && 'listed' in value

/**
 * 一份够真实的快照：一个 Bot、一条**还在跑的主对话**（聊天视图的状态条靠它）。
 */
const SNAPSHOT = {
  schemaVersion: 1,
  team: { id: 't_1', name: '智能团队' },
  teamId: 't_1',
  name: '智能团队',
  phase: 'running',
  halted: false,
  bots: [
    {
      id: 'b_1',
      name: 'Lead',
      role: '队长',
      isDefault: true,
      maxConcurrentTasks: 4,
      tasks: [
        { id: 'k_1', kind: 'chat', status: 'in_progress', subject: '你好', createdAt: 1000 },
        { id: 'k_2', kind: 'chat', status: 'failed', subject: '查错误', failure: { code: 'turn-error', message: '模型没配' } },
      ],
    },
    { id: 'b_2', name: 'Bob', role: '开发', tasks: [] },
  ],
  tasks: [],
  agents: [],
  capabilities: [],
  limits: { maxConcurrentPerBot: 16 },
  chat: [{ kind: 'user', by: 'user', text: '你好', at: 900 }],
  messageCount: 1,
  inbox: 'ok',
}

/**
 * 跑一次面板。`view` 决定它渲染哪个视图；`botId` 决定私聊是谁。
 *
 * @param {{ view?: string, botId?: string | null, chatBotId?: string | null }} [ui]
 * @returns {object} 渲染结果（`h` 产出的对象树）
 */
function renderPanel(ui = {}) {
  const registered = new Map()
  const ctx = {
    slots: {
      inject: (_name, fn) => fn(),
      register: (descriptor, component) => {
        registered.set(descriptor.name ?? descriptor.id ?? 'main', component)
        return () => undefined
      },
    },
    locale: { bind: () => (key) => key, register: () => undefined },
    effect: (fn) => fn(),
  }

  // hooks 的桩：`useState` 按**形状**改写两份状态（见模块注释），其余全直通。
  //
  // 空对象状态（`cardExpanded` / `cardPage`）按**出现顺序**区分：第一个 = "哪些卡展开"。
  // 展开态才有「停止」按钮（任务看板只在展开时渲染），不展开就扫不到那个处理函数。
  let emptyObjectSeen = 0
  const useState = (init) => {
    const value = typeof init === 'function' ? init() : init
    if (isUiState(value)) {
      return [{ ...value, view: ui.view ?? 'home', botId: ui.botId ?? null, chatBotId: ui.chatBotId ?? null }, () => undefined]
    }
    if (isSourceState(value)) {
      return [{ ...value, snap: SNAPSHOT, listed: true, teams: [{ id: 't_1', name: '智能团队' }], teamId: 't_1', receivedAt: 1000 }, () => undefined]
    }
    if (isRecord(value) && Object.keys(value).length === 0) {
      emptyObjectSeen += 1
      if (emptyObjectSeen === 1) {
        // `cardExpanded`：所有卡展开，任务行的「停止」按钮才会被渲染出来。
        return [new Proxy({}, { get: () => true, has: () => true, ownKeys: () => [] }), () => undefined]
      }
    }
    return [value, () => undefined]
  }

  apply(ctx, {
    h,
    useState,
    useEffect: () => undefined,
    useRef: () => ({ current: null }),
    useCallback: (fn) => fn,
    useMemo: (fn) => fn(),
    fetchImpl: async () => ({ ok: false, status: 500, headers: { get: () => null }, text: async () => '' }),
    setTimer: () => 0,
    clearTimer: () => undefined,
    teamId: 't_1',
  })

  const Panel = registered.get(SLOT_MAIN)
  assert.equal(typeof Panel, 'function', '主面板必须注册进 main 插槽')
  return Panel()
}

/** 深度优先收集树上所有"像元素"的节点。 */
function walk(node, visit) {
  if (node === null || node === undefined) return
  if (Array.isArray(node)) {
    for (const item of node) walk(item, visit)
    return
  }
  if (typeof node !== 'object') return
  if ('type' in node && 'props' in node) visit(node)
  walk(node.children, visit)
  return
}

const textsOf = (tree) => {
  const out = []
  walk(tree, (node) => {
    if (Array.isArray(node.children)) {
      for (const child of node.children) if (typeof child === 'string') out.push(child)
    }
  })
  return out
}

const testIdsOf = (tree) => {
  const out = new Set()
  walk(tree, (node) => {
    const id = node.props?.['data-testid']
    if (typeof id === 'string') out.add(id)
  })
  return out
}

test('★ 渲染冒烟：概览 / Bot 管理 / 群聊 / 设置 / 诊断 五个分支都不抛（真机曾是 ReferenceError: now is not defined）', { timeout: 5000 }, () => {
  for (const view of ['home', 'bots', 'chat', 'settings', 'diag']) {
    assert.doesNotThrow(() => renderPanel({ view }), `view=${view} 渲染抛了`)
  }
  // 单聊分支同样要走一遍（它从另一条路径进同一个视图）。
  assert.doesNotThrow(() => renderPanel({ view: 'chat', botId: 'b_1', chatBotId: 'b_1' }))
})

test('★ 群聊里有「正在处理」状态条，且用的是快照里的那条主对话', { timeout: 5000 }, () => {
  const tree = renderPanel({ view: 'chat' })
  const ids = testIdsOf(tree)
  assert.ok(ids.has('at-chat-activity-b_1'), `群聊里要有 b_1 的状态条：${[...ids].join(', ')}`)
  const texts = textsOf(tree)
  assert.ok(texts.some((text) => /正在处理/u.test(text)), `状态条要说明在干什么：${texts.join(' | ')}`)
  // 失败原因在任务行上（概览卡的展开态），不在聊天里；那条由 `client-bot-first` 的用例钉住。
})

test('★ 视图 tab 在每一个分支里都在，且当前视图只有一个高亮', { timeout: 5000 }, () => {
  const tree = renderPanel({ view: 'chat' })
  const tabs = []
  walk(tree, (node) => {
    if (node.props?.role === 'tab') tabs.push(node)
  })
  assert.equal(tabs.length, 7, `七个视图入口（关系图 + 历史）：${tabs.length}`)
  const on = tabs.filter((node) => String(node.props.className).includes('at-viewtab--on'))
  assert.equal(on.length, 1, '恰好一个高亮')
  assert.deepEqual(textsOf(on[0]), ['群聊'])
})

test('★ 一个 Bot 都没有时仍给「新建」入口，不整块消失', { timeout: 5000 }, () => {
  // 直接改快照：这条用的是同一个桩，但把 bots 清空。
  const tree = (() => {
    const original = SNAPSHOT.bots
    SNAPSHOT.bots = []
    try {
      return renderPanel({ view: 'home' })
    } finally {
      SNAPSHOT.bots = original
    }
  })()
  const ids = testIdsOf(tree)
  assert.ok(ids.has('at-manage-new'), `空态也要能新建：${[...ids].join(', ')}`)
})

test('★ 侧栏图标组件也能跑（它同样在 slot 里）', { timeout: 5000 }, () => {
  const registered = new Map()
  const ctx = {
    slots: {
      inject: (_name, fn) => fn(),
      register: (descriptor, component) => {
        registered.set(descriptor.name ?? 'main', component)
        return () => undefined
      },
    },
    locale: { bind: () => (key) => key, register: () => undefined },
    effect: (fn) => fn(),
  }
  apply(ctx, { h, useState: (init) => [typeof init === 'function' ? init() : init, () => undefined], useEffect: () => undefined, useRef: () => ({ current: null }), useCallback: (fn) => fn, useMemo: (fn) => fn() })
  const Icon = registered.get(SLOT_SIDEBAR)
  assert.equal(typeof Icon, 'function')
  assert.doesNotThrow(() => Icon())
})

test('★ 每个按钮的 onClick 都能跑（真机曾是 Uncaught ReferenceError: run is not defined）', { timeout: 5000 }, () => {
  // 渲染不抛 ≠ 点得动。`now` 那次是渲染期求值，`run` 这次是**点击时**才求值 ——
  // 只有真的调一遍处理函数才会暴露"引用了别的组件里的局部变量"。
  const handlers = []
  for (const view of ['home', 'bots', 'chat', 'settings', 'diag', 'graph', 'archive']) {
    const tree = renderPanel({ view })
    const seen = new Set()
    walk(tree, (node) => {
      for (const prop of ['onClick', 'onChange', 'onKeyDown', 'onSubmit']) {
        const fn = node.props?.[prop]
        if (typeof fn !== 'function' || seen.has(fn)) continue
        seen.add(fn)
        handlers.push({ view, prop, fn })
      }
    })
  }
  assert.ok(handlers.length > 10, `应当扫到一批处理函数（实际 ${handlers.length}）`)
  const event = { stopPropagation: () => undefined, preventDefault: () => undefined, target: { value: 'x', selectionStart: 0 }, key: 'Enter' }
  for (const { view, prop, fn } of handlers) {
    assert.doesNotThrow(() => fn(event), `view=${view} 的 ${prop} 处理函数抛了`)
  }
})
