// `src/live/failure.js` 的码表 —— **每一个 JS 侧会抛出来的码都要有一句人话标题**（终审 C10）。
//
// ## 为什么要有这一条
//
// `describeFailure()` 认不出码就给兜底的「出错了 / 点『重试』；若反复失败，把下面的原文反馈给
// 开发者」。兜底不是错——它保证**任何**失败都有东西可画；但它同时把「我们能说得更具体」的失败
// 也说成了「这是个 bug，去反馈吧」。码表里已经有 `export_*` / `backup_*` / `session_failed` /
// `prompt_failed` / `spawn_failed` 这些条目，**却没有一条用例保证它们都在、也没人检查
// 「代码里新抛了一个码，表里忘了加」**。这个文件补的就是那件事。
//
// ## 它查什么
//
// 1. **逐个点名**：下面 `PRODUCED` 是 JS 侧确实会抛（或页面确实会收到）的码。每一个都要求
//    `describeFailure({ code })` 给出**非兜底**的标题；
// 2. **兜底长什么样**：兜底标题是「出错了」，所以「不是兜底」= 标题不是它、且 code 原样带回；
// 3. **不靠猜**：清单是**读源码**对出来的——`src/live/**` 与 `lib/live/**` 里所有
//    `code: '...'` / `.code = '...'` 都要出现在清单里，清单里多写了不存在的码也会红。
//    这样「谁新加了一个码」与「表里有没有它」是同一个测试说的。
//
// 侧车自己的码（`image_missing` / `target_not_found` …）走另外几条，也一并放进来当回归。
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describeFailure } from '../../lib/live/failure.js'

const ROOT = fileURLToPath(new URL('../..', import.meta.url))

/** 兜底那一句：认不出码时才会出现。 */
const FALLBACK_TITLE = '出错了'

/**
 * JS 侧会出现在页面上的码。**分组是为了出错时一眼看出是哪一块漏了**（导出 / 备份 / 会话…）。
 *
 * 加码的规矩：新抛一个码就必须在这里加一行，并在 `failure.js` 的 `BY_CODE` 里给它标题；
 * 两边缺一个，这个文件就红。
 */
const PRODUCED = {
  环境与传输: ['env_not_ready', 'not_running', 'exited', 'timeout', 'network_error', 'http_error', 'aborted', 'stopped'],
  // `internal_error` 在：它是**写死的**兜底码（`resources-grid.js` 真会抛它），但用户看到的
  // 不该是「出错了 / 去反馈开发者」，而是一句「这里出了个内部错，重试/反馈」的明确结论。
  // `start_failed` 是侧车 `start` 回的码，JS 侧只转发不抛。
  请求与工具: ['bad_args', 'tool_error', 'bad_response', 'internal_error', 'not_ready', 'not_available', 'spawn_failed', 'exited', 'stopped', 'aborted', 'bad_initialize'],
  会话与发送: ['session_failed', 'prompt_failed', 'send_not_confirmed', 'target_unconfirmed', 'user_busy', 'input_not_landed', 'clipboard_failed', 'target_not_found'],
  // AI Agent 页的对话（Task 4）：「会话挂不上」「停下失败」「跑了一半」三种各有各的下一步。
  AI对话: ['not_attached', 'resume_failed', 'cancel_failed'],
  媒体与语音: ['image_missing', 'video_missing', 'cache_write_failed', 'cache_delete_failed',
    // 朋友圈图片走转发（2026-12-01）：上游取不到、太大，各有各的说法。
    'upstream_failed', 'too_large',
    // 解密相关的两个是第二轮加的：朋友圈的字节是 ISAAC64 加密的，
    // 「解不开」与「取不到」是两件不同的事，用户该看到的下一步也不同。
    'decrypt_failed', 'decrypt_required',
    // 朋友圈图片**上游只给回微信那张「暂时无法查看」占位图**（链接过期，2026-12-02）。
    // 它是一张合法 PNG，所有「成功」判据都满足，所以必须单独一个码——
    // 页面才能说「这张图取不到原图」，而不是画一块灰。
    'placeholder_image',
    'voice_unavailable', 'asr_unavailable'],
  导出: ['export_write_failed', 'export_format', 'export_empty', 'export_failed'],
  备份: ['backup_corrupt', 'backup_account_mismatch', 'backup_version', 'backup_path_escape', 'backup_task_missing', 'backup_write_failed'],
  通讯录与归档: ['db_error'],
}

/** 清单里的全部码（去重；侧车码与客户端码可能有重名）。 */
const ALL = [...new Set(Object.values(PRODUCED).flat())]

