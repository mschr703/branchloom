import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { ProjectChecks } from '../../src/main/project-check';
import { createProjectCheckBoard } from '../../src/main/project-check-board';
import { projectTarget } from '../../src/main/project-check-protocol';
import { StudioStore } from '../../src/main/store';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { ProjectCheckConfig, ProjectCheckRequest, ProjectCheckScope } from '../../src/shared/project-check';

/** What the project check asks for. */
const task = ['Add the second stop', 'The second stop is missing in the timetable.', 'check-1'] as const;
type Board = ReturnType<typeof createProjectCheckBoard>;

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim();
}

/** A project on this device. The commits are real, its agent only writes one file. */
function device() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'branchloom-adopted-repair-')), repo = join(root, 'repo'), file = join(root, 'device.sqlite');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'plan.txt'), 'north\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Timetable');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const projectId = store.createProject({ name: 'Train', path: repo }).id;
  /** An agent did the work of the card, and a person took its result into the project. */
  const adopt = (cardId: string) => {
    const { path } = ensureCardWorktree(store, cardId);
    git(path, 'rebase', '-q', 'main');
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: path });
    writeFileSync(join(path, `${cardId}.txt`), 'south\n');
    git(path, 'add', '.');
    git(path, 'commit', '-qm', 'Stop');
    store.finishSession(session.id, 'exited', 0);
    enqueueIntegration(store, cardId);
    prepareIntegration(store, cardId);
    attestIntegrationReview(store, { cardId, confirm: true });
    expect(approveIntegration(store, { cardId, confirm: true, withoutTest: true }).state).toBe('integrated');
  };
  return { get store() { return store; }, projectId, adopt, restart: () => { store.close(); store = new StudioStore(file); } };
}

/** The check itself. Only Studio and the paid reviewer are simulated. */
async function checks(store: StudioStore, board: Board, scope: ProjectCheckScope) {
  const profile = store.saveAgent({ name: 'Reviewer', enabled: true, model: null, kind: 'codex', command: process.execPath, args: [] });
  const studio = { kind: 'studio' as const, id: 'win', name: 'BranchloomQA-train.rbxlx' };
  const measured = { status: 'fail' as 'pass' | 'fail', detail: '1 stop' };
  /** What happens in the project while the reviewer is still at work. */
  const during = vi.fn();
  const service = new ProjectChecks(store, board, 'test', { list: async () => [studio], play: async () => [{ ...measured }],
    execute: async call => { during(); writeFileSync(call.outputPath, JSON.stringify({ summary: 'Checked the timetable.', gap: '' })); } });
  onTestFinished(() => service.dispose());
  const view = () => service.request({ scope, action: 'view' });
  const config: ProjectCheckConfig = { agentId: (await view()).profiles.find(item => item.name === profile.name)!.id, target: studio, goal: 'The train stops twice',
    steps: [{ action: 'text', target: '', expected: '2 stops' }], maxRounds: 5, maxCalls: 10, automatic: false, repair: true };
  const settled = async () => {
    await vi.waitFor(async () => expect(['checking', 'planning']).not.toContain((await view()).phase), { timeout: 30_000, interval: 100 });
    return view();
  };
  const ask = async (action: ProjectCheckRequest['action'], change: Partial<ProjectCheckConfig> = {}) => {
    await service.request({ scope, action, revision: (await view()).revision, config: { ...config, ...change } });
    return settled();
  };
  return { service, ask, view, settled, during, measured };
}

it('takes an adopted correction as finished while its card is only sorted, also after a restart', async () => {
  const f = device(), scope = { projectId: f.projectId };
  const board = () => createProjectCheckBoard(f.store, {} as TeamRemoteClient, vi.fn());
  const { id } = await board().repair(scope, (await board().read(scope)).key, ...task);
  const look = async () => { const seen = await board().read(scope, id); return { waits: seen.repairPending!(id), key: seen.key }; };
  expect(await look()).toMatchObject({ waits: true });
  f.adopt(id);
  const adopted = await look();
  expect(adopted.waits).toBe(false);
  f.store.updateCard({ id, labels: ['checked'], priority: 'high', planningArea: 'Timetable', plannedDueDate: '2027-01-08' });
  expect(await look()).toEqual(adopted);
  f.restart();
  expect(await look()).toEqual(adopted);
  f.store.updateCard({ id, description: 'The third stop is missing as well.' });
  expect(await look()).toEqual({ ...adopted, waits: true });
});

