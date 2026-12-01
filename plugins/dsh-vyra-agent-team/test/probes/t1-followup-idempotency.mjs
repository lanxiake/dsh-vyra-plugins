// T-1 — does `agent.followup(msg, { idempotencyKey })` deduplicate?
//
// Measured on a real Host boot: send the same key twice, let the turn finish,
// then count `user/message` events whose `source.idempotencyKey` is that key.
// 1 = the key deduplicates; 2 = it does not (spec §5.3 takes the degraded
// "reconcile by scanning events for the key" branch).
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

await test('t1 followup idempotency', async () => {
  const result = await runProbe('t1', async ({ host }) => {
    const adapter = boot.registerFakeAdapter(host);
    const handle = await boot.createAgent(host, { agentOptions: { provider: adapter.provider, model: adapter.model } });
    const key = 'probe-t1-key';
    const message = () => boot.userMessage(host, 'ping', { kind: 'probe', idempotencyKey: key });
    handle.agent.followup(message(), { idempotencyKey: key });
    handle.agent.followup(message(), { idempotencyKey: key });
    await handle.agent.whenIdle();
    await host.services.sessions.flush?.(handle.agent.session);
    const users = handle.agent.session.snapshotEvents()
      .filter((event) => event.type === 'user/message')
      .filter((event) => event.data?.source?.idempotencyKey === key);
    const value = {
      delivered: users.length,
      deduplicated: users.length === 1,
      adapterCalls: adapter.requests.length,
    };
    await handle.dispose();
    return value;
  });
  return result;
});
