import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { recordTeamCoordinationLaunch, saveTeamCoordination } from '../../src/main/team-coordination';
import { combinedManagerTest } from '../../src/main/team-manager-combined';
import { managerGroupResult } from '../../src/main/team-manager-results';
import { MANAGER_CODE_HIDDEN } from '../../src/shared/team-manager-coordination';
import { createTeamWorkspace } from '../../src/main/team-workspace';

vi.mock('node:child_process', { spy: true });

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'core.hooksPath=disabled-hooks', '-c', 'user.name=Synthetic',
    '-c', 'user.email=synthetic@example.invalid', '-c', 'commit.gpgSign=false', ...args],
    { cwd, timeout: 5000, windowsHide: true, encoding: 'utf8' }).trim();
}

const root = mkdtempSync(join(tmpdir(), 'branchloom-combined-'));
const store = new StudioStore(join(root, 'studio.sqlite'));
const db = store.db;
afterAll(() => {
  store.close();
  if (dirname(resolve(root)) !== resolve(tmpdir())) throw new Error('Invalid synthetic manager test directory.');
  rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

async function fixture() {
  const repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q');
  git(repo, 'config', '--local', 'core.hooksPath', 'disabled-hooks');
  git(repo, 'config', '--local', 'core.autocrlf', 'false');
  const script = 'node verify.js';
  writeFileSync(join(repo, 'package.json'), JSON.stringify({ scripts: { verify: script } }));
  writeFileSync(join(repo, 'verify.js'), `
    const assert = require('node:assert/strict');
    const { readFileSync, existsSync } = require('node:fs');
    const fields = JSON.parse(readFileSync('interface.json', 'utf8'));
    const rows = JSON.parse(readFileSync('records.json', 'utf8'));
    assert.deepEqual(rows.map(row => row[fields.quantity]), [0, 3]);
    assert.equal(existsSync('obsolete.txt'), false);
    console.log('Verified both inputs');
  `);
  writeFileSync(join(repo, 'obsolete.txt'), 'removed by second card');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Initial project');
  const projectId = store.createProject({ name: 'Example', path: repo }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const a = store.createCard({ projectId, columnId, title: 'Interface' });
  const b = store.createCard({ projectId, columnId, title: 'Records' });
  const agentId = store.agents()[0]!.id;
  const owner = createTeamWorkspace(db, { workspaceName: 'Demo', projectId, ownerName: 'Owner' });
  const group = saveTeamCoordination(store, { workspaceId: owner.workspaceId, credential: owner.credential, projectId,
    cardId: a.id, cardIds: [a.id, b.id], agreement: 'Use numeric quantities.', groupId: null, expectedRevision: 0 }).group!;
  const run = async (cardId: string, file: string) => {
    const tree = ensureCardWorktree(store, cardId);
    const session = reserveCardSession(store, { cardId, agentId, worktreePath: tree.path });
    recordTeamCoordinationLaunch(store, cardId, session.id, group);
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Synthetic', agentKind: 'custom', mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['card-text', 'team-coordination'],
      promptDelivery: 'argv', git: captureRunGit(tree.path, 'card-worktree') });
    writeFileSync(join(tree.path, file), JSON.stringify(cardId === a.id ? { quantity: 'units' } : [{ units: 0 }, { units: 3 }]));
    if (cardId === b.id) unlinkSync(join(tree.path, 'obsolete.txt'));
    git(tree.path, 'add', '-A');
    git(tree.path, 'commit', '-qm', 'Card change');
    store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(store, session.id, tree.path)).toBe(true);
    return { path: tree.path, head: git(tree.path, 'rev-parse', 'HEAD'), id: session.id };
  };
  const first = await run(a.id, 'interface.json');
  const second = await run(b.id, 'records.json');
  git(first.path, 'merge', '-q', '--no-edit', second.head);
  enqueueIntegration(store, a.id);
  const item = prepareIntegration(store, a.id);
  expect(item.state).toBe('ready');
  enqueueIntegration(store, b.id);
  const peer = prepareIntegration(store, b.id);
  expect(peer.state).toBe('ready');
  setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
  const runs = managerGroupResult(db, group).runs;
  // Replay additional attempts without running more scripts for the failure cases.
  const at = new Date().toISOString();
  const scriptHash = createHash('sha256').update(JSON.stringify(['verify', null, script, null])).digest('hex');
  const receipt = (state = 'passed', code: number | null = 0, head = item.sourceHead, target = item) => {
    db.prepare('UPDATE integration_items SET source_head = ? WHERE id = ?').run(head, target.id);
    db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint,
      script_name, script_hash, state, exit_code, output_tail, started_at, ended_at)
      VALUES (?, ?, ?, ?, ?, 'verify', ?, ?, ?, 'Private output', ?, ?)`)
      .run(target.id, target.cardId, head, target.targetHead, target.cardFingerprint, scriptHash, state, code, at, at);
  };
  const read = () => combinedManagerTest(db, group, runs);
  return { repo, first, second, item, peer, group, runs, receipt, read, at };
}

let f: Awaited<ReturnType<typeof fixture>>;
beforeAll(async () => { f = await fixture(); }, 35_000);
beforeEach(() => {
  db.exec('SAVEPOINT example');
  vi.mocked(spawnSync).mockClear();
});
afterEach(() => db.exec('ROLLBACK TO example; RELEASE example'));

it('uses only an existing common check and does not invoke Git on every refresh', () => {
  expect(f.read()).toBeNull();
  expect(spawnSync).not.toHaveBeenCalled();
  f.receipt();
  const result = f.read();
  expect(result).toEqual({ state: 'passed', head: f.item.sourceHead, at: f.at, detail: expect.stringContaining('npm') });
  expect(JSON.stringify(result)).not.toMatch(/Private|\.json|verify|branchloom-combined/);
  expect(spawnSync).toHaveBeenCalled();
  vi.mocked(spawnSync).mockClear();
  expect(f.read()).toEqual(result);
  expect(spawnSync).not.toHaveBeenCalled();
});

it('projects the existing npm check that actually exercised both card outputs at the merged commit', async () => {
  const test = await runIntegrationTest(store, f.item.cardId, 15_000);
  expect(test).toMatchObject({ current: true, state: 'passed', exitCode: 0, sourceHead: f.item.sourceHead });
  expect(test.outputTail).toContain('Verified both inputs');
  const receipt = f.read();
  expect(receipt).toMatchObject({ state: 'passed', head: test.sourceHead, at: test.endedAt });
  const status = managerGroupResult(db, f.group);
  expect(status.state).toBe('passed');
  expect(status.combinedTest).toMatchObject({ state: 'passed', head: test.sourceHead, at: test.endedAt });
  expect(JSON.stringify(status)).not.toMatch(/Verified both inputs|verify\.js|\.json|branchloom-combined/);
  const planning = managerGroupResult(db, f.group, undefined, false);
  expect(planning).toEqual({ state: 'unchecked', detail: MANAGER_CODE_HIDDEN, runs: status.runs });
  expect(JSON.stringify(planning)).not.toContain(test.sourceHead);
}, 35_000);

it('does not resurface an older combined pass after the other card tests its separate changes', () => {
  f.receipt();
  f.receipt('passed', 0, f.peer.sourceHead, f.peer);
  expect(f.read()).toBeNull();
});

it('retries transient Git errors after a pause instead of blocking every refresh', () => {
  f.receipt();
  const now = Date.now();
  db.prepare('UPDATE integration_test_runs SET ended_at = ?').run(new Date(now + 1000).toISOString());
  vi.mocked(spawnSync).mockImplementationOnce(() => { throw new Error('Temporary error'); });
  expect(f.read()).toBeNull();
  expect(f.read()).toBeNull();
  expect(spawnSync).toHaveBeenCalledTimes(1);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now + 40_000);
  try { expect(f.read()?.state).toBe('passed'); }
  finally { clock.mockRestore(); }
});

it('uses the newest attempt even if it failed or is still running, interrupted or stale', () => {
  f.receipt();
  f.receipt('failed', 1);
  expect(f.read()).toMatchObject({ state: 'failed', head: f.item.sourceHead, at: f.at });
  for (const state of ['running', 'interrupted', 'stale']) {
    f.receipt(state, null);
    expect(f.read()).toBeNull();
  }
});

it('requires commit ancestry as well as the exact files, including deleted paths', () => {
  f.receipt('passed', 0, f.first.head);
  expect(f.read()).toBeNull();
  const alternate = join(root, 'alternate');
  git(f.repo, 'worktree', 'add', '-q', '--detach', alternate, f.item.targetHead);
  git(alternate, 'merge', '-q', '--squash', f.item.sourceHead);
  git(alternate, 'commit', '-qm', 'Identical tree but no shared ancestry');
  expect(git(alternate, 'rev-parse', 'HEAD^{tree}')).toBe(git(alternate, 'rev-parse', f.item.sourceHead + '^{tree}'));
  f.receipt('passed', 0, git(alternate, 'rev-parse', 'HEAD'));
  expect(f.read()).toBeNull();
  git(alternate, 'checkout', '-q', '--detach', f.item.sourceHead);
  git(alternate, 'checkout', f.item.targetHead, '--', 'obsolete.txt');
  git(alternate, 'commit', '-qm', 'Reintroduce removed file');
  f.receipt('passed', 0, git(alternate, 'rev-parse', 'HEAD'));
  expect(f.read()).toBeNull();
  unlinkSync(join(alternate, 'obsolete.txt'));
  writeFileSync(join(alternate, 'records.json'), '[{"units":99}]');
  git(alternate, 'commit', '-qam', 'Replace the second result after merging');
  f.receipt('passed', 0, git(alternate, 'rev-parse', 'HEAD'));
  expect(f.read()).toBeNull();
}, 20_000);

it.each([
  'UPDATE session_run_git_result SET git_dirty = 1',
  'UPDATE session_run_git_result SET preexisting_changes = 1',
  'UPDATE session_run_evidence SET git_dirty = 1',
  'UPDATE session_card_revisions SET content_revision = content_revision + 1',
  "UPDATE team_manager_runs SET origin = 'member'",
  'UPDATE team_coordination_groups SET revision = revision + 1',
  'DELETE FROM session_run_git_result',
  'UPDATE sessions SET exit_code = 1',
  "UPDATE integration_test_config SET script_name = 'other'",
  'UPDATE integration_test_runs SET exit_code = 5',
  "UPDATE integration_test_runs SET started_at = '2000-01-01T00:00:00.000Z'",
  "UPDATE integration_items SET card_fingerprint = 'different'",
  "UPDATE integration_items SET source_head = 'different'",
])('rejects missing or outdated evidence before checking Git (%s)', (sql) => {
  f.receipt();
  db.exec(sql);
  expect(f.read()).toBeNull();
  expect(spawnSync).not.toHaveBeenCalled();
});

it('does not trust stale run or group objects after a newer run starts', () => {
  f.receipt();
  expect(combinedManagerTest(db, { ...f.group, stale: true }, f.runs)).toBeNull();
  expect(combinedManagerTest(db, f.group, f.runs.slice(0, 1))).toBeNull();
  expect(combinedManagerTest(db, f.group, f.runs.map((r) => ({ ...r, runId: f.second.id })))).toBeNull();
  db.prepare(`INSERT INTO team_manager_runs (run_id, origin, group_id, revision, card_id)
    VALUES ('later', 'local', ?, ?, ?)`).run(f.group.id, f.group.revision, f.item.cardId);
  expect(f.read()).toBeNull();
  expect(spawnSync).not.toHaveBeenCalled();
});
