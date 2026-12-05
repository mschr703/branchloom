import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { expect, it } from 'vitest';
import { verifyUpdateTargetCheckout } from '../../scripts/installed-update-target.mjs';

const script = join(process.cwd(), 'scripts', 'accept-installed-update.mjs');

it('runs the reviewed acceptance script against a clean detached target tag', () => {
  const directory = mkdtempSync(join(tmpdir(), 'branchloom-update-target-'));
  const git = (...args: string[]) => execFileSync('git', args, { cwd: directory, windowsHide: true,
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
  try {
    git('init', '-q');
    writeFileSync(join(directory, 'package.json'), '{"version":"1.2.3"}\n');
    git('add', 'package.json');
    git('-c', 'user.name=Acceptance Test', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Tagged package');
    git('tag', 'v1.2.3');
    git('checkout', '--detach', '-q', 'v1.2.3');
    const head = git('rev-parse', 'HEAD');
    expect(verifyUpdateTargetCheckout(directory, '1.2.3')).toBe(head);
    const result = spawnSync(process.execPath, [script, '--check-target-checkout'], { cwd: directory,
      encoding: 'utf8', windowsHide: true,
      env: { ...process.env, BRANCHLOOM_UPDATE_FROM: '1.2.2', BRANCHLOOM_UPDATE_TO: '1.2.3' } });
    expect(result.status).toBe(0);
    expect(result.stdout).toContain(`INSTALLED_UPDATE_TARGET_CHECKOUT_OK v1.2.3 ${head}`);

    git('checkout', '-q', '-b', 'same-commit-branch');
    expect(() => verifyUpdateTargetCheckout(directory, '1.2.3')).toThrow('detached');
    git('checkout', '--detach', '-q', 'v1.2.3');
    writeFileSync(join(directory, 'extra.txt'), 'uncommitted source\n');
    expect(() => verifyUpdateTargetCheckout(directory, '1.2.3')).toThrow('clean');
    git('add', 'extra.txt');
    git('-c', 'user.name=Acceptance Test', '-c', 'user.email=qa@example.invalid', 'commit', '-qm', 'Moved source');
    expect(() => verifyUpdateTargetCheckout(directory, '1.2.3')).toThrow('match release tag');
    expect(() => verifyUpdateTargetCheckout(directory, '../1.2.3')).toThrow('Invalid target release');
    expect(() => verifyUpdateTargetCheckout(directory, '1.2.4')).toThrow('package must be version 1.2.4');
  } finally {
    if (resolve(directory).startsWith(resolve(tmpdir()) + '\\') || resolve(directory).startsWith(resolve(tmpdir()) + '/'))
      rmSync(directory, { recursive: true, force: true });
  }
});
