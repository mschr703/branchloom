import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { expect, it } from 'vitest';

const script = join(process.cwd(), 'scripts', 'accept-installed-update.mjs');

function check(oldVersion: string, newVersion: string) {
  return spawnSync(process.execPath, [script, '--check-version-inputs'], {
    cwd: process.cwd(), encoding: 'utf8', windowsHide: true,
    env: { ...process.env, BRANCHLOOM_UPDATE_FROM: oldVersion, BRANCHLOOM_UPDATE_TO: newVersion },
  });
}

it('accepts a stable published update pair without starting an installer', () => {
  const result = check('0.1.7', '0.1.8');
  expect(result.status).toBe(0);
  expect(result.stdout).toContain('INSTALLED_UPDATE_VERSION_INPUTS_OK 0.1.7 -> 0.1.8');
  expect(check('0.9.9', '1.0.0').status).toBe(0);
});

it('rejects non-increasing, prerelease, path-like and overflowing release inputs', () => {
  for (const [oldVersion, newVersion] of [
    ['0.1.8', '0.1.8'], ['0.1.8', '0.1.7'], ['0.1.7', '../0.1.8'],
    ['0.1.7', '0.1.8-beta.1'], ['0.1.7', '99999999999999999999.0.0'],
  ]) {
    const result = check(oldVersion, newVersion);
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain('INSTALLED_UPDATE_VERSION_INPUTS_OK');
  }
});
