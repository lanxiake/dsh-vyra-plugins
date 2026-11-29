// 侧车「正在退出」时，`child.stdin` 会异步发一个 `error`（EPIPE / ECONNRESET）。
//
// EventEmitter 的 `error` **没有监听器就会被 throw 出去**——不是打条日志了事。这一抛发生在
// 宿主的进程里，直接把 DSH 带走；2026-11-29 那次
// `dsh: fatal uncaught exception: Error: write EPIPE` 就是这个形状
// （当时落在 ComfyUI 的 stdio 上，不是本插件，但缺陷模型完全一样）。
//
// `vyra-xianyu-delivery/lib/im.js` 已经为同一个缺口修过一次，`lib/sidecar.js` 是兄弟。
//
// ## 为什么这条是源码断言而不是行为测试
//
// 试过三条行为路径，在这台 Windows + 当前 Node 上都**复现不出来**：
//   · 子进程 `process.exit()` 后继续写 → 不抛、不发 `error`（写进缓冲就没了）；
//   · 子进程 `stdin.destroy()` 后写 → 同上；
//   · 灌 20000 个 64KB 块把缓冲挤爆 → 依然不报。
// 也就是说，写一个「本机能过的行为测试」只会得到一个假绿：它证明不了真机上那条路。
// 与其留一条永远绿的假装，不如钉住**代码里必须有这一行**——缺了就必然是会崩宿主的缺口，
// 而这一行是可以静态证伪的。
import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'

const source = readFileSync(new URL('../lib/sidecar.js', import.meta.url), 'utf8')

test('lib/sidecar.js 必须监听 child.stdin 的 error', () => {
  assert.match(
    source,
    /childProcess\.stdin\?\.on\(\s*['"]error['"]/u,
    '缺这一行：侧车退出那一瞬间的 EPIPE 会成为未捕获异常并杀掉 DSH',
  )
})

test('send() 的写入必须有 try/catch，管道断了转成 SidecarError', () => {
  assert.match(
    source,
    /try\s*\{\s*\n\s*child\.stdin\.write\(/u,
    'write 要包在 try 里：`destroyed` 只是一瞬间的检查，挡不住检查之后退出',
  )
  assert.match(
    source,
    /侧车连接已断开/u,
    '写失败要变成 SidecarError 交给调用方，而不是冒成未捕获异常',
  )
})
