import { execFileSync } from 'node:child_process';
import { mkdtempSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { canContinueCorrection } from '../../src/main/team-correction-comparison';
import { memberGitEnvironment } from '../../src/main/team-member-content-scan';

it('distinguishes an edit from a removal, even when the file comes back locally', () => {
  const cwd = mkdtempSync(join(tmpdir(), 'file-continuation-'));
  onTestFinished(() => rmSync(cwd, { force: true, recursive: true, maxRetries: 4 }));
  const run = (args: string[]) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
    '-c', 'core.autocrlf=false', ...args], { cwd, env: memberGitEnvironment(), encoding: 'utf8', windowsHide: true });
  run(['init', '--quiet', '--template=', '--initial-branch=main']);
  const names = ['route 1.txt', 'old.txt', 'moved.txt', 'replaced.txt'];
  for (const name of names) writeFileSync(join(cwd, name), 'first\n');
  run(['add', '--', ...names]);
  run(['commit', '-qm', 'initial']);
  writeFileSync(join(cwd, 'route 1.txt'), 'first\nsecond\n');
  writeFileSync(join(cwd, 'replaced.txt'), 'other\n');
  rmSync(join(cwd, 'old.txt'));
  renameSync(join(cwd, 'moved.txt'), join(cwd, 'new.txt'));
  run(['add', '-A']);
  run(['commit', '-qm', 'checked changes']);
  writeFileSync(join(cwd, 'old.txt'), 'local only\n');
  let raw: string | undefined;
  const inspect = (paths: string[]) => canContinueCorrection(args => raw ??= run(args), 'HEAD~1', 'HEAD', paths);
  expect(inspect(['route 1.txt', 'replaced.txt'])).toBe(true);
  for (const invalid of ['Route 1.txt', 'old.txt', 'moved.txt', 'new.txt', 'absent.txt', 'route 1.txt/sub'])
    expect(inspect(['route 1.txt', invalid])).toBe(false);
}, 90_000);

it('refuses symlinks, submodules, partial records and unexpected output', () => {
  for (const line of ['120000 120000', '100644 120000', '160000 160000', '100644 040000']) {
    expect(canContinueCorrection(() => ':' + line + ' a b M\0route\0', 'a', 'b', ['route'])).toBe(false);
  }
  for (const raw of [':100644 100755 a b M\0route', ':100644 100755 a b M\0route\0unexpected\0', '']) {
    expect(canContinueCorrection(() => raw, 'a', 'b', ['route'])).toBe(false);
  }
});
