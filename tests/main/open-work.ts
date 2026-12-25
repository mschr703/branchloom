import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'core.quotePath=false', ...args], { cwd, windowsHide: true, encoding: 'utf8' });

/**
 * A person in the middle of something in the project folder: one file staged and then changed again, a new one staged, another one not.
 * `tracked` is a file of the project that the result leaves alone. The answer reads everything Git and the disk know about them.
 */
export function openWork(repo: string, tracked: string): () => unknown {
  const files = [tracked, 'Entwürfe/neu vorgemerkt.txt', 'Entwürfe/Notiz äö.txt'];
  mkdirSync(join(repo, 'Entwürfe'));
  writeFileSync(join(repo, files[0]!), 'staged\r\nversion'); git(repo, 'add', '--', files[0]!);
  writeFileSync(join(repo, files[0]!), 'staged\r\nversion\nand more');
  writeFileSync(join(repo, files[1]!), 'new and staged\n'); git(repo, 'add', '--', files[1]!);
  writeFileSync(join(repo, files[2]!), 'only on this disk\n');
  return () => ({
    status: git(repo, 'status', '--porcelain', '--untracked-files=all'),
    staged: git(repo, 'ls-files', '--stage', '--', ...files),
    disk: files.map(file => existsSync(join(repo, file)) && readFileSync(join(repo, file)).toString('base64')),
  });
}
