// Probe scaffold for the DSH Host capability probes (T-1 .. T-6).
//
// Every probe file is a plain `node --test` module whose first statement is
//   if (!process.env.DSH_PROBE) process.exit(0)
// so CI and a normal `node --test test/*.mjs` never read or start a Host.
//
// With DSH_PROBE=1 a probe calls `runProbe(id, fn)`:
//   fn({ host, label })  host = live Host booted from the installed packages
//                        (bootHost in _tooling/host-boot.mjs)
//   the returned object is printed as one `{ "<id>": {...} }` JSON line.
//   Returning `{ unavailable: reason }` (or throwing a `ProbeUnavailable`) is
//   the honest answer when the Host cannot provide the capability: nothing is
//   ever reported as a pass that was not measured.
import { ProbeUnavailable } from './_tooling/probe-errors.mjs';

export { ProbeUnavailable };

/** Print one `{ "<id>": value }` JSON line. */
export function printProbe(id, value) {
  process.stdout.write(`${JSON.stringify({ [id]: value })}\n`);
}

/**
 * @param {string} id
 * @param {(ctx: { host: object, modules: object, label: (name: string, value: unknown) => void }) => Promise<unknown>} fn
 */
export async function runProbe(id, fn) {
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
    const packages = await boot.preparePackages(located.asar);
    host = await boot.bootHost(packages);
  } catch (error) {
    printProbe(id, { unavailable: `Host boot failed: ${error.message}` });
    return null;
  }

  const label = (name, value) => printProbe(id, { [name]: value });
  try {
    const value = await fn({ host, modules: host.modules, label });
    if (value !== undefined) printProbe(id, value);
    return value;
  } catch (error) {
    if (error instanceof ProbeUnavailable) {
      printProbe(id, { unavailable: error.message });
      return null;
    }
    throw error;
  } finally {
    await host.dispose();
  }
}
