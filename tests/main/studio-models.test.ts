import { zstdCompressSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { inspectStudio, localStudios } from '../../src/main/studio-model-bridge';
import { parseStudioModels } from '../../src/main/studio-models';
import { studioPreviewScript } from '../../src/main/studio-preview-script';

// inspectStudio receives a synthetic MCP exchange. Never launch Studio during tests.
vi.mock('node:child_process', () => ({ spawn: () => { throw Error('Unexpected Studio process'); } }));
vi.mock('node:timers/promises', () => ({ setTimeout: async () => {} }));

const windowTarget = { id: 'studio-one', file: 'Harbor.rbxlx' };
const target = { ...windowTarget, objectPath: 'Workspace/Dock/Crane' };
const edit = { ...windowTarget, mode: 'Edit', persistedToCloud: false };
const listing = (...studios: unknown[]) => JSON.stringify({ studios });
const part = {
  shape: 'Block', transparency: .2, size: [1, 2, 3], color: [56, 125, 255],
  cf: [1, 2, -3, 1, 0, 0, 0, 1, 0, 0, 0, 1],
};
const mesh = {
  positions: [0, 0, 0, 1, 0, 0, 0, 1, 0], uv: [0, 0, 1, 0, 0, 1],
  width: 1, height: 1, pixels: [1, 2, 3, 255],
};
const textured = { ...part, shape: 'Mesh', mesh };
const model = { name: ' Harbor ', skipped: 2, parts: [part, textured] };
const snapshot = { skippedModels: 1, missingTextures: 1, models: [model] };
const encoded = JSON.stringify(snapshot);
const compressed = (data: string) => 'zstd:' + zstdCompressSync(Buffer.from(data)).toString('base64');

function mockStudio(studios = listing(edit), mode = '- Current Studio Mode: Edit', data = encoded) {
  return vi.fn(async (tool: string, _args: Record<string, string>) => {
    switch (tool) {
      case 'list_roblox_studios': return studios;
      case 'get_studio_state': return mode;
      case 'execute_luau': return data;
      default: throw Error('Unexpected Studio tool');
    }
  });
}

it('only offers unambiguous local Edit files, stripping other response fields and excluding paths and cloud places', () => {
  const other = { ...edit, id: 'studio-two', file: 'Other.rbxl' };
  const invalid = [
    { mode: 'Play' }, { persistedToCloud: true }, { persistedToCloud: undefined },
    { file: 'C:\\private.rbxl' }, { file: '../escape.rbxl' }, { file: 'bad.rbxl\n' },
    { file: 'game.lua' }, { id: 'bad;id' }, { id: 'short' },
  ].map(change => ({ ...edit, ...change }));
  expect(localStudios(listing(edit, ...invalid, null))).toEqual([windowTarget]);
  expect(localStudios(listing(edit, { ...other, file: 'HARBOR.RBXLX' }))).toEqual([]);
  expect(localStudios(listing(edit, { ...other, id: target.id }))).toEqual([]);
  expect(() => localStudios(listing(...Array(65).fill(edit)))).toThrow();
  expect(() => localStudios('{}')).toThrow();
});

it('rechecks the selected file and mode and sends only the fixed inspection script to that exact Edit session', async () => {
  const call = mockStudio();
  const READ_STUDIO_MODELS = studioPreviewScript(target.objectPath);
  expect(await inspectStudio(target, call)).toEqual(parseStudioModels(encoded));
  expect(call.mock.calls).toEqual([
    ['list_roblox_studios', {}],
    ['get_studio_state', { studio_id: target.id }],
    ['execute_luau', { studio_id: target.id, datamodel_type: 'Edit', code: READ_STUDIO_MODELS }],
  ]);
  expect(READ_STUDIO_MODELS).toContain('if match then return "missingPath"');
  expect(READ_STUDIO_MODELS).not.toContain('BranchloomPreview');
  expect(READ_STUDIO_MODELS).not.toContain(target.file);
  // Changes to the Studio API surface must be reviewed. Local arrays and
  // numeric buffers are expected. Object writes, uploads and asset loads aren't.
  const calls = [...READ_STUDIO_MODELS.matchAll(/:(\w+)\s*\(/g)].map(match => match[1]);
  expect([...new Set(calls)].sort()).toEqual([
    'Base64Encode', 'CompressBuffer', 'FindFirstChildWhichIsA', 'GetCenter', 'GetChildren', 'GetComponents',
    'GetDescendants', 'GetFaceUVs', 'GetFaceVertices', 'GetFaces', 'GetPivot', 'GetPosition', 'GetService',
    'GetSize', 'GetUV', 'IsA', 'JSONEncode', 'ReadPixelsBuffer',
  ]);
  expect(READ_STUDIO_MODELS).not.toMatch(/\b(?:require|loadstring|Instance\.new)\s*\(/);
  expect(READ_STUDIO_MODELS).not.toMatch(/\b(?:workspace|game|part|root|child|folder|mesh|image)\.\w+\s*=(?!=)/);
});

it('treats object names as bytes, rejects unsafe scopes before discovery and reports missing or ambiguous paths', async () => {
  const path = 'Workspace/Vitrine/Façade "灯") end --';
  const script = studioPreviewScript(path);
  const [line, ...fixed] = script.split('\n');
  expect(line).toMatch(/^local path = \{"(?:\\\d{3})+","(?:\\\d{3})+"\}$/);
  expect(fixed).toEqual(studioPreviewScript(target.objectPath).split('\n').slice(1));
  expect([...line!.matchAll(/"([^"]+)"/g)].map(match =>
    Buffer.from(match[1]!.split('\\').slice(1).map(Number)).toString())).toEqual(path.split('/').slice(1));
  const call = mockStudio(undefined, undefined, 'missingPath');
  for (const objectPath of ['', 'Workspace', 'Workspace/', 'ServerStorage/Car', 'Workspace//Car', 'Workspace/../Car',
    'Workspace/A\nB', 'Workspace/A\\B', 'Workspace/A ', 'Workspace/' + 'a/'.repeat(16) + 'b']) {
    await expect(inspectStudio({ ...target, objectPath }, call)).rejects.toThrow();
  }
  expect(call).not.toHaveBeenCalled();
  expect(await inspectStudio(target, call)).toEqual({ models: [], rejected: 0, issue: 'missingPath' });
});

it('does not execute Luau if a file is replaced, changes mode, goes online or has conflicting state', async () => {
  for (const change of [{ id: 'different' }, { file: 'Renamed.rbxl' }, { mode: 'Play' }, { persistedToCloud: true }]) {
    const call = mockStudio(listing({ ...edit, ...change }));
    await expect(inspectStudio(target, call)).rejects.toThrow('Studio unavailable');
    expect(call.mock.calls.every(([name]) => name === 'list_roblox_studios')).toBe(true);
  }
  for (const mode of ['Current Studio Mode: Play', 'Not Current Studio Mode: Edit',
    'Current Studio Mode: Edit\nCurrent Studio Mode: Play', 'Current Studio Mode: Editing']) {
    const call = mockStudio(listing(edit), mode);
    await expect(inspectStudio(target, call)).rejects.toThrow('Studio unavailable');
    expect(call.mock.calls.map(([name]) => name)).toEqual(['list_roblox_studios', 'get_studio_state']);
  }
});

it('preserves geometry and texture bytes in plain and Zstd snapshots, discards untrusted fields and tracks content revisions', () => {
  const result = parseStudioModels(compressed(encoded));
  expect(result).toEqual(parseStudioModels(encoded));
  expect(result).toMatchObject({
    rejected: 1, missingTextures: 1, models: [{
      id: 'studio:harbor', source: 'studio', name: 'Harbor', skipped: 2, data: { kind: 'parts', parts: [part, textured] },
    }],
  });
  const changed = (extra: object) => parseStudioModels(JSON.stringify({ ...snapshot,
    models: [{ ...model, source: 'project', revision: 'forged', parts: [{ ...part, ...extra }, textured] }],
  }));
  expect(changed({ uri: 'https://invalid.example/', code: 'ignored' })).toEqual(result);
  expect(changed({ transparency: .4 }).models[0]?.revision).not.toEqual(result.models[0]?.revision);
});

it('distinguishes an empty folder from malformed, oversized, truncated and invalid compressed replies', async () => {
  const empty = JSON.stringify({ ...snapshot, models: [] });
  expect(await inspectStudio(target, mockStudio(undefined, undefined, empty))).toEqual({
    models: [], rejected: 1, missingTextures: 1, issue: 'empty',
  });
  for (const reply of ['{', '{}', 'zstd:!!!!', 'zstd:AAAA', encoded + '... (truncated)', encoded + ' '.repeat(100_000),
    compressed(encoded + ' '.repeat(4 * 1024 * 1024))]) {
    const result = await inspectStudio(target, mockStudio(undefined, undefined, reply));
    expect(result).toEqual({ models: [], rejected: 0, issue: 'invalid' });
  }
});

it('rejects a whole snapshot for duplicate normalized names, unsafe labels, invisible objects or invalid component data', () => {
  const invalidParts = [
    { shape: 'Script' }, { transparency: 1 }, { color: [0, 1.5, 255] }, { size: [0, 1, 2] },
    { cf: [1, 2, 3, 1.1, ...part.cf.slice(4)] },
    ...[{ positions: [0, 0, 0] }, { pixels: [0, 1, 2] }, { pixels: [-1, 1, 2, 3] },
      { uv: undefined }, { width: 0 }, { height: 1025 }].map(change => ({ shape: 'Mesh', mesh: { ...mesh, ...change } })),
  ];
  const valid = { ...model, name: 'Café' };
  const invalid = [
    { name: ' CAFE\u0301 ' }, { name: ' ' }, { name: '\u202eSpoof' }, { name: 'https://invalid.example/' },
    { name: 'x'.repeat(111) }, { skipped: -1 }, { skipped: 256 }, { parts: [] },
    ...invalidParts.map(change => ({ parts: [{ ...part, ...change }] })),
  ];
  for (const change of invalid) {
    const raw = JSON.stringify({ ...snapshot, models: [valid, { ...model, ...change }] });
    expect(() => parseStudioModels(raw)).toThrow();
  }
});

it('enforces combined model, face and texture pixel limits even for highly compressible responses', () => {
  expect(() => parseStudioModels(JSON.stringify({ ...snapshot, skippedModels: 16 }))).toThrow();
  const faces = { ...textured, mesh: { positions: Array(6001 * 9).fill(0) } };
  const texture = { ...textured, mesh: { ...mesh, width: 256, height: 129, pixels: Array(256 * 129 * 4).fill(255) } };
  for (const entry of [faces, texture]) {
    const payload = (parts: unknown[]) => compressed(JSON.stringify({ ...snapshot, models: [{ ...model, parts }] }));
    expect(parseStudioModels(payload([entry])).models).toHaveLength(1);
    expect(() => parseStudioModels(payload([entry, entry]))).toThrow();
  }
});
