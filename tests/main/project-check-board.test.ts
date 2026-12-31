import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { localCardTrash } from '../../src/main/card-trash';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview, runIntegrationTest, setIntegrationTestScript } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { createProjectCheckBoard } from '../../src/main/project-check-board';
import { setProjectRunPause } from '../../src/main/project-pause';
import { integrateResultBatch, previewResultBatch } from '../../src/main/result-batch';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { StudioStore } from '../../src/main/store';
import { setTeamMemberCodeAccess } from '../../src/main/team-code-access';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { cancelTeamMemberRun, reserveTeamMemberRun, revokeTeamMember } from '../../src/main/team-workspace';
import { hostedProject } from './agent-context-fixture';
import { handOver, of } from './member-result-fixture';
import { teamCardFixture } from './team-card-fixture';

const task = ['Repair timetable', 'Restore the second stop.', 'check-1'] as const;
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, windowsHide: true, encoding: 'utf8' }).trim();
function commit(cwd: string, file: string, text: string) {
  writeFileSync(join(cwd, file), text);
  git(cwd, 'add', '--', file);
  git(cwd, '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Fixture');
  return git(cwd, 'rev-parse', 'HEAD');
}

function profile() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'branchloom-project-check-'));
  const file = join(root, 'device.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => {
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });
  return { root, get store() { return store; }, restart() { store.close(); store = new StudioStore(file); } };
}

it('keeps one manual local repair after restart and never publishes a private description', async () => {
  const f = profile(), team = await teamCardFixture(), changed = vi.fn();
  const adapter = () => createProjectCheckBoard(f.store, team.client(), changed);
  const scope = { projectId: f.store.createProject({ name: 'Train', path: f.root }).id };
  const { projectId } = scope;
  const [first] = f.store.snapshot(projectId).columns;
  const card = f.store.createCard({ projectId, title: 'Schedule', columnId: first!.id, description: 'private text' });
  const board = await adapter().read(scope);
  expect(board.cards).toEqual([{ id: card.id, title: 'Schedule', evidence: '' }]);
  f.store.updateCard({ id: card.id, title: 'Schedule edited' });
  expect((await adapter().read(scope)).key).toBe(board.key);
  await expect(adapter().repair(scope, board.key, task[0], 'password=synthetic', task[2])).rejects.toThrow();
  f.store.saveProjectQueue({ projectId, state: 'running', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null });
  const made = await adapter().repair(scope, board.key, ...task);
  expect(f.store.card(made.id).columnId).not.toBe(first!.id);
  expect(f.store.column(f.store.card(made.id).columnId).autoStart).toBe(false);
  f.restart();
  expect(await adapter().repair(scope, board.key, ...task)).toEqual(made);
  await expect(adapter().repair(scope, board.key, 'Other', task[1], task[2])).rejects.toThrow();
  expect(changed).toHaveBeenCalledExactlyOnceWith(projectId, made.id);
  expect(f.store.snapshot(projectId).cards).toHaveLength(2);
  expect(f.store.db.prepare('SELECT count(*) FROM sessions').pluck().get()).toBe(0);
  setProjectRunPause(f.store, { projectId, paused: true });
  expect(await adapter().read(scope)).toMatchObject({ paused: true, canRepair: false });
  await expect(adapter().repair(scope, board.key, task[0], task[1], 'second')).rejects.toThrow();
});

it('waits for the exact local repair through edits and restart, releasing an archived or discarded card', async () => {
  const f = profile(), team = await teamCardFixture();
  const adapter = () => createProjectCheckBoard(f.store, team.client(), vi.fn());
  const scope = { projectId: f.store.createProject({ name: 'Train', path: f.root }).id };
  const board = await adapter().read(scope);
  expect(board.repairPending).toBeUndefined();
  const { id } = await adapter().repair(scope, board.key, ...task);
  f.store.updateCard({ id, title: 'Revised timetable' });
  f.restart();
  const open = await adapter().read(scope, id);
  expect(open.repairPending?.(id)).toBe(true);
  f.store.setCardArchived({ id, archived: true });
  const archived = await adapter().read(scope, id);
  expect(archived.repairPending?.(id)).toBe(false);
  expect(archived.repairPending?.(randomUUID())).toBe(true);
  expect(open.repairPending?.(id)).toBe(true);
  const card = f.store.setCardArchived({ id, archived: false });
  expect((await adapter().read(scope, id)).repairPending?.(id)).toBe(true);
  localCardTrash(f.store, { ...scope, cardId: id, action: 'move', confirmed: true, expected: card });
  expect((await adapter().read(scope, id)).repairPending?.(id)).toBe(false);
});

