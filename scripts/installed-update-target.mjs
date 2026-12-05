import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function git(directory, args) {
  try {
    return execFileSync('git', args, { cwd: directory, encoding: 'utf8', windowsHide: true,
      timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch { throw new Error('The target release checkout could not be verified with Git.'); }
}

/** Verify the target checkout, while the acceptance script itself remains on the dispatched main revision. */
export function verifyUpdateTargetCheckout(directory, version) {
  if (typeof version !== 'string' || !stableVersion.test(version)) throw new Error('Invalid target release version.');
  let packageVersion;
  try { packageVersion = JSON.parse(readFileSync(join(directory, 'package.json'), 'utf8')).version; }
  catch { throw new Error('The target release package.json could not be read.'); }
  if (packageVersion !== version) throw new Error(`The target release package must be version ${version}.`);

  const head = git(directory, ['rev-parse', '--verify', 'HEAD']);
  const tag = git(directory, ['rev-parse', '--verify', `refs/tags/v${version}^{commit}`]);
  if (!/^[0-9a-f]{40,64}$/i.test(head) || head !== tag)
    throw new Error(`The target checkout must match release tag v${version}.`);
  const branch = spawnSync('git', ['symbolic-ref', '--quiet', 'HEAD'], {
    cwd: directory, encoding: 'utf8', windowsHide: true, timeout: 10_000, stdio: ['ignore', 'pipe', 'ignore'],
  });
  if (branch.error || branch.status !== 1)
    throw new Error('The target release checkout must be detached at its tag.');
  if (git(directory, ['status', '--porcelain=v1', '--untracked-files=normal']))
    throw new Error('The target release checkout must be clean before acceptance.');
  return head;
}
