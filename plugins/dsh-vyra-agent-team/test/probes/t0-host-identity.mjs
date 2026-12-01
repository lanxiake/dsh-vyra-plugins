// Print the DSH Host this probe run uses: install path, archive layout, the
// version of every Host package the probes load, and — critically — which
// packages were mounted and which were SKIPPED.
//
// Run this first whenever a probe reports "the Host does not do X". A package
// in `skipped` means the capability was never loaded, not that it is absent.
import { test } from 'node:test';

if (!process.env.DSH_PROBE) process.exit(0);

const { runProbe } = await import('./harness.mjs');
const boot = await import('./_tooling/host-boot.mjs');
const { locateHost } = await import('./_tooling/locate-host.mjs');

const LOADED = [
  '@deepseek-ai/cordis',
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-agent-preset-registry',
  '@deepseek-ai/dsh-system-prompt',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-agent-loop',
  '@deepseek-ai/dsh-client-connection',
];

await test('t0 host identity', async () => {
  const located = locateHost();
  const archive = located.asar ? boot.readAsarDirectory(located.asar) : null;
  const packages = located.asar ? await boot.preparePackages(located.asar) : null;

  const versions = {};
  if (packages) {
    const { createRequire } = await import('node:module');
    const { join } = await import('node:path');
    const req = createRequire(join(packages, 'noop.cjs'));
    for (const name of LOADED) {
      try {
        versions[name] = req(`${name}/package.json`).version;
      } catch {
        versions[name] = null;
      }
    }
  }

  // Boot once more so the mounted/skipped split is reported, not assumed.
  let loaded = null;
  let skipped = null;
  let missingServices = null;
  if (packages) {
    const host = await boot.bootHost(packages);
    try {
      loaded = host.loaded;
      skipped = host.skipped;
      missingServices = host.missingServices();
    } finally {
      await host.dispose();
    }
  }

  process.stdout.write(`${JSON.stringify({
    t0: {
      asar: located.asar,
      archiveLayout: archive ? { jsonSize: archive.jsonSize, baseShift: archive.baseShift } : null,
      packages,
      versions,
      loaded,
      // Always visible: a package here was NOT mounted, and any probe that
      // depends on it measured its absence rather than a Host limitation.
      skipped,
      missingServices,
    },
  })}\n`);
});
