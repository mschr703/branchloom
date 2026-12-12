import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { CiWeightedSequencer } from '../scripts/ci-weighted-sequencer.mjs';

const root = resolve('synthetic-test-root');
const paths = [
  'tests/main/divergent-integration.test.ts',
  'tests/main/integration-evidence.test.ts',
  'tests/main/member-integration-source.test.ts',
  ...Array.from({ length: 60 }, (_, index) => `tests/main/ordinary-${index}.test.ts`),
];
const specifications = paths.map((path) => ({ moduleId: join(root, path) }));

async function shards(files = specifications) {
  const result: typeof specifications[] = [];
  for (let index = 1; index <= 5; index++) {
    const sequencer = new CiWeightedSequencer({ config: { root, shard: { index, count: 5 } } } as never);
    result.push(await sequencer.shard(files as never) as typeof specifications);
  }
  return result;
}

it('assigns every selected test once and separates the three measured slow integration files', async () => {
  const result = await shards();
  const assigned = result.flat().map((file) => file.moduleId);
  expect(assigned).toHaveLength(specifications.length);
  expect(new Set(assigned).size).toBe(specifications.length);
  for (const name of paths.slice(0, 3)) {
    expect(result.filter((shard) => shard.some((file) => file.moduleId === join(root, name)))).toHaveLength(1);
  }
  expect(new Set(paths.slice(0, 3).map((name) => result.findIndex((shard) =>
    shard.some((file) => file.moduleId === join(root, name))))).size).toBe(3);
  expect((await shards([...specifications].reverse())).map((shard) => shard.map((file) => file.moduleId)))
    .toEqual(result.map((shard) => shard.map((file) => file.moduleId)));
});

it('keeps empty shards when there are fewer affected files than runners', async () => {
  const result = await shards(specifications.slice(0, 2));
  expect(result.flat()).toHaveLength(2);
  expect(result.filter((shard) => shard.length === 0)).toHaveLength(3);
});
