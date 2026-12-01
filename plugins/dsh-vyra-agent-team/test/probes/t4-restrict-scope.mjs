// T-4 — what does `tools.restrict({ deny })` accept?
//
// Three cases, each on its OWN agent scope and each against the SAME global
// baseline (exactly one global tool, `probe_global`), so the only variable is
// the name being denied:
//   (a) scoped  — a name registered inside that agent's scope (scope-local),
//   (b) unknown — a name that was never registered anywhere,
//   (c) global  — a global tool that does resolve (positive control).
// (a) and (b) land in the same validation path: a deny list containing ANY name
// that does not resolve to a global tool throws for the WHOLE call. This is not
// evidence of a special "scope-local" rule.
//
// `restrictableNames` from `tools.view(scope)` is printed as the criterion the
// Host itself uses.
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
  return (agentCtx.tools.schemas?.() ?? []).map((tool) => tool?.name).filter(Boolean).sort();
};

const restrictableNames = (agentCtx) => {
  const names = agentCtx.tools.view?.(agentCtx)?.restrictableNames;
  return names ? [...names].sort() : null;
};

/** One agent scope, one deny call, one recorded outcome. */
async function caseRun(host, { label, denyName, alsoRegister }) {
  const adapter = boot.registerFakeAdapter(host, { provider: `probe-t4-${label}` });
  const observed = {};
  await boot.createAgent(host, {
    agentOptions: { provider: adapter.provider, model: adapter.model },
    setup: (agentCtx) => {
      if (alsoRegister) agentCtx.tools.register(toolDefinition(alsoRegister));
      observed.scopeLocal = alsoRegister ? [alsoRegister] : [];
      observed.restrictableNames = restrictableNames(agentCtx);
      observed.visibleBefore = visibleNames(agentCtx);
      observed.result = attempt(() => agentCtx.tools.restrict({ deny: [denyName] }));
      observed.visibleAfter = visibleNames(agentCtx);
    },
  });
  return {
    label,
    denyName,
    scopeLocalTool: alsoRegister ?? null,
    restrictableNames: observed.restrictableNames,
    visibleBefore: observed.visibleBefore,
    visibleAfter: observed.visibleAfter,
    threw: observed.result?.threw ?? null,
    message: observed.result?.message ?? null,
  };
}

await test('t4 restrict scope', async () => {
  return runProbe('t4', async ({ host }) => {
    // Identical global baseline for all three cases: exactly one global tool
    // (`probe_global`), so the only variable between them is the denied name.
    host.services.tools.register(toolDefinition('probe_global'));

    const scoped = await caseRun(host, { label: 'scoped', denyName: 'probe_local', alsoRegister: 'probe_local' });
    const unknown = await caseRun(host, { label: 'unknown', denyName: 'probe_never_registered' });
    const global = await caseRun(host, { label: 'global', denyName: 'probe_global' });

    return {
      anyUnresolvableNameFailsWholeBatch: scoped.threw === true && unknown.threw === true,
      resolvableGlobalNameSucceeds: global.threw === false,
      cases: { scoped, unknown, global },
    };
  }, ['agents', 'sessions', 'llm', 'tools']);
});
