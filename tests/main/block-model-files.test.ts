import * as T from 'three';
import { expect, it } from 'vitest';
import { packProjectGlb } from '../../src/main/result-model-glb';
import { loadModel } from '../../src/renderer/components/result-model-scene';
import { modelSize, type ModelPart, type ModelShape, type Vec } from '../../src/shared/block-model';
import { modelGlb } from '../../src/shared/block-model-glb';
import { modelRbxmx } from '../../src/shared/block-model-roblox';

const part = (more: Partial<ModelPart> = {}): ModelPart => ({ name: 'Kiste', shape: 'block', size: [4, 2, 6], at: [0, 1, 0], turn: [0, 0, 0], color: '#aa3322', look: 'plain', mirror: false, ...more });
const refuses = () => { throw new Error('reads nothing else'); };
/** The way every model takes to the window, with all of its checks. */
async function seen(parts: ModelPart[]) {
  const { root } = await loadModel({ kind: 'glb', bytes: await packProjectGlb(Buffer.from(modelGlb('Hütte', parts)), true, refuses) }), found: T.Mesh[] = [];
  root.scale.setScalar(1); root.updateMatrixWorld(true);
  root.traverse(node => { if (node instanceof T.Mesh) found.push(node); });
  const size = new T.Box3().setFromObject(root).getSize(new T.Vector3());
  return { meshes: found, size: size.toArray().map(value => Math.round(value * 10) / 10) };
}
/** Where a ray from far away meets this shape first. */
const meets = (mesh: T.Mesh, from: Vec, to: Vec) => new T.Raycaster(new T.Vector3(...from), new T.Vector3(...to).sub(new T.Vector3(...from)).normalize()).intersectObject(mesh)[0]?.point.toArray();

it('builds a file that passes every check and keeps each part with its name', async () => {
  const parts = [part({ name: 'Boden', size: [10, 1, 10], at: [0, 0.5, 0], color: '#808080' }), part({ name: 'Säule', shape: 'cylinder', size: [1, 8, 1], at: [3, 5, 3], mirror: true, look: 'metal' }), part({ name: 'Lampe', shape: 'ball', size: [2, 2, 2], at: [0, 2, 0], color: '#ffcc66', look: 'glow' }),
    part({ name: 'Dach', shape: 'wedge', size: [10, 3, 10], at: [0, 10.5, 0], look: 'glass' })], { meshes, size } = await seen(parts);
  expect(size).toEqual(modelSize(parts));
  expect(size).toEqual([10, 12, 10]);
  expect(meshes.map(({ name }) => name.replace(/_\d+$/, ''))).toEqual(['Boden', 'Säule', 'Säule', 'Lampe', 'Dach']);
  const [floor, post, , lamp, roof] = meshes.map(({ material }) => material as T.MeshStandardMaterial);
  expect(floor!.color.getHexString()).toBe('808080');
  expect(lamp!.color.r).toBeCloseTo(lamp!.emissive.r / 8, 5);
  expect([post!.metalness > 0, lamp!.emissive.getHexString(), roof!.transparent, roof!.opacity]).toEqual([true, 'ffcc66', true, 0.45]);
});

it('shows every shape from outside, where it really is', async () => {
  const one = async (shape: ModelShape, more: Partial<ModelPart> = {}) => (await seen([part({ shape, size: [2, 2, 2], at: [0, 1, 0], ...more })])).meshes[0]!, ways: Vec[] = [[1, 0, 0], [-1, 0, 0], [0, 1, 0], [0, -1, 0], [0, 0, 1], [0, 0, -1]];
  for (const shape of ['block', 'ball', 'cylinder'] as const) { const mesh = await one(shape);
    for (const way of ways) expect(meets(mesh, way.map(value => value * 9) as Vec, [0, 0, 0])!.map(value => Math.round(value * 100) / 100 || 0), `${shape} ${way}`).toEqual(way); }
  // A wedge is high at its back, and its slope looks to the front.
  const wedge = await one('wedge');
  expect(meets(wedge, [0, 9, -0.9], [0, 0, -0.9])![1]).toBeCloseTo(0.9);
  expect(meets(wedge, [0, 9, 0.9], [0, 0, 0.9])![1]).toBeCloseTo(-0.9);
  for (const from of [[9, -0.5, -0.5], [-9, -0.5, -0.5], [0, -9, 0], [0, 0, -9], [0, 0, 9]] as Vec[]) expect(meets(wedge, from, [0, -0.5, -0.5])).toBeDefined();
  // Rounded corners: nothing at the corner of the box around it.
  expect(meets(await one('cylinder'), [0.95, 9, 0.95], [0.95, 0, 0.95])).toBeUndefined();
  const lying = await one('cylinder', { size: [2, 6, 2], turn: [0, 0, 90] });
  expect(meets(lying, [9, 0, 0], [0, 0, 0])![0]).toBeCloseTo(3);
});

