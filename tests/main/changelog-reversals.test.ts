import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { projectChangelog } from '../../src/main/changelog';
import { changelogReversals, setChangelogReversalIntent } from '../../src/main/changelog-reversals';
import { gitEnvironment } from '../../src/main/worktree-inspection';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { createTeamWorkspace } from '../../src/main/team-workspace';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-return-'));
  const repo = join(root, 'repo');
  const db = join(root, 'local.sqlite');
  mkdirSync(repo);
  let store = new StudioStore(db);
  onTestFinished(() => {
    store.close();
    rmSync(root, { force: true, recursive: true, maxRetries: 5, retryDelay: 100 });
  });
  const { GIT_NO_REPLACE_OBJECTS, ...fixtureEnv } = gitEnvironment();
  const git = (...args: string[]) => execFileSync('git', ['-c', 'user.name=Fixture', '-c', 'user.email=test@example.invalid',
    '-c', 'core.hooksPath=/dev/null', '-c', 'commit.gpgSign=false', ...args], {
    cwd: repo, windowsHide: true, encoding: 'utf8', env: { ...fixtureEnv, GIT_CONFIG_NOSYSTEM: '1',
      GIT_CONFIG_GLOBAL: process.platform === 'win32' ? 'NUL' : '/dev/null' }, timeout: 10_000,
  }).trim();
  git('init', '-q');
  const projectId = store.createProject({ name: 'Example', path: repo }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const cards = ['Move helper', 'Use inline code', 'Restore helper'].map(title =>
    store.createCard({ projectId, columnId, title }));
  const agent = store.saveAgent({ name: 'Example agent', kind: 'custom', command: process.execPath, args: [], model: null, enabled: true });
  const head = () => git('rev-parse', 'HEAD');
  const commit = (text: string) => {
    writeFileSync(join(repo, 'unreported.txt'), text);
    git('add', 'unreported.txt');
    git('commit', '-qm', 'Unreported subject');
    return head();
  };
  const initial = commit('private-A');
  async function run(index: number, text: string) {
    const start = captureRunGit(repo, 'project');
    const session = reserveCardSession(store, { cardId: cards[index]!.id, agentId: agent.id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
      configuredEffort: null, configuredModel: null, profileArgumentCount: 0, sources: ['card-text'],
      promptDelivery: 'argv', git: start });
    const commitId = commit(text);
    recordProcessExited(store, session.id, 0);
    store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(store, session.id, repo)).toBe(true);
    recordGitCaptureSettled(store, session.id, true);
    return { commitId, sessionId: session.id };
  }
  return { get store() { return store; }, projectId, repo, cards, git, initial, run, commit, head,
    reopen() { store.close(); store = new StudioStore(db); },
    read: (expectedHead: string) => changelogReversals(store, projectId, expectedHead, '', new Date().toISOString()),
  };
}

it('links only exact alternating trees and binds the reversible personal decision to the entire sequence', async () => {
  const f = fixture();
  const first = await f.run(0, 'private-B');
  const second = await f.run(1, 'private-A');
  const report = await projectChangelog(f.store, f.projectId, 'week');
  const event = report.reversals?.[0];
  expect(event?.steps).toMatchObject([
    { before: f.initial, after: first.commitId, sessionId: first.sessionId, cardId: f.cards[0]!.id },
    { before: first.commitId, after: second.commitId, sessionId: second.sessionId, cardId: f.cards[1]!.id },
  ]);
  expect(JSON.stringify(event)).not.toMatch(/unreported|private-|Unreported/);
  expect(f.store.db.prepare("SELECT 1 FROM sqlite_master WHERE name='changelog_reversal_marks'").get()).toBeUndefined();
  const mark = (reviewKey: string, intentional: boolean, expectedHead = second.commitId) =>
    setChangelogReversalIntent(f.store, { projectId: f.projectId, expectedHead, reviewKey, intentional });
  const accepted = await mark(event!.reviewKey, true);
  expect(accepted.intentional).toBe(true);
  f.reopen();
  expect(await f.read(second.commitId)).toEqual([accepted]);
  const reopened = await mark(accepted.reviewKey, false);
  expect(reopened.intentional).toBe(false);
  await expect(mark(event!.reviewKey, true)).rejects.toThrow();
  const old = await mark(reopened.reviewKey, true);
  const third = await f.run(2, 'private-B');
  const current = await f.read(third.commitId);
  expect(current).toHaveLength(1);
  expect(current[0]!.intentional).toBe(false);
  expect(current[0]!.steps.map(item => item.after)).toEqual([first.commitId, second.commitId, third.commitId]);
  await expect(mark(old.reviewKey, false)).rejects.toThrow();
  await expect(mark(old.reviewKey, false, third.commitId)).rejects.toThrow();
  const marked = await mark(current[0]!.reviewKey, true, third.commitId);
  const later = f.commit('independent');
  await expect(mark(marked.reviewKey, false, third.commitId)).rejects.toThrow();
  expect((await f.read(later))[0]?.intentional).toBe(true);
  expect(f.head()).toBe(later);
  expect(f.git('status', '--porcelain')).toBe('');
}, 30_000);

