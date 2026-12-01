// T-5 — does `agent/status` fire on a root Agent, and with which sequence?
//
// Measured on a real Host boot: subscribe on the boot Context, create a root
// Agent (no parent), run one turn, and record every status transition.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

await test('t5 agent status', async () => {
  return runProbe('t5', async ({ host }) => {
    const adapter = boot.registerFakeAdapter(host);
    const statuses = [];
    host.ctx.on('agent/status', (payload) => statuses.push(payload?.status));

    const handle = await boot.createAgent(host, { agentOptions: { provider: adapter.provider, model: adapter.model } });
    const duringTurnStart = statuses.length;
    handle.agent.followup(boot.userMessage(host, 'ping', { kind: 'probe' }));
    await handle.agent.whenIdle();

    const value = {
      statuses,
      fired: statuses.length > 0,
      values: [...new Set(statuses)].sort(),
      // create() itself must not announce a transition; the turn must.
      beforeFirstMessage: duringTurnStart,
      turnEndSeen: handle.agent.session.snapshotEvents().some((event) => event.type === 'turn/end'),
    };
    await handle.dispose();
    return value;
  });
});
