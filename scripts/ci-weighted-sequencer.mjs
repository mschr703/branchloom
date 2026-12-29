import { relative } from 'node:path';
import { BaseSequencer } from 'vitest/node';
import { testSeconds } from './ci-test-seconds.mjs';

// These numbers influence placement only. Every selected specification still runs once.
const slowFiles = new Map(Object.entries(testSeconds));
// The other files take 2.6 seconds on average, plus their own startup.
const ORDINARY = 3;

const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;

/** Balance the expensive integration fixtures without changing Vitest's related-test selection. */
export class CiWeightedSequencer extends BaseSequencer {
  async shard(files) {
    const { index, count } = this.ctx.config.shard;
    const buckets = Array.from({ length: count }, (_, position) => ({ index: position + 1, weight: 0, files: [] }));
    const ranked = files.map((spec) => {
      const path = relative(this.ctx.config.root, spec.moduleId).replaceAll('\\', '/');
      return { spec, path, weight: slowFiles.get(path) ?? ORDINARY };
    }).sort((a, b) => b.weight - a.weight || lexical(a.path, b.path));
    for (const item of ranked) {
      const next = buckets.reduce((best, bucket) => bucket.weight < best.weight ||
        (bucket.weight === best.weight && bucket.files.length < best.files.length) ||
        (bucket.weight === best.weight && bucket.files.length === best.files.length && bucket.index < best.index)
        ? bucket : best);
      next.files.push(item.spec);
      next.weight += item.weight;
    }
    return buckets[index - 1].files;
  }
}
