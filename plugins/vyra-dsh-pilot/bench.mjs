#!/usr/bin/env node
/**
 * vyra-pilot 快速基准：量一遍关键动作的耗时与返回体积。
 *
 * 用途：改动后复跑，横向对比「单步延迟 / 快照体积 / 确认闸门是否生效」。
 * 基线（2026-12-18 真机实测，旧版）：host.status ≈190-270ms、
 * ui.snapshot 整页 ≈24KB/120 元素、ui.open(settings) ≈4.5s。
 *
 * 只做只读与安全拒绝三类调用：不真的卸载插件、不真的点任何界面按钮
 * （ui.act 只找一个不存在的元素名，期望 not_found）。
 *
 * 运行：node bench.mjs [--url=<origin>]
 */

import { post, resolveOrigin } from './cli.mjs'

/** 计时调用一个动作，返回耗时、字节数与状态。 */
async function measure(origin, action, args = {}) {
  const startedAt = Date.now()
  const value = await post(origin, { action, args }, { timeout: 120000 })
  const elapsedMs = Date.now() - startedAt
  return {
    action,
    status: typeof value?.status === 'string' ? value.status : '(无状态)',
    elapsedMs,
    bytes: JSON.stringify(value).length,
    elements: Array.isArray(value?.value?.elements) ? value.value.elements.length : undefined,
  }
}

/** 基准主流程：按序测纯 Host、跨 Client 只读、裁剪快照与安全边界。 */
async function main() {
  const urlArg = process.argv.find((arg) => arg.startsWith('--url='))
  const resolved = resolveOrigin(urlArg ? { url: urlArg.slice('--url='.length) } : {})
  const cases = [
    ['host.status', {}],
    ['host.status', {}],
    ['console.ui.state', {}],
    ['console.ui.snapshot', {}],
    ['console.ui.snapshot', { query: '__bench_不存在的关键词__' }],
    ['console.ui.snapshot', { query: '设置', compact: true }],
    ['console.sandbox.setMode', { mode: 'full' }],
    ['console.plugin.remove', { name: '__bench_nonexistent__' }],
    ['console.ui.act', { name: '__bench_不存在的元素__', action: 'click' }],
  ]
  console.log(`Host: ${resolved.origin} (${resolved.source})`)
  console.log('动作'.padEnd(38), '状态'.padEnd(14), '耗时'.padEnd(9), '字节数'.padEnd(9), '元素数')
  for (const [action, args] of cases) {
    try {
      const row = await measure(resolved.origin, action, args)
      console.log(
        row.action.padEnd(38),
        row.status.padEnd(14),
        `${row.elapsedMs}ms`.padEnd(9),
        String(row.bytes).padEnd(9),
        row.elements ?? '-',
      )
    } catch (error) {
      console.log(action.padEnd(38), 'ERROR'.padEnd(14), String(error?.message ?? error).slice(0, 80))
    }
  }
  console.log('\n期望（新版，allowPrivileged 默认开启）：sandbox.setMode 缺参=error（不再 forbidden）、plugin.remove=confirm-required（未确认不执行）、ui.act 不存在元素=error/not_found。')
}

if (import.meta.main) {
  await main()
}
