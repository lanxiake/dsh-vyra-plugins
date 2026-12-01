// Locate the installed DeepSeek Harness and prepare its packages for import.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * @returns {{ asar: string|null, candidates: string[] }}
 */
export function locateHost() {
  const candidates = [
    process.env.DSH_PROBE_APP_ROOT,
    process.env.DSH_APP_ROOT,
    // The packaged Desktop app: <app>/resources/app.asar next to the exe.
    process.execPath ? resolve(process.execPath, '..') : undefined,
    // Common install root when the probes run under a plain node.exe.
    process.env.LOCALAPPDATA ? resolve(process.env.LOCALAPPDATA, 'Programs', 'DeepSeek Harness') : undefined,
  ].filter(Boolean);
  for (const root of candidates) {
    const asar = resolve(root, 'resources', 'app.asar');
    if (existsSync(asar)) return { asar, candidates };
  }
  return { asar: null, candidates };
}

export function describeMissing() {
  return 'no DeepSeek Harness install found; set DSH_PROBE_APP_ROOT to the Electron install root '
    + '(the directory that contains resources/app.asar)';
}
