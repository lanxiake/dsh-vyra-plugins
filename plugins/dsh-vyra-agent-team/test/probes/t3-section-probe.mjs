// T-3 — assembly probe: does a section added from a session's `setup` survive
// into the assembled system prompt (i.e. is it overridden by a higher-order
// section)?
//
// The brief's shape calls `presets.acquireScope()` + `prompt.assemble()`. In
// this Host the preset service is `agentPresets` (dsh-agent-preset-registry),
// which is NOT mounted by the minimal boot — so the probe drives the same
// question through the real assembly the agent loop performs and reports the
// live section list from the request the model actually receives.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

const SECTION_NAMES = ['probe:identity', 'probe:tool'];

/** Section names in the order their first marker appears in the prompt. */
function orderOf(text, markers) {
  return markers
    .map((marker) => ({ marker, at: text.indexOf(marker) }))
    .filter((entry) => entry.at >= 0)
    .sort((a, b) => a.at - b.at)
    .map((entry) => entry.marker);
}

await test('t3 section probe', async () => {
  return runProbe('t3', async ({ host }) => {
    const adapter = boot.registerFakeAdapter(host);
    let sawSection = false;
    const handle = await boot.createAgent(host, {
      agentOptions: { provider: adapter.provider, model: adapter.model },
      setup: (agentCtx) => {
        agentCtx.systemPrompt.section({ name: SECTION_NAMES[0], order: 10100, text: () => 'PROBE-IDENTITY' });
        agentCtx.systemPrompt.section({ name: SECTION_NAMES[1], order: 10110, text: () => 'PROBE-TOOL-RULES' });
        sawSection = true;
      },
    });
    handle.agent.followup(boot.userMessage(host, 'ping', { kind: 'probe' }));
    await handle.agent.whenIdle();

    // The assembled prompt is what the loop sent: system message text.
    const system = adapter.requests[0]?.messages?.find((message) => message.role === 'system');
    const systemText = (system?.content ?? []).map((block) => block.text ?? '').join('\n');
    const presets = host.ctx.get('agentPresets');

    const value = {
      setupSectionRegistered: sawSection,
      assembleCallable: typeof host.services.systemPrompt?.assemble === 'function',
      // The brief's shape: presets.acquireScope() then prompt.assemble({ scope }).
      agentPresetsService: typeof presets === 'object' && presets !== null,
      acquireScope: typeof presets?.acquireScope === 'function',
      sectionsInOrder: orderOf(systemText, ['PROBE-IDENTITY', 'PROBE-TOOL-RULES']),
      hasProbeIdentity: systemText.includes('PROBE-IDENTITY'),
      systemChars: systemText.length,
    };
    await handle.dispose();
    return value;
  });
});
