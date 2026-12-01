// Print the DSH Host this probe run uses: install path, archive layout and
// the version of every Host package the probes load.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');

const LOADED = [
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-system-prompt',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-agent-loop',
  '@deepseek-ai/dsh-client-connection',
];

await test('t0 host identity', async () => {
  const { locateHost } = await import('./_tooling/locate-host.mjs');
  const { readAsarDirectory } = await import('./_tooling/host-boot.mjs');
  const located = locateHost();
  const info = located.asar ? readAsarDirectory(located.asar) : null;
  const boot = await import('./_tooling/host-boot.mjs');
  const packages = located.asar ? await boot.preparePackages(located.asar) : null;
  const versions = {};
  if (packages) {
    const { createRequire } = await import('node:module');
    const { join } = await import('node:path');
    const req = createRequire(join(packages, 'noop.cjs'));
    for (const name of LOADED) versions[name] = req(`${name}/package.json`).version;
  }
  process.stdout.write(`${JSON.stringify({
    t0: {
      asar: located.asar,
      archiveLayout: info ? { jsonSize: info.jsonSize, baseShift: info.baseShift } : null,
      packages,
      versions,
    },
  })}\n`);
});
