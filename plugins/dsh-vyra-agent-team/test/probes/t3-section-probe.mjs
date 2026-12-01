// T-3 — do sections registered from a session's `setup` reach the assembled
// system prompt the model actually receives?
//
// The brief's shape calls `presets.acquireScope()` + `prompt.assemble()`; that
// service is not in the minimal boot, so this probe reads the same fact from
// the request the agent loop handed to the LLM adapter — stronger evidence,
// since it is what the model sees.
//
// It measures whether both sections are present and in registration order. It
// does NOT test "a higher order overrides a lower one": the Host concatenates
// sections in order and has no override semantics, so that risk does not exist
// and a probe for it would be trivially green.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

const MARKERS = [
  { section: 'probe:identity', marker: 'PROBE-IDENTITY' },
  { section: 'probe:tool', marker: 'PROBE-TOOL-RULES' },
];

/** Section names in the order their first marker appears in the prompt. */
function orderOf(text, markers) {
  return markers
    .map((entry) => ({ ...entry, at: text.indexOf(entry.marker) }))
    .filter((entry) => entry.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.section);
}

await test('t3 section probe', async () => {
  return runProbe('t3', async ({ host }) => {
    const adapter = boot.registerFakeAdapter(host);
    let registered = false;
    const handle = await boot.createAgent(host, {
      agentOptions: { provider: adapter.provider, model: adapter.model },
      setup: (agentCtx) => {
        agentCtx.systemPrompt.section({ name: MARKERS[0].section, order: 10100, text: () => MARKERS[0].marker });
        agentCtx.systemPrompt.section({ name: MARKERS[1].section, order: 10110, text: () => MARKERS[1].marker });
        registered = true;
      },
    });
    handle.agent.followup(boot.userMessage(host, 'ping', { kind: 'probe' }));
    await handle.agent.whenIdle();
    await boot.settle();

    const system = adapter.requests[0]?.messages?.find((message) => message.role === 'system');
    const systemText = (system?.content ?? []).map((block) => block.text ?? '').join('\n');
    const presets = host.ctx.get('agentPresets');

    return {
      setupSectionRegistered: registered,
      hasProbeIdentity: systemText.includes(MARKERS[0].marker),
      hasProbeToolRules: systemText.includes(MARKERS[1].marker),
      sectionsInOrder: orderOf(systemText, MARKERS),
      // The brief's route; reported so a future Host that has it is visible.
      agentPresetsService: typeof presets === 'object' && presets !== null,
      acquireScope: typeof presets?.acquireScope === 'function',
      systemChars: systemText.length,
    };
  }, ['agents', 'sessions', 'llm', 'systemPrompt']);
});
