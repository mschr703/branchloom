import { writeFileSync } from 'node:fs';
import { expect, it, onTestFinished, vi } from 'vitest';
import { SlowGit } from '../../src/main/git-defaults';
import { ProjectChecks } from '../../src/main/project-check';
import type { ProjectCheckBoard } from '../../src/main/project-check-board';
import { projectTarget } from '../../src/main/project-check-protocol';
import { StudioStore } from '../../src/main/store';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import type { ProjectCheckConfig, ProjectCheckRequest, ProjectCheckView } from '../../src/shared/project-check';
import { teamOutage } from '../../src/shared/team-outage';

const silence = new Error(teamOutage('https://team.example/cloud')), restart = new Error('Coordinator request failed (HTTP 502).');
const denied = new TeamRemoteAccessDeniedError(403);
const scope = { projectId: 'train', workspaceId: 'team', expectedMemberId: 'second' };
const steps: ProjectCheckConfig['steps'] = [{ action: 'text', target: '', expected: 'npm run lint' }];

/** A check in a shared project with a clock of its own. The team server and the paid reviewer are simulated. */
async function fixture(change: Partial<ProjectCheckConfig> = {}) {
  const store = new StudioStore(':memory:');
  const profile = store.saveAgent({ name: 'Reviewer', enabled: true, model: null, kind: 'codex', command: process.execPath, args: [] });
  const board: ProjectCheckBoard = { title: 'Train', key: 'first', paused: false, canRepair: true,
    cards: [{ id: 'lint', title: 'Lint', evidence: 'Vor Übernahme von abcd1234abcd bestand npm run lint (Exit 0).' }] };
  /** How many more questions the team server answers, and what comes instead of an answer after that. */
  const server = { answers: Infinity, says: silence as Error }, calls: { signal: AbortSignal; answer: () => void }[] = [];
  const repair = vi.fn(async () => ({ id: 'fix', title: 'Lint' }));
  const read = async () => { if (server.answers-- <= 0) throw server.says; return { ...board }; };
  const service = new ProjectChecks(store, { read, repair }, 'test', { list: async () => [], play: async () => [{ status: 'fail', detail: '20 Pkt.' }],
    execute: ({ outputPath, signal, stdin }) => new Promise<void>((resolve, reject) => {
      signal!.addEventListener('abort', () => reject(new Error('stopped')), { once: true });
      calls.push({ signal: signal!, answer: () => { writeFileSync(outputPath, JSON.stringify(stdin.includes('"observations"') ? { summary: 'Lint ran.', gap: '' } : { steps })); resolve(); } });
    }) });
  vi.useFakeTimers({ toFake: ['Date', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'] });
  onTestFinished(() => { service.dispose(); vi.useRealTimers(); store.close(); });
  const seconds = async (count: number) => {
    await vi.advanceTimersByTimeAsync(count * 1_000);
    for (let turn = 0; turn < 10; turn++) await new Promise(setImmediate);
  };
  const view = () => service.request({ scope, action: 'view' });
  const config: ProjectCheckConfig = { agentId: (await view()).profiles.find(item => item.name === profile.name)!.id, target: projectTarget,
    goal: 'The timetable is clean', steps, maxRounds: 5, maxCalls: 10, automatic: true, repair: false, ...change };
  const ask = async (action: ProjectCheckRequest['action']) => {
    const { revision } = await service.request({ scope, action, revision: (await view()).revision, config });
    await seconds(0);
    return revision;
  };
  /** What this device has saved. The window cannot read it while the team server is silent. */
  const saved = () => JSON.parse(store.db.prepare('SELECT record_json FROM project_acceptance').pluck().get() as string) as ProjectCheckView;
  return { service, server, board, calls, repair, seconds, view, ask, saved };
}

it('finishes a running check although the team server is silent for minutes', async () => {
  const f = await fixture();
  await f.ask('run');
  f.server.answers = 0;
  await f.seconds(60);
  // The reviewer that already works goes on.
  expect(f.calls.map(call => call.signal.aborted)).toEqual([false]);
  f.calls[0]!.answer();
  f.server.says = restart;
  await f.seconds(120);
  // Nothing counts before the server has confirmed that the check still applies.
  expect(f.saved()).toMatchObject({ phase: 'checking', history: [] });
  f.server.answers = Infinity;
  await f.seconds(5);
  expect(await f.view()).toMatchObject({ phase: 'waiting', calls: 1, history: [{ phase: 'passed' }], config: { automatic: true } });
});

it.each([['after the measurement', 3], ['right before the call', 4]])('pays for no reviewer before the team server has confirmed that the check still applies: silent %s', async (_moment, answers) => {
  const f = await fixture();
  // The window reads the check and starts it. The check reads the project at its start and once more after its measurement.
  f.server.answers = answers;
  await f.ask('run');
  await f.seconds(60);
  expect(f.calls).toHaveLength(0);
  expect(f.saved()).toMatchObject({ phase: 'checking', calls: 0 });
  f.server.answers = Infinity;
  await f.seconds(5);
  expect(f.calls).toHaveLength(1);
});

it('keeps a proposed route while the team server is silent', async () => {
  const f = await fixture();
  await f.ask('plan');
  f.calls[0]!.answer();
  f.server.answers = 0;
  await f.seconds(60);
  expect(f.saved()).toMatchObject({ phase: 'planning' });
  f.server.answers = Infinity;
  await f.seconds(5);
  expect(await f.view()).toMatchObject({ phase: 'ready', config: { steps } });
});

it.each([
  [restart, 'Prüfung unterbrochen. Der Teamserver hat zu lange nicht geantwortet.'],
  [new SlowGit(), 'Git hat zu lange gebraucht. Versuch es gleich noch einmal.'],
])('gives up after five minutes of silence and names the reason: %s', async (says, message) => {
  const f = await fixture();
  await f.ask('run');
  f.calls[0]!.answer();
  Object.assign(f.server, { answers: 0, says });
  await f.seconds(290);
  expect(f.saved()).toMatchObject({ phase: 'checking' });
  await f.seconds(20);
  expect(f.saved()).toMatchObject({ phase: 'error', message, history: [], config: { automatic: false } });
});

it('ends at once when the access is gone, during a call and while it waits', async () => {
  const f = await fixture();
  await f.ask('run');
  Object.assign(f.server, { answers: 0, says: denied });
  await f.seconds(12);
  expect(f.calls[0]!.signal.aborted).toBe(true);
  expect(f.saved()).toMatchObject({ phase: 'error', history: [], config: { automatic: false } });
  f.server.answers = Infinity;
  await f.ask('run');
  f.calls[1]!.answer();
  Object.assign(f.server, { answers: 0, says: silence });
  await f.seconds(60);
  expect(f.saved()).toMatchObject({ phase: 'checking' });
  f.server.says = denied;
  await f.seconds(4);
  expect(f.saved()).toMatchObject({ phase: 'error', history: [], config: { automatic: false } });
});

it('can be stopped while the team server does not answer, but only by whoever has seen this check', async () => {
  const f = await fixture();
  const revision = await f.ask('run');
  f.server.answers = 0;
  for (const other of [{ action: 'stop', revision: 'another' }, { action: 'view', revision }, { action: 'plan', revision }] as const)
    await expect(f.service.request({ scope, ...other })).rejects.toThrow(silence.message);
  await f.seconds(0);
  expect(f.saved()).toMatchObject({ phase: 'checking' });
  expect(f.calls[0]!.signal.aborted).toBe(false);
  await expect(f.service.request({ scope, action: 'stop', revision })).rejects.toThrow(silence.message);
  await f.seconds(0);
  expect(f.calls[0]!.signal.aborted).toBe(true);
  f.server.answers = Infinity;
  expect(await f.view()).toMatchObject({ phase: 'stopped', calls: 1, history: [], config: { automatic: false } });
});

it('can be told not to wait for another round while the team server does not answer', async () => {
  const f = await fixture();
  await f.ask('run');
  f.calls[0]!.answer();
  await f.seconds(1);
  const { phase, revision } = await f.view();
  expect(phase).toBe('waiting');
  f.server.answers = 0;
  await expect(f.service.request({ scope, action: 'stop', revision })).rejects.toThrow(silence.message);
  f.server.answers = Infinity;
  f.board.key = 'second';
  await f.seconds(60);
  expect(f.calls).toHaveLength(1);
  expect(await f.view()).toMatchObject({ phase: 'stopped', config: { automatic: false } });
});

it('creates the follow-up card once the team server answers again, and never twice', async () => {
  const f = await fixture({ target: { kind: 'studio', id: 'train', name: 'BranchloomQA-train.rbxlx' }, automatic: false, repair: true });
  await f.ask('run');
  f.calls[0]!.answer();
  // The server still confirms the result. Then it falls silent before the card.
  f.server.answers = 1;
  await f.seconds(60);
  expect(f.repair).not.toHaveBeenCalled();
  f.server.answers = Infinity;
  f.repair.mockRejectedValueOnce(silence);
  await f.seconds(60);
  expect(f.repair).toHaveBeenCalledTimes(1);
  expect(await f.view()).toMatchObject({ phase: 'error', message: 'Nacharbeit nicht bestätigt. Bitte das Board vor einem erneuten Versuch prüfen.', history: [{ phase: 'failed' }] });
});
