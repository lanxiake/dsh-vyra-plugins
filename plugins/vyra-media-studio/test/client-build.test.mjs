/**
 * client bundle 必须能构建，且 `dist/client.js` 与源码同步。
 *
 * ## 为什么需要这条用例
 *
 * 2026-12-09 实测踩到：`client/app.js` 里留着一句
 *
 *     import { setPanelHosted } from './panel/panel.js'
 *
 * 但 `client/panel/panel.js` 早就把那个导出删了（模块注释里记着为什么删：
 * 把两个宿主独立挂载的 slot 耦合在一起，一旦落在不同模块实例里助手就再也不出现，
 * 而且控制台什么都不说）。于是 esbuild 报
 *
 *     No matching export in "client/panel/panel.js" for import "setPanelHosted"
 *
 * **整个前端 bundle 构建失败** —— 而 320 条单测全绿。因为那些用例测的是
 * lib/ 下的纯函数与路由，从来没把 `client/index.js` 喂给打包器。
 *
 * 一个"单测全过、前端构建却挂了"的状态是最危险的：CI 绿着，装出来的插件是坏的。
 * 所以这里直接跑一次真实构建，把这条缝堵上。
 */
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { dirname, join } from 'node:path'

const ROOT = dirname(dirname(fileURLToPath(import.meta.url)))

test('★ client bundle 能构建（import 与 export 必须对得上）', { timeout: 120_000 }, () => {
  // `--check` 会真的跑一遍 esbuild 再与已落盘的 dist 比对；
  // 构建失败会以非零码退出，这里让它抛出来。
  const out = execFileSync(process.execPath, [join(ROOT, 'scripts', 'build-client.mjs'), '--check'], {
    cwd: ROOT,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  })
  assert.match(out, /built dist\/client\.js|up to date/u, `构建输出异常：${out.slice(0, 400)}`)
})

test('★ dist/client.js 存在且非空（装了插件却没前端 = 面板空白）', () => {
  const dist = join(ROOT, 'dist', 'client.js')
  assert.equal(existsSync(dist), true, '★ dist/client.js 必须存在')
  assert.ok(statSync(dist).size > 10_000, `dist/client.js 太小（${statSync(dist).size} 字节），像是没打进去`)
})

test('dist/client.js 不残留调试日志', () => {
  // 打包产物里带 console.log 会直接刷进用户控制台。
  const src = readFileSync(join(ROOT, 'dist', 'client.js'), 'utf8')
  const hits = [...src.matchAll(/console\.log\(/gu)].length
  assert.equal(hits, 0, `dist/client.js 里有 ${hits} 处 console.log`)
})
