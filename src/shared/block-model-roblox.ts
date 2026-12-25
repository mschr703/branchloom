import { axesOf, placed, type ModelLook, type ModelPart, type ModelShape, type Vec } from './block-model';

/** The numbers of `Enum.PartType` and `Enum.Material`. */
const shapes: Record<ModelShape, number> = { ball: 0, block: 1, cylinder: 2, wedge: 3 }, looks: Record<ModelLook, number> = { plain: 272, metal: 1088, glass: 1568, glow: 288 };
const escaped = (text: string) => text.replace(/[&<>"']/g, sign => `&#${sign.charCodeAt(0)};`);
const plain = (value: number) => String(Math.round(value * 1e6) / 1e6 || 0);

/** The same model as parts for Roblox Studio, without an upload. There the front looks along −z, and a cylinder lies along x. */
export function modelRbxmx(name: string, parts: readonly ModelPart[]): string {
  const items = placed(parts).map(({ name: called, shape, size: [x, y, z], at, turn, color, look }, index) => {
    const size = shape === 'cylinder' ? [y, x, z] : [x, y, z], back = ([a, b, c]: Vec): Vec => [-a, b, -c];
    // Half a turn around y brings the front to the other side. The shapes themselves already stand the other way round there.
    const [right, up, front] = axesOf(turn), rows = [right.map(value => -value) as Vec, up, front.map(value => -value) as Vec].map(row => shape === 'cylinder' ? [row[1], -row[0], row[2]] : back(row as Vec));
    return `<Item class="Part" referent="P${index}"><Properties><string name="Name">${escaped(called)}</string><bool name="Anchored">true</bool>`
      + `<CoordinateFrame name="CFrame">${['X', 'Y', 'Z'].map((axis, of) => `<${axis}>${plain(back(at)[of]!)}</${axis}>`).join('')}${rows.flatMap((row, of) => row.map((value, to) => `<R${of}${to}>${plain(value!)}</R${of}${to}>`)).join('')}</CoordinateFrame>`
      + `<Color3uint8 name="Color3uint8">${0xff000000 + Number.parseInt(color.slice(1), 16)}</Color3uint8><token name="Material">${looks[look]}</token><token name="shape">${shapes[shape]}</token>`
      + `<float name="Transparency">${look === 'glass' ? 0.5 : 0}</float><token name="TopSurface">0</token><token name="BottomSurface">0</token><Vector3 name="size">${['X', 'Y', 'Z'].map((axis, of) => `<${axis}>${plain(size[of]!)}</${axis}>`).join('')}</Vector3></Properties></Item>`;
  });
  return `<roblox version="4">\n<Item class="Model" referent="M"><Properties><string name="Name">${escaped(name)}</string></Properties>\n${items.join('\n')}\n</Item>\n</roblox>\n`;
}
