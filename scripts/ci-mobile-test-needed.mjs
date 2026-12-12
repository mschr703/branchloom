import { appendFileSync } from 'node:fs';
import { relative } from 'node:path';
import { BaseSequencer, createVitest } from 'vitest/node';
import { CiWeightedSequencer } from './ci-weighted-sequencer.mjs';

const baseSha = process.env.BASE_SHA?.trim() ?? '';
const shardIndex = Number(process.env.CI_SHARD_INDEX);
const shardCount = Number(process.env.CI_SHARD_COUNT);

if (
  (baseSha && !/^[0-9a-f]{40}$/i.test(baseSha)) ||
  !Number.isInteger(shardIndex) ||
  !Number.isInteger(shardCount) ||
  shardCount < 1 ||
  shardIndex < 1 ||
  shardIndex > shardCount
) {
  throw new Error('Invalid CI base SHA or test shard.');
}

// With no merge base, the test step runs the whole suite, including mobile tests.
let selected = !baseSha;
let affectedFiles = null;
let shardFiles = null;

if (baseSha) {
  const vitest = await createVitest({
    watch: false,
    changed: baseSha,
    shard: `${shardIndex}/${shardCount}`,
    passWithNoTests: true,
  });
  try {
    const relevant = await vitest.getRelevantTestSpecifications();
    const Sequencer = process.env.CI_WEIGHTED_SHARD === '1' ? CiWeightedSequencer : BaseSequencer;
    const shard = await new Sequencer(vitest).shard(relevant);
    affectedFiles = relevant.length;
    shardFiles = shard.length;
    selected = shard.some((specification) => {
      const path = relative(vitest.config.root, specification.moduleId).replaceAll('\\', '/');
      return path.startsWith('tests/mobile/');
    });
  } finally {
    await vitest.close();
  }
}

if (process.env.GITHUB_OUTPUT) {
  appendFileSync(process.env.GITHUB_OUTPUT, `selected=${selected}\n`);
}

console.log(JSON.stringify({ affectedFiles, shardFiles, mobileSelected: selected }));
