import { createHash, randomUUID } from 'node:crypto';
import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { collectManagerProof, compareManagerProofs, validManagerCheck, validManagerProof } from '../../src/main/team-manager-check';
import type { TeamManagerCheck, TeamManagerProof } from '../../src/shared/team-manager-coordination';
import { validManagerFile } from '../../src/shared/team-manager-check-validation';

const roots: string[] = [];
afterEach(() => {
  for (const root of roots.splice(0)) {
    if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error('Invalid synthetic check directory.');
    rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
  }
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-proof-'));
  roots.push(root);
  const check: TeamManagerCheck = { kind: 'json-fields', mappingCardId: randomUUID(), recordsCardId: randomUUID(),
    mappingFile: 'ui/catalog-map.json', recordsFile: 'data/products.json' };
  const group = { check, groupId: randomUUID(), revision: 1 };
  const mapping = { ...group, cardId: check.mappingCardId, worktreePath: join(root, 'first'), changedPaths: [check.mappingFile] };
  const records = { ...group, cardId: check.recordsCardId, worktreePath: join(root, 'second'), changedPaths: [check.recordsFile] };
  const mappingFile = join(mapping.worktreePath, check.mappingFile);
  const recordsFile = join(records.worktreePath, check.recordsFile);
  mkdirSync(dirname(mappingFile), { recursive: true });
  mkdirSync(dirname(recordsFile), { recursive: true });
  const proof = (input: Parameters<typeof collectManagerProof>[0]) => {
    const result = collectManagerProof(input);
    expect(validManagerProof(result)).toBe(true);
    return result!;
  };
  const map = (data: unknown) => {
    writeFileSync(mappingFile, JSON.stringify(data));
    return proof(mapping);
  };
  const rows = (data: unknown) => {
    writeFileSync(recordsFile, JSON.stringify(data));
    return proof(records);
  };
  return { root, check, mapping, records, mappingFile, recordsFile, map, rows, proof };
}

const point = { x: 8, y: -2, z: 16, heading: 270, width: 3, height: 7, unit: 'stud' as const };

it('checks both measured ends against the agreed point and outward direction, not just against each other', () => {
  const { check, mapping, records, map, rows } = fixture();
  Object.assign(check, { kind: 'join-point', point });
  const a = map(point), b = rows({ ...point, heading: 90 });
  expect(compareManagerProofs(a, b, mapping).passed).toBe(true);
  for (const change of [{ x: 12 }, { heading: 91 }, { height: 8 }, { width: 2 }, { unit: 'm' }]) {
    expect(compareManagerProofs(map({ ...point, ...change }), b, mapping).passed).toBe(false);
    expect(compareManagerProofs(a, rows({ ...point, heading: 90, ...change }), mapping).passed).toBe(false);
  }
  expect(compareManagerProofs(map({ ...point, x: 42 }), rows({ ...point, x: 42, heading: 90 }), mapping).passed).toBe(false);
  expect(compareManagerProofs(a, b, { ...records, revision: 2 }).passed).toBe(false);
  expect(compareManagerProofs(a, b, { ...mapping, groupId: randomUUID() }).passed).toBe(false);
  expect(compareManagerProofs(a, { ...b, digest: a.digest }, mapping).passed).toBe(false);
  expect(compareManagerProofs(a, { ...a, role: 'records' }, mapping).passed).toBe(false);
  expect(compareManagerProofs(a, b, { ...mapping, check: { ...check, point: { ...point, z: 77 } } }).passed).toBe(false);
});

it('bounds all join measurements and disallows unrelated fields, duplicate keys and hidden payloads', () => {
  const { check, map, mapping, mappingFile, proof } = fixture();
  const ids = [check.mappingCardId, check.recordsCardId];
  expect(validManagerCheck({ ...check, point }, ids)).toBe(false);
  Object.assign(check, { kind: 'join-point', point });
  expect(validManagerCheck(check, ids)).toBe(true);
  for (const bad of [{ unit: 'other' }, { width: 0 }, { height: -1 }, { heading: 360 }, { heading: -1 }, { y: 1.2 }, { x: 1e9 }, { extra: 'text' }]) {
    expect(validManagerCheck({ ...check, point: { ...point, ...bad } }, ids)).toBe(false);
    expect(map({ ...point, ...bad }).issue).toBe('invalid');
  }
  writeFileSync(mappingFile, '{"x":0,' + JSON.stringify(point).slice(1));
  expect(proof(mapping).issue).toBe('invalid');
  writeFileSync(mappingFile, JSON.stringify(point).replace('"x":8', '"x":8.0000000000000001'));
  expect(proof(mapping).issue).toBe('invalid');
  writeFileSync(mappingFile, ' '.repeat(1024) + JSON.stringify(point));
  expect(proof(mapping).issue).toBe('invalid');
});

it('matches only mapped names present in every row, including zero, false and empty strings, without returning data', () => {
  const { map, rows } = fixture();
  const mapping = map({ label: 'display_text', count: 'stückzahl', active: 'isAvailable' });
  const records = rows([
    { display_text: '', stückzahl: 0, isAvailable: false, optional: true, extra: 1 },
    { extra: 2, isAvailable: true, stückzahl: 14, display_text: 'Test: "item" \\ info', optional: null },
  ]);
  expect(mapping.keys).toHaveLength(3);
  expect(records.keys).toHaveLength(4);
  expect(mapping.keys).toEqual([...mapping.keys].sort());
  expect(mapping.keys.every((key) => /^[a-f0-9]{64}$/.test(key))).toBe(true);
  const result = compareManagerProofs(mapping, records);
  expect(result.passed).toBe(true);
  expect(JSON.stringify({ mapping, records, result })).not.toMatch(/display_text|stückzahl|isAvailable|item|\.json|optional/);
});

it('fails on the actual mismatched, missing, null or type-changing mapped field without naming it', () => {
  const { map, rows } = fixture();
  const mapping = map({ quantity: 'stockCount', sku: 'productId' });
  for (const second of [{ stock: 7 }, {}, { stockCount: null }, { stockCount: '0' }, { stockCount: false }]) {
    const records = rows([{ productId: 'first', stockCount: 0 }, { productId: 'second', ...second }]);
    const result = compareManagerProofs(mapping, records);
    expect(result.passed).toBe(false);
    expect(result.detail).toContain('1 von 2');
    expect(result.detail).not.toContain('stockCount');
  }
  const valid = rows([{ productId: 'first', stockCount: 1, extra: 1 }, { productId: 'second', stockCount: 0, extra: false }]);
  expect(compareManagerProofs(mapping, valid).passed).toBe(true);
});

it('binds field hashes to group and revision and fingerprints the exact bytes independently of field order', () => {
  const { map, mapping, mappingFile, rows, proof } = fixture();
  const value = { label: 'description', quantity: 'available' };
  const first = map(value);
  expect(first.digest).toBe(createHash('sha256').update(JSON.stringify(value)).digest('hex'));
  expect(proof(mapping)).toEqual(first);
  const records = rows([{ description: 'Sample', available: 0 }]);
  expect(first.keys).toEqual(records.keys);
  for (const scope of [{ revision: 2 }, { groupId: randomUUID() }]) {
    const different = proof({ ...mapping, ...scope });
    expect(different.keys.some((key) => first.keys.includes(key))).toBe(false);
    expect(compareManagerProofs(different, records).passed).toBe(false);
  }
  writeFileSync(mappingFile, JSON.stringify({ quantity: value.quantity, label: value.label }, null, 2));
  const reordered = proof(mapping);
  expect(reordered.keys).toEqual(first.keys);
  expect(reordered.digest).not.toBe(first.digest);
});

it('requires two separate linked cards, a known kind, and distinct safe relative JSON paths in both validators', () => {
  const { check, mapping, proof } = fixture();
  const ids = [check.mappingCardId, check.recordsCardId, randomUUID()];
  expect(validManagerCheck(check, ids)).toBe(true);
  expect(validManagerCheck(check, ids.slice(1))).toBe(false);
  for (const patch of [{ unknown: true }, { kind: 'command' }, { mappingCardId: check.recordsCardId },
    { recordsCardId: randomUUID() }, { mappingFile: check.recordsFile.toUpperCase() }])
    expect(validManagerCheck({ ...check, ...patch }, ids)).toBe(false);
  expect(validManagerFile('Daten/Öffentliche Produkte.JSON')).toBe(true);
  for (const file of ['../other.json', 'data/../../other.json', 'data//other.json', 'data/./other.json',
    '/other.json', 'Z:other.json', 'dir\\other.json', 'data/other.json:stream.json', 'data/file:zone:$DATA.json',
    '.file.json', 'hidden/.dir/other.json', 'data/.. /other.json', 'data./other.json', 'data/%2e%2e/other.json',
    'NUL.json', 'data/com1.json', 'Users/example/other.json', 'home/demo/other.json', 'Config/data.json',
    'credentials.json', 'appsettings.dev.json', 'package.json', 'package-lock.json', 'tsconfig.build.json',
    'other.config.json', 'private-key.json', 'service_account.json', 'secrets/data.json', 'items.jsonl',
    'data/\u202eother.json', 'data/\0name.json', 'd'.repeat(301) + '.json', 'z'.repeat(43) + '.json']) {
    const unsafe = { ...check, mappingFile: file };
    expect(validManagerFile(file), file).toBe(false);
    expect(validManagerCheck(unsafe, ids)).toBe(false);
    expect(proof({ ...mapping, check: unsafe, changedPaths: [file] })).toEqual({ role: 'mapping', issue: 'unsafe', keys: [], digest: null });
  }
});

it('ignores unrelated cards and never substitutes an existing file for an exact change report', () => {
  const { check, map, mapping, records, proof } = fixture();
  map({ cost: 'unitPrice' });
  expect(collectManagerProof({ ...mapping, cardId: randomUUID() })).toBeNull();
  for (const changedPaths of [[], [check.recordsFile], [check.mappingFile.toUpperCase()], ['catalog-map.json']])
    expect(proof({ ...mapping, changedPaths })).toEqual({ role: 'mapping', issue: 'missing', keys: [], digest: null });
  expect(proof(records)).toEqual({ role: 'records', issue: 'missing', keys: [], digest: null });
  expect(proof({ ...mapping, revision: 0 }).issue).toBe('unsafe');
  expect(proof({ ...mapping, groupId: 'fake' }).issue).toBe('unsafe');
  expect(proof({ ...mapping, worktreePath: '.' }).issue).toBe('unsafe');
});

it('rejects file aliases, directory junctions and a linked worktree root', () => {
  const { root, check, mapping, mappingFile, proof } = fixture();
  const external = join(root, 'outside');
  mkdirSync(external);
  const source = join(external, 'catalog-map.json');
  writeFileSync(source, '{"label":"field"}');
  linkSync(source, mappingFile);
  expect(proof(mapping).issue).toBe('unsafe');
  unlinkSync(mappingFile);
  writeFileSync(mappingFile, '{"label":"field"}');
  expect(proof(mapping).issue).toBeNull();
  const link = join(mapping.worktreePath, 'linked');
  symlinkSync(external, link, process.platform === 'win32' ? 'junction' : 'dir');
  const file = 'linked/catalog-map.json';
  expect(proof({ ...mapping, check: { ...check, mappingFile: file }, changedPaths: [file] }).issue).toBe('unsafe');
  const alias = join(root, 'alias');
  symlinkSync(mapping.worktreePath, alias, process.platform === 'win32' ? 'junction' : 'dir');
  expect(proof({ ...mapping, worktreePath: alias }).issue).toBe('unsafe');
  if (process.platform !== 'win32') {
    const leaf = 'ui/alias.json';
    symlinkSync(source, join(mapping.worktreePath, leaf));
    expect(proof({ ...mapping, check: { ...check, mappingFile: leaf }, changedPaths: [leaf] }).issue).toBe('unsafe');
  }
});

it('rejects ambiguous mappings, duplicate JSON members, empty or nested objects and non-finite numbers', () => {
  const { map, rows, mapping, records, mappingFile, recordsFile, proof } = fixture();
  for (const json of [null, [], {}, 'string', { a: 0 }, { a: ' ' }, { a: ' field' }, { a: 'same', b: 'same' },
    { a: { x: 1 } }, { a: ['field'] }, { a: true }, { a: 'x'.repeat(129) }]) expect(map(json).issue).toBe('invalid');
  for (const json of [{}, [], [null], [''], [{}], [[1]], [{ a: null }], [{ a: [true] }], [{ a: { b: 0 } }]])
    expect(rows(json).issue).toBe('invalid');
  writeFileSync(mappingFile, '{"field":"a","\\u0066ield":"b"}');
  expect(proof(mapping).issue).toBe('invalid');
  for (const raw of ['[{"a":0,"a":1}]', '[{"x":1e777}]', '[', 'not json', Buffer.from([0xff, 0x7f])]) {
    writeFileSync(recordsFile, raw);
    expect(proof(records).issue).toBe('invalid');
  }
});

it('enforces field and byte limits before returning any hashes', () => {
  const { map, rows, mapping, mappingFile, proof } = fixture();
  const fields = Object.fromEntries(Array.from({ length: 64 }, (_, i) => ['k' + i, 'field' + i]));
  expect(map(fields).keys).toHaveLength(64);
  expect(map({ ...fields, extra: 'extra' }).issue).toBe('invalid');
  expect(rows([fields, { ...fields, extra: 0 }]).issue).toBe('invalid');
  const json = '{"field":"name"}'.padEnd(256 * 1024);
  writeFileSync(mappingFile, json);
  expect(proof(mapping).issue).toBeNull();
  writeFileSync(mappingFile, json + ' ');
  expect(proof(mapping)).toEqual({ role: 'mapping', issue: 'invalid', digest: null, keys: [] });
});

it('does not expose field identifiers, content or paths from unsafe data or tampered proofs', () => {
  const { map, rows } = fixture();
  expect(map({ label: 'password' }).issue).toBe('unsafe');
  const mapping = map({ quantity: 'units' });
  for (const row of [{ units: 0, password: 'sample' }, { units: 'Bearer example' }, { units: 'sk-' + 'x'.repeat(25) },
    { units: 'z'.repeat(43) }]) {
    const records = rows([row]);
    expect(records).toEqual({ role: 'records', issue: 'unsafe', digest: null, keys: [] });
    const result = compareManagerProofs(mapping, records);
    expect(result.passed).toBe(false);
    expect(result.detail).not.toMatch(/units|sample|example|Bearer/);
  }
  const records = rows([{ units: 0 }]);
  expect(compareManagerProofs(records, mapping).passed).toBe(false);
  for (const changes of [{ extra: 'not allowed' }, { role: 'other' }, { issue: 'missing' }, { keys: [] }, { keys: ['units'] },
    { keys: [...records.keys, ...records.keys] }, { keys: new Array(1) }, { digest: null }, { digest: 'short' },
    { issue: 'unknown', keys: [], digest: null }]) {
    const malformed = { ...records, ...changes } as TeamManagerProof;
    expect(validManagerProof(malformed)).toBe(false);
    expect(compareManagerProofs(mapping, malformed).passed).toBe(false);
  }
});
