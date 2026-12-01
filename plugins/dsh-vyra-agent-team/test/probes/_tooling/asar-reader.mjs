// Minimal, read-only asar (Electron app.asar) reader.
//
// Layout as Electron's asar format defines it:
//   [u32 headerPickleSize][u32 headerStringSize][u32 jsonSize][JSON directory]
//   [file bodies] — each entry's `offset` is relative to the first body.
//
// The installed 0.2.2-rc.5 archive writes these numbers as
//   04 00 00 00 | E8 89 56 00 (5671400) | E4 89 56 00 (5671396) | DD 89 56 00 (5671389)
// and the JSON directory starts at 16. The first body then starts at
// jsonStart + jsonSize + 3, NOT at jsonStart + jsonSize: every entry's body is
// shifted by three bytes relative to that naive base (verified by matching each
// body against its own `integrity.hash`), although the entry offsets are
// reported relative to the naive base. The reader cannot know that quirk from
// the format alone, so it DERIVES the base: read one entry at the naive base
// and at naive base + k for k in 0..7, and keep the k whose SHA-256 matches the
// archive's own `integrity.hash`. No k = the archive is unreadable and every
// body is treated as untrusted.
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

function tryHeader(fd, jsonStart, jsonSize) {
  if (!(jsonSize > 8 && jsonSize < 64 * 1024 * 1024)) return null;
  try {
    const tree = JSON.parse(readAt(fd, jsonSize, jsonStart).toString('utf8'));
    if (!tree || typeof tree !== 'object' || !tree.files) return null;
    return tree;
  } catch {
    return null;
  }
}

/** Parse the directory header. Throws when the archive is not a valid asar. */
export function readAsarDirectory(file) {
  const fd = openSync(file, 'r');
  try {
    const head = readAt(fd, 64, 0);
    const candidates = [];
    // Documented layout: headerStringSize already includes the peel header.
    const pickleSize = head.readUInt32LE(0);
    candidates.push({ jsonStart: 8 + pickleSize, jsonSize: head.readUInt32LE(4) - 4 });
    // JSON found by content: the three u32 slots before it carry the sizes.
    for (let offset = 12; offset <= 32; offset += 4) {
      if (head[offset] !== 0x7b) continue;
      candidates.push({ jsonStart: offset, jsonSize: head.readUInt32LE(offset - 4) });
      candidates.push({ jsonStart: offset, jsonSize: head.readUInt32LE(offset - 8) });
    }
    for (const candidate of candidates) {
      const tree = tryHeader(fd, candidate.jsonStart, candidate.jsonSize);
      if (tree) {
        const baseShift = findBaseShift(fd, tree, candidate.jsonStart + candidate.jsonSize);
        return {
          tree,
          jsonStart: candidate.jsonStart,
          jsonSize: candidate.jsonSize,
          baseShift,
          base: candidate.jsonStart + candidate.jsonSize + baseShift,
        };
      }
    }
    throw new Error('asar: no readable directory header');
  } finally {
    closeSync(fd);
  }
}

/**
 * Find the byte shift that makes entry bodies match their integrity hashes.
 * Tries up to 8 candidate shifts on the first few entries that declare one.
 * Returns -1 when nothing matches (the archive is then unreadable).
 */
function findBaseShift(fd, tree, naiveBase) {
  const samples = [];
  const walk = (node) => {
    if (samples.length >= 4) return;
    for (const child of Object.values(node.files ?? {})) {
      if (samples.length >= 4) return;
      if (child.files) { walk(child); continue; }
      if (child.unpacked || !child.integrity?.hash) continue;
      if (typeof child.offset !== 'string' && typeof child.offset !== 'number') continue;
      if (child.size < 64) continue;
      samples.push(child);
    }
  };
  walk(tree);
  for (let shift = 0; shift <= 8; shift += 1) {
    let ok = 0;
    for (const entry of samples) {
      const buf = Buffer.alloc(entry.size);
      readSync(fd, buf, 0, entry.size, naiveBase + shift + Number(entry.offset));
      if (createHash('sha256').update(buf).digest('hex') === entry.integrity.hash) ok += 1;
    }
    if (samples.length && ok === samples.length) return shift;
  }
  return -1;
}

export function asarEntry(tree, innerPath) {
  return innerPath.split('/').filter(Boolean)
    .reduce((node, part) => (node?.files?.[part] ?? null), tree);
}
