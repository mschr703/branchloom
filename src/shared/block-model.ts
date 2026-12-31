/** A 3D model made of plain shapes. An agent only writes numbers, Branchloom builds the file from them. Nothing it sends is ever run.
 *  y points up and the front looks along +z, as in a GLB file. One unit is one stud. */
export const modelShapes = ['block', 'ball', 'cylinder', 'wedge'] as const;
export const modelLooks = ['plain', 'metal', 'glass', 'glow'] as const;
export type ModelShape = typeof modelShapes[number];
export type ModelLook = typeof modelLooks[number];
export type Vec = [number, number, number];
export interface ModelPart {
  name: string;
  /** A cylinder stands along y. A wedge is high at its back and runs out at its front. */
  shape: ModelShape;
  size: Vec;
  /** The middle of the part. */
  at: Vec;
  /** Degrees around its own axes: first z, then x, then y, like „Orientation“ in Roblox. */
  turn: Vec;
  color: string;
  look: ModelLook;
  /** The same part once more on the other side of x = 0. */
  mirror: boolean;
}
/** One part as it stands in the finished model. `turn` is a quaternion. */
export interface PlacedPart { name: string; shape: ModelShape; size: Vec; at: Vec; turn: [number, number, number, number]; color: string; look: ModelLook }

/** A rough version shows the idea. A worked out one stays small enough for one request to a team server. */
export const PARTS_ROUGH = 16;
export const PARTS_MOST = 160;
export const MODEL_LENGTH = 18_000;
const NAME = 40, SMALLEST = 0.05, LARGEST = 1_024, FARTHEST = 2_048, TOUCH = 0.1;

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null;
const known = <Word extends string>(words: readonly Word[], value: unknown): value is Word => (words as readonly unknown[]).includes(value);
/** Two places behind the point, and never a zero below zero. */
const round = (value: number) => Math.round(value * 100) / 100 || 0;
const line = (value: unknown) => typeof value === 'string' ? value.replace(/[\s\0-\x1f\x7f]+/gu, ' ').trim().slice(0, NAME).trim() : '';

