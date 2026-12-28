import { expect, it } from 'vitest';
import { fitsArea, type WorkBox, type BuildArea } from '../../src/shared/build-area';
import { worldBoxes, localFrame } from '../../src/main/studio-area';
import { mountFrom } from '../../src/main/studio-placement-script';
import type { ModelPart } from '../../src/shared/block-model';

const floor: WorkBox = { at: [0,5,0], size: [10,10,10] };
const scope: BuildArea = { inside: floor, except: [{ at: [-4,1,1], size: [1,2,1] }] };
const part: ModelPart = { name: 'Part', size: [2,2,2], at: [3,1,1], turn: [0,0,0], look: 'plain', shape: 'block', color: '#cfad00', mirror: false };

it('checks the bounds of every new physical part within the selected frame', () => {
  const check = (patch: Partial<ModelPart>) => fitsArea(worldBoxes(localFrame, [{ ...part, ...patch }]), scope);
  expect(check({})).toBe('fits');
  expect(check({ mirror: true })).toBe('protected');
  expect(check({ size: [2,2,12], turn: [0,90,0] })).toBe('outside');
  // Models are placed with floor and center aligned. Offsets below simulate the final bounding boxes.
  const at = (at: WorkBox['at']) => fitsArea([{ at, size: [2,2,2] }], scope);
  expect(at([3,9.01,1])).toBe('outside');
  expect(at([3,0.99,1])).toBe('outside');
  expect(at([-2.5,1,1])).toBe('protected');
  expect(at([-2.4,1,1])).toBe('fits');
});

it('does not silently discard malformed or excessive exclusions', () => {
  for (const bad of [NaN, Infinity, -2, 0]) {
    expect(fitsArea([floor], { ...scope, except: [{ at: [0,0,0], size: [1,bad,2] }] })).toBe('invalid');
  }
  expect(fitsArea([floor], { inside: floor, except: Array(13).fill(floor) })).toBe('invalid');
  const target = { name: 'Floor', source: 'BasePart', frame: localFrame, size: [10,1,10], lineage: ['Part:Floor'] };
  const full = { ...floor, name: 'Section' };
  const read = (excluded: unknown) => mountFrom(JSON.stringify({ ...target, excluded }));
  expect(read([full])?.excluded).toEqual([full]);
  for (const bad of [[], [null], ['Section'], [floor], Array(13).fill(full)]) expect(read(bad)).toBeNull();
});
