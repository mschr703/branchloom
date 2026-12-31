import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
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
import { finishAdoptedCard } from '../../src/main/team-adopted-card';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import type { ProjectCheckConfig, ProjectCheckRequest, ProjectCheckScope } from '../../src/shared/project-check';
import { hostedProject } from './agent-context-fixture';
import { handOver, of } from './member-result-fixture';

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

/** What the check sees after each of these changes. Every one starts from the same state. */
async function outcomes(store: StudioStore, look: () => Promise<unknown>, changes: Record<string, () => unknown>) {
  const seen: Record<string, unknown> = {};
  for (const [name, change] of Object.entries(changes)) {
    store.db.exec('SAVEPOINT adopted');
    try { await change(); seen[name] = await look(); } finally { store.db.exec('ROLLBACK TO adopted; RELEASE adopted'); }
  }
  return seen;
}
/** Somebody puts a column to the very left. No card moves. */
const toTheFront = (store: StudioStore, projectId: string, columnId: string) => { while (store.snapshot(projectId).columns[0]!.id !== columnId) store.reorderColumn({ id: columnId, direction: 'left' }); };
const all = (changes: Record<string, unknown>, result: unknown) => Object.fromEntries(Object.keys(changes).map(name => [name, result]));

/** A team is only asked over its service. This device knows nothing about its cards. */
const teamBoard = (remote: TeamRemoteClient) => createProjectCheckBoard({} as StudioStore, remote, vi.fn());

/** One project with a card that has nothing to do with the check. The same steps have to end the same wherever it lies. */
interface Place {
  scope: ProjectCheckScope; board: Board; other: string;
  /** Keeps the checks of the person who asks for them. */
  own: StudioStore;
  /** The corrections on the board. */
  repairs(): string[];
  sort(cardId: string): unknown; adopt(cardId: string): unknown; archive(cardId: string): unknown;
}
const placed = (store: StudioStore, projectId: string, other: string) => ({ other,
  repairs: () => store.snapshot(projectId).cards.map(card => card.id).filter(id => id !== other).sort() });

function onThisDevice(): Place {
  const { store, projectId, adopt } = device();
  const other = store.createCard({ projectId, title: 'Paint the train', columnId: store.snapshot(projectId).columns[0]!.id }).id;
  return { ...placed(store, projectId, other), scope: { projectId }, own: store, board: createProjectCheckBoard(store, {} as TeamRemoteClient, vi.fn()), adopt,
    sort: id => store.updateCard({ id, labels: [...store.card(id).labels, 'seen'], priority: 'high' }), archive: id => store.setCardArchived({ id, archived: true }) };
}

