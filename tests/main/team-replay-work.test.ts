import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import type { CorrectionReplay } from '../../src/main/team-correction-replay';
import { memberGitEnvironment } from '../../src/main/team-member-content-scan';
import { applyCorrectionReplay } from '../../src/main/team-replay-work';
import { matchesEarlierWork, prepareEarlierWork, REWORK_BASE_MOVED } from '../../src/main/team-rework';

function fixture(crlf = false) {
  const home = realpathSync.native(mkdtempSync(join(tmpdir(), 'replay-work-')));
  onTestFinished(() => removeFolder(home));
  const project = join(home, 'project'), run = randomUUID(), folder = join(home, run);
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Review',
    '-c', 'user.email=test@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd, env: memberGitEnvironment(), encoding: 'utf8', windowsHide: true }).trim();
  mkdirSync(project);
  git(project, 'init', '-q', '--template=');
  git(project, 'config', 'core.autocrlf', 'false');
  const path = 'Route über Land.txt', before = 'Station\nLake\n', after = before + 'Forest\n';
  writeFileSync(join(project, path), before);
  git(project, 'add', '--', path);
  git(project, 'commit', '-qm', 'team version');
  const head = git(project, 'rev-parse', 'HEAD');
  if (crlf) git(project, 'config', 'core.autocrlf', 'true');
  git(project, 'worktree', 'add', '-q', '-b', 'branchloom/member-' + run, '--', folder, head);
  const index = git(folder, 'rev-parse', '--path-format=absolute', '--git-path', 'index');
  const proposal: Extract<CorrectionReplay, { status: 'ready' }> = { status: 'ready', token: 'c'.repeat(64), files: [
    { path, before, after, mode: '100644', combined: true },
    { path: 'Text/Stop.txt', before: null, after: 'Next stop\n', mode: '100644', combined: false },
  ] };
  return { project, folder, index, head, proposal, git, path, before, after, changed: join(folder, path), added: join(folder, 'Text/Stop.txt') };
}

it('materializes a reviewed delta as open work only in the new worker folder and passes the final launch check', async () => {
  const f = fixture(true);
  const projectFile = join(f.project, f.path), originalIndex = readFileSync(f.index);
  writeFileSync(projectFile, 'local edits');
  const packed = await applyCorrectionReplay(f.folder, f.head, f.proposal);
  expect(packed).toMatchObject({ head: f.head, clean: false });
  expect(f.git(f.folder, 'rev-parse', 'HEAD')).toBe(f.head);
  expect(readFileSync(f.index)).toEqual(originalIndex);
  expect(readFileSync(f.changed, 'utf8')).toBe(f.after.replaceAll('\n', '\r\n'));
  expect(readFileSync(f.added, 'utf8')).toBe('Next stop\r\n');
  expect(readFileSync(projectFile, 'utf8')).toBe('local edits');
  expect(existsSync(join(f.project, 'Text'))).toBe(false);
  expect(f.git(f.folder, 'diff', '--cached', '--name-only')).toBe('');
  const prepared = await prepareEarlierWork(f.folder, packed);
  try {
    expect(await matchesEarlierWork(f.folder, packed, new Map(), prepared)).toBe(true);
    writeFileSync(f.changed, 'user edit after review');
    expect(await matchesEarlierWork(f.folder, packed, new Map(), prepared)).toBe(false);
    expect(readFileSync(f.changed, 'utf8')).toBe('user edit after review');
  } finally { prepared?.close(); }
});

it('rejects a different source, stale contents and Windows aliases before touching any tracked file', async () => {
  const f = fixture(), { files } = f.proposal;
  await expect(applyCorrectionReplay(f.project, f.head, f.proposal)).rejects.toThrow(REWORK_BASE_MOVED);
  await expect(applyCorrectionReplay(f.folder, 'd'.repeat(40), f.proposal)).rejects.toThrow(REWORK_BASE_MOVED);
  await expect(applyCorrectionReplay(f.folder, f.head, f.proposal, AbortSignal.abort())).rejects.toThrow('stopped before claim');
  for (const bad of [[{ ...files[0]!, before: 'old' }], [{ ...files[1]!, path: f.path.toLowerCase() }]]) {
    await expect(applyCorrectionReplay(f.folder, f.head, { ...f.proposal, files: bad })).rejects.toThrow(REWORK_BASE_MOVED);
  }
  expect(readFileSync(join(f.project, f.path), 'utf8')).toBe(f.before);
  expect(readFileSync(f.changed, 'utf8')).toBe(f.before);
  expect(existsSync(f.added)).toBe(false);
});

it('preserves local edits and the staged index even if only one file in a proposal conflicts', async () => {
  const f = fixture();
  writeFileSync(f.changed, 'uncommitted');
  await expect(applyCorrectionReplay(f.folder, f.head, f.proposal)).rejects.toThrow(REWORK_BASE_MOVED);
  expect(readFileSync(f.changed, 'utf8')).toBe('uncommitted');
  f.git(f.folder, 'add', '--', f.path);
  const index = readFileSync(f.index);
  await expect(applyCorrectionReplay(f.folder, f.head, f.proposal)).rejects.toThrow(REWORK_BASE_MOVED);
  expect(readFileSync(f.index)).toEqual(index);
  expect(readFileSync(f.changed, 'utf8')).toBe('uncommitted');
  expect(existsSync(f.added)).toBe(false);
});

it('does not replace a new local file with a proposed addition', async () => {
  const f = fixture();
  mkdirSync(join(f.folder, 'Text'));
  writeFileSync(f.added, 'my file');
  await expect(applyCorrectionReplay(f.folder, f.head, f.proposal)).rejects.toThrow(REWORK_BASE_MOVED);
  expect(readFileSync(f.changed, 'utf8')).toBe(f.before);
  expect(readFileSync(f.added, 'utf8')).toBe('my file');
});
