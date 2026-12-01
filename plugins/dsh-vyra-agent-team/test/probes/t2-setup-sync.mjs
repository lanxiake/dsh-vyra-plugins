// T-2 — is `agents.create({ setup })` synchronous, and does it land before the
// first request?
//
// Measured on a real Host boot: `setup` registers a system prompt section,
// then one message is sent and the first request the loop hands to the LLM
// adapter is inspected for that section's text.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

await test('t2 setup sync', async () => {
  return runProbe('t2', async ({ host }) => {
    const adapter = boot.registerFakeAdapter(host);
    const order = [];
    const handle = await boot.createAgent(host, {
      agentOptions: { provider: adapter.provider, model: adapter.model },
      setup: (agentCtx) => {
        order.push('setup-start');
        agentCtx.systemPrompt.section({ name: 'probe:identity', order: 10100, text: () => 'PROBE-IDENTITY' });
        order.push('setup-end');
      },
    });
    order.push('after-create');

    handle.agent.followup(boot.userMessage(host, 'ping', { kind: 'probe' }));
    await handle.agent.whenIdle();

    const firstRequest = adapter.requests[0];
    const system = firstRequest?.messages?.find((message) => message.role === 'system');
    const systemText = (system?.content ?? []).map((block) => block.text ?? '').join('\n');
    const value = {
      setupSync: order.join(',') === 'setup-start,setup-end,after-create',
      firstRequestHasSection: systemText.includes('PROBE-IDENTITY'),
      requests: adapter.requests.length,
      systemChars: systemText.length,
    };
    await handle.dispose();
    return value;
  });
});
