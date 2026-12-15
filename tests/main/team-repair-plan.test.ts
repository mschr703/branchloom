import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { jointHash } from '../../src/main/team-joint-files';
import { planRecordRepair, repairInstructions } from '../../src/main/team-repair-plan';

const group = randomUUID();
const field = (name: string) => jointHash([group, 1, name]);
const plan = (text: string, names = ['stock']) => planRecordRepair(Buffer.from(text), group, 1, names.map(field));

it('edits only required value tokens and never puts file values or names in the model projection', () => {
  const data = '\uFEFF[\r\n{"name":"Private text", "stock":21, "extra":"10", "open":true, "ratio": 2.10100},\r\n'
    + '{"name":"Another row", "stock" : "-12", "extra":10, "open":"false","ratio":1e-3}\r\n]\n';
  const p = plan(data, ['stock','open']);
  expect(p.corrected.toString()).toBe(data.replace('"-12"', '-12').replace('"false"', 'false'));
  expect(p.count).toBe(2);
  expect(p.columns).toEqual([{ target: 'integer', native: 1, quoted: 1 }, { target: 'boolean', native: 1, quoted: 1 }]);
  const prompt = repairInstructions(p.columns);
  for (const value of ['Private text','name','stock','Another row','-12','2.10100','extra','open']) expect(prompt).not.toContain(value);
});

it.each(['"007"', '"-0"', '"0.0"', '"0e1"', '"+1"', '"yes"', 'false', 'null', '[]', '{}', '" 1"', '"1 "',
  '"9007199254740992"', '"\\u0030"', '6', '"unrelated"', '""'])('rejects unclear or unsafe type %s', value => {
  expect(() => plan(`[{"name":"x","stock":7},{"name":"y","stock":${value}}]`)).toThrow();
});

it('stops for an absent, renamed, duplicate, sensitive or identifier field, or a stale agreement', () => {
  const raw = '[{"name":"x","stock":7},{"name":"y","stock":"0"}]';
  for (const key of ['missing','other']) {
    expect(() => plan(raw, [key])).toThrow();
    expect(() => plan(raw, [key,'stock'])).toThrow();
  }
  expect(() => plan(raw.replace(',"stock":7', ''))).toThrow();
  expect(() => plan(raw.replace('"stock":7', '"stock":7,"stock":8'))).toThrow();
  expect(() => plan(raw.replace('"name":"y"', '"password":"never"'))).toThrow();
  for (const key of ['id', 'sku', 'articleId', 'product_key', 'customerid', 'barcode', 'accountNumber', 'phone_number', 'serialNumber', 'user_id_2'])
    expect(() => plan(raw.replaceAll('stock', key), [key])).toThrow();
  expect(() => planRecordRepair(Buffer.from(raw), group, 2, [field('stock')])).toThrow();
  expect(() => planRecordRepair(Buffer.from(raw), randomUUID(), 1, [field('stock')])).toThrow();
  expect(() => plan(raw.replace('"stock":7', '"stock":9007199254740993'))).toThrow();
  expect(() => plan(raw.replace('"stock":7', '"stock":"7"'))).toThrow();
});