it('rejects dirty, unfinished, unverified, ambiguous, stale and cross-project receipts without touching the original', async () => {
  const f = fixture();
  const first = await f.run(0, 'private-B');
  const second = await f.run(1, 'private-A');
  const db = f.store.db;
  const read = () => f.read(second.commitId);
  const original = (await read())[0]!;
  expect(original.intentional).toBe(false);
  const change = { projectId: f.projectId, expectedHead: second.commitId, reviewKey: original.reviewKey, intentional: true };
  for (const sql of [
    'UPDATE session_run_evidence SET git_dirty=1', 'UPDATE session_run_git_result SET git_dirty=1',
    'UPDATE session_run_git_result SET preexisting_changes=1', "UPDATE session_finalizations SET git_capture_state='pending'",
    "UPDATE session_finalizations SET stop_requested_at='requested'", 'UPDATE session_finalizations SET process_exit_code=1',
    "UPDATE session_run_git_result SET git_scope='card-worktree'", 'DELETE FROM session_card_revisions',
    "UPDATE sessions SET state='failed'", 'UPDATE cards SET archived_at=created_at',
    "UPDATE session_run_evidence SET git_checked_at='2000-01-01T00:00:00.000Z'",
    "UPDATE session_run_evidence SET prompt_delivery='none'",
    "UPDATE session_run_evidence SET sources_json='[\"card-text\",\"team-coordination\"]'",
    "UPDATE sessions SET worktree_path='outside'; UPDATE session_run_evidence SET git_scope='card-worktree'; UPDATE session_run_git_result SET git_scope='card-worktree'",
    "INSERT INTO project_run_pauses SELECT id, created_at FROM projects",
    "CREATE TABLE IF NOT EXISTS project_team_transfers(project_id TEXT); INSERT INTO project_team_transfers(project_id) SELECT id FROM projects",
  ]) {
    db.exec('SAVEPOINT fault');
    try { db.exec(sql); expect(await read(), sql).toEqual([]); }
    finally { db.exec('ROLLBACK TO fault; RELEASE fault'); }
  }
  db.exec('SAVEPOINT ambiguous');
  try {
    const copy = f.store.createSession({ cardId: f.cards[2]!.id, agentId: f.store.session(first.sessionId).agentId });
    f.store.finishSession(copy.id, 'exited', 0);
    db.prepare(`INSERT INTO session_run_git_result SELECT ?, git_scope,git_head,git_dirty,git_checked_at,
      files_json,file_count,truncated,preexisting_changes FROM session_run_git_result WHERE session_id=?`).run(copy.id, first.sessionId);
    expect(await read()).toEqual([]);
  } finally { db.exec('ROLLBACK TO ambiguous; RELEASE ambiguous'); }
  db.prepare('UPDATE cards SET content_revision=content_revision+1 WHERE id=?').run(f.cards[0]!.id);
  await expect(setChangelogReversalIntent(f.store, change)).rejects.toThrow();
  const updated = (await read())[0]!;
  expect(updated.steps[0]!.currentRevision).toBe(updated.steps[0]!.cardRevision + 1);
  const otherPath = join(f.repo, '..', 'other');
  mkdirSync(otherPath);
  const other = f.store.createProject({ name: 'Other', path: otherPath });
  await expect(setChangelogReversalIntent(f.store, { ...change, projectId: other.id, reviewKey: updated.reviewKey })).rejects.toThrow();
  createTeamWorkspace(db, { projectId: f.projectId, workspaceName: 'Test workspace', ownerName: 'Owner' });
  expect(await read()).toEqual([]);
  await expect(setChangelogReversalIntent(f.store, { ...change, reviewKey: updated.reviewKey })).rejects.toThrow();
  expect(f.head()).toBe(second.commitId);
}, 30_000);

it('ignores similar edits, a repeat on one card, and a return interrupted by a manual commit', async () => {
  const f = fixture();
  await f.run(0, 'private-B');
  await f.run(0, 'private-A');
  expect(await f.read(f.head())).toEqual([]);
  await f.run(1, 'private-C');
  expect(await f.read(f.head())).toEqual([]);
  f.commit('manual');
  await f.run(2, 'private-A');
  expect(await f.read(f.head())).toEqual([]);
}, 30_000);

it('cannot infer a reversal from a replacement object or a merge returning to the same tree', async () => {
  const f = fixture();
  const first = await f.run(0, 'private-B');
  const second = await f.run(1, 'private-C');
  const original = f.git('rev-parse', f.initial + '^{tree}');
  const fake = f.git('commit-tree', original, '-p', first.commitId, '-m', 'Substitution');
  f.git('replace', second.commitId, fake);
  expect(f.git('rev-parse', 'HEAD^{tree}')).toBe(original);
  expect(await f.read(second.commitId)).toEqual([]);
  f.git('replace', '-d', second.commitId);
  const side = f.git('commit-tree', original, '-p', f.initial, '-m', 'Side');
  const merge = f.git('commit-tree', original, '-p', first.commitId, '-p', side, '-m', 'Merge');
  f.git('update-ref', 'HEAD', merge, second.commitId);
  f.store.db.prepare('UPDATE session_run_git_result SET git_head=? WHERE session_id=?').run(merge, second.sessionId);
  expect(await f.read(merge)).toEqual([]);
}, 30_000);
