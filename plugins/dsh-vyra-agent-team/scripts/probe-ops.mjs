/**
 * 后端 op 全面测试（真实宿主，走 pilot 的 team.op 通道）。
 *
 * 覆盖三类：
 * 1. 只读 op —— 返回形状与数据自洽性；
 * 2. 写 op —— 真的改数据，随后读回验证；
 * 3. 异常输入 —— 空值、不存在的 id、缺必填字段，必须**明确拒绝**而不是静默成功。
 *
 * 用法：node scripts/probe-ops.mjs [baseUrl] [teamId]
 * 鉴权：直连 API 是 401，所以本脚本**不直连**；它打印命令清单供 pilot 执行。
 *      真正跑完的结果由调用方（agent）逐条记录。
 */

const BASE = process.argv[2] ?? 'http://127.0.0.1:49819'
const TEAM = process.argv[3] ?? 't_f1db549e'

console.log(`# 后端 op 测试清单（base=${BASE} team=${TEAM}）`)
console.log('')
console.log('## A. 只读')
console.log(`  team.op snapshot        { teamId: "${TEAM}" }`)
console.log('  team.op list-teams      {}')
console.log(`  team.op team-workspace  { teamId: "${TEAM}" }`)
console.log('  team.op log-tail        { lines: 20 }')
console.log('  team.op model-catalog   {}')
console.log('')
console.log('## B. 写（每步后读回）')
console.log(`  team.op create-task     { teamId: "${TEAM}", subject: "<probe>", assignee: "<a_idle>" }`)
console.log('  team.op cancel-task     { teamId, taskId: "<上一步返回的>" }')
console.log('  team.op save-agent      { teamId, agentId, name/role/persona 之一 }')
console.log('')
console.log('## C. 异常（必须拒绝）')
console.log('  team.op snapshot        {}                        → 应报 teamId 缺失')
console.log('  team.op snapshot        { teamId: "t_ffffffff" }  → 应 404')
console.log('  team.op cancel-task     { teamId, taskId: "k_ffffffff" } → 应 404')
console.log('  team.op send-user-message { teamId }              → 应报 text 缺失')
console.log('  team.op create-task     { teamId }                → 应报 subject 缺失')
