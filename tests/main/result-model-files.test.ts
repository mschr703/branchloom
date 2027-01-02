import { linkSync, mkdirSync, mkdtempSync, rmSync, symlinkSync, truncateSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { crc32 } from 'node:zlib';
import { Mesh, MeshStandardMaterial, TorusKnotGeometry } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { readDraftModel, readProjectModels } from '../../src/main/result-model-files';
import { loadModel } from '../../src/renderer/components/result-model-scene';

const png = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');
const jpeg = '/9j/4AAQSkZJRgABAQEAYABgAAD/2wBDAAMCAgMCAgMDAwMEAwMEBQgFBQQEBQoHBwYIDAoMDAsKCwsNDhIQDQ4RDgsLEBYQERMUFRUVDA8XGBYUGBIUFRT/2wBDAQMEBAUEBQkFBQkUDQsNFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBQUFBT/wAARCAABAAEDASIAAhEBAxEB/8QAHwAAAQUBAQEBAQEAAAAAAAAAAAECAwQFBgcICQoL/8QAtRAAAgEDAwIEAwUFBAQAAAF9AQIDAAQRBRIhMUEGE1FhByJxFDKBkaEII0KxwRVS0fAkM2JyggkKFhcYGRolJicoKSo0NTY3ODk6Q0RFRkdISUpTVFVWV1hZWmNkZWZnaGlqc3R1dnd4eXqDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uHi4+Tl5ufo6erx8vP09fb3+Pn6/8QAHwEAAwEBAQEBAQEBAQAAAAAAAAECAwQFBgcICQoL/8QAtREAAgECBAQDBAcFBAQAAQJ3AAECAxEEBSExBhJBUQdhcRMiMoEIFEKRobHBCSMzUvAVYnLRChYkNOEl8RcYGRomJygpKjU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6goOEhYaHiImKkpOUlZaXmJmaoqOkpaanqKmqsrO0tba3uLm6wsPExcbHyMnK0tPU1dbX2Nna4uPk5ebn6Onq8vP09fb3+Pn6/9oADAMBAAIRAxEAPwD8qqKKKAP/2Q==';

const roots: string[] = [];
afterEach(() => {
  vi.unstubAllGlobals();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

function project() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-model-'));
  roots.push(root);
  return { root, preview: join(root, 'BranchloomPreview') };
}

// Indexed curved surface with 2,560 triangles, interleaved vertices, UVs,
// a separate index buffer, a transformed child node and a PBR texture.
function fixture() {
  const { root, preview } = project();
  const dir = join(preview, 'Shapes');
  mkdirSync(join(dir, 'textures'), { recursive: true });
  const geometry = new TorusKnotGeometry(1, .3, 80, 16);
  geometry.computeBoundingBox();
  const position = geometry.getAttribute('position');
  const normal = geometry.getAttribute('normal');
  const uv = geometry.getAttribute('uv');
  const count = position.count;
  const vertices = Buffer.alloc(count * 32);
  for (let i = 0; i < count; i++) {
    const values = [position.getX(i), position.getY(i), position.getZ(i),
      normal.getX(i), normal.getY(i), normal.getZ(i), uv.getX(i), uv.getY(i)];
    values.forEach((value, j) => vertices.writeFloatLE(value, i * 32 + j * 4));
  }
  const indices = Buffer.from(geometry.index!.array.buffer);
  const doc = {
    asset: { version: '2.0' },
    scene: 0, scenes: [{ nodes: [0] }], nodes: [{ children: [1] }, { name: 'Knot', mesh: 0, translation: [1, 2, 3] }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 2 }, indices: 3, material: 0 }] }],
    buffers: [{ uri: './vertices.bin', byteLength: vertices.length }, { uri: 'faces.bin', byteLength: indices.length }],
    bufferViews: [{ buffer: 0, byteLength: vertices.length, byteStride: 32 }, { buffer: 1, byteLength: indices.length }],
    accessors: [
      { bufferView: 0, componentType: 5126, count, type: 'VEC3', min: geometry.boundingBox!.min.toArray(), max: geometry.boundingBox!.max.toArray() },
      { bufferView: 0, byteOffset: 12, componentType: 5126, count, type: 'VEC3' },
      { bufferView: 0, byteOffset: 24, componentType: 5126, count, type: 'VEC2' },
      { bufferView: 1, componentType: 5123, count: geometry.index!.count, type: 'SCALAR' },
    ],
    materials: [{ pbrMetallicRoughness: { baseColorTexture: { index: 0 }, metallicFactor: .6, roughnessFactor: .25 } }],
    textures: [{ source: 0 }], images: [{ uri: 'textures/coated%20metal.png' }],
  };
  const path = join(dir, 'Knot.gltf');
  const texture = join(dir, 'textures', 'coated metal.png');
  const save = () => writeFileSync(path, JSON.stringify(doc));
  writeFileSync(join(dir, 'vertices.bin'), vertices);
  writeFileSync(join(dir, 'faces.bin'), indices);
  writeFileSync(texture, png);
  save();
  return { root, preview, dir, texture, doc, save, path, vertices, indices };
}

