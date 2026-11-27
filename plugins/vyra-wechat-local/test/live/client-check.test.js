// 客户端注册冒烟测试的 `node:test` 包装。
//
// 真正的断言在 `client-check.mjs`（可以单独 `node test/live/client-check.mjs` 跑，打印一行结果）。
// 这里只是让它进入标准测试门禁：`npm test` 会跑到这一条，产物坏了就直接失败。
// 沿用仓库既有做法（`test/watch.test.js` 包 `lib/watch-loop.mjs` 的同一形态）。
import './client-check.mjs'