async function inTheCloud(): Promise<Place> {
  const f = await hostedProject(), root = mkdtempSync(join(tmpdir(), 'branchloom-adopted-repair-')), own = new StudioStore(join(root, 'device.sqlite'));
  onTestFinished(() => { own.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const remote = f.client(), scope = f.scope(), at = (cardId: string) => ({ ...scope, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() });
  return { ...placed(f.store, f.projectId, f.card), scope, own, board: teamBoard(remote),
    sort: id => remote.setCardPriority({ ...at(id), priority: f.store.card(id).priority === 'high' ? 'low' : 'high' }),
    archive: async id => {
      const { archiveStamp } = (await remote.board({ ...scope, cards: 'all' })).cards.find(card => card.id === id)!;
      await remote.changeCardArchive({ ...at(id), action: 'archive', expectedArchiveStamp: archiveStamp!, expectedArchivedAt: null, confirmed: true });
    },
    adopt: async id => {
      const { manifest } = await handOver(f, f.developer, id);
      await remote.decideMemberResult(of(f, manifest), 'adopted');
      expect(await finishAdoptedCard(remote, scope, id)).toBe('Done');
    } };
}
const places = [['on this device', onThisDevice], ['in the cloud', inTheCloud]] as const;

/** The check itself. Only Studio and the paid reviewer are simulated. */
async function checks(store: StudioStore, board: Board, scope: ProjectCheckScope) {
  const profile = store.saveAgent({ name: 'Reviewer', enabled: true, model: null, kind: 'codex', command: process.execPath, args: [] });
  const studio = { kind: 'studio' as const, id: 'win', name: 'BranchloomQA-train.rbxlx' };
  const measured = { status: 'fail' as 'pass' | 'fail', detail: '1 stop' };
  /** What happens in the project while the reviewer is still at work. */
  const during = vi.fn();
  const service = new ProjectChecks(store, board, 'test', { list: async () => [studio], play: async () => [{ ...measured }],
    execute: async call => { await during(); writeFileSync(call.outputPath, JSON.stringify({ summary: 'Checked the timetable.', gap: '' })); } });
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

it.each(places)('%s: orders a new correction when the same failure comes back after an adopted one, and never a second one for an open card', async (_where, open) => {
  const { scope, own, board, repairs, sort, adopt } = await open(), { ask, measured } = await checks(own, board, scope);
  const first = (await ask('run')).history[0]!.repair!.id;
  await sort(first);
  await ask('retry');
  expect((await ask('repair')).history[0]!.repair!.id).toBe(first);
  expect(repairs()).toEqual([first]);

  await adopt(first);
  await sort(first);
  await ask('retry');
  const second = (await ask('repair')).history[0]!.repair!.id;
  expect(second).not.toBe(first);
  await sort(first);
  await sort(second);
  await ask('retry');
  expect((await ask('repair')).history[0]!.repair!.id).toBe(second);
  expect(repairs()).toEqual([first, second].sort());

  measured.status = 'pass';
  expect(await ask('retry')).toMatchObject({ phase: 'passed', calls: 5 });
  expect(repairs()).toHaveLength(2);
});

it.each(places)('%s: pays for one more round per change of the project and for none when somebody only sorts the board', async (_where, open) => {
  const { scope, own, board: plain, other, repairs, adopt, archive, ...place } = await open();
  const { id } = await plain.repair(scope, (await plain.read(scope)).key, ...task);
  // An adopted test of another card, so the reviewer has something to read.
  const board: Board = { ...plain, read: async (...input) => ({ ...await plain.read(...input),
    cards: [{ id: 'lint', title: 'Lint', evidence: 'Vor Übernahme von abcd1234abcd bestand npm run lint (Exit 0).' }] }) };
  const { service, ask, view, settled, during } = await checks(own, board, scope);
  const sort = async () => { for (const cardId of [id, other]) await place.sort(cardId); };
  const round = async () => { await service.refresh(); return settled(); };

  during.mockImplementationOnce(sort);
  expect(await ask('run', { target: projectTarget, steps: [{ action: 'text', target: '', expected: 'npm run lint' }], automatic: true }))
    .toMatchObject({ phase: 'waiting', calls: 1, history: [{ phase: 'passed' }] });
  expect((await view()).history[0]).not.toHaveProperty('superseded');
  // Checks of earlier versions can still wait for a correction by themselves.
  own.db.prepare(`UPDATE project_acceptance SET record_json=json_set(record_json, '$.history[0].repair', json(?))`).run(JSON.stringify({ id, title: task[0] }));
  await sort();
  expect((await round()).calls).toBe(1);

  await adopt(id);
  await sort();
  during.mockImplementationOnce(() => adopt(other));
  expect(await round()).toMatchObject({ phase: 'waiting', calls: 2, history: [{ superseded: true }, {}] });
  expect(await round()).toMatchObject({ phase: 'waiting', calls: 3, history: [{ phase: 'passed' }, {}, {}] });
  await sort();
  await archive(id);
  await Promise.all([service.refresh(), service.refresh()]);
  expect(await settled()).toMatchObject({ phase: 'waiting', calls: 3 });
  expect(repairs()).toEqual([id]);
});

it('does the same in a cloud project, and a card in the archive takes nothing out of it', async () => {
  const f = await hostedProject(), remote = f.client(), scope = f.scope(), board = teamBoard(remote);
  const { id } = await board.repair(scope, (await board.read(scope)).key, ...task);
  const look = async () => { const seen = await board.read(scope, id); return { waits: seen.repairPending!(id), key: seen.key }; };
  /** A colleague did the work of the card, and the owner took it into the project. */
  const adopt = async (cardId: string) => {
    const { manifest } = await handOver(f, f.developer, cardId);
    await remote.decideMemberResult(of(f, manifest), 'adopted');
    expect(await finishAdoptedCard(remote, scope, cardId)).toBe('Done');
  };
  expect(await look()).toMatchObject({ waits: true });
  await adopt(id);
  await adopt(f.card);
  const shipped = f.store.createColumn({ projectId: f.projectId, name: 'Shipped' }).id, columns = f.store.snapshot(f.projectId).columns;
  const at = (cardId = id) => ({ ...scope, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() });
  const to = (columnId: string) => remote.moveCard({ ...at(), columnId, expectedAutoStart: false });
  const named = (name: string) => columns.find(column => column.name === name)!.id;
  const plan = { planningArea: null, nextStep: null };
  const archive = async (cardId: string) => {
    const { archiveStamp } = (await remote.board({ ...scope, cards: 'all' })).cards.find(card => card.id === cardId)!;
    await remote.changeCardArchive({ ...at(cardId), action: 'archive', expectedArchiveStamp: archiveStamp!, expectedArchivedAt: null, confirmed: true });
  };
  const adopted = await look();
  expect(adopted.waits).toBe(false);
  await f.restart();
  const sorted = {
    nothing: () => undefined,
    label: async () => {
      const { label } = await remote.changeLabels({ ...scope, action: 'save', id: null, name: 'checked', color: 'default', revision: null });
      await remote.changeLabels({ ...scope, action: 'assign', cardId: id, expectedRevision: f.revision(id), labelIds: [label!.id] });
    },
    priority: () => remote.setCardPriority({ ...at(), priority: 'high' }),
    date: () => remote.setCardPlanning({ ...at(), ...plan, plannedDueDate: '2027-01-08', expectedPlannedDueDate: null }),
    person: () => remote.assignCard({ ...at(), assigneeMemberId: f.admin.id }),
    further: () => to(shipped),
    mistake: async () => { await to(named('Executing')); await to(named('Done')); },
    archive: () => archive(id),
    otherArchive: () => archive(f.card),
    itsColumnInFront: async () => { await to(shipped); toTheFront(f.store, f.projectId, shipped); },
    doneGone: async () => { await to(shipped); f.store.moveCard({ id: f.card, columnId: shipped }); f.store.deleteColumn(named('Done')); },
  };
  expect(await outcomes(f.store, look, sorted)).toEqual(all(sorted, adopted));
  const asked = {
    title: () => remote.setCardTitle({ ...at(), title: 'Add the third stop' }),
    step: () => remote.setCardPlanning({ ...at(), ...plan, nextStep: 'Print the timetable' }),
    description: () => f.store.updateCard({ id, description: 'The third stop is missing as well.' }),
    reopened: () => to(named('Executing')),
    reopenedBehindDone: async () => { await to(named('Executing')); toTheFront(f.store, f.projectId, named('Done')); },
    unmarked: () => { for (const completed of [true, false]) f.store.setCardCompleted({ id, completed }); },
    sortedAfterwards: async () => { await remote.setCardTitle({ ...at(), title: 'Add the third stop' }); await remote.setCardPriority({ ...at(), priority: 'high' }); },
    // The next result of the same card only waits. What is in the project stays the same.
    nextResult: () => handOver(f, f.developer, id),
  };
  expect(await outcomes(f.store, look, asked)).toEqual(all(asked, { ...adopted, waits: true }));

  // The run answers the task it was started with, even when somebody takes its result afterwards.
  const { id: next } = await board.repair(scope, adopted.key, 'Add the third stop', task[1], 'check-2');
  const { manifest } = await handOver(f, f.developer, next);
  await remote.setCardTitle({ ...at(next), title: 'Add the third and the fourth stop' });
  await remote.decideMemberResult(of(f, manifest), 'adopted');
  expect(await finishAdoptedCard(remote, scope, next)).toBe('Done');
  expect((await board.read(scope, next)).repairPending!(next)).toBe(true);
});

it('believes the result of a card that a joint plan keeps in its column, until somebody takes the card back', async () => {
  const f = await hostedProject(), remote = f.client(), scope = f.scope(), board = teamBoard(remote);
  const at = () => ({ ...scope, cardId: f.card, expectedRevision: f.revision(f.card), mutationId: randomUUID() });
  const waits = async () => (await board.read(scope, f.card)).repairPending!(f.card);
  // No column of this board has a name for finished work.
  f.store.updateColumn({ id: f.store.snapshot(f.projectId).columns.at(-1)!.id, name: 'Live' });
  const [first, , , review, , live] = f.store.snapshot(f.projectId).columns.map(column => column.id) as [string, string, string, string, string, string];
  const to = (columnId: string) => remote.moveCard({ ...at(), columnId, expectedAutoStart: false });
  const { manifest } = await handOver(f, f.developer);
  await remote.decideMemberResult(of(f, manifest), 'adopted');
  expect(await waits()).toBe(false);
  await remote.setCardPriority({ ...at(), priority: 'high' });
  expect(await waits()).toBe(false);
  await to(review);
  await to(live);
  expect(await waits()).toBe(false);
  const reopened = {
    back: () => to(review),
    toTheStart: () => to(first),
    // The column where the card had been is gone, so nothing says that it only moved on.
    forGood: async () => { await to(review); f.store.deleteColumn(live); },
  };
  expect(await outcomes(f.store, waits, reopened)).toEqual(all(reopened, true));
  await remote.decideMemberResult(of(f, manifest), 'taken-back');
  expect(await waits()).toBe(true);
});

it('does the same on the device that holds the project of a team, for the work of its own agents', async () => {
  const f = device(), { store, projectId } = f;
  const { workspaceId, owner, credential } = createTeamWorkspace(store.db, { workspaceName: 'Railway', ownerName: 'Owner', projectId });
  const service = new TeamCoordinatorHttp(store), coordinatorUrl = await service.start();
  // The app and its service share this process. While Git holds it up, the service must not hang up.
  service['server']!.keepAliveTimeout = 120_000;
  onTestFinished(() => service.close());
  const remote = new TeamRemoteClient({ get: async () => ({ workspaceId, memberId: owner.id, credential, coordinatorUrl }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const scope = { projectId, workspaceId, expectedMemberId: owner.id }, board = teamBoard(remote);
  const { id } = await board.repair(scope, (await board.read(scope)).key, ...task);
  const look = async () => { const seen = await board.read(scope, id); return { waits: seen.repairPending!(id), key: seen.key }; };
  expect(await look()).toMatchObject({ waits: true });
  f.adopt(id);
  const adopted = await look(), [first] = store.snapshot(projectId).columns;
  expect(adopted.waits).toBe(false);
  const sorted = {
    label: () => store.updateCard({ id, labels: ['checked'], priority: 'high' }),
    archive: () => store.setCardArchived({ id, archived: true }),
  };
  expect(await outcomes(store, look, sorted)).toEqual(all(sorted, adopted));
  const asked = {
    title: () => store.updateCard({ id, title: 'Add the third stop' }),
    reopened: () => store.moveCard({ id, columnId: first!.id }),
    reopenedBehindDone: () => { const done = store.card(id).columnId; store.moveCard({ id, columnId: first!.id }); toTheFront(store, projectId, done); },
    unmarked: () => { for (const completed of [true, false]) store.setCardCompleted({ id, completed }); },
    newRun: () => store.finishSession(store.createSession({ cardId: id, agentId: store.agents()[0]!.id }).id, 'exited', 1),
  };
  expect(await outcomes(store, look, asked)).toEqual(all(asked, { ...adopted, waits: true }));
});
