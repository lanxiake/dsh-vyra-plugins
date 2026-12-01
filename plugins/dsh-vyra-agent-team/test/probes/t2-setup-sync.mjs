// T-2 — does a section registered in `agents.create({ setup })` reach the
// FIRST request the model sees?
//
// "Synchronous setup" is deliberately NOT a criterion: the Host's `AgentSetup`
// contract may return a Promise, so a probe measuring synchrony would be
// asserting something the Host never promised. What matters is whether the
// section lands in the first request — measured for a synchronous setup and,
// as a control, for an `async` setup.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

/** Run one variant and report whether its marker reached the first request. */
async function variant(host, label, setupFactory, marker) {
  const adapter = boot.registerFakeAdapter(host, { provider: `probe-t2-${label}` });
  const order = [];
  const setup = setupFactory(order, marker);
  const handle = await boot.createAgent(host, {
    agentOptions: { provider: adapter.provider, model: adapter.model },
    setup,
  });
  order.push('after-create');

  handle.agent.followup(boot.userMessage(host, 'ping', { kind: 'probe' }));
  await handle.agent.whenIdle();
  await boot.settle();

  const system = adapter.requests[0]?.messages?.find((message) => message.role === 'system');
  const systemText = (system?.content ?? []).map((block) => block.text ?? '').join('\n');
  return {
    label,
    firstRequestHasSection: systemText.includes(marker),
    setupOrder: order,
    requests: adapter.requests.length,
    systemChars: systemText.length,
  };
}

await test('t2 setup sync', async () => {
  return runProbe('t2', async ({ host }) => {
    const sync = await variant(host, 'sync', (order, marker) => (agentCtx) => {
      order.push('setup-start');
      agentCtx.systemPrompt.section({ name: 'probe:identity', order: 10100, text: () => marker });
      order.push('setup-end');
    }, 'PROBE-IDENTITY');

    const asyncSetup = await variant(host, 'async', (order, marker) => async (agentCtx) => {
      order.push('setup-start');
      await new Promise((resolve) => setTimeout(resolve, 0));
      agentCtx.systemPrompt.section({ name: 'probe:identity', order: 10100, text: () => marker });
      order.push('setup-end');
    }, 'PROBE-ASYNC-IDENTITY');

    return {
      firstRequestHasSection: sync.firstRequestHasSection,
      setupRanBeforeCreate: sync.setupOrder.at(-1) === 'after-create' && sync.setupOrder.includes('setup-end'),
      // Control: the Host contract allows a Promise-returning setup.
      asyncSetupFirstRequestHasSection: asyncSetup.firstRequestHasSection,
      sync,
      asyncSetup: { ...asyncSetup, label: 'async' },
    };
  }, ['agents', 'sessions', 'llm', 'systemPrompt']);
});
