import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { gitPathOptions as projectOptions } from '../../src/main/git-long-paths';
import { gitPathOptions, memberGitEnvironment, scanTeamMemberCommittedContent } from '../../src/main/team-member-content-scan';

// A review import can put verification.git under app data, corrections, reviews and
// a transfer ID. It is the pack path, not the member's filename, that exceeds MAX_PATH.
it('screens the same packed team result at a short path and a long verification path', async () => {
  expect(gitPathOptions).toEqual(projectOptions);
  const root = mkdtempSync(join(tmpdir(), 'bl-pack-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 }));
  const seed = join(root, 'seed');
  mkdirSync(seed);
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Example', '-c', 'user.email=test@example.invalid',
    '-c', 'commit.gpgSign=false', '-c', 'core.longpaths=true', ...args],
    { cwd: seed, env: memberGitEnvironment(), encoding: 'utf8', windowsHide: true }).trim();
  const commit = (name: string, text: string) => {
    writeFileSync(join(seed, name), text);
    git('add', '--', name);
    git('commit', '-qm', 'Update route');
    return git('rev-parse', 'HEAD');
  };
  git('init', '-q', '--template=', '--initial-branch=main', '--object-format=sha1');
  const baseCommit = commit('stops.txt', 'Seven');
  const headCommit = commit('stops.txt', 'Eight');
  const blocked = commit('.env.local', 'SYNTHETIC=1');
  git('update-ref', '--no-deref', 'HEAD', headCommit);
  git('repack', '-a', '-d');
  git('config', 'core.bare', 'true');
  const source = join(seed, '.git');
  const short = join(root, 'verification.git');
  const long = join(root, 'x'.repeat(Math.max(1, 196 - short.length)), 'verification.git');
  for (const worktreePath of [short, long]) cpSync(source, worktreePath, { recursive: true });
  const dir = join(long, 'objects', 'pack');
  const pack = readdirSync(dir).find(name => name.endsWith('.pack'));
  expect(pack).toBeDefined();
  expect(join(dir, pack!).length).toBeGreaterThanOrEqual(260);
  const scan = (worktreePath: string) => scanTeamMemberCommittedContent({ worktreePath, baseCommit, headCommit });
  const expected = scan(short);
  expect(expected).toMatchObject({ allowed: true, blockers: [], scannedBlobs: 1 });
  expect(scan(long)).toEqual(expected);

  // The standalone worker also checks commit metadata using a separate Git command.
  const worker = new Worker(join(__dirname, '../../src/main/card-disclosure-worker.ts'), {
    workerData: { worktreePath: long, baseCommit, headCommit }, env: memberGitEnvironment(), execArgv: [],
  });
  let summary: unknown;
  worker.once('message', value => { summary = value; });
  expect(await once(worker, 'exit')).toEqual([0]);
  expect(summary).toEqual({ state: 'clear', scannedBlobs: 1, findings: [] });

  // A path that can now be opened must still undergo the full content check.
  const refused = scanTeamMemberCommittedContent({ worktreePath: long, baseCommit, headCommit: blocked, notYetHead: true });
  expect(refused.allowed).toBe(false);
  expect(refused.blockers).toContainEqual({ path: '.env.local', category: 'sensitive-path' });
});
