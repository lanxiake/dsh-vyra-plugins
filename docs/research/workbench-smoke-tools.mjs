/**
 * Ask the running DSH host what the workbench tools answer — the half no unit test can reach.
 *
 * The service's own tests call `createTools()` directly, so they prove the logic and nothing about
 * registration: whether `ctx.tools.register` accepted the definitions, whether the schema gate
 * passed them, and whether the tools are reachable from a session at all. This script runs inside
 * a DSH session (load it with `dsh exec`, or paste its body) and calls the five tools by name.
 *
 * Usage:
 *   dsh exec docs/research/workbench-smoke-tools.mjs
 *
 * Or, inside a session with the workbench service installed, ask the agent to run each call.
 *
 * It is read-only on purpose: `workbench_apply` is called **without** `confirm`, which is the
 * documented path that returns a plan and writes nothing.
 */

const calls = [
  ['workbench_list', {}],
  ['workbench_get', { id: 'no-such-workbench' }, 'expected to be refused'],
  ['workbench_preview', { template: 'starter' }],
  ['workbench_apply', { id: 'no-such-workbench', changes: [], confirm: false }, 'expected: applied=false'],
  ['workbench_undo', { id: 'no-such-workbench' }, 'expected to be refused'],
]

for (const [name, args, note] of calls) {
  let answer
  try {
    answer = typeof tools?.[name] === 'function'
      ? await tools[name](args)
      : { error: `no such tool: ${name}` }
  } catch (error) {
    answer = { error: String(error?.message ?? error) }
  }
  const text = JSON.stringify(answer)
  console.log(`${name}${note === undefined ? '' : ` (${note})`}: ${text.length > 400 ? `${text.slice(0, 400)}…` : text}`)
}