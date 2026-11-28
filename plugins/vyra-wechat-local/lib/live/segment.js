// 路径分量的中和与校验 —— 叶子模块，**不 import 任何本地文件**。
//
// `paths.js`（拼缓存目录）和 `cache.js`（读写缓存文件）都要这套规则。以前两者互相
// import 对方的助手（`paths.js -> cache.js -> paths.js`，ESM 循环），能跑但脆弱：
// 任何一方在模块顶层用到对方的绑定就会撞上 TDZ。规则只此一份，放在这里，两边都往下依赖。

/**
 * 把用户可控的片段（账号、wxid、文件名）中和成单个安全的路径分量：
 * 只留 `A-Za-z0-9_.@-`，其余一律换成 `_`。
 *
 * 注意：**不是单射**——`wxid_a` 与 `wxid/a` 都会变成同一段（真实 wxid 不含 `/`，故实践上安全）。
 */
export function sanitizeSegment(value) {
  return String(value ?? '').replace(/[^A-Za-z0-9_.@-]/g, '_')
}

/**
 * 中和成安全的路径分量，并且拒绝「等于根」的那几个值。
 * 空串、`.`、`..` 若放过，`join(root, …)` 会指回根本身——`clear('')` 就会删掉整棵树。
 *
 * @param {string} kind 出错信息里的名字（「账号」/「缓存名」）
 * @param {unknown} raw
 */
export function safeSegment(kind, raw) {
  const clean = sanitizeSegment(raw)
  if (clean === '' || clean === '.' || clean === '..') {
    throw new Error(`${kind}不合法：${JSON.stringify(String(raw ?? ''))}`)
  }
  return clean
}
