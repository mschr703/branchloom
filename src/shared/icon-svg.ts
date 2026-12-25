/** A drawing by an agent is foreign text. Only plain shapes and paint get through, so a picture can never run, load or point to anything. */
export const ICON_LENGTH = 16_000;
/** The side a picture gets as a file. */
export const ICON_SIDE = 512;
const SOURCE_LENGTH = 60_000, PARTS = 400, DEPTH = 12, LARGEST = 100_000;

const shapes = ['path', 'circle', 'rect', 'ellipse', 'line', 'polyline', 'polygon'], gradients = ['linearGradient', 'radialGradient'];
const allowed = new Set(['g', 'defs', 'clipPath', 'stop', ...shapes, ...gradients]);
/** Words about the picture. They go, together with everything in them. */
const silent = new Set(['title', 'desc', 'metadata']);

interface Part { name: string; values: Map<string, string>; parts: Part[] }
class Refused extends Error {}
const refuse = (reason: string): never => { throw new Refused(reason); };

const number = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d{1,3})?$/i, colourName = /^[a-z]{3,24}$/i, hex = /^#(?:[\da-f]{3,4}|[\da-f]{6}|[\da-f]{8})$/i, colourCall = /^(?:rgb|hsl)a?\([\d\s.,%/+-]{5,60}(?:deg[\d\s.,%/+-]{3,50})?\)$/i;
const reference = /^url\(\s*(["']?)#([\w.:-]{1,80})\1\s*\)$/;
const step = /^(?:matrix|translate|scale|rotate|skewX|skewY)\([\d\s.,e+-]{1,200}\)$/i;

type Reader = (value: string, find: (kinds: readonly string[], id: string) => string | undefined) => string | undefined;
const size: Reader = value => {
  const plain = value.replace(/px$/i, ''), bare = plain.replace(/%$/, '');
  return number.test(bare) && Math.abs(Number(bare)) <= LARGEST ? plain : undefined;
};
const oneOf = (...words: string[]): Reader => value => words.includes(value) ? value : undefined;
const colour: Reader = value => value === 'currentColor' ? '#000' : hex.test(value) || colourName.test(value) || colourCall.test(value) ? value : undefined;
const pointer = (...kinds: string[]): Reader => (value, find) => { const id = reference.exec(value)?.[2], name = id && find(kinds, id); return name && `url(#${name})`; };
const paint: Reader = (value, find) => colour(value, find) ?? pointer(...gradients)(value, find);
const numbers = (letters: string): Reader => { const all = new RegExp(`^[${letters}\\d\\s.,e+-]+$`, 'i'); return value => all.test(value) ? value.replace(/\s+/g, ' ') : undefined; };
const moves: Reader = value => { const steps = value.split(/(?<=\))[\s,]*/).filter(Boolean); return steps.length <= 12 && steps.every(item => step.test(item)) ? steps.join(' ') : undefined; };
const units = oneOf('userSpaceOnUse', 'objectBoundingBox');

const looks: Record<string, Reader> = { fill: paint, stroke: paint, 'stop-color': colour, 'fill-rule': oneOf('nonzero', 'evenodd'), 'clip-rule': oneOf('nonzero', 'evenodd'),
  'stroke-linecap': oneOf('butt', 'round', 'square'), 'stroke-linejoin': oneOf('miter', 'round', 'bevel'), 'stroke-dasharray': (value, find) => value === 'none' ? value : numbers('')(value, find),
  'clip-path': (value, find) => value === 'none' ? value : pointer('clipPath')(value, find),
  ...Object.fromEntries(['opacity', 'fill-opacity', 'stroke-opacity', 'stop-opacity', 'stroke-width', 'stroke-miterlimit', 'stroke-dashoffset'].map(name => [name, size])) };
const forms: Record<string, Reader> = { d: (value, find) => /^\s*M/i.test(value) ? numbers('mzlhvcsqta')(value, find) : undefined, points: numbers(''), transform: moves, gradientTransform: moves, gradientUnits: units, clipPathUnits: units,
  spreadMethod: oneOf('pad', 'reflect', 'repeat'), ...Object.fromEntries(['x', 'y', 'width', 'height', 'rx', 'ry', 'cx', 'cy', 'r', 'x1', 'y1', 'x2', 'y2', 'fx', 'fy', 'fr', 'offset'].map(name => [name, size])) };

/** The tags of the drawing as a tree. Everything that is no tag, no comment and no text in between ends the reading. */
function parse(source: string): Part {
  const tag = /<!--[\s\S]*?-->|<\?xml[^<>]*\?>|<\/([A-Za-z][\w:.-]*)\s*>|<([A-Za-z][\w:.-]*)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|[^<]+/y;
  const attribute = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  let root: Part | undefined, count = 0;
  const open: Part[] = [];
  while (tag.lastIndex < source.length) {
    const found = tag.exec(source) ?? refuse('could not be read as SVG'), [text, closed, name, values = '', short] = found;
    if (closed) { if (open.pop()?.name !== closed) refuse('has a tag that is never closed'); continue; }
    if (!name) { if (!open.length && /^[^<]/.test(text) && text.trim()) refuse('is no SVG'); continue; }
    if (++count > PARTS) refuse('has too many parts');
    if (open.length >= DEPTH) refuse('is nested too deep');
    const part: Part = { name, values: new Map([...values.matchAll(attribute)].map(([, key, double, single]) => [key!, (double ?? single!).trim()])), parts: [] };
    if (open.length) open.at(-1)!.parts.push(part);
    else if (root) refuse('holds more than one picture');
    else root = part;
    if (!short) open.push(part);
  }
  if (open.length) refuse('has a tag that is never closed');
  return root?.name === 'svg' ? root : refuse('is no SVG');
}

function square(root: Part): string {
  const [x, y, width, height, ...more] = (root.values.get('viewBox') ?? ['0 0', root.values.get('width')?.replace(/px$/, ''), root.values.get('height')?.replace(/px$/, '')].join(' ')).slice(0, 200).split(/[\s,]+/);
  const view = [x, y, width, height].map(value => value && number.test(value) && Math.abs(Number(value)) <= LARGEST ? Number(value) : NaN);
  if (more.length || view.some(Number.isNaN) || view[2]! <= 0 || view[3]! <= 0) refuse('has no usable viewBox');
  if (Math.abs(view[2]! - view[3]!) > Math.max(view[2]!, view[3]!) / 100) refuse('is not square');
  return view.join(' ');
}

/** The same picture in one plain form. Throws what is wrong with it in words that fit behind “the drawing”. */
export function readIcon(source: unknown): string {
  if (typeof source !== 'string') return refuse('is no SVG');
  if (source.length > SOURCE_LENGTH) refuse(`is longer than ${SOURCE_LENGTH} characters`);
  const root = parse(source.trim()), view = square(root);

  const known = new Map<string, { kind: string; name: string }>();
  const check = ({ name, values, parts }: Part): void => {
    if (!allowed.has(name)) refuse(`uses <${name.slice(0, 30)}>, which is not allowed`);
    if (gradients.includes(name) && !parts.some(part => part.name === 'stop')) refuse('has a gradient with no colours');
    const id = values.get('id');
    if (id && [...gradients, 'clipPath'].includes(name) && !known.has(id)) known.set(id, { kind: name, name: `a${known.size + 1}` });
    walk(parts);
  };
  const walk = (parts: Part[]) => { for (let index = parts.length - 1; index >= 0; index--) if (silent.has(parts[index]!.name)) parts.splice(index, 1); parts.forEach(check); };
  walk(root.parts);
  const find = (kinds: readonly string[], id: string) => { const target = known.get(id); return target && kinds.includes(target.kind) ? target.name : undefined; };

  /** `whole` is the picture itself: its paint counts, its size does not. */
  const attributes = ({ values }: Part, clipped: boolean, whole = false): string => {
    const own = new Map(values);
    for (const [, key, value] of (values.get('style') ?? '').slice(0, 2_000).matchAll(/([\w-]+)\s*:\s*([^;]*)/g)) if (Object.hasOwn(looks, key!)) { own.delete(key!); own.set(key!, value!.trim()); }
    return [...own].map(([key, value]) => {
      const read = Object.hasOwn(looks, key) ? looks[key] : !whole && Object.hasOwn(forms, key) ? forms[key] : undefined;
      if (!read) return '';
      // One clip in another could go on without an end.
      const clean = (clipped && key === 'clip-path' ? undefined : read(value, find)) ?? refuse(`has a value for ${key} that is not allowed`);
      return ` ${key}='${clean}'`;
    }).join('');
  };
  const write = (part: Part, clipped: boolean): string => {
    const { name, parts, values } = part, inside = clipped || name === 'clipPath', id = known.get(values.get('id') ?? '')?.name;
    const start = `<${name}${id && [...gradients, 'clipPath'].includes(name) ? ` id='${id}'` : ''}${attributes(part, clipped)}`;
    return parts.length ? `${start}>${parts.map(child => write(child, inside)).join('')}</${name}>` : `${start}/>`;
  };
  const seen = (parts: Part[]): boolean => parts.some(({ name, parts: inner }) => shapes.includes(name) || name === 'g' && seen(inner));
  if (!seen(root.parts)) refuse('shows nothing');
  const picture = `<svg xmlns='http://www.w3.org/2000/svg' width='${ICON_SIDE}' height='${ICON_SIDE}' viewBox='${view}'${attributes(root, false, true)}>${root.parts.map(part => write(part, false)).join('')}</svg>`;
  return picture.length > ICON_LENGTH ? refuse(`is longer than ${ICON_LENGTH} characters`) : picture;
}
