import { execFileSync, spawnSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { bunzip2 } from '../../src/main/voice/bunzip2';

/** "Hallo Karte\n" three times, packed with bzip2 1.0.8. */
const packed = Buffer.from('QlpoOTFBWSZTWTRNDAgAAARVgAAQQAAASCIElAAgACK/1UGJhADCFOOvIWp/Ta2C7kinChIGiaGBAA==', 'base64');
const parts = (bytes: Uint8Array, size: number) => { let at = 0; return () => at < bytes.length ? bytes.subarray(at, at += size) : null; };
const unpack = (bytes: Uint8Array, size = 65_536) => Buffer.concat([...bunzip2(parts(bytes, size))].map(part => Buffer.from(part)));

describe('bzip2', () => {
  it('unpacks a small text, no matter how the bytes arrive', () => {
    for (const size of [1, 7, 4096]) expect(unpack(packed, size).toString()).toBe('Hallo Karte\n'.repeat(3));
  });

  it('continues with a second packed part in the same file', () => {
    expect(unpack(Buffer.concat([packed, packed])).toString()).toBe('Hallo Karte\n'.repeat(6));
  });

  it('refuses a cut or foreign file', () => {
    expect(() => unpack(packed.subarray(0, packed.length - 12))).toThrow();
    expect(() => unpack(Buffer.from('PK\u0003\u0004 no bzip2 here'))).toThrow();
    expect(() => unpack(Buffer.alloc(0))).toThrow();
  });

  const tool = spawnSync('bzip2', ['--help']).status === 0;
  it.skipIf(!tool)('matches the original tool for long runs, random bytes and several blocks', () => {
    const samples = [Buffer.alloc(3_000_000, 7), randomBytes(2_100_000), Buffer.from('aaaabbbbbccccccdddd'.repeat(90_000)),
      Buffer.concat([Buffer.alloc(300, 1), randomBytes(500), Buffer.alloc(259, 0), Buffer.from([0, 0, 0, 0])]), Buffer.from([5])];
    for (const sample of samples) for (const level of ['-1', '-9']) {
      const file = execFileSync('bzip2', [level, '-c'], { input: sample, maxBuffer: 1e8 });
      expect(unpack(file).equals(sample)).toBe(true);
    }
  });
});