/** What Roblox Studio reads: its own shapes, with a wedge that is high at +z and a cylinder along x. */
function studio(text: string) {
  const { DOMParser } = globalThis as { DOMParser?: unknown };
  expect(DOMParser).toBeUndefined();
  return [...text.matchAll(/<Item class="Part"[\s\S]*?<\/Item>/g)].map(([item]) => {
    const value = (tag: string) => Number(new RegExp(`<${tag}>([^<]+)</${tag}>`).exec(item)![1]), named = (name: string) => new RegExp(`name="${name}">([\\s\\S]*?)</`).exec(item)![1]!;
    const at = new T.Vector3(value('X'), value('Y'), value('Z')), rows = [0, 1, 2].flatMap(row => [0, 1, 2].map(column => value(`R${row}${column}`)));
    const size = [.../name="size"><X>([^<]+)<\/X><Y>([^<]+)<\/Y><Z>([^<]+)</.exec(item)!].slice(1).map(Number) as Vec;
    const matrix = new T.Matrix4().set(rows[0]!, rows[1]!, rows[2]!, at.x, rows[3]!, rows[4]!, rows[5]!, at.y, rows[6]!, rows[7]!, rows[8]!, at.z, 0, 0, 0, 1);
    return { name: named('Name'), shape: Number(named('shape')), color: Number(named('Color3uint8')), material: Number(named('Material')), clear: Number(named('Transparency')), size, matrix };
  });
}

it('writes the same model as parts for Roblox Studio, with its front along −z', async () => {
  const parts = [part({ name: 'Rampe "A" & <B>', shape: 'wedge', size: [2, 4, 6], at: [5, 2, 3], turn: [10, 35, 20] }), part({ name: 'Rad', shape: 'cylinder', size: [3, 1, 3], at: [4, 3, -2], turn: [0, 15, 90], mirror: true, look: 'metal' }),
    part({ name: 'Wand', size: [1, 5, 2], at: [-3, 2, 1], turn: [0, 25, 0], look: 'glass' }), part({ name: 'Licht', shape: 'ball', size: [1, 1, 1], look: 'glow', color: '#ffffff' })];
  const text = modelRbxmx('Hütte', parts), found = studio(text), { meshes } = await seen(parts);
  expect(text.startsWith('<roblox version="4">')).toBe(true);
  expect(text).toContain('<string name="Name">Hütte</string>');
  expect(found.map(({ name }) => name)).toEqual(['Rampe &#34;A&#34; &#38; &#60;B&#62;', 'Rad', 'Rad', 'Wand', 'Licht']);
  expect(found.map(({ shape, material, clear }) => [shape, material, clear])).toEqual([[3, 272, 0], [2, 1088, 0], [2, 1088, 0], [1, 1568, 0.5], [0, 288, 0]]);
  expect([found[0]!.color, found[4]!.color]).toEqual([0xffaa3322, 0xffffffff]);
  expect(text.match(/<bool name="Anchored">true<\/bool>/g)).toHaveLength(5);
  // The corners of every part, seen from both files. Half a turn lies between them.
  const middle = new T.Vector3(0, new T.Box3().setFromObject(meshes[0]!.parent!).min.y, 0);
  found.forEach(({ shape, size, matrix }, at) => {
    const corners = (shape === 3 ? [[-1, -1, -1], [1, -1, -1], [-1, -1, 1], [1, -1, 1], [-1, 1, 1], [1, 1, 1]] : shape === 2 ? [[-1, 0, 0], [1, 0, 0]] : [[0, 0, 0]]).map(corner => new T.Vector3(...corner.map((side, axis) => side * size[axis]! / 2) as Vec).applyMatrix4(matrix));
    const same = (shape === 3 ? [[-.5, -.5, .5], [.5, -.5, .5], [-.5, -.5, -.5], [.5, -.5, -.5], [-.5, .5, -.5], [.5, .5, -.5]] : shape === 2 ? [[0, -.5, 0], [0, .5, 0]] : [[0, 0, 0]]).map(corner => { const { x, y, z } = new T.Vector3(...corner as Vec).applyMatrix4(meshes[at]!.matrixWorld).sub(middle); return new T.Vector3(-x, y, -z); });
    for (const corner of same) expect(Math.min(...corners.map(other => other.distanceTo(corner))), `${at}`).toBeLessThan(0.001);
  });
});