it('binds only the actual passed check to the accepted Git result, leaving reports, paths and script output private', async () => {
  const f = profile(), team = await teamCardFixture(), repo = join(f.root, 'repo');
  const board = createProjectCheckBoard(f.store, team.client(), vi.fn());
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  const base = commit(repo, 'package.json', JSON.stringify({ name: 'sample', version: '1.0.0', scripts: {
    'test:route': 'node -e "require(\'node:assert\').strictEqual(require(\'node:fs\').readFileSync(\'route.txt\',\'utf8\'),\'north\'); console.log(\'private output\')"',
  } }));
  const projectId = f.store.createProject({ name: 'Train', path: repo }).id, scope = { projectId };
  const card = f.store.createCard({ projectId, title: 'Schedule', columnId: f.store.snapshot(projectId).columns[0]!.id });
  const initial = await board.read(scope);
  const tree = ensureCardWorktree(f.store, card.id);
  const session = f.store.createSession({ cardId: card.id, agentId: f.store.agents()[0]!.id, worktreePath: tree.path });
  const head = commit(tree.path, 'route.txt', 'north');
  f.store.finishSession(session.id, 'exited', 0);
  enqueueIntegration(f.store, card.id);
  prepareIntegration(f.store, card.id);
  attestIntegrationReview(f.store, { cardId: card.id, confirm: true });
  setIntegrationTestScript(f.store, { projectId, scriptName: 'test:route' });
  expect(await runIntegrationTest(f.store, card.id)).toMatchObject({ exitCode: 0 });
  expect(await board.read(scope)).toEqual(initial);
  const tested = await board.read(scope, card.id);
  expect(tested.repairPending?.(card.id)).toBe(true);
  expect(approveIntegration(f.store, { cardId: card.id, confirm: true }).state).toBe('integrated');
  const adopted = await board.read(scope, card.id);
  expect(adopted.repairPending?.(card.id)).toBe(false);
  expect(tested.repairPending?.(card.id)).toBe(true);
  expect(adopted.key).not.toBe(initial.key);
  expect(adopted.cards[0]!.evidence).toContain(head.slice(0, 12));
  expect(adopted.cards[0]!.evidence).toContain('npm run test:route');
  expect(JSON.stringify(adopted)).not.toContain('private output');
  await expect(board.repair(scope, initial.key, ...task)).rejects.toThrow();
  f.store.db.prepare("UPDATE integration_test_runs SET preview_token='different' WHERE card_id=?").run(card.id);
  expect((await board.read(scope)).cards[0]!.evidence).toBe('');
  git(repo, 'switch', '-qc', 'earlier', base);
  const earlier = await board.read(scope, card.id);
  expect(earlier.key).toBe(initial.key);
  expect(earlier.repairPending?.(card.id)).toBe(true);
  git(repo, 'switch', '-q', 'main');
  f.store.updateCard({ id: card.id, title: 'Different route' });
  const revised = await board.read(scope, card.id);
  expect(revised.key).toBe(adopted.key);
  expect(revised.repairPending?.(card.id)).toBe(true);
});

it('keeps the common npm receipt only while every participant still matches the approved result', async () => {
  const f = profile(), team = await teamCardFixture(), repo = join(f.root, 'repo');
  const board = createProjectCheckBoard(f.store, team.client(), vi.fn());
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  git(repo, 'config', 'core.autocrlf', 'false');
  commit(repo, 'package.json', JSON.stringify({ private: true, scripts: { verify: 'node verify.js' } }));
  commit(repo, 'verify.js', "for (const part of ['north','south']) require('node:assert').strictEqual(require('node:fs').readFileSync(part+'.txt','utf8'),part);\n");
  const projectId = f.store.createProject({ name: 'Train', path: repo }).id;
  const columnId = f.store.snapshot(projectId).columns[0]!.id, agent = f.store.agents()[0]!;
  const cardIds: string[] = [];
  for (const part of ['north', 'south']) {
    const card = f.store.createCard({ title: part, projectId, columnId });
    const tree = ensureCardWorktree(f.store, card.id);
    const session = reserveCardSession(f.store, { cardId: card.id, agentId: agent.id, worktreePath: tree.path });
    recordSessionLaunch(f.store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: 'one-shot',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'],
      promptDelivery: 'argv', git: captureRunGit(tree.path, 'card-worktree') });
    commit(tree.path, part + '.txt', part);
    f.store.finishSession(session.id, 'exited', 0);
    expect(await recordSessionGitResult(f.store, session.id, tree.path)).toBe(true);
    cardIds.push(card.id);
  }
  setIntegrationTestScript(f.store, { projectId, scriptName: 'verify' });
  const { previewToken } = previewResultBatch(f.store, { projectId, cardIds });
  const receipt = await integrateResultBatch(f.store, { projectId, cardIds, previewToken, confirm: true });
  const { cards } = await board.read({ projectId });
  expect(cards).toHaveLength(2);
  for (const card of cards) {
    expect(card.evidence).toContain('npm run verify');
    expect(card.evidence).toContain(receipt.integratedHead.slice(0, 12));
  }
  f.store.db.prepare("UPDATE integration_test_runs SET script_hash='different' WHERE card_id=?").run(cardIds[0]);
  expect((await board.read({ projectId })).cards.map(c => c.evidence)).toEqual(['', '']);
});

