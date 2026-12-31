import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview } from '../../src/main/integration-evidence';
import { approveIntegration, enqueueIntegration, prepareIntegration } from '../../src/main/integration-queue';
import { ProjectChecks } from '../../src/main/project-check';
import { createProjectCheckBoard, type ProjectCheckBoard } from '../../src/main/project-check-board';
import { projectTarget } from '../../src/main/project-check-protocol';
import { StudioStore } from '../../src/main/store';
import { TeamRemoteAccessDeniedError, type TeamRemoteClient } from '../../src/main/team-remote-client';
import type { ProjectCheckConfig, ProjectCheckRequest, ProjectCheckScope } from '../../src/shared/project-check';
import { teamOutage } from '../../src/shared/team-outage';

/** A busy computer. Git needs longer than four seconds for these questions of the check, and Node ends them then. */
const computer = vi.hoisted(() => ({ slow: (): boolean => false, /** What happens in the project before Git answers. */ meanwhile: (): void => {}, asked: 0 }));
vi.mock('node:child_process', async original => {
  const real = await original<typeof import('node:child_process')>(), { promisify } = await import('node:util');
  const execFile = (...given: Parameters<typeof real.execFile>) => {
    const [file, args, , answer] = given as unknown as [string, string[], object, (error: Error | null, output: string, message: string) => void];
    if (file !== 'git' || !args.some(item => item === '--git-common-dir' || item === 'rev-list')) return real.execFile(...given);
    computer.asked += 1;
    computer.meanwhile();
    if (!computer.slow()) return real.execFile(...given);
    setImmediate(() => answer(Object.assign(new Error('Command failed: git'), { code: null, killed: true, signal: 'SIGTERM' }), '', ''));
    return undefined as never;
  };
  const changed = { execFile: Object.assign(execFile, { [promisify.custom]: (real.execFile as never)[promisify.custom] }) };
  return { ...real, default: { ...real, ...changed }, ...changed };
});
const always = () => true, never = () => false;

function git(cwd: string, ...args: string[]) {
  return execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], { cwd, windowsHide: true, encoding: 'utf8' }).trim();
}

/** The check of one project that waits for the next accepted card. Only the paid reviewer is simulated. */
async function checks(store: StudioStore, scope: ProjectCheckScope, read: (scope: ProjectCheckScope, repairId?: string) => Promise<ProjectCheckBoard>) {
  const profile = store.saveAgent({ name: 'Reviewer', enabled: true, model: null, kind: 'codex', command: process.execPath, args: [] });
  /** What happens while the reviewer is still at work. */
  const during = vi.fn();
  const service = new ProjectChecks(store, { read, repair: vi.fn() }, 'test', { list: async () => [],
    execute: async call => { await during(call.signal); writeFileSync(call.outputPath, JSON.stringify({ summary: 'Lint ran.', gap: '' })); } });
  onTestFinished(() => service.dispose());
  const view = () => service.request({ scope, action: 'view' });
  const config: ProjectCheckConfig = { agentId: (await view()).profiles.find(item => item.name === profile.name)!.id, target: projectTarget, goal: 'The timetable is clean',
    steps: [{ action: 'text', target: '', expected: 'npm run lint' }], maxRounds: 5, maxCalls: 10, automatic: true, repair: false };
  const saved = store.db.prepare('SELECT record_json FROM project_acceptance').pluck();
  /** Waits by the saved state. Every view would ask Git as well. */
  const settled = async () => {
    await vi.waitFor(() => expect(['checking', 'planning']).not.toContain(JSON.parse(saved.get() as string).phase), { timeout: 30_000, interval: 100 });
    return view();
  };
  const ask = async (action: ProjectCheckRequest['action']) => {
    await service.request({ scope, action, revision: (await view()).revision, config });
    return settled();
  };
  return { service, ask, view, settled, during };
}
const evidence = [{ id: 'lint', title: 'Lint', evidence: 'Vor Übernahme von abcd1234abcd bestand npm run lint (Exit 0).' }];

/** The check looks every twelve seconds whether it may go on. */
const nextLook = async () => {
  await vi.advanceTimersByTimeAsync(12_000);
  for (let turn = 0; turn < 20; turn++) await new Promise(setImmediate);
};
const byTheClock = () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  onTestFinished(() => { vi.useRealTimers(); });
};

