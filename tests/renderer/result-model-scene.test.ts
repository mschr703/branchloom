import { Box3, Mesh, Vector3 } from 'three';
import { afterEach, expect, it, vi } from 'vitest';
import { createModelScene, loadModel } from '../../src/renderer/components/result-model-scene';
import type { ResultPart } from '../../src/shared/result-models';

afterEach(() => vi.unstubAllGlobals());

const base: ResultPart = {
  shape: 'Block', size: [2, 4, 2], cf: [3, 5, 6, 1, 0, 0, 0, 1, 0, 0, 0, 1], color: [128, 0, 255], transparency: 0,
};

it('places Studio primitives with their local dimensions, rotation, colors and opacity', async () => {
  const view = await loadModel({ kind: 'parts', parts: [
    { ...base, shape: 'Cylinder', cf: [1, 3, 0, 0, -1, 0, 1, 0, 0, 0, 0, 1] },
    { ...base, shape: 'Ball', transparency: .3 }, base, base,
  ] });
  const meshes: Mesh[] = [];
  view.root.traverse(node => { if (node instanceof Mesh) meshes.push(node); });
  expect(meshes).toHaveLength(4);
  expect(meshes[0]!.position.toArray()).toEqual([1, 3, 0]);
  expect(meshes[0]!.quaternion.z).toBeCloseTo(Math.SQRT1_2);
  const localSize = new Vector3();
  meshes[0]!.geometry.boundingBox!.getSize(localSize);
  expect(localSize.toArray()).toEqual([1, 1, 1]);
  expect(meshes[1]!.material).toMatchObject({ transparent: true, opacity: .7, depthWrite: false });
  expect(meshes[1]!.castShadow).toBe(false);
  expect(meshes[2]!.geometry).toBe(meshes[3]!.geometry);
  const bounds = new Box3().setFromObject(view.root);
  expect(bounds.getCenter(new Vector3()).length()).toBeCloseTo(0);
  expect(Math.max(...bounds.getSize(new Vector3()).toArray())).toBeCloseTo(4);
  expect(bounds.min.y).toBeCloseTo(view.ground);
  const dispose = vi.spyOn(meshes[2]!.geometry, 'dispose');
  view.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

it('does not scale Studio mesh vertices twice, and releases the RGBA texture', async () => {
  const mesh = { positions: [0, 0, 0, 2, 0, 0, 0, 1, 0], uv: [0, 0, 1, 0, 0, 1], width: 1, height: 1, pixels: [1, 2, 3, 255] };
  const view = await loadModel({ kind: 'parts', parts: [{ ...base, shape: 'Mesh', mesh }] });
  const object = view.root.getObjectByProperty('isMesh', true) as Mesh;
  expect(object.scale.toArray()).toEqual([1, 1, 1]);
  expect(Array.from(object.geometry.getAttribute('position').array)).toEqual(mesh.positions);
  expect(Array.from(object.geometry.getAttribute('uv').array)).toEqual(mesh.uv);
  expect(object.geometry.getAttribute('normal').getZ(0)).toBeCloseTo(1);
  expect(object.material.color.getHexString()).toBe('8000ff');
  expect(object.material.map.image.data).toEqual(new Uint8Array(mesh.pixels));
  const dispose = vi.spyOn(object.material.map, 'dispose');
  view.dispose();
  expect(dispose).toHaveBeenCalledOnce();
});

function triangle(overrides = {}) {
  const vertices = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const json = JSON.stringify({
    asset: { version: '2.0' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ mesh: 0 }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }], buffers: [{ byteLength: 36 }],
    bufferViews: [{ buffer: 0, byteLength: 36 }],
    accessors: [{ bufferView: 0, componentType: 5126, count: 3, type: 'VEC3', min: [0, 0, 0], max: [1, 1, 0] }],
    ...overrides,
  });
  const length = Math.ceil(json.length / 4) * 4;
  const bytes = Buffer.alloc(length + 28 + vertices.byteLength);
  bytes.write('glTF'); bytes.writeUInt32LE(2, 4); bytes.writeUInt32LE(bytes.length, 8);
  bytes.writeUInt32LE(length, 12); bytes.write('JSON', 16); bytes.write(json.padEnd(length), 20);
  bytes.writeUInt32LE(vertices.byteLength, 20 + length); bytes.write('BIN', 24 + length);
  Buffer.from(vertices.buffer).copy(bytes, 28 + length);
  return bytes;
}

it('reads embedded GLB geometry from only the supplied byte range', async () => {
  const bytes = triangle();
  const slice = Buffer.concat([Buffer.alloc(10), bytes, Buffer.alloc(20)]).subarray(10, 10 + bytes.length);
  const model = await loadModel({ kind: 'glb', bytes: slice });
  expect(model.ground).toBe(-2);
  model.dispose();
});

it.each(['https://example.invalid/asset', 'file:///asset', 'blob:unknown', 'data:image/png;base64,AA==', '../a.bin'])(
  'rejects a renderer-side buffer or image URL before any network access (%s)', async uri => {
    const fetch = vi.fn();
    vi.stubGlobal('fetch', fetch);
    for (const extra of [{ buffers: [{ byteLength: 36, uri }] }, { images: [{ uri }] }]) {
      await expect(loadModel({ kind: 'glb', bytes: triangle(extra) })).rejects.toThrow();
    }
    expect(fetch).not.toHaveBeenCalled();
  },
);

it('rejects empty or incomplete data rather than fabricating a shape', async () => {
  await expect(loadModel({ kind: 'parts', parts: [] })).rejects.toThrow();
  await expect(loadModel({ kind: 'parts', parts: [{ ...base, shape: 'Mesh' }] })).rejects.toThrow();
  await expect(loadModel({ kind: 'glb', bytes: new Uint8Array() })).rejects.toThrow();
});

