// Read-only asar (Electron app.asar) reader — the ONLY asar implementation the
// probes use. `_tooling/host-boot.mjs` imports from here.
//
// Layout as Electron's asar format defines it:
//   [u32 headerPickleSize][u32 headerStringSize][u32 jsonSize][JSON directory]
//   [file bodies] — each entry's `offset` is relative to the first body.
//
// The installed 0.2.2-rc.5 archive writes these numbers as
//   04 00 00 00 | E8 89 56 00 (5671400) | E4 89 56 00 (5671396) | DD 89 56 00 (5671389)
// and the JSON directory starts at 16, so the first body starts at
// jsonStart + jsonSize + 3 — three bytes past what the numbers imply. That
// constant is NOT assumed: the reader DERIVES the body base by matching entry
// bodies against the archive's own `integrity.hash` (SHA-256), trying shifts
// 0..8. No shift matches ⇒ the archive is reported unreadable rather than
// yielding mangled sources.
import { createHash } from 'node:crypto';
import { closeSync, openSync, readSync } from 'node:fs';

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

/** True when `bytes` match the entry's declared SHA-256 (no hash = not judged). */
function matches(entry, bytes) {
  if (!entry.integrity?.hash) return null;
  return createHash('sha256').update(bytes).digest('hex') === entry.integrity.hash;
}

/** Find the body shift that makes entry bodies match their integrity hashes. */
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
  // No integrity to check means no way to prove the base: refuse rather than
  // fall through to shift 0 and hand out unverified bytes.
  if (!samples.length) return -1;
  for (let shift = 0; shift <= 8; shift += 1) {
    let ok = 0;
    for (const entry of samples) {
      const buf = Buffer.alloc(entry.size);
      readSync(fd, buf, 0, entry.size, naiveBase + shift + Number(entry.offset));
      if (matches(entry, buf) === true) ok += 1;
    }
    if (ok === samples.length) return shift;
  }
  return -1;
}

/**
 * Parse the directory header of an asar and derive its body base.
 * @returns {{ tree: object, jsonStart: number, jsonSize: number, baseShift: number, base: number }}
 *   `baseShift` is -1 when no shift makes the bodies match their hashes.
 */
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

/**
 * Read one file body, verified against its integrity hash.
 * Throws when the entry is missing/unpacked or the bytes do not match.
 */
export function readAsarEntry(file, tree, base, innerPath) {
  const entry = asarEntry(tree, innerPath);
  if (!entry) throw new Error(`asar: not found: ${innerPath}`);
  if (entry.files) throw new Error(`asar: is a directory: ${innerPath}`);
  if (entry.unpacked) throw new Error(`asar: unpacked: ${innerPath}`);
  const fd = openSync(file, 'r');
  let bytes;
  try {
    bytes = readAt(fd, entry.size, base + Number(entry.offset));
  } finally {
    closeSync(fd);
  }
  if (matches(entry, bytes) === false) throw new Error(`asar: ${innerPath} fails its integrity hash`);
  return bytes;
}
