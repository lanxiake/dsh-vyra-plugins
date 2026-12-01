// Boot the real DSH Host inside the current Node process from the package
// sources the installed DeepSeek Harness ships.
//
// Why this shape:
//   * The Host packages live ONLY inside `resources/app.asar` on this machine
//     (no importable `@deepseek-ai/*` tree exists in the profile, the runtime
//     dir or the pnpm store). They are read out read-only into a
//     node_modules-shaped tree so Node resolves them exactly as the app does,
//     with a single cordis instance.
//   * asar parsing lives in `_tooling/asar-reader.mjs` — one implementation,
//     shared with nothing else.
//   * Probes never touch a live Host or a real account: the model is a local
//     `LlmAdapter` answering a fixed string and the workdir is a temp dir.
//
// Cleanup: the extracted runtime tree is a process-wide singleton and both it
// and every workdir are removed by `host.dispose()` and by an `exit` hook.
// Set DSH_PROBE_KEEP_TMP=1 to keep them for inspection.
import {
  cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

import { asarEntry, readAsarDirectory, readAsarEntry } from './asar-reader.mjs';

export { readAsarDirectory };

const KEEP_TMP = process.env.DSH_PROBE_KEEP_TMP === '1';
const created = new Set();
let exitHookInstalled = false;

function track(path) {
  created.add(path);
  if (!exitHookInstalled) {
    exitHookInstalled = true;
    process.on('exit', () => {
      if (KEEP_TMP) return;
      for (const entry of created) removeTree(entry);
      created.clear();
    });
  }
  return path;
}

/**
 * Remove a temp tree. Node cannot always delete a recursive tree from an `exit`
 * hook (libuv is already tearing down), so retry with timeouts; whatever is
 * left is empty directories, which the next run sweeps away.
 */
function removeTree(path) {
  for (let attempt = 0; attempt < 3; attempt += 1) {
    try {
      rmSync(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 20 });
      return true;
    } catch {
      // retry
    }
  }
  return false;
}

/** Remove leftover empty temp trees from earlier runs (never touches files). */
export function sweepStaleTemp(prefix = 'dsh-probe-') {
  if (KEEP_TMP) return 0;
  let removed = 0;
  try {
    for (const name of readdirSync(tmpdir())) {
      if (!name.startsWith(prefix)) continue;
      const path = join(tmpdir(), name);
      // Only sweep trees this module owns and that carry no files.
      if (created.has(path)) continue;
      try {
        if (!statSync(path).isDirectory()) continue;
        if (!isEmptyTree(path)) continue;
        removeTree(path);
        removed += 1;
      } catch {
        // a directory we cannot inspect is not ours to delete
      }
    }
  } catch {
    // sweeping is best effort
  }
  return removed;
}

/** True when `dir` holds no files anywhere below it. */
function isEmptyTree(dir) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) {
      if (!isEmptyTree(path)) return false;
    } else if (entry.isFile() || entry.isSymbolicLink()) {
      return false;
    }
  }
  return true;
}

/** Remove one tracked temp directory now (no-op under DSH_PROBE_KEEP_TMP=1). */
export function releasePath(path) {
  created.delete(path);
  if (KEEP_TMP) return;
  removeTree(path);
}

// ---------------------------------------------------------------------------
// materialize
// ---------------------------------------------------------------------------
/**
 * Extract every body under `dsh/node_modules` from the asar into `outDir`
 * (a node_modules-shaped directory), verifying each against its integrity hash.
 */
export function materializeHost(asarPath, outDir) {
  const { tree, base, baseShift } = readAsarDirectory(asarPath);
  if (baseShift < 0) {
    throw new Error('asar: entry bodies do not match their integrity hashes; refusing to use them');
  }
  const top = asarEntry(tree, 'dsh/node_modules');
  if (!top?.files) throw new Error('asar: dsh/node_modules not found');
  let written = 0;
  const copy = (node, rel, dir) => {
    for (const [name, child] of Object.entries(node.files)) {
      if (child.files) { copy(child, `${rel}/${name}`, join(dir, name)); continue; }
      if (child.unpacked) continue;
      const bytes = readAsarEntry(asarPath, tree, base, `${rel}/${name}`);
      mkdirSync(dirname(join(dir, name)), { recursive: true });
      writeFileSync(join(dir, name), bytes);
      written += 1;
    }
  };
  for (const [name, node] of Object.entries(top.files)) {
    if (!node.files) continue;
    if (!name.startsWith('@')) { copy(node, `dsh/node_modules/${name}`, join(outDir, name)); continue; }
    for (const [pkg, pkgNode] of Object.entries(node.files)) {
      if (!pkgNode.files) continue;
      copy(pkgNode, `dsh/node_modules/${name}/${pkg}`, join(outDir, name, pkg));
    }
  }
  return { written, baseShift };
}

