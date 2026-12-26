import { expect, it } from 'vitest';
import { readNeeds, toldNeeds } from '../../src/main/need-report';

it('takes the lines about missing things out of the last message', () => {
  const message = 'Der Boss kämpft.\r\n\r\nMissing: sound | Explosion | src/boss.ts, playBoom()\r\n- **Missing:** 3D model | `Truhe`\r\n\r\nHandoff\r\nNew: Der Boss kämpft.\r\nOpen: Missing sounds | later';
  expect(readNeeds(message)).toEqual({ found: [{ kind: 'sound', name: 'Explosion', place: 'src/boss.ts, playBoom()' }, { kind: 'model', name: 'Truhe' }], rest: 'Der Boss kämpft.\n\nHandoff\nNew: Der Boss kämpft.\nOpen: Missing sounds | later' });
  expect(readNeeds('Missing: image | coin_icon | Workspace.Shop')).toEqual({ found: [{ kind: 'picture', name: 'coin_icon', place: 'Workspace.Shop' }], rest: '' });
  const map = { kind: 'map', name: 'Hafen', place: 'Workspace.Port' };
  expect(readNeeds('Missing: Map | Hafen | Workspace.Port')).toEqual({ found: [map], rest: '' });
  expect(toldNeeds([map])).toEqual([map]);
});

it('leaves everything else as it is', () => {
  for (const message of ['Fertig.\r\nMissing: nothing', 'Missing: video | Film | x', 'Missing: sound | | x', 'Missing: icon, picture, sound, model or map | its short name | file']) expect(readNeeds(message)).toEqual({ found: [], rest: message });
  expect(readNeeds(null)).toEqual({ found: [], rest: '' });
});

it('cuts what is too long and keeps secrets out', () => {
  const { found } = readNeeds(`Missing: sound | ${'x'.repeat(90)} | ${'y'.repeat(300)}\nMissing: sound | Knall | ghp_${'a1B2'.repeat(9)}`);
  expect([found[0]!.name.length, found[0]!.place!.length]).toEqual([60, 200]);
  expect(JSON.stringify(found)).not.toContain('ghp_');
  expect(readNeeds(Array.from({ length: 20 }, (_, index) => `Missing: sound | Klang ${index}`).join('\n'))).toMatchObject({ found: { length: 12 }, rest: '' });
});

it('tells an agent with a tool what was wrong', () => {
  expect(toldNeeds([{ kind: 'sound', name: 'Explosion', place: 'src/boss.ts' }])).toEqual([{ kind: 'sound', name: 'Explosion', place: 'src/boss.ts' }]);
  for (const wrong of [{}, Array.from({ length: 13 }, () => ({ kind: 'sound', name: 'x' }))]) expect(() => toldNeeds(wrong)).toThrow('at most 12 entries');
  for (const wrong of [[null], [{ kind: 'video', name: 'x' }], [{ kind: 'sound' }]]) expect(() => toldNeeds(wrong)).toThrow('needs a kind');
});
