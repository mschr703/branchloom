import { relative } from 'node:path';
import { BaseSequencer } from 'vitest/node';

// Whole-file durations in seconds from Fast CI 48988136344 and 48990847692
// (Windows, 12 Dec 2026). Only measured slow files have explicit weights.
// These numbers influence placement only. Every selected specification still runs once.
const slowFiles = new Map(Object.entries({
  'tests/main/divergent-integration.test.ts': 148,
  'tests/main/integration-evidence.test.ts': 96,
  'tests/main/member-integration-source.test.ts': 92,
  'tests/main/manual-revision.test.ts': 64,
  'tests/main/queue-git-dependencies.test.ts': 57,
  'tests/main/card-qa.test.ts': 49,
  'tests/main/integration-queue.test.ts': 45,
  'tests/main/dev-environment.test.ts': 41,
  'tests/main/queue-auto-qa.test.ts': 29,
  'tests/main/integration-auto.test.ts': 29,
  'tests/main/worktree-cleanup.test.ts': 27,
  'tests/main/queue-agent-review.test.ts': 27,
  'tests/main/conflict-radar.test.ts': 26,
  'tests/main/task-revision-cleanup.test.ts': 25,
  'tests/main/workflow-worktree.test.ts': 23,
  'tests/main/direct-auto-review.test.ts': 22,
  'tests/main/queue.test.ts': 20,
  'tests/main/team-member-review-import.test.ts': 20,
  'tests/main/integration-results.test.ts': 18,
  'tests/main/team-member-worker.test.ts': 16,
  'tests/main/usage-sessions.test.ts': 29,
  'tests/main/whiteboard.test.ts': 29,
  'tests/main/queue-auto-qa-execution.test.ts': 16,
  'tests/main/team-member-content-scan.test.ts': 17,
  'tests/main/card-planning.test.ts': 25,
  'tests/main/git-worktree-merge.test.ts': 20,
}));

const lexical = (a, b) => a < b ? -1 : a > b ? 1 : 0;

/** Balance the expensive integration fixtures without changing Vitest's related-test selection. */
export class CiWeightedSequencer extends BaseSequencer {
  async shard(files) {
    const { index, count } = this.ctx.config.shard;
    const buckets = Array.from({ length: count }, (_, position) => ({ index: position + 1, weight: 0, files: [] }));
    const ranked = files.map((spec) => {
      const path = relative(this.ctx.config.root, spec.moduleId).replaceAll('\\', '/');
      return { spec, path, weight: slowFiles.get(path) ?? 1 };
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
