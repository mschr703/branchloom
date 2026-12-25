import { placed, type ModelLook, type ModelPart, type ModelShape, type PlacedPart, type Vec } from './block-model';

interface Surface { points: Vec[]; normals: Vec[]; corners: number[] }
const cross = ([ax, ay, az]: Vec, [bx, by, bz]: Vec): Vec => [ay * bz - az * by, az * bx - ax * bz, ax * by - ay * bx];
const minus = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const straight = (value: Vec): Vec => { const length = Math.hypot(...value); return value.map(part => part / length) as Vec; };

/** Flat faces, their corners in the order in which they are seen from outside, against the clock. */
function flat(faces: readonly Vec[][]): Surface {
  const all: Surface = { points: [], normals: [], corners: [] };
  for (const face of faces) {
    const first = all.points.length, normal = straight(cross(minus(face[1]!, face[0]!), minus(face[2]!, face[0]!)));
    for (const point of face) { all.points.push(point); all.normals.push(normal); }
    for (let at = 2; at < face.length; at++) all.corners.push(first, first + at - 1, first + at);
  }
  return all;
}
/** A net of points on something round. Row by row from the top, once around. */
function net(rows: number, columns: number, point: (row: number, share: number) => { at: Vec; normal: Vec }): Surface {
  const all: Surface = { points: [], normals: [], corners: [] };
  for (let row = 0; row <= rows; row++) for (let column = 0; column <= columns; column++) { const { at, normal } = point(row, column / columns * 2 * Math.PI); all.points.push(at); all.normals.push(normal); }
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) { const a = row * (columns + 1) + column, b = a + columns + 1; all.corners.push(a, b, a + 1, a + 1, b, b + 1); }
  return all;
}
const joined = (...all: Surface[]): Surface => all.reduce((one, next) => ({ points: [...one.points, ...next.points], normals: [...one.normals, ...next.normals], corners: [...one.corners, ...next.corners.map(corner => corner + one.points.length)] }));

const h = 0.5, ROUND = 28;
const ring = (y: number): Vec[] => Array.from({ length: ROUND }, (_, at) => { const turn = at / ROUND * 2 * Math.PI; return [Math.sin(turn) * h, y, Math.cos(turn) * h]; });
/** Each is one unit wide, high and deep, with its middle at zero. */
const surfaces: Record<ModelShape, () => Surface> = {
  block: () => flat([[[-h, -h, h], [h, -h, h], [h, h, h], [-h, h, h]], [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]], [[h, -h, h], [h, -h, -h], [h, h, -h], [h, h, h]],
    [[-h, -h, -h], [-h, -h, h], [-h, h, h], [-h, h, -h]], [[-h, h, h], [h, h, h], [h, h, -h], [-h, h, -h]], [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]]]),
  wedge: () => flat([[[-h, -h, h], [h, -h, h], [h, h, -h], [-h, h, -h]], [[h, -h, -h], [-h, -h, -h], [-h, h, -h], [h, h, -h]], [[-h, -h, -h], [h, -h, -h], [h, -h, h], [-h, -h, h]],
    [[h, -h, h], [h, -h, -h], [h, h, -h]], [[-h, -h, -h], [-h, -h, h], [-h, h, -h]]]),
  cylinder: () => joined(net(1, ROUND, (row, turn) => ({ at: [Math.sin(turn) * h, h - row, Math.cos(turn) * h], normal: [Math.sin(turn), 0, Math.cos(turn)] })), flat([ring(h), ring(-h).reverse()])),
  ball: () => net(14, ROUND, (row, turn) => { const fall = row / 14 * Math.PI, normal: Vec = [Math.sin(fall) * Math.sin(turn), Math.cos(fall), Math.sin(fall) * Math.cos(turn)]; return { at: normal.map(value => value * h) as Vec, normal }; }),
};

