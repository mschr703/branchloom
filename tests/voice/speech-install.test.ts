import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ArchiveDamagedError, installModel, ModelDamagedError } from '../../src/main/voice/speech-install';

const sha = (bytes: Uint8Array) => createHash('sha256').update(bytes).digest('hex');
const tools = spawnSync('tar', ['--version']).status === 0 && spawnSync('bzip2', ['--help']).status === 0;
let folder: string;
beforeEach(() => { folder = mkdtempSync(join(tmpdir(), 'speech-install-')); });
afterEach(() => rmSync(folder, { recursive: true, force: true }));

/** A small archive in the shape of the real ones, with files nobody asked for. */
function pack(contents: Record<string, Buffer>) {
  const source = join(folder, 'source'), archive = join(folder, 'model.tar.bz2');
  for (const [name, bytes] of Object.entries(contents)) { mkdirSync(join(source, name, '..'), { recursive: true }); writeFileSync(join(source, name), bytes); }
  execFileSync('tar', ['-cjf', 'model.tar.bz2', '-C', 'source', '.'], { cwd: folder });
  return archive;
}
const encoder = Buffer.alloc(700_000, 'encoder '), tokens = Buffer.from('ja 1\nnein 2\n');
const facts = (archive: string, files: Record<string, Buffer>) => ({
  expected: { bytes: readFileSync(archive).length, sha256: sha(readFileSync(archive)) },
  files: Object.fromEntries(Object.entries(files).map(([name, bytes]) => [name, { bytes: bytes.length, sha256: sha(bytes) }])),
});

describe.skipIf(!tools)('installing a speech model', () => {
  it('keeps only the files it knows and reports how far it is', () => {
    const archive = pack({ 'model/encoder.onnx': encoder, 'model/tokens.txt': tokens, 'model/test_wavs/0.wav': Buffer.alloc(9000), 'model/setup.exe': Buffer.from('no') });
    const target = join(folder, 'ready'), steps: string[] = [];
    let last = 0;
    installModel({ archive, target, ...facts(archive, { 'encoder.onnx': encoder, 'tokens.txt': tokens }) }, (step, done) => { if (steps.at(-1) !== step) steps.push(step); last = done; });
    expect(readdirSync(target).sort()).toEqual(['encoder.onnx', 'tokens.txt']);
    expect(readFileSync(join(target, 'encoder.onnx')).equals(encoder)).toBe(true);
    expect(steps).toEqual(['checking', 'unpacking']);
    expect(last).toBeGreaterThan(0);
  });

  it('refuses an archive with another checksum before it unpacks anything', () => {
    const archive = pack({ 'model/tokens.txt': tokens }), known = facts(archive, { 'tokens.txt': tokens });
    known.expected.sha256 = sha(Buffer.from('something else'));
    expect(() => installModel({ archive, target: join(folder, 'ready'), ...known }, () => undefined)).toThrow(ArchiveDamagedError);
    expect(existsSync(join(folder, 'ready'))).toBe(false);
  });

  it('identifies failures after archive verification without requesting a new archive', () => {
    const archive = pack({ 'model/tokens.txt': tokens }), known = facts(archive, { 'tokens.txt': Buffer.from('ja 1\nnein 3\n') });
    const steps: string[] = [];
    try {
      installModel({ archive, target: join(folder, 'ready'), ...known }, step => steps.push(step));
      throw new Error('Expected the file checksum to fail');
    } catch (reason) {
      expect(reason).toBeInstanceOf(ModelDamagedError);
      expect(reason).not.toBeInstanceOf(ArchiveDamagedError);
    }
    expect(steps.at(-1)).toBe('unpacking');
  });

  it('refuses a missing file, a changed file and a file of another size', () => {
    const archive = pack({ 'model/tokens.txt': tokens });
    for (const [number, files] of [{ 'tokens.txt': tokens, 'encoder.onnx': encoder }, { 'tokens.txt': Buffer.from('ja 1\nnein 3\n') }, { 'tokens.txt': Buffer.from('ja 1\n') }].entries())
      expect(() => installModel({ archive, target: join(folder, 'ready' + number), ...facts(archive, files) }, () => undefined)).toThrow(ModelDamagedError);
  });
});
