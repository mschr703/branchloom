import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { divergentIntegrationDiff, joinDivergentIntegration } from '../../src/main/divergent-integration';
import { finishedWork, folderWork } from '../../src/main/finished-work';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { previewPrDraft } from '../../src/main/pr-draft';
import { readRunGitLines } from '../../src/main/run-git-lines';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { scanTeamMemberCommittedContent } from '../../src/main/team-member-content-scan';

/**
 * Windows takes paths of up to 259 characters. Git first looks whether a range of commits is also the name of a file. With two full
 * hashes that name has 82 characters, so in a long folder already the question fails, unless `--` says that no file name follows.
 */
describe('a card folder that is nearly as long as Windows allows', () => {
  let root = '', repo = '', store: StudioStore, projectId = '', columnId = '';
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Synthetic', '-c', 'user.email=synthetic@example.invalid', ...args],
    { cwd, encoding: 'utf8', windowsHide: true }).trim();
  const commit = (cwd: string, name: string, text: string) => {
    writeFileSync(join(cwd, name), text); git(cwd, 'add', '--', name); git(cwd, 'commit', '-qm', 'change');
    return git(cwd, 'rev-parse', 'HEAD');
  };
  /** A finished run of a simulated agent in the folder of its own card. */
  const finished = async (title: string, name: string) => {
    const cardId = store.createCard({ projectId, columnId, title }).id, { path } = ensureCardWorktree(store, cardId);
    expect(path.length).toBeGreaterThan(259 - 82);
    const base = git(path, 'rev-parse', 'HEAD');
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: path });
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'codex', mode: 'one-shot', configuredModel: null,
      configuredEffort: null, profileArgumentCount: 0, sources: ['card-text'], promptDelivery: 'argv', git: captureRunGit(path, 'card-worktree') });
    const head = commit(path, name, `${title}\n`);
    store.finishSession(session.id, 'exited', 0);
    await recordSessionGitResult(store, session.id, path);
    return { cardId, path, base, head };
  };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-deep-'));
    repo = join(root, 'repo');
    const id = 'x'.repeat(36), data = join(root, 'd'.repeat(Math.max(1, 185 - join(root, 'd', 'worktrees', id, id).length)));
    mkdirSync(repo); mkdirSync(data);
    git(repo, 'init', '-q', '-b', 'main');
    commit(repo, 'package.json', JSON.stringify({ private: true, scripts: { test: 'node -e "process.exit(0)"' } }));
    store = new StudioStore(join(data, 'studio.sqlite'));
    projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
    columnId = store.snapshot(projectId).columns[0]!.id;
  });
  afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('brings two cards that worked at the same time into the project', async () => {
    const first = await finished('First', 'first.txt'), second = await finished('Second', 'second.txt');
    setIntegrationTestScript(store, { projectId, scriptName: 'test' });
    for (const { cardId, head } of [first, second]) {
      enqueueIntegration(store, cardId);
      let row = prepareIntegration(store, cardId);
      if (cardId === second.cardId) {
        expect(row.state).toBe('blocked');
        expect(joinDivergentIntegration(store, cardId)).toMatchObject({ state: 'ready', conflicts: [] });
        expect(divergentIntegrationDiff(store, cardId)).toMatchObject({ files: 1, diff: expect.stringContaining('+Second') });
        row = prepareIntegration(store, cardId);
      } else expect(row.sourceHead).toBe(head);
      expect(row.state).toBe('ready');
      expect((await runIntegrationTest(store, cardId, 60_000)).state).toBe('passed');
      attestIntegrationReview(store, { cardId, confirm: true });
      expect(approveIntegration(store, { cardId, confirm: true }).state).toBe('integrated');
    }
    expect(['first.txt', 'second.txt'].map(name => readFileSync(join(repo, name), 'utf8').trim())).toEqual(['First', 'Second']);
  }, 240_000);

  it('reads what a card changed, for the finished work, a pull request and the team', async () => {
    const { cardId, path, base, head } = await finished('First', 'first.txt');
    const work = { files: [expect.objectContaining({ path: 'first.txt', added: 1, removed: 0 })] };
    expect(await finishedWork(store, cardId)).toMatchObject(work);
    expect(await folderWork(cardId, path, base)).toMatchObject(work);
    expect(previewPrDraft(store, cardId, 'en')).toMatchObject({ text: expect.stringMatching(/` change\n[^]*`first\.txt`/) });
    expect(await readRunGitLines({ cwd: path, base, head, untracked: [], signal: AbortSignal.timeout(60_000), run: async args => git(path, ...args) }))
      .toMatchObject({ entries: [{ path: 'first.txt', added: 1 }], merged: false });
    expect(scanTeamMemberCommittedContent({ worktreePath: path, baseCommit: base, headCommit: head })).toMatchObject({ allowed: true, scannedBlobs: 1 });
  }, 120_000);

  it('closes every range of commits in a Git call with --', () => {
    const open = readdirSync('src/main').filter(name => name.endsWith('.ts')).flatMap(name =>
      [...readFileSync('src/main/' + name, 'utf8').matchAll(/(?:`[^`\n]*\}\.{2,3}\$\{[^`\n]*`|'[^'\n]*\.\.HEAD')\s*[\])]/g)].map(found => `${name}: ${found[0]}`));
    expect(open).toEqual([]);
  });
});
