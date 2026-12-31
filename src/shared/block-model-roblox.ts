import { axesOf, modelSize, placed, type ModelLook, type ModelPart, type ModelShape, type Vec } from './block-model';

/** The numbers of `Enum.PartType` and `Enum.Material`. */
const shapes: Record<ModelShape, number> = { ball: 0, block: 1, cylinder: 2, wedge: 3 }, looks: Record<ModelLook, number> = { plain: 272, metal: 1088, glass: 1568, glow: 288 };
const escaped = (text: string) => text.replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`);
const plain = (value: number) => String(Math.round(value * 1e6) / 1e6 || 0);

/** The same model as parts for Roblox Studio, without an upload. There the front looks along −z, and a cylinder lies along x. */
export function studioParts(parts: readonly ModelPart[]) {
  return placed(parts).map(({ name: called, shape, size: [x, y, z], at, turn, color, look }) => {
    const size = shape === 'cylinder' ? [y, x, z] : [x, y, z], back = ([a, b, c]: Vec): Vec => [-a, b, -c];
    // Half a turn around y brings the front to the other side. The shapes themselves already stand the other way round there.
    const [right, up, front] = axesOf(turn), rows = [right.map(value => -value) as Vec, up, front.map(value => -value) as Vec].map(row => shape === 'cylinder' ? [row[1], -row[0], row[2]] : back(row as Vec));
    return { called, shape, size, at: back(at), rows, color, look };
  });
}

export type StudioPart = ReturnType<typeof studioParts>[number];
/** The three turns of a part, from the rows of its matrix. When the first one stands upright, the other two are the same and only their sum counts. */
function turnOf(rows: readonly Vec[]): Vec {
  const [a, , c] = rows[0]!, [d, e, f] = rows[1]!, [g, , i] = rows[2]!, upright = Math.abs(f) > 0.99999, degrees = (value: number) => value * 180 / Math.PI;
  return [degrees(Math.asin(Math.max(-1, Math.min(1, -f)))), degrees(upright ? Math.atan2(-g, a) : Math.atan2(c, i)), upright ? 0 : degrees(Math.atan2(d, e))];
}
/** The way back, for a model that somebody built in Studio. */
export function fromStudio(parts: readonly StudioPart[]): ModelPart[] {
  return parts.map(({ called, shape, size: [x, y, z], at: [a, b, c], rows, color, look }) => {
    const lying = shape === 'cylinder', own = rows.map(([right, up, front], of) => {
      const row = lying ? [-up!, right!, front!] : [-right!, up!, -front!];
      return (of === 1 ? row : row.map(value => -value)) as Vec;
    });
    return { name: called, shape, size: lying ? [y!, x!, z!] : [x!, y!, z!], at: [-a!, b!, -c!], turn: turnOf(own), color, look, mirror: false };
  });
}

function modelElements(name: string, parts: readonly ModelPart[]): string {
  const items = studioParts(parts).map(({ called, shape, size, at, rows, color, look }, index) => {
    return `<Item class="Part" referent="P${index}"><Properties><string name="Name">${escaped(called)}</string><bool name="Anchored">true</bool>`
      + `<CoordinateFrame name="CFrame">${['X', 'Y', 'Z'].map((axis, of) => `<${axis}>${plain(at[of]!)}</${axis}>`).join('')}${rows.flatMap((row, of) => row.map((value, to) => `<R${of}${to}>${plain(value!)}</R${of}${to}>`)).join('')}</CoordinateFrame>`
      + `<Color3uint8 name="Color3uint8">${0xff000000 + Number.parseInt(color.slice(1), 16)}</Color3uint8><token name="Material">${looks[look]}</token><token name="shape">${shapes[shape]}</token>`
      + `<float name="Transparency">${look === 'glass' ? 0.5 : 0}</float><token name="TopSurface">0</token><token name="BottomSurface">0</token><Vector3 name="size">${['X', 'Y', 'Z'].map((axis, of) => `<${axis}>${plain(size[of]!)}</${axis}>`).join('')}</Vector3></Properties></Item>`;
  });
  return `<Item class="Model" referent="M"><Properties><string name="Name">${escaped(name)}</string></Properties>\n${items.join('\n')}\n</Item>`;
}

export function modelRbxmx(name: string, parts: readonly ModelPart[]): string {
  return `<roblox version="4">\n${modelElements(name, parts)}\n</roblox>\n`;
}

/** A local place containing only generated, anchored parts and an editor camera.
 * Never embed arbitrary RBXMX, scripts, links or imported files here. */
export function modelPlace(name: string, parts: readonly ModelPart[]): string {
  const size = modelSize(parts);
  const height = size[1] / 2, distance = Math.max(3, Math.hypot(...size) * 1.65);
  const frame = (key: string, radius: number) => {
    const back = [0.53665631, 0.4472136, -0.71554175];
    const rows = [[-0.8, -0.26832816, back[0]], [0, 0.89442719, back[1]], [-0.6, 0.35777088, back[2]]];
    const pos = back.map((value, i) => value * radius + (i === 1 ? height : 0));
    return `<CoordinateFrame name="${key}"><X>${plain(pos[0]!)}</X><Y>${plain(pos[1]!)}</Y><Z>${plain(pos[2]!)}</Z>`
      + rows.map((row, i) => row.map((n, j) => `<R${i}${j}>${plain(n!)}</R${i}${j}>`).join('')).join('') + '</CoordinateFrame>';
  };
  return `<roblox version="4">\n<Item class="Workspace" referent="W"><Properties><Ref name="CurrentCamera">C</Ref></Properties>\n`
    + `<Item class="Camera" referent="C"><Properties><float name="FieldOfView">55</float>${frame('CoordinateFrame', distance)}${frame('Focus', 0)}</Properties></Item>\n`
    + modelElements(name, parts) + '\n</Item>\n</roblox>\n';
}
