// 数据库备份页渲染冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `backup-page.mjs`（可以单独 `node test/live/backup-page.mjs` 跑，
// 通过时打印一行 `backup-page ok`）。这里只是让它进标准测试门禁。
//
// 为什么必须进门票门禁：`build:client` 只证明「打得出来」，`backup.test.js` 只证明 Host
// 那一半（打包、校验、载入），`backup-rpc.test.js` 只证明 op 的形状；**「那句话真的画在
// 页面上」「载入按钮在校验通过之前是灰的」「账号不符时屏幕上真的有那两个号」**只有渲染
// 一遍才看得见。
//
// 子进程跑而不是 `import './backup-page.mjs'`：那个脚本会重写 `globalThis.window /
// document / fetch`（假宿主），在同一个进程里 import 会污染其它测试文件（与
// `export-page.test.js` / `footprint-page.test.js` 同一条理由）。
import { test } from 'node:test'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./backup-page.mjs', import.meta.url))

// 冒烟读的是**构建产物** `client.js`：先跑一遍 `npm run build:client`，否则测的是旧包
// （两个实现者踩过同一条）。这里不替它重建——那会让「忘记重建」变成静默通过；
// 而是由脚本里「产物里要有那句话」那一条把它抓出来（产物过期时它会红）。
test('数据库备份页渲染冒烟（那句话真的在、载入先校验、账号不符说得出两个号、进度照抄）', () => {
  const result = spawnSync(process.execPath, [script], { encoding: 'utf8' })
  const output = `${result.stdout ?? ''}${result.stderr ?? ''}`
  if (result.status !== 0) {
    throw new Error(`backup-page.mjs 失败（exit ${result.status}）：\n${output}`)
  }
  if (!output.includes('backup-page ok')) {
    throw new Error(`backup-page.mjs 没有跑到最后一行：\n${output}`)
  }
})