it('orders a new correction when the same failure comes back after an adopted one, and never a second one for an open card', async () => {
  const f = device(), scope = { projectId: f.projectId };
  const { ask, measured } = await checks(f.store, createProjectCheckBoard(f.store, {} as TeamRemoteClient, vi.fn()), scope);
  const cards = () => f.store.snapshot(f.projectId).cards.map(card => card.id);
  const sort = (id: string, label: string) => f.store.updateCard({ id, labels: [label] });
  const first = (await ask('run')).history[0]!.repair!.id;
  sort(first, 'soon');
  await ask('retry');
  expect((await ask('repair')).history[0]!.repair!.id).toBe(first);
  expect(cards()).toEqual([first]);

  f.adopt(first);
  sort(first, 'checked');
  await ask('retry');
  const second = (await ask('repair')).history[0]!.repair!.id;
  expect(second).not.toBe(first);
  sort(first, 'done');
  sort(second, 'soon');
  await ask('retry');
  expect((await ask('repair')).history[0]!.repair!.id).toBe(second);
  expect(cards().sort()).toEqual([first, second].sort());

  measured.status = 'pass';
  expect(await ask('retry')).toMatchObject({ phase: 'passed', calls: 5 });
  expect(cards()).toHaveLength(2);
});

it('pays for one more round per change of the project and for none when somebody only sorts the board', async () => {
  const f = device(), scope = { projectId: f.projectId };
  const plain = createProjectCheckBoard(f.store, {} as TeamRemoteClient, vi.fn());
  const { id } = await plain.repair(scope, (await plain.read(scope)).key, ...task);
  const other = f.store.createCard({ projectId: f.projectId, title: 'Paint the train', columnId: f.store.snapshot(f.projectId).columns[0]!.id }).id;
  // An adopted test of another card, so the reviewer has something to read.
  const board: Board = { ...plain, read: async (...input) => ({ ...await plain.read(...input),
    cards: [{ id: 'lint', title: 'Lint', evidence: 'Vor Übernahme von abcd1234abcd bestand npm run lint (Exit 0).' }] }) };
  const { service, ask, view, settled, during } = await checks(f.store, board, scope);
  const sort = (label: string) => { for (const cardId of [id, other]) f.store.updateCard({ id: cardId, labels: [label], priority: 'high' }); };
  const round = async () => { await service.refresh(); return settled(); };

  during.mockImplementationOnce(() => sort('while it checks'));
  expect(await ask('run', { target: projectTarget, steps: [{ action: 'text', target: '', expected: 'npm run lint' }], automatic: true }))
    .toMatchObject({ phase: 'waiting', calls: 1, history: [{ phase: 'passed' }] });
  expect((await view()).history[0]).not.toHaveProperty('superseded');
  // Checks of earlier versions can still wait for a correction by themselves.
  f.store.db.prepare(`UPDATE project_acceptance SET record_json=json_set(record_json, '$.history[0].repair', json(?))`).run(JSON.stringify({ id, title: task[0] }));
  sort('still open');
  expect((await round()).calls).toBe(1);

  f.adopt(id);
  sort('done');
  during.mockImplementationOnce(() => f.adopt(other));
  expect(await round()).toMatchObject({ phase: 'waiting', calls: 2, history: [{ superseded: true }, {}] });
  expect(await round()).toMatchObject({ phase: 'waiting', calls: 3, history: [{ phase: 'passed' }, {}, {}] });
  sort('for the archive');
  f.store.setCardArchived({ id, archived: true });
  await Promise.all([service.refresh(), service.refresh()]);
  expect(await settled()).toMatchObject({ phase: 'waiting', calls: 3 });
  expect(f.store.snapshot(f.projectId).cards).toHaveLength(2);
});
