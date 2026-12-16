import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

it('rejects an unanswered Electron debugging command instead of hanging the team smoke', () => {
  const result = spawnSync(process.execPath,
    [join(process.cwd(), 'scripts', 'smoke-team-two-process.mjs'), '--self-test-cdp-timeout'], {
      // The timeout path must run even without Git on PATH.
      env: { ...process.env, PATH: '', Path: '' },
      cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 5_000,
    });
  expect(result.error).toBeUndefined();
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('TEAM_CDP_TIMEOUT_SELF_TEST_OK');
});

it('requires a real absolute executable for the packaged planning smoke', () => {
  const result = spawnSync(process.execPath,
    [join(process.cwd(), 'scripts', 'smoke-team-two-process.mjs'), '--planning-only', '--executable', 'relative.exe'], {
      cwd: process.cwd(), encoding: 'utf8', windowsHide: true, timeout: 5_000,
    });
  expect(result.error).toBeUndefined();
  expect(result.status).not.toBe(0);
  expect(result.stderr).toContain('--executable requires an existing absolute packaged app path');
});
