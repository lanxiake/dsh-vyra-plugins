// 重启后自检：确认 imagePreview / draftDetail 都在运行中的宿主里，且能真读到图。
// 用法：node scripts/check-after-restart.mjs [port]
import http from 'node:http'

const port = Number(process.argv[2]) || 49577

function call(p) {
  return new Promise((resolve, reject) => {
    const b = Buffer.from(JSON.stringify(p), 'utf8')
    const q = http.request({
      host: '127.0.0.1', port, path: '/api/xianyu-delivery/rpc', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': b.length },
    }, (r) => {
      let s = ''
      r.setEncoding('utf8')
      r.on('data', (c) => { s += c })
      r.on('end', () => resolve(JSON.parse(s)))
    })
    q.on('error', reject)
    q.write(b)
    q.end()
  })
}

;(async () => {
  let fail = 0
  const chk = (ok, label, detail = '') => {
    console.log(`${ok ? '  ✔' : '  ✖'} ${label}${detail ? ' — ' + detail : ''}`)
    if (!ok) fail += 1
  }

  // 1. 草稿还在不在
  const list = await call({ op: 'draftList' })
  const drafts = Array.isArray(list.data) ? list.data : []
  chk(drafts.length > 0, '有草稿可测', `${drafts.length} 条`)
  if (!drafts.length) { console.log('\n没有草稿，建一条再跑'); process.exit(1) }

  const id = drafts[0].id
  const d = await call({ op: 'draftDetail', id })
  chk(d.ok === true, 'draftDetail 可用')
  const images = (d.data && d.data.fields && d.data.fields.images) || []
  chk(images.length > 0, '草稿有图', `${images.length} 张`)

  // 2. 每张图能不能读成 dataURL
  // RPC 统一把结果包在 data 里：{ ok, data: { ok, dataUrl } }
  let ok = 0
  for (const p of images) {
    const r = await call({ op: 'imagePreview', path: p })
    const url = (r.data && r.data.dataUrl) || ''
    if (String(url).startsWith('data:image/')) ok += 1
    else console.log(`     读不到：${p} -> ${r.error || '无 dataUrl'}`)
  }
  chk(ok === images.length, 'imagePreview 全部成功', `${ok}/${images.length}`)

  console.log(`\n结果：${fail ? '✖ 还有 ' + fail + ' 项没过' : '✔ 全部通过'}`)
  process.exit(fail ? 1 : 0)
})().catch((e) => { console.log('调用失败：' + e.message); process.exit(1) })