function checkedPart(value: unknown, number: number): ModelPart {
  const part = isObject(value) ? value : {}, name = line(part.name), said = `part ${number}${name && ` “${name}”`}`, refuse = (reason: string): never => { throw new Error(`${said} ${reason}`); };
  const vector = (key: 'size' | 'at' | 'turn'): Vec => { const found = part[key]; return Array.isArray(found) && found.length === 3 && found.every(Number.isFinite) ? found.map(round) as Vec : refuse(`needs three numbers for ${key}`); };
  if (!name) return refuse('has no name');
  const { shape, color, look } = part;
  if (!known(modelShapes, shape)) return refuse('has no known shape');
  let size = vector('size');
  const at = vector('at'), turn = vector('turn').map(value => round(value % 360)) as Vec;
  if (shape === 'ball') { const side = Math.min(...size); size = [side, side, side]; }
  if (shape === 'cylinder') { const side = Math.min(size[0], size[2]); size = [side, size[1], side]; }
  if (size.some(value => value < SMALLEST || value > LARGEST)) return refuse('is too small or too large');
  if (at.some(value => Math.abs(value) > FARTHEST)) return refuse('is too far away');
  if (typeof color !== 'string' || !/^#[\da-f]{6}$/i.test(color)) return refuse('needs a color like #a1b2c3');
  if (!known(modelLooks, look)) return refuse('has no known look');
  return { name, shape, size, at, turn, color: color.toLowerCase(), look, mirror: part.mirror === true };
}

/** What an agent wrote. A refusal says in its language what to put right. */
export function checkedParts(value: unknown, most: number): ModelPart[] {
  if (!Array.isArray(value) || !value.length) throw new Error('has no parts');
  if (value.length > most) throw new Error(`has ${value.length} parts, at most ${most} are allowed`);
  const parts = value.map((part, at) => checkedPart(part, at + 1)), count = placed(parts).length;
  if (count > most) throw new Error(`has ${count} parts, at most ${most} are allowed`);
  return parts;
}

export const writeModel = (parts: readonly ModelPart[]): string => JSON.stringify(parts.map(({ name, shape, size, at, turn, color, look, mirror }) => [name, shape, size, at, turn, color, look, mirror ? 1 : 0]));
/** Text that `writeModel` made, also on another device. */
export function blockModel(value: unknown): string {
  try {
    if (typeof value === 'string' && value.length <= MODEL_LENGTH && writeModel(read(value)) === value) return value;
  } catch { /* It is none. */ }
  throw new Error('Dieses Modell lässt sich nicht lesen.');
}
const read = (text: string) => checkedParts((JSON.parse(text) as unknown[]).map(part => { const [name, shape, size, at, turn, color, look, mirror] = part as unknown[]; return { name, shape, size, at, turn, color, look, mirror: mirror === 1 }; }), PARTS_MOST);
export const modelParts = (text: string): ModelPart[] => read(blockModel(text));
export const isRough = (text: string): boolean => modelParts(text).length <= PARTS_ROUGH;

type Turn = PlacedPart['turn'];
const times = ([ax, ay, az, aw]: Turn, [bx, by, bz, bw]: Turn): Turn => [aw * bx + ax * bw + ay * bz - az * by, aw * by - ax * bz + ay * bw + az * bx, aw * bz + ax * by - ay * bx + az * bw, aw * bw - ax * bx - ay * by - az * bz];
const turned = ([x, y, z]: Vec): Turn => { const half = (degrees: number) => degrees * Math.PI / 360, [a, b, c] = [half(x), half(y), half(z)];
  return times(times([0, Math.sin(b), 0, Math.cos(b)], [Math.sin(a), 0, 0, Math.cos(a)]), [0, 0, Math.sin(c), Math.cos(c)]); };
/** The three axes of a turned part, row by row as in a matrix. */
export const axesOf = ([x, y, z, w]: Turn): [Vec, Vec, Vec] => [[1 - 2 * (y * y + z * z), 2 * (x * y - z * w), 2 * (x * z + y * w)], [2 * (x * y + z * w), 1 - 2 * (x * x + z * z), 2 * (y * z - x * w)], [2 * (x * z - y * w), 2 * (y * z + x * w), 1 - 2 * (x * x + y * y)]];

interface Box { low: Vec; high: Vec }
function boxOf({ size, at, turn }: PlacedPart): Box {
  const reach = axesOf(turn).map(row => row.reduce((sum, share, axis) => sum + Math.abs(share) * size[axis]! / 2, 0));
  return { low: at.map((value, axis) => value - reach[axis]!) as Vec, high: at.map((value, axis) => value + reach[axis]!) as Vec };
}
const around = (boxes: readonly Box[]): Box => ({ low: [0, 1, 2].map(axis => Math.min(...boxes.map(({ low }) => low[axis]!))) as Vec, high: [0, 1, 2].map(axis => Math.max(...boxes.map(({ high }) => high[axis]!))) as Vec });

function spread(parts: readonly ModelPart[]): PlacedPart[] {
  return parts.flatMap(({ turn, mirror, ...part }) => {
    const here = { ...part, turn: turned(turn) }, [x, y, z, w] = here.turn;
    // A part in the middle that leans to no side would lie in itself.
    return mirror && (part.at[0] !== 0 || turn[1] !== 0 || turn[2] !== 0) ? [here, { ...here, at: [-part.at[0], part.at[1], part.at[2]] as Vec, turn: [x, -y, -z, w] as Turn }] : [here];
  });
}
/** Every part in its place. The model stands on the ground, in the middle. */
export function placed(parts: readonly ModelPart[]): PlacedPart[] {
  const all = spread(parts), { low, high } = around(all.map(boxOf)), [x, y, z] = [(low[0] + high[0]) / 2, low[1], (low[2] + high[2]) / 2];
  return all.map(part => ({ ...part, at: [part.at[0] - x, part.at[1] - y, part.at[2] - z] }));
}
/** So much gets lost on the way into a game and back. */
const NEAR = 0.05, SAME_TURN = 0.9995;
/** Whether two models look the same. Names, the order of the parts and the place where they stand say nothing about that. */
export function looksSame(one: string, other: string): boolean {
  if (one === other) return true;
  const left = placed(modelParts(other)), near = (a: Vec, b: Vec) => a.every((value, axis) => Math.abs(value - b[axis]!) < NEAR);
  const all = placed(modelParts(one));
  return all.length === left.length && all.every(part => {
    const at = left.findIndex(({ shape, size, at, turn, color, look }) => shape === part.shape && color === part.color && look === part.look && near(size, part.size) && near(at, part.at)
      && (shape === 'ball' || Math.abs(turn.reduce((sum, value, axis) => sum + value * part.turn[axis]!, 0)) > SAME_TURN));
    return at >= 0 && left.splice(at, 1).length > 0;
  });
}
/** How wide, high and deep it is. */
export function modelSize(parts: readonly ModelPart[]): Vec {
  const { low, high } = around(spread(parts).map(boxOf));
  return low.map((value, axis) => Math.round((high[axis]! - value) * 10) / 10) as Vec;
}
/** The names of parts that touch nothing of the rest. A turned part is taken a little larger than it is. */
export function floating(parts: readonly ModelPart[]): string[] {
  const all = spread(parts), boxes = all.map(boxOf), group = all.map((_, at) => at);
  const touches = (a: Box, b: Box) => a.low.every((value, axis) => value <= b.high[axis]! + TOUCH && b.low[axis]! <= a.high[axis]! + TOUCH);
  for (let a = 0; a < all.length; a++) for (let b = 0; b < a; b++) if (group[a] !== group[b] && touches(boxes[a]!, boxes[b]!)) { const [from, to] = [group[a]!, group[b]!]; group.forEach((of, at) => { if (of === from) group[at] = to; }); }
  const count = (of: number) => group.filter(each => each === of).length, largest = group.reduce((best, of) => count(of) > count(best) ? of : best, group[0]!);
  return [...new Set(all.flatMap(({ name }, at) => group[at] === largest ? [] : [name]))];
}