/** A project on this device with one accepted card and one that comes later. The commits are real, the agent only writes one file. */
async function device() {
  const root = mkdtempSync(join(realpathSync.native(tmpdir()), 'branchloom-check-slow-')), repo = join(root, 'repo');
  mkdirSync(repo);
  git(repo, 'init', '-q', '-b', 'main');
  writeFileSync(join(repo, 'plan.txt'), 'north\n');
  git(repo, 'add', '.');
  git(repo, 'commit', '-qm', 'Timetable');
  const store = new StudioStore(join(root, 'device.sqlite'));
  onTestFinished(() => {
    Object.assign(computer, { slow: never, meanwhile: () => {}, asked: 0 });
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const projectId = store.createProject({ name: 'Train', path: repo }).id, columnId = store.snapshot(projectId).columns[0]!.id;
  /** An agent did the work of a card, and a person took its result into the project. */
  const accept = (title: string) => {
    const cardId = store.createCard({ projectId, title, columnId }).id, { path } = ensureCardWorktree(store, cardId);
    const session = store.createSession({ cardId, agentId: store.agents()[0]!.id, worktreePath: path });
    writeFileSync(join(path, `${cardId}.txt`), 'south\n');
    git(path, 'add', '.');
    git(path, 'commit', '-qm', title);
    store.finishSession(session.id, 'exited', 0);
    enqueueIntegration(store, cardId);
    prepareIntegration(store, cardId);
    attestIntegrationReview(store, { cardId, confirm: true });
    expect(approveIntegration(store, { cardId, confirm: true, withoutTest: true }).state).toBe('integrated');
  };
  accept('First stop');
  const board = createProjectCheckBoard(store, {} as TeamRemoteClient, vi.fn());
  return { accept, ...await checks(store, { projectId }, async (...input) => ({ ...await board.read(...input), cards: evidence })) };
}

/** A shared project. What its team server says is up to the test. */
async function team() {
  const store = new StudioStore(':memory:');
  onTestFinished(() => store.close());
  const server = { key: 'first' };
  const read = vi.fn(async (): Promise<ProjectCheckBoard> => ({ title: 'Train', key: server.key, paused: false, canRepair: true, cards: evidence }));
  return { server, read, ...await checks(store, { projectId: 'train', workspaceId: 'team', expectedMemberId: 'second' }, read) };
}

it('keeps waiting while Git does not answer, and pays for the next round once it does', async () => {
  const f = await device();
  expect(await f.ask('run')).toMatchObject({ phase: 'waiting', calls: 1 });
  f.accept('Second stop');
  computer.slow = always;
  await f.service.refresh();
  await f.service.refresh();
  computer.slow = never;
  expect(await f.view()).toMatchObject({ phase: 'waiting', calls: 1 });
  await f.service.refresh();
  expect(await f.settled()).toMatchObject({ phase: 'waiting', calls: 2, history: [{ phase: 'passed' }, { phase: 'passed' }] });
});

it('opens and finishes a check although every question to Git needs a second try', async () => {
  const f = await device();
  let turn = 0;
  computer.slow = () => ++turn % 2 === 1;
  expect(await f.ask('run')).toMatchObject({ phase: 'waiting', calls: 1, history: [{ phase: 'passed' }] });
  computer.slow = always;
  await expect(f.view()).rejects.toThrow('Git hat zu lange gebraucht. Versuch es gleich noch einmal.');
});

it('does not break off a running check because Git is slow in between', async () => {
  const f = await device();
  byTheClock();
  f.during.mockImplementationOnce(async () => {
    Object.assign(computer, { slow: always, asked: 0 });
    await nextLook();
    expect(computer.asked).toBe(2);
    computer.slow = never;
  });
  expect(await f.ask('run')).toMatchObject({ phase: 'waiting', calls: 1, history: [{ phase: 'passed' }] });
});

it('reads the project again when a card is accepted at the very moment of a look', async () => {
  const f = await device();
  await f.ask('run');
  computer.meanwhile = () => { computer.meanwhile = () => {}; f.accept('Second stop'); };
  await f.service.refresh();
  expect(await f.settled()).toMatchObject({ phase: 'waiting', calls: 2, history: [{ phase: 'passed' }, { phase: 'passed' }] });
});

it('waits for a team server that does not answer or restarts, and stops as soon as the access is gone', async () => {
  const f = await team();
  expect(await f.ask('run')).toMatchObject({ phase: 'waiting', calls: 1 });
  f.server.key = 'second';
  for (const silence of [teamOutage('https://team.example/cloud'), teamOutage('https://team.example'), 'Coordinator request failed (HTTP 502).', 'Coordinator request failed (HTTP 429).']) {
    f.read.mockRejectedValueOnce(new Error(silence));
    await f.service.refresh();
    expect(await f.view()).toMatchObject({ phase: 'waiting', calls: 1 });
  }
  await f.service.refresh();
  expect(await f.settled()).toMatchObject({ phase: 'waiting', calls: 2 });
  f.read.mockRejectedValueOnce(new TeamRemoteAccessDeniedError(403));
  await f.service.refresh();
  expect(await f.view()).toMatchObject({ phase: 'stopped', calls: 2, config: { automatic: false } });
});

it('breaks off a running check when the team server refuses the access or cannot confirm it', async () => {
  const f = await team(), broken: boolean[] = [];
  byTheClock();
  for (const reason of [new TeamRemoteAccessDeniedError(403), new Error(teamOutage('https://team.example/cloud'))]) {
    f.during.mockImplementationOnce(async (signal: AbortSignal) => {
      f.read.mockRejectedValueOnce(reason);
      await nextLook();
      broken.push(signal.aborted);
    });
    expect(await f.ask('run')).toMatchObject({ phase: 'error', history: [], config: { automatic: false } });
  }
  expect(broken).toEqual([true, true]);
});
