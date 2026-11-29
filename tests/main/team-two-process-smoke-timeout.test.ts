import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('rejects an unanswered Electron debugging command instead of hanging the team smoke', () => {
  const result = spawnSync(process.execPath,
    [join(process.cwd(), 'scripts', 'smoke-team-two-process.mjs'), '--self-test-cdp-timeout'], {
      cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 5_000,
    });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('TEAM_CDP_TIMEOUT_SELF_TEST_OK');
});