it('reads two confirmed profiles over HTTP and rejects missing, stale and revoked identities even after a restart', async () => {
  const team = await teamCardFixture(), a = profile(), b = profile(), changed = vi.fn();
  const owner = createProjectCheckBoard(a.store, team.client(), changed);
  const admin = () => createProjectCheckBoard(b.store, team.client(team.admin), changed);
  const second = { ...team.scope, expectedMemberId: team.admin.member.id };
  const before = await admin().read(second);
  expect(before.canRepair).toBe(true);
  expect(JSON.stringify(before)).not.toContain('private brief');
  expect((await owner.read(team.scope)).key).not.toBe(before.key);
  await expect(owner.read(second)).rejects.toThrow();
  await expect(owner.read({ ...team.scope, expectedMemberId: undefined })).rejects.toThrow();
  await expect(owner.read({ ...team.scope, workspaceId: undefined })).rejects.toThrow();
  await expect(createProjectCheckBoard(team.store, team.client(), changed).read({ projectId: team.projectId })).rejects.toThrow();
  const made = await admin().repair(second, before.key, ...task);
  expect((await owner.read(team.scope)).cards.map(card => card.id)).toContain(made.id);
  expect(changed).not.toHaveBeenCalled();
  await team.restart();
  b.restart();
  expect(await admin().repair(second, before.key, ...task)).toEqual(made);
  expect(team.store.snapshot(team.projectId).cards).toHaveLength(2);
  expect((await admin().read(second, made.id)).repairPending?.(made.id)).toBe(true);
  team.store.setCardArchived({ id: made.id, archived: true });
  expect((await owner.read(team.scope, made.id)).repairPending?.(made.id)).toBe(false);
  team.store.setCardArchived({ id: made.id, archived: false });
  expect((await owner.read(team.scope, made.id)).repairPending?.(made.id)).toBe(true);
  setTeamMemberCodeAccess(team.store.db, second.expectedMemberId, false);
  await expect(admin().read(second, made.id)).rejects.toThrow();
  await expect(admin().read(second)).rejects.toThrow();
  await expect(admin().repair(second, before.key, ...task)).rejects.toThrow();
  revokeTeamMember(team.store.db, team.owner.credential, second.expectedMemberId);
  await team.restart();
  await expect(admin().read(second)).rejects.toThrow();
  expect((await owner.read(team.scope)).cards).toHaveLength(2);
});

it('rechecks access during the read and in the actual card creation transaction', async () => {
  const team = await teamCardFixture(), f = profile();
  const scope = { ...team.scope, expectedMemberId: team.admin.member.id };
  const before = await createProjectCheckBoard(f.store, team.client(team.admin), vi.fn()).read(scope);
  const revoke = () => setTeamMemberCodeAccess(team.store.db, scope.expectedMemberId, false);
  let onRead = false, onWrite = false;
  const interrupted = createProjectCheckBoard(f.store, team.client(team.admin, async (url, init) => {
    if (init?.method === 'POST' && String(url).endsWith('/cards')) onWrite = revoke();
    const response = await fetch(url, init);
    if (!onRead && String(url).includes('/board?')) onRead = revoke();
    return response;
  }), vi.fn());
  await expect(interrupted.read(scope)).rejects.toThrow();
  expect(onRead).toBe(true);
  setTeamMemberCodeAccess(team.store.db, scope.expectedMemberId, true);
  await expect(interrupted.repair(scope, before.key, ...task)).rejects.toThrow();
  expect(onWrite).toBe(true);
  expect(team.store.snapshot(team.projectId).cards).toHaveLength(1);
});

