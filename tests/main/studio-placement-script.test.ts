import { expect, it } from 'vitest';
import { mountScript, type Mount } from '../../src/main/studio-placement-script';
import { writeModel } from '../../src/shared/block-model';

const floor: Mount = { name: 'Floor', source: 'BasePart', lineage: ['Part:Floor'],
  frame: [0,0,0, 1,0,0, 0,1,0, 0,0,1], size: [10,1,10] };
const model = writeModel([{ name: 'Panel', shape: 'block', size: [2,3,1], at: [0,1.5,0],
  turn: [0,0,0], color: '#004477', look: 'glass', mirror: false }]);

it.each([{ target: 'copy', live: undefined }, { target: 'team game', live: { gameId: '23', placeId: '456' } }])(
  'checks collision settings on read-back and only sets them on new parts in a $target', ({ live }) => {
    const script = (mode: 'verify' | 'add') => mountScript('a'.repeat(32), floor, model, 'Window', mode, 8, live);
    const read = script('verify'), add = script('add');
    const compare = read.slice(read.indexOf('local function matches(obj)'), read.indexOf('if existing then return existing.Parent'));
    expect(read).toContain('matches(existing) and "PRESENT" or "EDITED"');
    expect(read).not.toContain('Instance.new');
    expect(add.startsWith(read.slice(0, read.indexOf('return "ABSENT"')))).toBe(true);
    const detached = add.slice(add.indexOf('local p = Instance.new("Part")'), add.indexOf('p.Parent = obj'));
    for (const key of ['CanCollide', 'CanQuery', 'CanTouch']) {
      expect(compare).toContain('not p.' + key);
      expect(detached).toContain('p.' + key + ' = true');
    }
    expect(compare).toContain('p.CollisionGroup ~= "Default"');
    expect(detached).toContain('p.CollisionGroup = "Default"');
    expect(read).not.toMatch(/\.(?:CanCollide|CanQuery|CanTouch|CollisionGroup)\s*=(?!=)/);
  });
