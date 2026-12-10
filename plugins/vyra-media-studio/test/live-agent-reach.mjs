/**
 * The adapter against the real Agent Reach CLI now on this machine.
 *
 * The earlier shape tests use captured fixtures; this one runs the actual
 * binary, because the whole bug was "the fixtures were the 1.5 format and the
 * installed CLI speaks 1.6". Only a live run can tell those apart.
 */

import { probe } from '../lib/bridge/agent-reach.js'

const answer = await probe()
console.log('installed :', answer.installed)
console.log('channels  :', answer.channels.join(', ') || '(none)')
console.log('hint      :', answer.hint ?? '(none)')

const ok = answer.installed === true && answer.channels.length > 0
console.log(ok ? '\nPASS — the adapter sees the installed CLI and its channels' : '\nFAIL — the adapter cannot read this CLI')
if (!ok) process.exitCode = 1
