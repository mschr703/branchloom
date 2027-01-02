import type { ResultModel, ResultPart } from '../shared/result-models';
import { parseStudioModels } from './studio-models';

const INVALID = 'Invalid model frames';
function check(value: unknown): asserts value {
  if (!value) throw Error(INVALID);
}

/** Accept one inline script starting with a literal declaration. The rest of the page
 * is never loaded, interpreted or returned. Do not look for fragments inside expressions. */
function declaration(page: string) {
  const tags = [...page.matchAll(/<\/?script\b/gi)];
  check(tags.length === 2);
  const start = tags[0]!.index!, end = tags[1]!.index!;
  check(/^<\/script\s*>/i.test(page.slice(end)));
  const script = page.slice(start, end);
  check(script.match(/\bframes\s*=/g)?.length === 1);
  const prefix = /^<script\s*>\s*(?:\/\/[^\r\n]*[\r\n]\s*)*const\s+frames\s*=\s*/i.exec(script);
  check(prefix && /const\s+frames\s*=\s*$/.test(prefix[0]));
  const literal = script.slice(prefix[0].length);
  check(literal.startsWith('[') || literal.startsWith('{'));
  // Find the end of the JSON value, allowing line breaks and brackets inside strings.
  let depth = 0, quoted = false;
  for (let i = 0; i < literal.length; i++) {
    const ch = literal[i];
    if (quoted && ch === '\\') { i++; continue; }
    if (ch === '"') quoted = !quoted;
    if (quoted) continue;
    if (ch === '[' || ch === '{') depth++;
    if ((ch === ']' || ch === '}') && --depth === 0) {
      // Without a semicolon only allow a fresh declaration on the next line, as
      // opposed to a continuation like [0], a property access or a function call.
      check(/^(?:\s*$|\s*;|[ \t]*[\r\n]\s*(?:const|let|var|function)\s)/.test(literal.slice(i + 1)));
      return literal.slice(0, i + 1);
    }
  }
  throw Error(INVALID);
}

function label(value: unknown): string {
  check(typeof value === 'string' && value.length <= 100 && value.trim() &&
    !/[\p{C}<>/\\\u2028\u2029]/u.test(value));
  return value.trim().normalize('NFC');
}

/** One cuboid: name, RGB hex, three dimensions, position and a row-major rotation. */
function part(value: unknown): ResultPart {
  check(Array.isArray(value) && value.length === 17);
  label(value[0]);
  const hex = value[1];
  check(typeof hex === 'string' && /^[a-f0-9]{6}$/i.test(hex));
  const size: number[] = value.slice(2, 5), cf: number[] = value.slice(5);
  check(size.every(Number.isFinite) && cf.every(Number.isFinite));
  // A CFrame is a proper rotation. Reject reflections, shears and zero axes
  // before the viewer normalizes the quaternion. Allow rounding in exported data.
  const [a, b, c, d, e, f, g, h, i] = cf.slice(3) as [number, number, number, number, number, number, number, number, number];
  const errors = [a*a + b*b + c*c - 1, d*d + e*e + f*f - 1, g*g + h*h + i*i - 1,
    a*d + b*e + c*f, a*e - b*d - i, b*f - c*e - g, c*d - a*f - h];
  check(errors.every(error => Math.abs(error) <= 0.001));
  return { shape: 'Block', transparency: 0, size, cf, color: [0, 2, 4].map(index => parseInt(hex.slice(index, index + 2), 16)) };
}

/** The caller binds the file to the verified checkout. Only validated geometry
 * leaves this reader. HTML labels and buttons are not a binding to a pose. */
export function parseModelFrames(file: string, raw: string): ResultModel[] {
  try {
    check(raw.length <= 256 * 1024 && /\.(?:json|html?)$/i.test(file));
    const text = /\.html?$/i.test(file) ? declaration(raw) : raw;
    const value: unknown = JSON.parse(text);
    let frames: unknown = value, names: unknown;
    if (!Array.isArray(value)) {
      check(value && typeof value === 'object' && 'frames' in value);
      // JSON.parse alone silently keeps the last occurrence of a repeated key.
      const keys = Object.keys(value);
      check(keys.every(key => key === 'frames' || key === 'names') &&
        [...text.matchAll(/"(?:[^"\\]|\\.)*"(\s*:)?/g)].filter(token => token[1]).length === keys.length);
      frames = value.frames;
      if ('names' in value) names = value.names;
    }
    check(Array.isArray(frames) && frames.length > 0 && frames.length <= 16);
    check(names === undefined || Array.isArray(names) && names.length === frames.length);
    let total = 0;
    const models = frames.map((frame, index) => {
      check(Array.isArray(frame) && frame.length > 0);
      total += frame.length;
      check(total <= 256);
      const name = names === undefined ? 'Pose ' + (index + 1) : label(names[index]);
      return { name, skipped: 0, parts: frame.map(part) };
    });
    const parsed = parseStudioModels(JSON.stringify({ models, skippedModels: 0, missingTextures: 0 }));
    return parsed.models.map((model, index) => ({ ...model, id: 'project:' + file + '#' + (index + 1), source: 'project' }));
  } catch {
    // Syntax errors can include surrounding source text.
    throw Error(INVALID);
  }
}
