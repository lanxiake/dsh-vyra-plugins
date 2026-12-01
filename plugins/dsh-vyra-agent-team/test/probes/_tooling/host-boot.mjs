// Boot the real DSH Host inside the current Node process, using ONLY the
// package sources the installed DeepSeek Harness ships.
//
// Why this shape:
//   * The Electron app.asar keeps every Host package (0.2.2-rc.5) as ordinary
//     JS; reading it out into a node_modules-shaped tree lets Node resolve the
//     packages exactly as the running app does, with no second copy of cordis
//     (a duplicate cordis would break `ctx.get()` across package boundaries).
//   * The archive's bodies do not sit at the offset the asar spec suggests —
//     they are shifted by a constant 3 bytes vs a naive base — so the reader
//     DERIVES the body base by matching one entry against the archive's own
//     `integrity.hash`. A build whose hashes do not match is treated as
//     unreadable rather than silently yielding mangled sources.
//   * Probes never touch a live Host or a real account: the model is a local
//     `LlmAdapter` that answers with a fixed string, and the workdir is a
//     throw-away temp directory.
//
// Nothing is written outside `<tmp>/dsh-probe-runtime-*`.
import { createHash } from 'node:crypto';
import { cpSync, closeSync, existsSync, mkdirSync, mkdtempSync, openSync, readSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';

// ---------------------------------------------------------------------------
// asar
// ---------------------------------------------------------------------------
function readAt(fd, size, position) {
  const buf = Buffer.alloc(size);
  let got = 0;
  while (got < size) {
    const read = readSync(fd, buf, got, size - got, position + got);
    if (read <= 0) break;
    got += read;
  }
  if (got !== size) throw new Error(`asar: short read ${got}/${size} at ${position}`);
  return buf;
}

function findBaseShift(fd, tree, naiveBase) {
  const samples = [];
  const walk = (node) => {
    if (samples.length >= 4) return;
    for (const child of Object.values(node.files ?? {})) {
      if (samples.length >= 4) return;
      if (child.files) { walk(child); continue; }
      if (child.unpacked || !child.integrity?.hash || child.size < 64) continue;
      if (typeof child.offset !== 'string' && typeof child.offset !== 'number') continue;
      samples.push(child);
    }
  };
  walk(tree);
  if (!samples.length) return -1;
  for (let shift = 0; shift <= 8; shift += 1) {
    let ok = 0;
    for (const entry of samples) {
      const buf = Buffer.alloc(entry.size);
      readSync(fd, buf, 0, entry.size, naiveBase + shift + Number(entry.offset));
      if (createHash('sha256').update(buf).digest('hex') === entry.integrity.hash) ok += 1;
    }
    if (ok === samples.length) return shift;
  }
  return -1;
}

/** Parse the directory header of an asar and derive its body base. */
export function readAsarDirectory(file) {
  const fd = openSync(file, 'r');
  try {
    const head = readAt(fd, 64, 0);
    const pickleSize = head.readUInt32LE(0);
    const candidates = [{ jsonStart: 8 + pickleSize, jsonSize: head.readUInt32LE(4) - 4 }];
    for (let offset = 12; offset <= 32; offset += 4) {
      if (head[offset] !== 0x7b) continue;
      candidates.push({ jsonStart: offset, jsonSize: head.readUInt32LE(offset - 4) });
      candidates.push({ jsonStart: offset, jsonSize: head.readUInt32LE(offset - 8) });
    }
    for (const candidate of candidates) {
      if (!(candidate.jsonSize > 8 && candidate.jsonSize < 64 * 1024 * 1024)) continue;
      let tree;
      try {
        tree = JSON.parse(readAt(fd, candidate.jsonSize, candidate.jsonStart).toString('utf8'));
      } catch {
        continue;
      }
      if (!tree?.files) continue;
      const naiveBase = candidate.jsonStart + candidate.jsonSize;
      const baseShift = findBaseShift(fd, tree, naiveBase);
      return { tree, jsonStart: candidate.jsonStart, jsonSize: candidate.jsonSize, baseShift, base: naiveBase + baseShift };
    }
    throw new Error('asar: no readable directory header');
  } finally {
    closeSync(fd);
  }
}

export function asarEntry(tree, innerPath) {
  return innerPath.split('/').filter(Boolean)
    .reduce((node, part) => (node?.files?.[part] ?? null), tree);
}

// ---------------------------------------------------------------------------
// materialize
// ---------------------------------------------------------------------------
/**
 * Extract every package body under `dsh/node_modules` from an asar into
 * `<outDir>/<pkg>` and verify each body against its integrity hash.
 * A no-shift archive is the only one accepted (baseShift must be >= 0).
 */
export function materializeHost(asarPath, outDir) {
  const { tree, base, baseShift } = readAsarDirectory(asarPath);
  if (baseShift < 0) throw new Error('asar: entry bodies do not match their integrity hashes; refusing to use them');
  const top = asarEntry(tree, 'dsh/node_modules');
  if (!top?.files) throw new Error('asar: dsh/node_modules not found');
  let written = 0;
  const copy = (node, rel, dir) => {
    for (const [name, child] of Object.entries(node.files)) {
      if (child.files) { copy(child, `${rel}/${name}`, join(dir, name)); continue; }
      if (child.unpacked) continue;
      const entry = asarEntry(tree, `${rel}/${name}`);
      const fd = openSync(asarPath, 'r');
      let bytes;
      try {
        bytes = readAt(fd, entry.size, base + Number(entry.offset));
      } finally {
        closeSync(fd);
      }
      const digest = createHash('sha256').update(bytes).digest('hex');
      if (entry.integrity?.hash && digest !== entry.integrity.hash) {
        throw new Error(`asar: ${rel}/${name} fails its integrity hash`);
      }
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

/**
 * Materialize an asar into a node_modules-shaped tree once per process and
 * return that directory (which contains `@deepseek-ai/`).
 */
export async function preparePackages(asarPath) {
  // The tree must be a node_modules-shaped directory for Node's resolver.
  const out = join(mkdtempSync(join(tmpdir(), 'dsh-probe-runtime-')), 'node_modules');
  mkdirSync(out, { recursive: true });
  const unpacked = join(dirname(dirname(asarPath)), 'app.asar.unpacked');
  materializeHost(asarPath, out);
  // Native-only files live outside the archive; overlay them when present.
  if (existsSync(unpacked)) cpSync(unpacked, out, { recursive: true, force: true });
  return out;
}

// ---------------------------------------------------------------------------
// boot
// ---------------------------------------------------------------------------
const BOOT_ORDER = [
  '@deepseek-ai/dsh-session',
  '@deepseek-ai/dsh-session-projection',
  '@deepseek-ai/dsh-system-prompt',
  '@deepseek-ai/dsh-llm',
  '@deepseek-ai/dsh-tools',
  '@deepseek-ai/dsh-tool-executor-native',
  '@deepseek-ai/dsh-agent',
  '@deepseek-ai/dsh-agent-loop',
  // Loaded for their `apply` export only: T-6 boots `dsh-client-connection`
  // itself on a separate Context so its auth fence can be exercised alone.
  '@deepseek-ai/dsh-client-connection',
];

const pluginOf = (mod) => (typeof mod.default === 'function' && typeof mod.default.apply === 'function'
  ? mod.default
  : (typeof mod.apply === 'function' ? mod : mod.default));

/**
 * Boot the Host services the probes need.
 * @param {string} packagesDir directory that contains `@deepseek-ai/`
 * @returns {Promise<{ ctx, modules, services, workdir, dispose }>}
 */
export async function bootHost(packagesDir) {
  const req = createRequire(join(packagesDir, 'noop.cjs'));
  const load = (name) => import(pathToFileURL(req.resolve(name)).href);
  const modules = {};
  modules.cordis = await load('@deepseek-ai/cordis');
  const { Context } = modules.cordis;
  // `boot.modules` is keyed by short id (`cordis`, `dsh-agent`, ...).
  const short = (name) => name.replace(/^@deepseek-ai\//, '');
  modules.byPackage = modules;
  const ctx = new Context();
  const fibers = [];
  for (const name of BOOT_ORDER) {
    const mod = await load(name);
    modules[short(name)] = mod;
    modules[name] = mod;
    // dsh-client-connection is loaded for its `apply` export only (T-6 boots
    // it on its own Context); it has no default plugin here.
    const plugin = pluginOf(mod);
    if (typeof plugin !== 'function' && typeof plugin?.apply !== 'function') continue;
    const fiber = ctx.plugin(plugin, {});
    fibers.push(fiber);
    await fiber.await();
  }
  const workdir = mkdtempSync(join(tmpdir(), 'dsh-probe-work-'));
  return {
    ctx,
    modules,
    workdir,
    llm: modules['dsh-llm'],
    services: {
      sessions: ctx.get('sessions'),
      systemPrompt: ctx.get('systemPrompt'),
      tools: ctx.get('tools'),
      agents: ctx.get('agents'),
      llm: ctx.get('llm'),
    },
    async dispose() {
      for (const fiber of fibers.reverse()) await fiber.dispose();
    },
  };
}

/**
 * Register a deterministic LLM adapter that records every request and answers
 * with `text`. No network, no credentials.
 */
export function registerFakeAdapter(host, { provider = 'probe', text = 'pong' } = {}) {
  const { llm } = host;
  const requests = [];
  class ProbeAdapter extends llm.LlmAdapter {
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

/** Create an Agent in the Host with the given setup callback. */
export async function createAgent(host, { workdir, agentOptions, setup }) {
  const handle = await host.services.agents.create({
    meta: { cwd: workdir ?? host.workdir },
    agentOptions,
    ...(setup ? { setup } : {}),
  });
  return handle;
}

/**
 * A user message with a caller-chosen `source`. The probes build it from the
 * Host's own `createUserMessage` when the Host exports one, so the message
 * shape is never guessed here.
 */
export function userMessage(host, text, source) {
  const factory = host.modules['dsh-llm']?.createUserMessage;
  if (typeof factory === 'function') return factory({ content: [{ type: 'text', text }], source });
  return { id: `probe-${Math.random().toString(16).slice(2)}`, role: 'user', content: [{ type: 'text', text }], source };
}
