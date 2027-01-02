import { expect, it } from 'vitest';
import { parseModelFrames } from '../../src/main/result-model-frames';

const identity = [1, 0, 0, 0, 1, 0, 0, 0, 1];
const rotated = [0, -1, 0, 1, 0, 0, 0, 0, 1];
const box = ['Body', 'a04FF0', 2, 1, 0.02, -3, 0, 1, ...identity];
const pose = [box, ['Edge ] "A"', 'ffffff', 1, 1, 1, 0, 1, 0, ...rotated]];
const frames = [[box], pose];
const json = JSON.stringify(frames);
const page = (script: string) => '<html><canvas></canvas><script>' + script + '</script></html>';

it('keeps only checked geometry in file-specific poses without treating them as a Studio connection', () => {
  const file = 'Preview/sample.json';
  const [one, two] = parseModelFrames(file, JSON.stringify({ names: ['Rest', 'Raised'], frames }));
  expect(one).toMatchObject({ name: 'Rest', source: 'project', id: 'project:' + file + '#1', skipped: 0,
    data: { kind: 'parts', parts: [{ shape: 'Block', transparency: 0, color: [160, 79, 240], size: [2, 1, 0.02], cf: [-3, 0, 1, ...identity] }] } });
  expect(two).toMatchObject({ name: 'Raised', source: 'project', id: 'project:' + file + '#2' });
  expect(two!.data.kind === 'parts' && two!.data.parts[1]?.cf).toEqual([0, 1, 0, ...rotated]);
  expect(one!.revision).toMatch(/^[a-f0-9]{64}$/);
  const updated = parseModelFrames(file, JSON.stringify({ frames: [pose, pose], names: ['Rest', 'Raised'] }));
  expect(updated[0]!.revision).not.toBe(one!.revision);
  expect(updated[1]).toEqual(two);
});

it('reads the literal alone, including escaped quotes and brackets, and never needs the drawing code', () => {
  const markup = page('\r\n// Snapshot\r\n const frames=' + json + '\r\nconst ignored = "outside";\nthrow Error("outside")');
  const found = parseModelFrames('sample.html', markup);
  expect(found.map(model => model.name)).toEqual(['Pose 1', 'Pose 2']);
  expect(JSON.stringify(found)).not.toMatch(/outside|canvas|Body/);
  expect(found.map(model => model.data)).toEqual(parseModelFrames('sample.json', json).map(model => model.data));
  expect(parseModelFrames('file.HTM', page('const frames = ' + JSON.stringify([pose], null, 2) + '; draw();'))).toHaveLength(1);
});

it('rejects ambiguous declarations, computed expressions, unrelated formats and broken data without echoing input', () => {
  const valid = 'const frames=' + json;
  for (const script of [valid + '; ' + valid, 'let frames=' + json, 'const frames = load()', valid + '.map(draw)',
    valid + '\n[0]', valid + ' + []', 'const frames = ' + json.slice(0, -1), 'const frames = [private-input]',
    'const frames = ' + json + ' /* private-input */ + []', 'const other = "' + valid + '"', '// ' + valid]) {
    expect(() => parseModelFrames('draft.html', page(script))).toThrow(/^Invalid model frames$/);
  }
  expect(() => parseModelFrames('draft.htm', page(valid) + page(valid))).toThrow();
  expect(() => parseModelFrames('draft.json', page(valid))).toThrow();
  expect(() => parseModelFrames('draft.js', json)).toThrow();
  expect(() => parseModelFrames('draft.json', '{"frames":[], "fr\\u0061mes":' + json + '}')).toThrow();
});

it('requires a complete set of simple, unique names when supplied', () => {
  for (const names of [null, [], ['Only'], ['A', 'a'], ['A', '<b>'], ['A', 'A\nB'], ['A', 7], ['A', ' ']]) {
    expect(() => parseModelFrames('sample.json', JSON.stringify({ frames, names }))).toThrow();
  }
  expect(() => parseModelFrames('sample.json', JSON.stringify({ frames, script: 'ignored' }))).toThrow();
});

it('rejects the entire model for a bad part, invalid dimension, color, position or rotation', () => {
  const replace = (i: number, value: unknown) => box.map((old, index) => i === index ? value : old);
  for (const bad of [box.slice(1), [...box, 1], replace(0, null), replace(1, '12g4BC'), replace(1, '#112233'),
    replace(2, 0), replace(3, -1), replace(4, 5001), replace(5, '1'), replace(6, null), replace(7, 1_000_001),
    replace(8, -1), replace(8, 0), replace(9, 0.4), replace(16, 1.01)]) {
    expect(() => parseModelFrames('sample.json', JSON.stringify([pose, [box, bad]]))).toThrow();
  }
  expect(() => parseModelFrames('sample.json', json.replace('-3', '1e500'))).toThrow();
});

it('bounds input, number of poses and total parts before returning any geometry', () => {
  for (const bad of [null, {}, [], [[]], [pose, []], Array(17).fill([box]), [Array(129).fill(box), Array(128).fill(box)]]) {
    expect(() => parseModelFrames('sample.json', JSON.stringify(bad))).toThrow();
  }
  expect(() => parseModelFrames('sample.json', ' '.repeat(256 * 1024) + json)).toThrow();
  expect(parseModelFrames('sample.json', JSON.stringify(Array(16).fill(Array(16).fill(box))))).toHaveLength(16);
});
