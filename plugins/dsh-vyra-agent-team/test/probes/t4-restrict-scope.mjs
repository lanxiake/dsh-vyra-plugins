// T-4 — what does `tools.restrict({ deny })` do with
//   (a) a tool registered in the SAME agent scope (a scope-local name),
//   (b) a name that was never registered, and
//   (c) a global tool that exists but is hidden from this scope?
//
// Measured on a real Host boot by driving the live `tools` service from the
// agent's own scoped context, exactly as a plugin would in `setup`.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');

const toolDefinition = (name) => ({
  name,
  description: 'probe tool',
  parameters: { type: 'object', properties: {}, additionalProperties: false },
  output: {
    schema: { type: 'object', properties: { ok: { type: 'boolean' } }, required: ['ok'], additionalProperties: false },
    render: () => [{ type: 'text', text: 'ok' }],
  },
  execute: async () => ({ ok: true }),
});

const attempt = (fn) => {
  try {
    const value = fn();
    return { threw: false, returned: typeof value };
  } catch (error) {
    return { threw: true, message: String(error?.message ?? error).slice(0, 240) };
  }
};

const visibleNames = (agentCtx) => {
  const view = agentCtx.tools.view?.(agentCtx);
  if (view?.tools instanceof Map) return [...view.tools.keys()].sort();
  const schemas = agentCtx.tools.schemas?.() ?? [];
  return schemas.map((tool) => tool?.name).filter(Boolean).sort();
};

await test('t4 restrict scope', async () => {
  return runProbe('t4', async ({ host }) => {
    const adapter = boot.registerFakeAdapter(host);
    // One real global tool so "exists globally" can be distinguished from
    // "exists nowhere".
    host.services.tools.register(toolDefinition('probe_global'));
    const observed = {};
    const handle = await boot.createAgent(host, {
      agentOptions: { provider: adapter.provider, model: adapter.model },
      setup: (agentCtx) => {
        agentCtx.tools.register(toolDefinition('probe_local'));
        observed.before = visibleNames(agentCtx);
        // (a) deny a name registered in this very scope
        observed.denyScoped = attempt(() => agentCtx.tools.restrict({ deny: ['probe_local'] }));
        // (b) deny a name that was never registered anywhere
        observed.denyUnknown = attempt(() => agentCtx.tools.restrict({ deny: ['probe_never_registered'] }));
        // (c) deny a global tool that exists and is visible here
        observed.denyGlobal = attempt(() => agentCtx.tools.restrict({ deny: ['probe_global'] }));
        observed.after = visibleNames(agentCtx);
      },
    });
    await handle.dispose();
    return {
      visibleBefore: observed.before ?? null,
      visibleAfter: observed.after ?? null,
      denyScopedThrows: observed.denyScoped?.threw ?? null,
      denyUnknownThrows: observed.denyUnknown?.threw ?? null,
      denyGlobalThrows: observed.denyGlobal?.threw ?? null,
      messages: {
        denyScoped: observed.denyScoped?.message ?? null,
        denyUnknown: observed.denyUnknown?.message ?? null,
        denyGlobal: observed.denyGlobal?.message ?? null,
      },
    };
  });
});