for (const [group, codes] of Object.entries(PRODUCED)) {
  test(`每一个「${group}」的码都有自己的标题（不是兜底的「${FALLBACK_TITLE}」）`, () => {
    const fallbacks = []
    for (const code of codes) {
      const report = describeFailure({ code, message: `${code} 的原文` })
      if (report.title === FALLBACK_TITLE || !report.code) fallbacks.push(`${code} → ${report.title}`)
      // 原文必须留在 detail 里（用户可以复制 / 截图反馈）。
      assert.match(String(report.detail), new RegExp(code.replace('_', '_?')), `${code} 的原文丢了：${JSON.stringify(report)}`)
      // 每一句都要有「怎么办」，且不是空串。
      assert.ok(String(report.hint).trim().length > 0, `${code} 没有「怎么办」`)
    }
    assert.deepEqual(fallbacks, [], `这些码掉到兜底了（「${FALLBACK_TITLE}」）：${fallbacks.join('、')}`)
  })
}

test('`backup_write_failed` 有自己那句（不是「出错了 / 反馈给开发者」）', () => {
  // 终审 C10 点名的那一族里，只有它原来真的缺：`backup.js` 在建目录 / 写归档 / 目标被占 /
  // 收尾时归档不见了四处都抛它，而页面上只剩一句「出错了」。
  const report = describeFailure({ code: 'backup_write_failed', message: '备份写不下来（ENOSPC）' })
  assert.equal(report.title, '备份没写进磁盘')
  assert.match(report.hint, /磁盘|权限|重新做一份/u, '要说用户能做的事（磁盘 / 权限 / 重做）')
  assert.notEqual(report.title, FALLBACK_TITLE)
})

/** 内部信号：由调用方**自己接住**、从不交给页面的码（`backup_cancelled` 就是）。 */
const INTERNAL_SIGNALS = {
  backup_cancelled: '取消不是失败：`backup.js` 的 `runCreate` 看到它就当取消处理，不写 `error`，页面永远收不到',
}

test('码表与代码对得上：源码里抛的每一个码都在上面的清单里', () => {
  // 只扫 `src/live` 与 `lib/live`（页面与 Host）；侧车的码由 `vendor/` 那边自己的用例管。
  const files = []
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(m?js)$/.test(entry.name)) files.push(full)
    }
  }
  walk(join(ROOT, 'src', 'live'))
  walk(join(ROOT, 'lib', 'live'))

  const found = new Map()
  const pattern = /(?:code:\s*'([a-z][a-z0-9_]*)'|\.code\s*=\s*'([a-z][a-z0-9_]*)')/g
  for (const file of files) {
    const text = readFileSync(file, 'utf8')
    for (const match of text.matchAll(pattern)) {
      const code = match[1] ?? match[2]
      if (!found.has(code)) found.set(code, relative(ROOT, file))
    }
  }
  assert.ok(found.size > 10, `没扫到码（扫到 ${found.size} 个），这条检查就白做了`)

  const known = new Set(ALL)
  // `not_running` / `internal_error` 这类**内部**码也在源码里被抛，但它们同样会到页面，所以
  // 清单里也有；反过来，清单里写了、代码里却没抛的（侧车码）也算合法——下面只查「代码有、
  // 清单没有」这一个方向，外加提示「清单里那些不在源码里的」是侧车/包装层给的，不算错。
  const missing = [...found.keys()]
    .filter((code) => !known.has(code) && !Object.hasOwn(INTERNAL_SIGNALS, code))
    .sort()
  assert.deepEqual(missing, [],
    `这些码在代码里抛了，但上面清单里没有（新加的码要两边都登记）：${missing.map((c) => `${c}（${found.get(c)}）`).join('、')}`)
})

test('清单里的每一个码都真的在仓库里出现过（不是凭空写的）', () => {
  // 反向：挡住「清单里抄了一个拼错的码，测试却因为它有标题而绿」——那个拼错的码永远配不到
  // 真实的码，实际落到的还是兜底。
  //
  // 扫描范围**包括 `lib/sidecar.js` 与 `vendor/`**：侧车那一半的码（`user_busy` /
  // `need_foreground` / `target_unconfirmed` …）在 JS 侧只是转发、不抛，词表在 Python 那边。
  const text = [
    ...['src/live', 'lib/live'].flatMap((dir) => collect(join(ROOT, dir))),
    join(ROOT, 'lib', 'sidecar.js'),
    ...collect(join(ROOT, 'vendor', 'wechat')),
  ]
    .filter((file) => /\.(m?js|py)$/.test(file))
    .map((file) => readFileSync(file, 'utf8'))
    .join('\n')
  void INTERNAL_SIGNALS
  const orphans = []
  for (const code of ALL) {
    // 侧车的码在 Python 里常常以**整个字符串**出现（`"user_busy"` / `'user_busy'` / `_fail('user_busy'`），
    // 所以这里不锚引号，只要求「作为一个完整的词」出现过。
    if (!new RegExp(`(?<![A-Za-z0-9_])${code}(?![A-Za-z0-9_])`).test(text)) orphans.push(code)
  }
  assert.deepEqual(orphans, [], `这些码在仓库里一次都没出现（清单写错了？）：${orphans.join('、')}`)
})

/** 目录下所有 `.js` / `.mjs`。 */
function collect(dir) {
  const out = []
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name)
    if (entry.isDirectory()) out.push(...collect(full))
    else if (/\.(m?js)$/.test(entry.name)) out.push(full)
  }
  return out
}