/** A colour on a screen is brighter than the light it stands for. */
const light = (hex: string, from: number) => { const value = Number.parseInt(hex.slice(from, from + 2), 16) / 255; return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4; };
function material(color: string, look: ModelLook) {
  const paint = [1, 3, 5].map(from => light(color, from));
  // What glows brings its own light. With all of the light around it on top, its colour would wash out.
  return { name: `${color} ${look}`, pbrMetallicRoughness: { baseColorFactor: [...look === 'glow' ? paint.map(value => value / 8) : paint, look === 'glass' ? 0.45 : 1], metallicFactor: look === 'metal' ? 0.45 : 0, roughnessFactor: look === 'metal' ? 0.35 : look === 'glass' ? 0.1 : 0.75 },
    ...(look === 'glass' && { alphaMode: 'BLEND' }), ...(look === 'glow' && { emissiveFactor: paint }) };
}

/** The finished file. Each part stays a piece of its own with its name, so that it can be changed later in any 3D program. */
export function modelGlb(name: string, parts: readonly ModelPart[]): Uint8Array {
  const pieces: Uint8Array[] = [], bufferViews: object[] = [], accessors: object[] = [], meshes: object[] = [], materials: object[] = [];
  let length = 0;
  const numbers = (values: Float32Array | Uint16Array, count: number, type: string, more: object) => {
    const bytes = new Uint8Array(values.buffer), whole = new Uint8Array(Math.ceil(bytes.length / 4) * 4);
    whole.set(bytes); pieces.push(whole);
    bufferViews.push({ buffer: 0, byteOffset: length, byteLength: bytes.length, target: type === 'VEC3' ? 34962 : 34963 });
    length += whole.length;
    return accessors.push({ bufferView: bufferViews.length - 1, componentType: type === 'VEC3' ? 5126 : 5123, count, type, ...more }) - 1;
  };
  const once = <Key, Value>(make: (key: Key) => Value) => { const known = new Map<Key, Value>(); return (key: Key) => { if (!known.has(key)) known.set(key, make(key)); return known.get(key)!; }; };
  const shape = once((key: ModelShape) => { const { points, normals, corners } = surfaces[key](); return { indices: numbers(new Uint16Array(corners), corners.length, 'SCALAR', {}),
    attributes: { POSITION: numbers(new Float32Array(points.flat()), points.length, 'VEC3', { min: [-h, -h, -h], max: [h, h, h] }), NORMAL: numbers(new Float32Array(normals.flat()), normals.length, 'VEC3', {}) } }; });
  const paint = once((key: string) => { const [color, look] = key.split(' ') as [string, ModelLook]; return materials.push(material(color, look)) - 1; });
  const mesh = once((key: string) => { const [of, color, look] = key.split(' ') as [ModelShape, string, ModelLook]; return meshes.push({ primitives: [{ ...shape(of), material: paint(`${color} ${look}`) }] }) - 1; });
  const nodes = placed(parts).map(({ name: called, shape: of, size, at, turn, color, look }: PlacedPart) => ({ name: called, mesh: mesh(`${of} ${color} ${look}`), translation: at, rotation: turn, scale: size }));

  const json = new TextEncoder().encode(JSON.stringify({ asset: { version: '2.0', generator: 'Branchloom' }, scene: 0, scenes: [{ nodes: [0] }], nodes: [{ name, children: nodes.map((_, at) => at + 1) }, ...nodes],
    meshes, materials, accessors, bufferViews, buffers: [{ byteLength: length }] }));
  const text = new Uint8Array(Math.ceil(json.length / 4) * 4).fill(0x20), file = new Uint8Array(28 + text.length + length), head = new DataView(file.buffer);
  text.set(json);
  [0x46546c67, 2, file.length, text.length, 0x4e4f534a].forEach((value, at) => head.setUint32(at * 4, value, true));
  file.set(text, 20);
  head.setUint32(20 + text.length, length, true); head.setUint32(24 + text.length, 0x004e4942, true);
  let at = 28 + text.length;
  for (const piece of pieces) { file.set(piece, at); at += piece.length; }
  return file;
}
