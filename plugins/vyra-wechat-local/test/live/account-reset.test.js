// `useResetOnAccount`：换号之后「选中的会话」必须清掉。
//
// 为什么单独钉这一条：聊天页的渲染冒烟里那条「换号之后要回到『选一个会话』」
// 在 `test/live/render-harness.mjs` 的**按位置发值**桩上过不了——桩每次 `renderOnce()`
// 都把 `internals.cursor` 归零，页面里 `useAccount()` 内部那几个 `useState`
// 会把位置挤掉，换号之后的 `selected` 读到的是错的格。那是桩的限制，不是页面逻辑。
//
// 但「换号清掉选中的会话」是**用户真的会看到**的一条（换号之后还停在另一个号的会话上，
// 拉到的是新号的库，内容对不上）。所以这里绕开渲染桩，直接把 hook 当函数调：
// 它没有任何副作用，只读 `useRef` 的 `current` 并与入参比较，可以逐步喂入参观察 `onReset`。
//
// 跑法：node --test test/live/account-reset.test.js

import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

// ── 最小 React 替身 ─────────────────────────────────────────────────────────
// `useRefState` 用 `useRef`，这里给一个稳定的 `{ current }` 就够了。
function makeReactStub() {
  const refs = []
  return {
    useRef(initial) {
      if (refs.length === 0) refs.push({ current: initial })
      return refs[refs.length - 1]
    },
    refs,
  }
}

const sourceUrl = new URL('../../src/live/components/conversation-list.js', import.meta.url).href
const source = readFileSync(new URL('../../src/live/components/conversation-list.js', import.meta.url), 'utf8')

// 源码里这些是 `import`，node 直接跑不了（要宿主提供 react）。
// 这里只取 `useResetOnAccount` 那一段函数体，用替身拼装后执行——验的是**产物里的同一份源码**。
function extractFunction(text, name) {
  const start = text.indexOf(`export function ${name}(`)
  assert.ok(start >= 0, `源码里找不到 ${name}`)
  // 从函数头开始，数花括号直到配平。
  let i = text.indexOf('{', start)
  let depth = 0
  for (; i < text.length; i += 1) {
    if (text[i] === '{') depth += 1
    else if (text[i] === '}') {
      depth -= 1
      if (depth === 0) return text.slice(start, i + 1)
    }
  }
  throw new Error(`${name} 的花括号没有配平`)
}

test('换号之后会调用 onReset 清掉选中的会话', () => {
  const react = makeReactStub()
  const fn = extractFunction(source, 'useResetOnAccount').replace('export function', 'function')
  // `useRefState` 在同一个文件里，用替身实现：一次渲染内返回稳定的 { current }。
  const factory = new Function('useRef', 'useRefState', `${fn}\nreturn useResetOnAccount`)
  const useResetOnAccount = factory(
    react.useRef,
    (initial) => react.useRef(initial),
  )

  const resets = []
  const onReset = () => resets.push(true)

  // 第一轮渲染：账号 A，已选中某会话。初始 `previous` 就是 A，不该重置。
  useResetOnAccount('wxid_a', 'someone', onReset)
  assert.equal(resets.length, 0, '同一账号重新渲染不许清掉选中的会话')

  // 同一账号再渲染一次（页面刷新）：还是不该重置。
  useResetOnAccount('wxid_a', 'someone', onReset)
  assert.equal(resets.length, 0, '同一账号重复渲染不许清掉选中的会话')

  // 真的换号：必须重置一次。
  useResetOnAccount('wxid_b', 'someone', onReset)
  assert.equal(resets.length, 1, '换号之后必须清掉选中的会话')

  // 但没选中任何会话时换号：不该白调一次。
  const resets2 = []
  const onReset2 = () => resets2.push(true)
  const react2 = makeReactStub()
  const fn2 = extractFunction(source, 'useResetOnAccount').replace('export function', 'function')
  const use2 = new Function('useRef', 'useRefState', `${fn2}\nreturn useResetOnAccount`)(react2.useRef, (i) => react2.useRef(i))
  use2('wxid_a', null, onReset2)
  use2('wxid_b', null, onReset2)
  assert.equal(resets2.length, 0, '本来就没选中，换号不必调 onReset')
})

test('会话列表组件仍把 useResetOnAccount 导出去（聊天页 import 它）', () => {
  assert.match(source, /export function useResetOnAccount/u)
  void sourceUrl
})
