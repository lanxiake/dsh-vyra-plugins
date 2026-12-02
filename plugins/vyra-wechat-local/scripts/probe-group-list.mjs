// 查群列表的返回形状（做「群聊分析」左栏要用：群名 + 成员数 + 头像）。
//
// 跑法：node scripts/probe-group-list.mjs [baseUrl]
const BASE = process.argv[2] || process.env.DSH_URL || 'http://127.0.0.1:54294'

async function rpc(op, args = {}) {
  const res = await fetch(`${BASE}/api/wechat-live/rpc`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ op, args }),
  })
  return res.json()
}

const accounts = await rpc('accounts')
const account = accounts?.data?.active
console.log('账号:', account)

const answer = await rpc('contacts.list', { account, kind: 'group' })
if (answer?.ok === false) {
  console.log('失败:', answer.error_code, answer.detail)
  process.exit(1)
}

const data = answer?.data
console.log('data 类型:', Array.isArray(data) ? '数组' : typeof data)
if (Array.isArray(data)) {
  console.log('数组长度:', data.length)
  console.log('第一条:', JSON.stringify(data[0]).slice(0, 300))
} else if (data && typeof data === 'object') {
  console.log('顶层字段:', Object.keys(data).join(', '))
  for (const [key, value] of Object.entries(data)) {
    if (Array.isArray(value)) {
      console.log(`  ${key}: 数组 ${value.length} 条`)
      if (value[0]) console.log(`    字段: ${Object.keys(value[0]).join(', ')}`)
      if (value[0]) console.log(`    样本: ${JSON.stringify(value[0]).slice(0, 260)}`)
    } else {
      console.log(`  ${key}: ${String(value).slice(0, 80)}`)
    }
  }
}