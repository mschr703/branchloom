import { createHash } from 'node:crypto';
import { zstdDecompressSync } from 'node:zlib';
import type { ModelResults, ResultModel, ResultPart } from '../shared/result-models';

function check(value: unknown): asserts value {
  if (!value) throw new Error('Invalid Studio model data');
}

function vector(data: unknown, length: number, min: number, max: number, bytes = false): number[] {
  check(Array.isArray(data) && data.length === length && data.every(v =>
    Number.isFinite(v) && v >= min && v <= max && (!bytes || Number.isInteger(v))));
  return data;
}

function count(n: unknown, max: number) {
  check(typeof n === 'number' && Number.isSafeInteger(n) && n >= 0 && n <= max);
  return n;
}

/** Never turn a truncated or oversized Studio response into a plausible-looking partial object. */
export function parseStudioModels(raw: string): ModelResults {
  check(raw.length <= 100_000 && !raw.endsWith('... (truncated)'));
  if (raw.startsWith('zstd:')) {
    check(/^zstd:[a-zA-Z0-9+/]+=*$/.test(raw));
    raw = zstdDecompressSync(Buffer.from(raw.slice(5), 'base64'), { maxOutputLength: 4 * 1024 * 1024 }).toString('utf8');
  }
  const doc = JSON.parse(raw);
  const rejected = count(doc?.skippedModels, 16);
  const missingTextures = count(doc.missingTextures, 256);
  check(Array.isArray(doc.models) && doc.models.length + rejected <= 16);
  let faces = 0, pixels = 0, total = 0;
  const names = new Set<string>();
  const models: ResultModel[] = doc.models.map((m: Record<string, unknown>): ResultModel => {
    check(typeof m.name === 'string' && m.name.length <= 110 && m.name.trim().length &&
      !/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]|:\/\//.test(m.name));
    const name = m.name.trim().normalize('NFC');
    const id = 'studio:' + name.toLowerCase();
    check(!names.has(id));
    names.add(id);
    const skipped = count(m.skipped, 256);
    check(Array.isArray(m.parts) && m.parts.length);
    total += m.parts.length + skipped;
    check(total <= 256);
    const parts = m.parts.map((p: ResultPart): ResultPart => {
      const { shape, transparency } = p;
      check(shape === 'Mesh' || shape === 'Block' || shape === 'Cylinder' || shape === 'Ball');
      check(Number.isFinite(transparency) && transparency >= 0 && transparency <= 1);
      const part: ResultPart = { shape, transparency, size: vector(p.size, 3, 0.0001, 5000),
        color: vector(p.color, 3, 0, 255, true), cf: vector(p.cf, 12, -1e6, 1e6) };
      check(part.cf.slice(3).every(n => Math.abs(n) <= 1));
      if (shape === 'Mesh') {
        const mesh = p.mesh;
        check(mesh && Array.isArray(mesh.positions) && mesh.positions.length > 0 && mesh.positions.length % 9 === 0);
        faces += mesh.positions.length / 9;
        check(faces <= 12000);
        const positions = vector(mesh.positions, mesh.positions.length, -1e6, 1e6);
        part.mesh = { positions };
        if (mesh.pixels !== undefined || mesh.uv !== undefined || mesh.width !== undefined || mesh.height !== undefined) {
          const width = count(mesh.width, 1024), height = count(mesh.height, 1024);
          pixels += width * height;
          check(width && height && pixels <= 65536);
          part.mesh = { positions, width, height, uv: vector(mesh.uv, positions.length / 3 * 2, -1e6, 1e6),
            pixels: vector(mesh.pixels, width * height * 4, 0, 255, true) };
        }
      }
      return part;
    });
    check(parts.some(p => p.transparency < 1));
    const revision = createHash('sha256').update(JSON.stringify([name, skipped, parts])).digest('hex');
    return { id, revision, source: 'studio', skipped, name, data: { kind: 'parts', parts } };
  });
  return { models, rejected, missingTextures, ...(!models.length && { issue: 'empty' as const }) };
}