it('drops an in-flight board when the account on the same device changes', async () => {
  const team = await teamCardFixture(), f = profile();
  const selected = { ...team.admin };
  const scope = { ...team.scope, expectedMemberId: selected.member.id };
  const adapter = createProjectCheckBoard(f.store, team.client(selected, async (url, init) => {
    const response = await fetch(url, init);
    if (String(url).includes('/board?')) {
      selected.member = team.owner.owner;
      selected.credential = team.owner.credential;
    }
    return response;
  }), vi.fn());
  await expect(adapter.read(scope)).rejects.toThrow();
  expect(selected.member.id).toBe(team.scope.expectedMemberId);
  expect((await adapter.read(team.scope)).cards).toHaveLength(1);
});

it('keeps the same member and project IDs on different services separate, including at the first asynchronous write lookup', async () => {
  const team = await teamCardFixture(), f = profile();
  // Both addresses intentionally serve the same synthetic workspace and accept the same credential.
  const other = new TeamCoordinatorHttp(team.store);
  const otherUrl = await other.start();
  try {
    let coordinatorUrl = team.address();
    const connections = { get: async () => ({ workspaceId: team.scope.workspaceId, memberId: team.scope.expectedMemberId,
      credential: team.owner.credential, coordinatorUrl }) } as unknown as TeamConnectionStore;
    const adapter = createProjectCheckBoard(f.store, new TeamRemoteClient(connections, {} as TeamJoinAttemptStore), vi.fn());
    const first = await adapter.read(team.scope);
    expect(first.binding).toMatch(/^[a-f0-9]{64}$/);
    const bound = { ...team.scope, binding: first.binding };
    let checks = 0;
    await expect(adapter.repair(bound, first.key, ...task, () => {
      if (++checks === 2) coordinatorUrl = otherUrl;
      return true;
    })).rejects.toThrow();
    expect(coordinatorUrl).toBe(otherUrl);
    await expect(adapter.read(bound)).rejects.toThrow();
    const next = await adapter.read(team.scope);
    expect(next.binding).not.toBe(first.binding);
    expect(next.cards).toHaveLength(1);
    coordinatorUrl = team.address();
    expect(await adapter.read(bound)).toEqual(first);
  } finally { await other.close(); }
});

it('offers no repair when every column starts an agent', async () => {
  const team = await teamCardFixture(), f = profile();
  const adapter = createProjectCheckBoard(f.store, team.client(), vi.fn());
  const { projectId } = team.scope;
  for (const column of team.store.snapshot(projectId).columns)
    team.store.updateColumn({ id: column.id, autoStart: true, agentId: team.store.agents()[0]!.id });
  const board = await adapter.read(team.scope);
  expect(board.canRepair).toBe(false);
  await expect(adapter.repair(team.scope, board.key, ...task)).rejects.toThrow();
  expect(team.store.snapshot(projectId).cards).toHaveLength(1);
  expect(team.store.db.prepare('SELECT count(*) FROM sessions').pluck().get()).toBe(0);
});

it('honours a stop while refreshing the basis before handing the repair to the coordinator', async () => {
  const team = await teamCardFixture(), f = profile();
  const { key } = await createProjectCheckBoard(f.store, team.client(), vi.fn()).read(team.scope);
  let stopped = false, delivered = false;
  const adapter = createProjectCheckBoard(f.store, team.client(undefined, async (url, init) => {
    if (init?.method === 'POST' && String(url).endsWith('/cards')) delivered = true;
    const response = await fetch(url, init);
    if (String(url).endsWith('/agent-base')) stopped = true;
    return response;
  }), vi.fn());
  await expect(adapter.repair(team.scope, key, ...task, () => !stopped)).rejects.toThrow();
  expect(stopped).toBe(true);
  expect(delivered).toBe(false);
  expect(team.store.snapshot(team.projectId).cards).toHaveLength(1);
});

it('recovers the original card after a lost reply and refuses an automatic destination at dispatch', async () => {
  const started = vi.fn(() => ({ id: 'unexpected' })), team = await teamCardFixture(started), f = profile();
  const owner = () => createProjectCheckBoard(f.store, team.client(), vi.fn());
  const { key } = await owner().read(team.scope);
  let lost = false, changed = false;
  const unreliable = createProjectCheckBoard(f.store, team.client(undefined, async (url, init) => {
    if (init?.method !== 'POST' || !String(url).endsWith('/cards')) return fetch(url, init);
    const response = await fetch(url, init);
    await response.arrayBuffer();
    lost = response.ok;
    throw Error('Lost reply');
  }), vi.fn());
  await expect(unreliable.repair(team.scope, key, ...task)).rejects.toThrow();
  expect(lost).toBe(true);
  await team.restart();
  f.restart();
  const saved = await owner().repair(team.scope, key, ...task);
  expect(team.store.card(saved.id).description).toBe(task[1]);
  const afterRestart = createProjectCheckBoard(f.store, team.client(undefined, async (url, init) => {
    if (init?.method === 'POST' && String(url).endsWith('/cards')) {
      team.store.updateColumn({ id: JSON.parse(String(init.body)).manualColumnId, autoStart: true, agentId: team.store.agents()[0]!.id });
      changed = true;
    }
    return fetch(url, init);
  }), vi.fn());
  await expect(afterRestart.repair(team.scope, key, task[0], task[1], 'second')).rejects.toThrow();
  expect(changed).toBe(true);
  expect(team.store.snapshot(team.projectId).cards).toHaveLength(2);
  expect(started).not.toHaveBeenCalled();
});

