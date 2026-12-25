import { expect, it } from 'vitest';
import { blockModel, checkedParts, floating, isRough, MODEL_LENGTH, modelParts, modelSize, PARTS_ROUGH, placed, writeModel, type ModelPart } from '../../src/shared/block-model';

const part = (more: Partial<ModelPart> = {}): ModelPart => ({ name: 'Kiste', shape: 'block', size: [4, 2, 6], at: [0, 1, 0], turn: [0, 0, 0], color: '#aa3322', look: 'plain', mirror: false, ...more });
const near = (found: readonly number[], wanted: readonly number[]) => { expect(found).toHaveLength(wanted.length); wanted.forEach((value, at) => expect(found[at]).toBeCloseTo(value, 5)); };

it('takes what an agent wrote and puts it into order', () => {
  const [ball, post] = checkedParts([{ ...part({ name: '  Kugel\n oben ', shape: 'ball', size: [3, 2, 2.004], color: '#AABBCC' }), extra: 1 }, part({ shape: 'cylinder', size: [1, 9, 2], at: [0.126, 4.5, -0.001], turn: [370, -90, 0] })], 5);
  // A ball is as wide as it is high and deep, and a cylinder is round.
  expect(ball).toEqual(part({ name: 'Kugel oben', shape: 'ball', size: [2, 2, 2], color: '#aabbcc' }));
  expect(post).toEqual(part({ shape: 'cylinder', size: [1, 9, 1], at: [0.13, 4.5, 0], turn: [10, -90, 0] }));
});

it('says what is wrong with a part, so that the agent can put it right', () => {
  const said = (parts: unknown, most = 3) => { try { checkedParts(parts, most); return 'gut'; } catch (reason) { return (reason as Error).message; } };
  expect(said([part()])).toBe('gut');
  expect(said({})).toBe('has no parts');
  expect(said([])).toBe('has no parts');
  expect(said([part(), part(), part(), part()])).toBe('has 4 parts, at most 3 are allowed');
  // Too many are not even looked at.
  expect(said([part(), part(), part(), {}])).toBe('has 4 parts, at most 3 are allowed');
  // A mirrored part counts twice.
  expect(said([part(), part({ mirror: true, at: [2, 1, 0] }), part({ mirror: true, at: [2, 1, 0] })], 4)).toBe('has 5 parts, at most 4 are allowed');
  for (const [wrong, reason] of [[{ name: '' }, 'part 1 has no name'], [{ name: 7 }, 'part 1 has no name'], [{ shape: 'cone' }, 'part 1 “Kiste” has no known shape'], [{ size: [1, 2] }, 'part 1 “Kiste” needs three numbers for size'],
    [{ size: [1, 2, 0.01] }, 'part 1 “Kiste” is too small or too large'], [{ size: [1, 2, 2000] }, 'part 1 “Kiste” is too small or too large'], [{ at: [0, Number.NaN, 0] }, 'part 1 “Kiste” needs three numbers for at'], [{ at: [0, 3000, 0] }, 'part 1 “Kiste” is too far away'],
    [{ turn: '90' }, 'part 1 “Kiste” needs three numbers for turn'], [{ at: [-3000, 0, 0] }, 'part 1 “Kiste” is too far away'], ...['red', '#abc', '#abcdefg'].map(color => [{ color }, 'part 1 “Kiste” needs a color like #a1b2c3'] as const), [{ look: 'wood' }, 'part 1 “Kiste” has no known look'], [null, 'part 1 has no name']] as const)
    expect(said([wrong && { ...part(), ...wrong }])).toBe(reason);
});

