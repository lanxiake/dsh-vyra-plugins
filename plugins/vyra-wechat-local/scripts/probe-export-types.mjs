// 查 `export.preview` 有没有**分类型计数**（表情包/语音/图片/视频/文件）。
//
// 用户截图里导出页的表格有 8 个计数列，而我们只有「消息数」一列。
// 要补上就得知道侧车给不给分类计数。
//
// 跑法：node scripts/probe-export-types.mjs [baseUrl]
const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:61290'

async function rpc(op, args = {}, retries = 3) {
  for (let attempt = 0; attempt < retries; attempt += 1) {
    try {
      const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ op, args }),
      })
      const body = await res.json()
      if (body?.ok !== false) return body
      if (attempt === retries - 1) return body
    } catch {
      // 侧车刚重启时连接会被拒，重试
    }
    await new Promise((resolve) => setTimeout(resolve, 1500))
  }
  return null
}

const accounts = await rpc('accounts')
const account = accounts?.data?.active
console.log('账号:', account ?? '(拿不到)')
if (!account) process.exit(1)

// 先拿一个真实会话
const sessions = await rpc('sessions.list', { account })
const rows = Array.isArray(sessions?.data) ? sessions.data : []
const sample = rows.find((row) => !String(row.talker).includes('@chatroom'))
if (!sample) {
  console.log('没有可用会话')
  process.exit(1)
}
console.log('样本会话:', sample.name, sample.talker)

const preview = await rpc('export.preview', { account, talker: sample.talker, limit: 300 })
if (preview?.ok === false) {
  console.log('preview 失败:', preview.error_code, preview.detail)
  process.exit(1)
}

const data = preview?.data ?? {}
console.log('\nexport.preview 顶层字段:')
console.log(' ', Object.keys(data).join(', '))
console.log('\n完整内容（前 400 字）:')
console.log(' ', JSON.stringify(data).slice(0, 400))

// 找分类计数字段
const CANDIDATES = ['byType', 'types', 'counts', 'kinds', 'media', 'summary', 'breakdown']
console.log('\n分类计数字段检查:')
for (const key of CANDIDATES) {
  console.log(`  ${key.padEnd(12)} ${data[key] === undefined ? '没有' : `有 → ${JSON.stringify(data[key]).slice(0, 120)}`}`)
}