let packagesPromise = null;

/**
 * Materialize the Host packages ONCE per process and return the directory that
 * contains `@deepseek-ai/`. Repeat calls reuse the same tree — probing six
 * probes must not extract six copies.
 */
export function preparePackages(asarPath) {
  if (packagesPromise) return packagesPromise;
  packagesPromise = (async () => {
    sweepStaleTemp();
    // The tree must itself be named node_modules for Node's resolver. The
    // tracked path is the mkdtemp root so removing it removes everything.
    const root = track(mkdtempSync(join(tmpdir(), 'dsh-probe-runtime-')));
    const out = join(root, 'node_modules');
    mkdirSync(out, { recursive: true });
    const unpacked = join(dirname(dirname(asarPath)), 'app.asar.unpacked');
    materializeHost(asarPath, out);
    // Native-only files live outside the archive; overlay them when present.
    if (existsSync(unpacked)) cpSync(unpacked, out, { recursive: true, force: true });
    return out;
  })();
  return packagesPromise;
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
const BOOT_ORDER = [
  'dsh-session',
  'dsh-session-projection',
  'dsh-system-prompt',
  'dsh-llm',
  'dsh-tools',
  'dsh-tool-executor-native',
  'dsh-agent',
  'dsh-agent-loop',
  // Loaded for its `apply` export only: T-6 boots `dsh-client-connection` on
  // its own Context so the auth fence can be exercised alone.
  'dsh-client-connection',
];

const short = (name) => name.replace(/^@deepseek-ai\//, '');

/**
 * Resolve the plugin a module exports, or explain why there is none.
 *
 * A module that is not a plugin still produces a RESULT, not a silent skip: the
 * caller records `{ package, reason }` in its `skipped` list, which reaches both
 * `t0-host-identity.mjs` and (via `runProbe`) every business probe's own output.
 * A future Host that changes an export shape therefore shows up as "a package
 * the probes did not load", never as a probe quietly reporting "the Host does
 * not support this".
 *
 * @returns {{ plugin: object|Function, name: string, reason: null } | { plugin: null, name: null, reason: string }}
 */
function pluginOf(mod) {
  if (typeof mod.default === 'function' && typeof mod.default.apply === 'function') {
    return { plugin: mod.default, name: mod.default.name ?? '(default)', reason: null };
  }
  if (typeof mod.apply === 'function') {
    return { plugin: mod, name: mod.name ?? '(apply)', reason: null };
  }
  // Some packages export their plugin as a *class* (cordis treats a constructor
  // as a plugin); accept that shape rather than silently dropping the package.
  if (typeof mod.default === 'function') {
    return { plugin: mod.default, name: mod.default.name ?? '(default)', reason: null };
  }
  const shapes = {
    hasDefault: 'default' in mod,
    defaultType: typeof mod.default,
    defaultApply: typeof mod.default?.apply,
    hasApplyExport: typeof mod.apply === 'function',
    defaultIsClass: typeof mod.default === 'function',
    exportedKeys: Object.keys(mod).slice(0, 12),
  };
  return { plugin: null, name: null, reason: `no plugin export: ${JSON.stringify(shapes)}` };
}

/**
 * Boot the Host services the probes need.
 * @param {string} packagesDir directory that contains `@deepseek-ai/`
 * @returns {Promise<{
 *   ctx: object, modules: object, workdir: string,
 *   loaded: { package: string, plugin: string }[],
 *   skipped: { package: string, reason: string }[],
 *   services: Record<string, unknown>, handles: object[],
 *   missingServices: () => ({ absent: string[], skipped: object[] } | null),
 *   dispose: () => Promise<void>,
 * }>}
 *   `loaded` lists every package that WAS mounted (and as which plugin);
 *   `skipped` lists every package that was loaded but NOT mounted, with the
 *   reason — always inspect it before trusting a probe's negative result.
 */
export async function bootHost(packagesDir) {
  const req = createRequire(join(packagesDir, 'noop.cjs'));
  const load = (name) => import(pathToFileURL(req.resolve(`@deepseek-ai/${name}`)).href);
  const modules = { cordis: await load('cordis') };
  const { Context } = modules.cordis;
  const ctx = new Context();
  const fibers = [];
  const handles = [];
  const loaded = [];
  const skipped = [];

  for (const name of BOOT_ORDER) {
    const mod = await load(name);
    modules[short(name)] = mod;
    const resolved = pluginOf(mod);
    if (!resolved.plugin) {
      skipped.push({ package: `@deepseek-ai/${name}`, reason: resolved.reason });
      continue;
    }
    loaded.push({ package: `@deepseek-ai/${name}`, plugin: resolved.name });
    const fiber = ctx.plugin(resolved.plugin, {});
    fibers.push(fiber);
    await fiber.await();
  }

  const workdir = track(mkdtempSync(join(tmpdir(), 'dsh-probe-work-')));

  return {
    ctx,
    modules,
    workdir,
    /** Which packages were mounted (and as what) / which were not. */
    loaded,
    skipped,
    services: {
      sessions: ctx.get('sessions'),
      systemPrompt: ctx.get('systemPrompt'),
      tools: ctx.get('tools'),
      agents: ctx.get('agents'),
      llm: ctx.get('llm'),
    },
    /**
     * Services a probe needs; missing names mean a package was not mounted.
     * `agents` and `tools` can be registered by their own package while still
     * lacking a working factory / executor (for example `agents` without
     * `dsh-agent-loop` throws "no agent factory registered"), so the service
     * names alone are not enough — this also checks what a probe actually uses.
     */
    missingServices(names = ['sessions', 'systemPrompt', 'tools', 'agents', 'llm']) {
      const absent = names.filter((name) => ctx.get(name) === undefined);
      const incomplete = [];
      const has = (name) => typeof ctx.get(name)?.create === 'function';
      if (names.includes('agents') && !has('agents')) incomplete.push('agents (no create())');
      if (names.includes('tools') && typeof ctx.get('tools')?.restrict !== 'function') {
        incomplete.push('tools (no restrict())');
      }
      if (names.includes('systemPrompt') && typeof ctx.get('systemPrompt')?.assemble !== 'function') {
        incomplete.push('systemPrompt (no assemble())');
      }
      if (!absent.length && !incomplete.length) return null;
      return { absent, incomplete, skipped };
    },
    /** Agents created through `createAgent`, torn down before the fibers. */
    handles,
    async dispose() {
      for (const handle of handles.splice(0)) {
        try {
          await handle.dispose?.();
        } catch {
          // a probe that already failed must still release everything else
        }
      }
      for (const fiber of fibers.reverse()) await fiber.dispose();
      releasePath(workdir);
    },
  };
}

/**
 * Register a deterministic LLM adapter that records every request and answers
 * with `text`. No network, no credentials.
 */
export function registerFakeAdapter(host, { provider = 'probe', text = 'pong' } = {}) {
  const { LlmAdapter } = host.modules['dsh-llm'];
  const requests = [];
  class ProbeAdapter extends LlmAdapter {
    async prepareCall(providerId, model) {
      return { model: { provider: providerId, id: model, name: model }, stream: (options) => this.stream(options) };
    }
    async *stream(options) {
      requests.push(options);
      yield { type: 'chunk', chunk: { type: 'text', text } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
  }
  host.services.llm.registerAdapter([provider], new ProbeAdapter());
  return { provider, model: `${provider}-model`, requests };
}

/** Create an Agent in the Host; `host.dispose()` tears it down. */
export async function createAgent(host, { workdir, agentOptions, setup }) {
  const handle = await host.services.agents.create({
    meta: { cwd: workdir ?? host.workdir },
    agentOptions,
    ...(setup ? { setup } : {}),
  });
  host.handles.push(handle);
  return handle;
}

/**
 * A user message with a caller-chosen `source`, built by the Host's own
 * `createUserMessage` so the shape is never guessed here. Note that this
 * factory mints the `id` itself (a fresh uuid unless the caller supplies one).
 */
export function userMessage(host, text, source, id) {
  const factory = host.modules['dsh-llm']?.createUserMessage;
  const input = { content: [{ type: 'text', text }], source, ...(id ? { id } : {}) };
  if (typeof factory === 'function') return factory(input);
  return { id: id ?? `probe-${Math.random().toString(16).slice(2)}`, role: 'user', content: [{ type: 'text', text }], source };
}

/** Let the Host settle its own async work (session append, projections). */
export const settle = () => new Promise((done) => setTimeout(done, 0));
