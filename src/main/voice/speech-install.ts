import { createHash, type Hash } from 'node:crypto';
import { closeSync, mkdirSync, openSync, readSync, writeSync } from 'node:fs';
import { join } from 'node:path';
import { bunzip2 } from './bunzip2';

type Known = { bytes: number; sha256: string };
export interface ModelInstall { archive: string; target: string; expected: Known; files: Readonly<Record<string, Known>> }
export class ModelDamagedError extends Error {}
/** Only an invalid archive needs a new download. A local unpacking failure can be retried. */
export class ArchiveDamagedError extends ModelDamagedError {}

/**
 * Checks a downloaded archive and unpacks the known files into an empty folder. Runs in its own process, so it may
 * block. A name from the archive is only compared, never used as a path.
 */
export function installModel({ archive, target, expected, files }: ModelInstall, progress: (step: 'checking' | 'unpacking', done: number) => void): void {
  const source = openSync(archive, 'r');
  try {
    const all = createHash('sha256');
    let size = 0;
    for (const part of parts(source, done => progress('checking', done))) { all.update(part); size += part.length; }
    if (size !== expected.bytes || all.digest('hex') !== expected.sha256) throw new ArchiveDamagedError('archive');

    progress('unpacking', 0);
    mkdirSync(target, { recursive: true });
    const missing = new Set(Object.keys(files));
    const packed = parts(source, done => progress('unpacking', done));
    const plain = bunzip2(() => packed.next().value ?? null);
    for (const entry of tarEntries(plain)) {
      const name = entry.name.split('/').at(-1)!, known = missing.has(name) && entry.name.split('/').filter(part => part !== '.').length === 2 ? files[name]! : null;
      if (!known) continue;
      if (entry.size !== known.bytes) throw new ModelDamagedError(name);
      const out = openSync(join(target, name), 'wx');
      const hash: Hash = createHash('sha256');
      try { for (const part of entry.parts()) { hash.update(part); for (let at = 0; at < part.length;) at += writeSync(out, part, at); } }
      finally { closeSync(out); }
      if (hash.digest('hex') !== known.sha256) throw new ModelDamagedError(name);
      missing.delete(name);
      if (!missing.size) return;
    }
    throw new ModelDamagedError([...missing].join(', '));
  } finally { closeSync(source); }
}

function* parts(file: number, progress: (done: number) => void): Generator<Uint8Array> {
  for (let at = 0; ;) {
    const buffer = Buffer.allocUnsafe(1 << 20), length = readSync(file, buffer, 0, buffer.length, at);
    if (!length) return;
    at += length;
    progress(at);
    yield buffer.subarray(0, length);
  }
}

/** Reads the files of a tar stream. The parts of one that nobody reads are skipped. */
function* tarEntries(source: Iterator<Uint8Array>): Generator<{ name: string; size: number; parts: () => Generator<Uint8Array> }> {
  let rest: Uint8Array = new Uint8Array(0);
  function* take(length: number): Generator<Uint8Array> {
    while (length > 0) {
      if (!rest.length) { const next = source.next(); if (next.done) throw new ModelDamagedError('tar'); rest = next.value; }
      const part = rest.subarray(0, length);
      rest = rest.subarray(part.length);
      length -= part.length;
      yield part;
    }
  }
  for (;;) {
    const header = Buffer.concat([...take(512)]);
    if (header.every(byte => !byte)) return;
    const text = (from: number, to: number) => header.toString('latin1', from, to).split('\0')[0]!;
    const size = parseInt(text(124, 136), 8);
    if (!Number.isSafeInteger(size) || size < 0) throw new ModelDamagedError('tar');
    let left = size;
    const read = function* () { for (const part of take(left)) { left -= part.length; yield part; } };
    if (['0', ''].includes(text(156, 157))) yield { name: text(0, 100), size, parts: read };
    for (const _ of take(left + (512 - size % 512) % 512)) void _;
  }
}