const front = { x: 0, y: 0, yaw: 0, pitch: 0, zoom: 1, wire: false };

function softwareCanvas(size = 128) {
  let draw = () => {};
  vi.stubGlobal('window', { devicePixelRatio: 1 });
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} });
  vi.stubGlobal('requestAnimationFrame', (fn: () => void) => { draw = fn; return 1; });
  vi.stubGlobal('cancelAnimationFrame', vi.fn());
  const ctx = {
    createImageData: (width: number, height: number) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }),
    putImageData: vi.fn(), clearRect: vi.fn(), beginPath: vi.fn(), closePath: vi.fn(), moveTo: vi.fn(),
    lineTo: vi.fn(), stroke: vi.fn(), save: vi.fn(), restore: vi.fn(), fill: vi.fn(),
  };
  const labels = vi.fn();
  const axes = { getContext: () => ({ ...ctx, clearRect: vi.fn(), setTransform: vi.fn(), arc: vi.fn(), fillText: labels }) } as unknown as HTMLCanvasElement;
  const getContext = vi.fn((name: string) => name === '2d' ? ctx : null);
  const canvas = {
    clientWidth: size, clientHeight: size, getContext, addEventListener: vi.fn(), removeEventListener: vi.fn(),
  } as unknown as HTMLCanvasElement;
  const error = vi.fn();
  const frame = () => {
    draw();
    return ctx.putImageData.mock.calls.at(-1)?.[0] as ImageData;
  };
  return { canvas, axes, ctx, labels, getContext, error, frame };
}

it('keeps WebGL mandatory except for opted-in opaque block drafts, even on reselection', async () => {
  const { canvas, axes, getContext, ctx, error, frame } = softwareCanvas();
  expect(() => createModelScene(canvas, axes, front, error)).toThrow();
  expect(getContext.mock.calls.map(call => call[0])).toEqual(['webgl2']);
  const scene = createModelScene(canvas, axes, front, error, undefined, true);
  await scene.select({ kind: 'parts', parts: Array(256).fill(base) });
  frame();
  expect(error).not.toHaveBeenCalled();
  const rejected: ResultPart[][] = [
    [], Array(257).fill(base), [base, { ...base, shape: 'Ball' }], [{ ...base, shape: 'Cylinder' }],
    [{ ...base, transparency: .01 }], [{ ...base, mesh: { positions: [] } }], [{ ...base, shape: 'Mesh' }],
  ];
  for (const parts of rejected) await scene.select({ kind: 'parts', parts });
  await scene.select({ kind: 'glb', bytes: triangle() });
  expect(error).toHaveBeenCalledTimes(rejected.length + 1);
  expect(ctx.clearRect).toHaveBeenCalledTimes(rejected.length + 1);
  expect(ctx.putImageData).toHaveBeenCalledOnce();
  scene.dispose();
});

it('projects the fitted blocks with the same camera and hides rear faces regardless of input order', async () => {
  const { canvas, axes, labels, ctx, error, frame } = softwareCanvas();
  const scene = createModelScene(canvas, axes, front, error, undefined, true);
  const red = { ...base, color: [255, 0, 0] };
  const blue = { ...base, cf: [3, 5, 3, 1, 0, 0, 0, 1, 0, 0, 0, 1], color: [0, 0, 255] };
  const pixel = (picture: ImageData, x = 64, y = 64) => {
    const i = 4 * (y * picture.width + x);
    return Array.from(picture.data.slice(i, i + 4));
  };
  for (const parts of [[red, blue], [blue, red]]) {
    await scene.select({ kind: 'parts', parts });
    const image = frame();
    expect(pixel(image)[0]).toBeGreaterThan(0);
    expect(pixel(image).slice(1)).toEqual([0, 0, 255]);
    expect(pixel(image, 88)[3]).toBe(0);
  }
  expect(labels.mock.calls.map(call => call[0]).slice(0, 3).sort()).toEqual(['X', 'Y', 'Z']);
  scene.update({ ...front, yaw: Math.PI, zoom: 2 });
  const back = pixel(frame(), 88);
  expect(back[2]).toBeGreaterThan(0);
  expect(back[0]).toBe(0);
  scene.update({ ...front, x: 5 });
  expect(pixel(frame())[3]).toBe(0);
  await scene.select({ kind: 'parts', parts: [{ ...red, cf: [3, 5, 6, 0, -1, 0, 1, 0, 0, 0, 0, 1] }] });
  scene.update(front);
  const rotated = frame();
  expect(pixel(rotated, 94)[3]).toBe(255);
  expect(pixel(rotated, 64, 94)[3]).toBe(0);
  ctx.stroke.mockClear();
  ctx.putImageData.mockClear();
  scene.update({ ...front, wire: true });
  frame();
  expect(ctx.stroke.mock.calls.length).toBeGreaterThan(3);
  expect(ctx.putImageData).not.toHaveBeenCalled();
  expect(error).not.toHaveBeenCalled();
  scene.dispose();
});

it('bounds software rendering on oversized viewports and draws the ground when looking down', async () => {
  const { canvas, axes, ctx, error, frame } = softwareCanvas(8192);
  const scene = createModelScene(canvas, axes, { ...front, pitch: .4 }, error, undefined, true);
  await scene.select({ kind: 'parts', parts: [base] });
  const image = frame();
  expect(image.width * image.height).toBeLessThanOrEqual(1_048_576);
  expect(ctx.save).toHaveBeenCalledOnce();
  expect(ctx.restore).toHaveBeenCalledOnce();
  expect(error).not.toHaveBeenCalled();
  scene.dispose();
});
