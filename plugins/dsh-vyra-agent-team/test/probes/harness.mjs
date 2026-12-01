// Probe scaffold for the DSH Host capability probes (T-1 .. T-6).
//
// Every probe file is a plain `node --test` module whose first statement is
//   if (!process.env.DSH_PROBE) process.exit(0)
// so CI and a normal `node --test test/*.mjs` never read or start a Host.
//
// With DSH_PROBE=1 a probe calls `runProbe(id, fn, requires)`:
//   fn({ host, modules, label })  host = live Host booted from the installed
//                                 packages (see _tooling/host-boot.mjs)
//   the returned object is printed as one `{ "<id>": {...} }` JSON line.
//
// Two guarantees every probe output carries, so a negative result can never be
// confused with a broken composition:
//   1. If a package could not be mounted, `boot.skipped` appears at the TOP
//      level of the value the probe returns. Nothing is silently missing.
//   2. A probe whose declared `requires` are not usable stops and prints
//      `{ "<id>": { unavailable: <reason>, boot } }` — it never measures a
//      capability inside a composition that cannot provide it. The same applies
//      when a Host throws a "nothing is mounted for this" error mid-probe, so a
//      missing service is reported rather than crashing the probe.
//
// NOTE ON THE INTERFACE (a deliberate deviation from the task brief, which
// sketched `runProbe(ctx, fn)` / `runProbe(profileName, fn)`): there is no
// profile to hand a probe. The Host is booted from the installed app.asar
// package set, so the first argument would always be the same synthetic ctx;
// the probe id is what callers actually need, so the signature is
// `runProbe(id, fn, requires)`. See the report §5.
import { ProbeUnavailable } from './_tooling/probe-errors.mjs';

export { ProbeUnavailable };

/** Print one `{ "<id>": value }` JSON line. */
export function printProbe(id, value) {
  process.stdout.write(`${JSON.stringify({ [id]: value })}\n`);
}

/**
 * Errors a Host throws when a composition is incomplete rather than when the
 * capability is absent — `agents` exists but nothing registered a factory for
 * it, `tools` has no executor, and so on. Such an error must become
 * `unavailable`, never a crash and never a value.
 */
const INCOMPLETE_COMPOSITION = /no agent factory|no provider\/model|ToolExecutorUnavailable|TOOL_EXECUTOR_UNAVAILABLE|no executor|not registered/i;

/**
 * @param {string} id probe id, e.g. 't1'
 * @param {(ctx: { host: object, modules: object, label: (name: string, value: unknown) => void }) => Promise<object|void>} fn
 * @param {string[]} [requires] services this probe cannot run without
 *   (`agents`, `sessions`, `llm`, `tools`, `systemPrompt`). Unusable ⇒ unavailable.
 */
export async function runProbe(id, fn, requires = []) {
  if (!process.env.DSH_PROBE) return null;
  const boot = await import('./_tooling/host-boot.mjs');
  const locate = await import('./_tooling/locate-host.mjs');

  const located = locate.locateHost();
  if (!located.asar) {
    printProbe(id, { unavailable: locate.describeMissing() });
    return null;
  }

  let host;
  try {
    // Process-wide singleton: the extracted package tree is built once.
    const packages = await boot.preparePackages(located.asar);
    host = await boot.bootHost(packages);
  } catch (error) {
    printProbe(id, { unavailable: `Host boot failed: ${error.message}` });
    return null;
  }

  /** Top-level evidence about THIS boot, attached to whatever the probe reports. */
  const bootReport = {
    skipped: host.skipped,
    loaded: host.loaded.map((entry) => entry.package),
  };
  const unavailable = (reason) => printProbe(id, { unavailable: reason, boot: bootReport });

  try {
    const missing = host.missingServices(requires);
    if (missing) {
      // The composition lacks what this probe measures (a package was not
      // mounted, or it mounted without its working factory/executor), so any
      // value it would produce is meaningless.
      unavailable('required service(s) not usable in this boot: '
        + JSON.stringify({ absent: missing.absent, incomplete: missing.incomplete }));
      return null;
    }

    const label = (name, value) => printProbe(id, { ...value, boot: bootReport });
    let value;
    try {
      value = await fn({ host, modules: host.modules, label });
    } catch (error) {
      if (error instanceof ProbeUnavailable) {
        unavailable(error.message);
        return null;
      }
      if (INCOMPLETE_COMPOSITION.test(String(error?.message ?? error))) {
        unavailable(`the Host could not provide this capability: ${error.message}`);
        return null;
      }
      throw error;
    }
    if (value !== undefined) printProbe(id, { ...value, boot: bootReport });
    return value;
  } finally {
    // Tears down every Agent it created, then the fibers, then the workdir.
    await host.dispose();
  }
}
