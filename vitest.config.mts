import { defineConfig } from 'vitest/config';
import { CiWeightedSequencer } from './scripts/ci-weighted-sequencer.mjs';

export default defineConfig({
  test: {
    include: ['tests/**/*.test.ts', 'tests/**/*.test.tsx'],
    environment: 'node',
    setupFiles: ['tests/setup.ts'],
    // PowerShell/Git subprocess tests can outlive Vitest's 5 s default on
    // busy Windows laptops. Keep worker pressure bounded for native modules.
    maxWorkers: 1,
    testTimeout: 120_000,
    // The setup before a test starts the same subprocesses.
    hookTimeout: 120_000,
    ...(process.env.CI_WEIGHTED_SHARD === '1' ? { sequence: { sequencer: CiWeightedSequencer } } : {}),
  },
});