it('keeps a model as short text and reads it back strictly', () => {
  const parts = [part({ mirror: true, at: [3, 1, 0] }), part({ shape: 'wedge', look: 'glass' })], text = writeModel(parts);
  expect(text).toBe('[["Kiste","block",[4,2,6],[3,1,0],[0,0,0],"#aa3322","plain",1],["Kiste","wedge",[4,2,6],[0,1,0],[0,0,0],"#aa3322","glass",0]]');
  expect(modelParts(text)).toEqual(parts);
  expect(blockModel(text)).toBe(text);
  for (const wrong of [undefined, 7, '', '{}', '[]', '[[]]', '[7]', text.replace('block', 'cone'), text.replace('4,', '4.001,'), text.replace('Kiste', 'Ki\\nste'), text.replace(',1]', ',2]'), text.replace('"plain",1', '"plain",1,5'), ` ${text}`, `[${Array.from({ length: 400 }, () => text.slice(1, -1)).join()}]`])
    expect(() => blockModel(wrong)).toThrow('Dieses Modell lässt sich nicht lesen.');
  // It has to fit into one request to a team server.
  const long = Array.from({ length: 160 }, (_, at) => part({ name: 'Querbalken über dem Tor '.repeat(2).slice(0, 38) + 'x', size: [100.25, 100.25, 100.25], at: [at + 0.25, 100.25, 100.25], turn: [10.25, 10.25, 10.25] }));
  expect(writeModel(long).length).toBeGreaterThan(MODEL_LENGTH);
  expect(checkedParts(long, 160)).toEqual(long);
  expect(() => blockModel(writeModel(long))).toThrow('Dieses Modell lässt sich nicht lesen.');
  expect(MODEL_LENGTH).toBeLessThan(20_000);
});

it('puts every part where it belongs, on the ground and in the middle', () => {
  const [box] = placed([part({ at: [10, 21, 4] })]);
  near(box!.at, [0, 1, 0]);
  near(box!.turn, [0, 0, 0, 1]);
  expect(modelSize([part({ at: [10, 21, 4] })])).toEqual([4, 2, 6]);
  // Turned by a quarter around y it is as wide as it was deep.
  expect(modelSize([part({ turn: [0, 90, 0] })])).toEqual([6, 2, 4]);
  // First z, then x, then y. A tall post that leans back by x and then turns by y points along x.
  const [post] = placed([part({ shape: 'cylinder', size: [1, 10, 1], turn: [90, 90, 0] })]);
  expect(modelSize([part({ shape: 'cylinder', size: [1, 10, 1], turn: [90, 90, 0] })])).toEqual([10, 1, 1]);
  near([Math.hypot(...post!.turn)], [1]);
});

it('mirrors a part to the other side, also a turned one', () => {
  const legs = placed([part({ size: [1, 4, 1], at: [2, 2, 1], turn: [10, 20, 30], mirror: true })]);
  expect(legs).toHaveLength(2);
  expect(legs[1]!.at[0]).toBeCloseTo(-legs[0]!.at[0], 5);
  near(legs[1]!.at.slice(1), legs[0]!.at.slice(1));
  near(legs[1]!.turn, [legs[0]!.turn[0], -legs[0]!.turn[1], -legs[0]!.turn[2], legs[0]!.turn[3]]);
  // What lies in the middle and is not turned to a side has no other side.
  expect(placed([part({ mirror: true })])).toHaveLength(1);
  expect(placed([part({ mirror: true, turn: [0, 0, 30] })])).toHaveLength(2);
});

it('finds what floats in the air', () => {
  const base = part({ size: [4, 1, 4], at: [0, 0.5, 0] });
  expect(floating([base, part({ name: 'Turm', size: [1, 5, 1], at: [0, 3.5, 0] })])).toEqual([]);
  expect(floating([base, part({ name: 'Turm', size: [1, 5, 1], at: [0, 3.55, 0] })])).toEqual([]);
  const fence = part({ name: 'Zaun', size: [0.2, 1, 4], at: [2, 1, 0], mirror: true });
  expect(floating([base, fence, part({ name: 'Turm', size: [1, 5, 1], at: [0, 5, 0] }), part({ name: 'Fahne', size: [2, 1, 0.2], at: [1, 7, 0] })])).toEqual(['Turm', 'Fahne']);
  // The larger group counts as the model, whichever comes first.
  expect(floating([part({ name: 'Wolke', at: [0, 30, 0] }), base, part({ name: 'Turm', size: [1, 5, 1], at: [0, 3.5, 0] })])).toEqual(['Wolke']);
  expect(floating([part({ name: 'Rad', size: [1, 1, 1], at: [6, 0.5, 0], mirror: true }), base, fence])).toEqual(['Rad']);
});

it('knows a rough version by how few parts it has', () => {
  expect([isRough(writeModel(Array.from({ length: PARTS_ROUGH }, () => part()))), isRough(writeModel(Array.from({ length: PARTS_ROUGH + 1 }, () => part())))]).toEqual([true, false]);
});
