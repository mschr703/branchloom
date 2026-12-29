import { expect, it } from 'vitest';
import { readJoinPoint } from '../../src/shared/team-join-point';
import { fitsJoin, joinVariant, type JoinBasis } from '../../src/shared/team-join-variant';

const owner = { unit: 'stud' as const, x: 100, y: 0, z: 0, width: 4, height: 7, heading: 270 };
const other = { ...owner, heading: 90 };
const pair: JoinBasis = { owner, other, ownerFile: 'end.json', otherFile: 'start.json' };
const moved = { ...owner, x: 110, y: 1, z: 8 };
const fixed = { ...other, x: 10 };
const limits = { fixed, maxGrade: 3, minRadius: 20 };

it('derives a single rigid change from the original pair and handles wraparound and rotation alone', () => {
  const basis = { ...pair, owner: { ...owner, heading: 170 }, other: { ...other, heading: 350 } };
  const expected = { end: { ...other, heading: 10 }, move: { x: 0, y: 0, z: 0, rotation: 20 } };
  for (let i = 0; i < 2; i++) expect(joinVariant(basis, { ...owner, heading: 190 })).toEqual(expected);
  expect(joinVariant(pair, moved)).toEqual({ end: { ...moved, heading: 90 }, move: { x: 10, y: 1, z: 8, rotation: 0 } });
  expect(joinVariant(pair, owner)).toBe('unchanged');
  expect(joinVariant(pair, { ...owner, y: -2 })).toMatchObject({ move: { y: -2, rotation: 0 } });
});

it('bounds only the remaining span, leaves the fixed point unchanged and checks both directions', () => {
  const before = JSON.stringify({ pair, moved, limits });
  const result = joinVariant(pair, moved, limits);
  if (typeof result === 'string' || !result.curve) throw Error('Missing curve');
  const [a, b, c, d] = result.curve.controls;
  expect(a).toEqual({ x: 10, y: 0, z: 0 });
  expect(d).toEqual({ x: 110, y: 1, z: 8 });
  expect(b.x).toBeGreaterThan(a.x);
  expect(c.x).toBeLessThan(d.x);
  expect(b.z).toEqual(a.z); expect(c.z).toEqual(d.z);
  expect(result.curve.minRadius).toBeGreaterThan(20);
  expect(result.curve.maxGrade).toBeLessThan(3);
  expect(joinVariant(pair, moved, limits)).toEqual(result);
  expect(JSON.stringify({ pair, moved, limits })).toEqual(before);
  expect(joinVariant(pair, { ...owner, x: 130 }, limits)).toMatchObject({ curve: { minRadius: null, maxGrade: 0 } });
  expect(joinVariant(pair, { ...owner, x: 900100, y: 3 }, { ...limits, fixed: { ...fixed, x: 900000 } }))
    .toMatchObject({ curve: { minRadius: null, maxGrade: 3 } });
});

it('replays the displacement on the original end and checks both tangents of the proposed section', () => {
  const variant = joinVariant(pair, moved, limits);
  if (typeof variant === 'string' || !variant.curve) throw Error('Missing curve');
  const { curve } = variant;
  const [a, b, c, d] = curve.controls;
  const fits = (controls: typeof curve.controls) => fitsJoin(other, moved, { ...variant, curve: { ...curve, controls } }, fixed);
  expect(fits(curve.controls)).toBe(true);
  expect(fitsJoin(moved, other, variant, fixed)).toBe(false);
  expect(fitsJoin(other, { ...moved, heading: 90 }, variant, fixed)).toBe(false);
  expect(fitsJoin(other, { ...moved, width: 5 }, variant, fixed)).toBe(false);
  expect(fitsJoin(other, moved, { ...variant, move: { ...variant.move, y: 0 } }, fixed)).toBe(false);
  expect(fitsJoin(other, moved, { end: variant.end, move: variant.move }, fixed)).toBe(false);
  expect(fitsJoin(other, moved, variant)).toBe(false);
  expect(fits([{ ...a, x: a.x + 1 }, b, c, d])).toBe(false);
  expect(fits([a, b, c, { ...d, y: d.y + 1 }])).toBe(false);
  expect(fits([a, { ...b, x: b.x + 1 }, c, d])).toBe(false);
  expect(fits([a, { ...b, z: b.z + 0.000001 }, c, d])).toBe(false);
  expect(fits([a, b, { ...c, x: d.x + 1 }, d])).toBe(false);
  expect(fits([a, b, { ...c, y: d.y }, d])).toBe(false);
});

it('allows roundoff on oblique control edges near the coordinate limit, never on a measured endpoint', () => {
  const start = { ...fixed, x: 999900, y: 999900, z: 999900, heading: 37 };
  const entry = { ...owner, x: 999930, y: 999901, z: 999940, heading: 217 };
  const variant = joinVariant(pair, entry, { ...limits, fixed: start });
  if (typeof variant === 'string' || !variant.curve) throw Error('Missing curve');
  expect(fitsJoin(other, entry, variant, start)).toBe(true);
  variant.curve.controls[3].x += 1e-9;
  expect(fitsJoin(other, entry, variant, start)).toBe(false);
});

it('rejects uncertain profiles, ambiguous readings, reversals, steep or tight segments and invalid limits', () => {
  expect(joinVariant(pair, { ...moved, width: 5 })).toBe('profile');
  expect(joinVariant(pair, { ...moved, unit: 'm' })).toBe('unit');
  expect(joinVariant(pair, { ...moved, heading: 180.5 })).toBe('invalid');
  expect(joinVariant({ ...pair, other: owner }, moved)).toBe('invalid');
  expect(joinVariant(pair, moved, { ...limits, minRadius: 2000 })).toBe('radius');
  expect(joinVariant(pair, moved, { ...limits, maxGrade: 0.9 })).toBe('grade');
  expect(joinVariant(pair, moved, { ...limits, fixed: { ...fixed, heading: 270 } })).toBe('direction');
  expect(joinVariant(pair, { ...moved, heading: 90 }, limits)).toBe('direction');
  expect(joinVariant(pair, { ...moved, x: fixed.x, z: fixed.z }, limits)).toBe('direction');
  for (const patch of [{ minRadius: 0 }, { minRadius: Infinity }, { maxGrade: -1 }, { maxGrade: NaN }])
    expect(joinVariant(pair, moved, { ...limits, ...patch })).toBe('invalid');
});

it('accepts only exact seven-field measurements with no shadow keys or rounded numbers', () => {
  const json = JSON.stringify(owner);
  expect(readJoinPoint(json)).toEqual(owner);
  for (const bad of ['{"x":3,' + json.slice(1), json.replace('100', '100.00000000000000001'),
    json.replace('100', '1e2'), json + ' '.repeat(1024), 'null', '[', JSON.stringify({ ...owner, name: 'extra' })])
    expect(readJoinPoint(bad)).toBeNull();
});