it('opens a real interleaved mesh through the viewer with its original transform, indices, UVs and embedded PBR map', async () => {
  const f = fixture();
  const fetch = vi.fn();
  const close = vi.fn();
  const decode = vi.fn(async (_image: Blob) => ({ width: 1, height: 1, close }));
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('createImageBitmap', decode);
  const { models, rejected } = await readProjectModels(f.root);
  expect(rejected).toBe(0);
  expect(models).toHaveLength(1);
  const model = models[0]!;
  expect(model).toMatchObject({ id: 'project:Shapes/Knot.gltf', name: 'Shapes/Knot', source: 'project', skipped: 0 });
  if (model.data.kind !== 'glb') throw Error();
  const glb = Buffer.from(model.data.bytes);
  const json = glb.toString('utf8', 20, 20 + glb.readUInt32LE(12));
  expect(json).not.toContain('"uri"');
  expect(JSON.parse(json).buffers).toHaveLength(1);
  const view = await loadModel(model.data);
  try {
    const knot = view.root.getObjectByName('Knot') as Mesh;
    expect(knot).toBeInstanceOf(Mesh);
    expect(knot.position.toArray()).toEqual([1, 2, 3]);
    expect(knot.geometry.index?.count).toBe(7680);
    expect(knot.geometry.getAttribute('normal').count).toBe(1377);
    expect(knot.geometry.getAttribute('uv').getY(16)).toBeCloseTo(1);
    expect(knot.material).toBeInstanceOf(MeshStandardMaterial);
    const material = knot.material as MeshStandardMaterial;
    expect(material.metalness).toBe(.6);
    expect(material.roughness).toBe(.25);
    expect(material.map).toBeTruthy();
    expect(Buffer.from(await decode.mock.calls[0]![0].arrayBuffer())).toEqual(png);
    expect(fetch).not.toHaveBeenCalled();
  } finally { view.dispose(); }
  expect(close).toHaveBeenCalledOnce();
  writeFileSync(join(f.preview, 'Embedded.GLB'), glb);
  writeFileSync(f.texture, Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR4nGP4/x8AAwAB//wl3FEAAAAASUVORK5CYII=', 'base64'));
  const next = await readProjectModels(f.root);
  expect(next.models[0]?.revision).toEqual(model.revision);
  expect(next.models[1]?.id).toBe(model.id);
  expect(next.models[1]?.revision).not.toEqual(model.revision);
});

it('packs data URIs with JPEG and binary content and rejects a truncated binary container', async () => {
  const f = fixture();
  f.doc.buffers[0]!.uri = 'data:application/octet-stream;base64,' + f.vertices.toString('base64');
  f.doc.images[0]!.uri = 'data:image/jpeg;base64,' + jpeg;
  f.save();
  const model = (await readProjectModels(f.root)).models[0]!;
  expect(model).toBeDefined();
  if (model.data.kind !== 'glb') throw Error();
  writeFileSync(join(f.dir, 'broken.glb'), model.data.bytes.subarray(0, -4));
  expect(await readProjectModels(f.root)).toMatchObject({ models: [{ id: model.id }], rejected: 1 });
});

it('rejects broken PNG chunks and counts the pixel budget across textures sharing a large image', async () => {
  const f = fixture();
  const broken = Buffer.from(png);
  broken[42] = broken[42]! ^ 1;
  writeFileSync(f.texture, broken);
  expect(await readProjectModels(f.root)).toEqual({ models: [], rejected: 1 });
  const large = Buffer.from(jpeg, 'base64');
  const header = large.indexOf(Buffer.from([0xff, 0xc0]));
  expect(header).toBeGreaterThan(0);
  large.writeUInt16BE(4096, header + 5);
  large.writeUInt16BE(4096, header + 7);
  f.doc.images[0]!.uri = 'data:image/jpeg;base64,' + large.toString('base64');
  f.doc.textures.push({ source: 0 });
  f.save();
  expect(await readProjectModels(f.root)).toEqual({ models: [], rejected: 1 });
});

it('resolves an alias above the trusted folder without accepting a linked folder or asset', async () => {
  const { root } = project();
  const actual = join(root, 'storage'), alias = join(root, 'alias');
  const folder = join(actual, 'checkout');
  mkdirSync(join(folder, 'assets'), { recursive: true });
  const dir = process.platform === 'win32' ? 'junction' : 'dir';
  symlinkSync(actual, alias, dir);
  symlinkSync(folder, join(root, 'other'), dir);
  symlinkSync(join(folder, 'assets'), join(folder, 'linked'), dir);
  const part = ['Box', '28a077', 2, 1, 3, 0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  writeFileSync(join(folder, 'assets', 'chair.json'), JSON.stringify([[part]]));
  const selected = join(alias, 'checkout');
  const name = 'assets/chair.json';
  await expect(readDraftModel(selected, name)).resolves.toMatchObject([{ draftFile: name }]);
  await expect(readDraftModel(join(root, 'other'), name)).rejects.toThrow();
  await expect(readDraftModel(selected, 'linked/chair.json')).rejects.toThrow();
});

it('only reads the selected self-contained model and leaves the rest of the folder alone', async () => {
  const { root } = project();
  const part = ['Test', 'abcdef', 1, 2, 1, 2, 3, 0, 1, 0, 0, 0, 1, 0, 0, 0, 1];
  const html = '<script>const frames=' + JSON.stringify([[part]]) + '; throw Error("not executable")</script>';
  mkdirSync(join(root, 'assets'));
  const name = 'assets/desk.htm';
  writeFileSync(join(root, name), html);
  expect((await readProjectModels(root)).models).toEqual([]);
  const [model] = await readDraftModel(root, name);
  expect(model).toMatchObject({ draftFile: name, source: 'project', data: { kind: 'parts',
    parts: [{ shape: 'Block', color: [171, 205, 239] }] } });
  expect(JSON.stringify(model)).not.toContain('executable');
  for (const path of ['../desk.htm', 'assets/../assets/desk.htm', 'assets\\desk.htm', 'C:/desk.htm', 'assets/desk.htm:stream.json'])
    await expect(readDraftModel(root, path)).rejects.toThrow();
  linkSync(join(root, name), join(root, 'also.htm'));
  await expect(readDraftModel(root, name)).rejects.toThrow();
  writeFileSync(join(root, 'large.json'), ' '.repeat(256 * 1024 + 1));
  await expect(readDraftModel(root, 'large.json')).rejects.toThrow();
});

it('ignores files elsewhere and does not create preview folders or follow junctions and hard links', async () => {
  const f = fixture();
  const other = project();
  writeFileSync(join(other.root, 'outside.gltf'), JSON.stringify(f.doc));
  expect(await readProjectModels(other.root)).toEqual({ models: [], rejected: 0 });
  symlinkSync(f.preview, other.preview, process.platform === 'win32' ? 'junction' : 'dir');
  expect(await readProjectModels(other.root)).toEqual({ models: [], rejected: 1 });
  linkSync(f.texture, join(other.root, 'hidden.png'));
  expect(await readProjectModels(f.root)).toEqual({ models: [], rejected: 1 });
  linkSync(f.path, join(other.root, 'copy.gltf'));
  expect(await readProjectModels(f.root)).toEqual({ models: [], rejected: 1 });
});

it('rejects escaping paths, network or device URLs, invalid MIME types, linked resource directories and codec extensions', async () => {
  const f = fixture();
  writeFileSync(join(f.preview, 'metal.png'), png);
  symlinkSync(join(f.dir, 'textures'), join(f.dir, 'link'), process.platform === 'win32' ? 'junction' : 'dir');
  const invalid = ['../metal.png', '%2e%2e%2fmetal.png', '..\\metal.png', 'file:///secret.png', 'https://invalid.example/a.png',
    '//host/image.png', 'link/coated%20metal.png', 'data:image/svg+xml;base64,QQ==', 'NUL.png', 'textures/coated%20metal.png:stream'];
  for (const [i, uri] of invalid.entries()) {
    writeFileSync(join(f.dir, i + '.gltf'), JSON.stringify({ ...f.doc, images: [{ uri }] }));
  }
  writeFileSync(join(f.dir, 'remote.gltf'), JSON.stringify({ ...f.doc, buffers: [{ uri: 'https://invalid.example/a.bin', byteLength: 4 }] }));
  writeFileSync(join(f.dir, 'codec.gltf'), JSON.stringify({ ...f.doc, extensionsUsed: ['EXT_meshopt_compression'] }));
  const result = await readProjectModels(f.root);
  expect(result.models.map(model => model.id)).toEqual(['project:Shapes/Knot.gltf']);
  expect(result.rejected).toBe(invalid.length + 3);
});

it('bounds buffer views, sparse or invalid accessors, indices, non-finite vertices and texture dimensions', async () => {
  const f = fixture();
  const bad = [
    { ...f.doc, bufferViews: [{ buffer: 0, byteLength: f.vertices.length + 1 }, f.doc.bufferViews[1]] },
    { ...f.doc, accessors: [{ ...f.doc.accessors[0], count: 1e9 }, ...f.doc.accessors.slice(1)] },
    { ...f.doc, accessors: [{ ...f.doc.accessors[0], sparse: {} }, ...f.doc.accessors.slice(1)] },
    { ...f.doc, textures: [{ source: 5 }] },
    { ...f.doc, nodes: [{ mesh: 0, children: [0] }] },
    { ...f.doc, nodes: Array.from({ length: 2049 }, () => ({ mesh: 0 })) },
    { ...f.doc, nodes: Array.from({ length: 196 }, () => ({ mesh: 0 })), scenes: [{ nodes: Array.from({ length: 196 }, (_, i) => i) }] },
  ];
  for (const [i, doc] of bad.entries()) writeFileSync(join(f.dir, i + '.gltf'), JSON.stringify(doc));
  expect(await readProjectModels(f.root)).toMatchObject({ models: [{ id: 'project:Shapes/Knot.gltf' }], rejected: bad.length });
  const broken = Buffer.from(f.indices);
  broken.writeUInt16LE(65535);
  writeFileSync(join(f.dir, 'faces.bin'), broken);
  expect((await readProjectModels(f.root)).models).toHaveLength(0);
  writeFileSync(join(f.dir, 'faces.bin'), f.indices);
  const nan = Buffer.from(f.vertices);
  nan.writeFloatLE(NaN);
  writeFileSync(join(f.dir, 'vertices.bin'), nan);
  expect((await readProjectModels(f.root)).models).toHaveLength(0);
  writeFileSync(join(f.dir, 'vertices.bin'), f.vertices);
  const huge = Buffer.from(png);
  huge.writeUInt32BE(50000, 16);
  huge.writeUInt32BE(crc32(huge.subarray(12, 29)), 29);
  writeFileSync(f.texture, huge);
  expect((await readProjectModels(f.root)).models).toHaveLength(0);
});

it('limits JSON, binary size and the number of models per snapshot', async () => {
  const f = fixture();
  truncateSync(f.path, 4 * 1024 * 1024 + 1);
  const binary = join(f.dir, 'oversize.glb');
  writeFileSync(binary, '');
  truncateSync(binary, 24 * 1024 * 1024 + 1);
  expect(await readProjectModels(f.root)).toEqual({ models: [], rejected: 2 });
  for (let i = 0; i < 13; i++) writeFileSync(join(f.dir, i + '.gltf'), JSON.stringify(f.doc));
  const result = await readProjectModels(f.root);
  expect(result.models).toHaveLength(12);
  expect(result.rejected).toBe(3);
});