/** An older team server does not know this question and answers without the results that the board does not show. */
const older: typeof fetch = (url, init) => fetch(String(url).replace('&results=all', ''), init);

it.each([['this', undefined], ['an older', older]] as const)(
  'distinguishes a reported team run, an adopted package and a real test on %s server, with no authority to repair for developers', async (_server, request) => {
  const hosted = await hostedProject(), owner = profile(), developer = profile();
  const adapter = createProjectCheckBoard(owner.store, hosted.client(hosted.owner, request), vi.fn());
  const colleague = createProjectCheckBoard(developer.store, hosted.client(hosted.developer), vi.fn());
  const ownScope = hosted.scope(), theirScope = hosted.scope(hosted.developer);
  const before = await adapter.read(ownScope), view = await colleague.read(theirScope);
  expect(view.canRepair).toBe(false);
  await expect(colleague.repair(theirScope, view.key, ...task)).rejects.toThrow();
  const { manifest } = await handOver(hosted, hosted.developer, hosted.card, 'private package');
  expect((await adapter.read(ownScope)).key).toBe(before.key);
  expect((await adapter.read(ownScope, hosted.card)).repairPending?.(hosted.card)).toBe(true);
  await hosted.client().decideMemberResult(of(hosted, manifest), 'adopted');
  const current = await adapter.read(ownScope);
  expect(current.repairPending).toBeUndefined();
  expect((await adapter.read(ownScope, hosted.card)).repairPending?.(hosted.card)).toBe(false);
  expect(current.key).not.toBe(before.key);
  expect(current.cards[0]!.evidence).toBe('');
  expect(JSON.stringify(current)).not.toContain('private package');
  await expect(adapter.repair(ownScope, before.key, ...task)).rejects.toThrow();
  await hosted.restart();
  expect(await adapter.read(ownScope)).toEqual({ ...current, binding: expect.any(String) });
  expect((await adapter.read(ownScope, hosted.card)).repairPending?.(hosted.card)).toBe(false);
  hosted.store.updateCard({ id: hosted.card, priority: 'high' });
  // The older server cannot say that nobody changed the work.
  expect((await adapter.read(ownScope, hosted.card)).repairPending?.(hosted.card)).toBe(!!request);
  hosted.store.updateCard({ id: hosted.card, title: 'Revised route' });
  expect((await adapter.read(ownScope, hosted.card)).repairPending?.(hosted.card)).toBe(true);
});

it.each([['this', undefined], ['an older', older]] as const)(
  'waits again on %s server after a newer cancelled team run even when the last successful adoption is still visible', async (_server, request) => {
  const hosted = await hostedProject(), owner = profile();
  const remote = hosted.client(hosted.owner, request), scope = hosted.scope(), cardId = hosted.card;
  const latest = vi.spyOn(remote, 'memberRunForCard');
  const board = createProjectCheckBoard(owner.store, remote, vi.fn());
  const { manifest } = await handOver(hosted, hosted.developer);
  await remote.decideMemberResult(of(hosted, manifest), 'adopted');
  const ordinary = await board.read(scope);
  expect(latest).not.toHaveBeenCalled();
  const accepted = await board.read(scope, cardId);
  expect(accepted.repairPending?.(cardId)).toBe(false);
  const actor = { credential: hosted.developer.credential, projectId: hosted.projectId, deviceId: randomUUID() };
  const { run } = reserveTeamMemberRun(hosted.store, { ...actor, cardId,
    expectedRevision: hosted.revision(cardId), mutationId: randomUUID() }, new Date(), true);
  cancelTeamMemberRun(hosted.store, { ...actor, runId: run.id });
  const cancelled = await board.read(scope, cardId);
  expect(cancelled.key).toBe(ordinary.key);
  expect(cancelled.repairPending?.(cardId)).toBe(true);
  expect(accepted.repairPending?.(cardId)).toBe(false);
  // This server answers with the board. Only an older one is asked for the run.
  expect(latest).toHaveBeenCalledTimes(request ? 2 : 0);
});
