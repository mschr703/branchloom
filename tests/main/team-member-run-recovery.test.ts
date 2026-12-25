import { randomUUID } from 'node:crypto';
import Database from 'better-sqlite3';
import { beforeEach, expect, it, vi } from 'vitest';
import type { RunningProcess } from '../../src/main/leftover-processes';
import { LostMemberRuns, type Processes } from '../../src/main/team-member-run-recovery';
import { MemberRunNotes, type AppIdentity, type ChatStart, type MemberRunNote } from '../../src/main/team-member-run-notes';
import { TeamRemoteAccessDeniedError } from '../../src/main/team-remote-client';
import type { TeamMemberRun } from '../../src/main/team-workspace';

const START = Date.UTC(2026, 11, 24, 18, 0, 0), CLAUDE = '/opt/claude', APP = '/opt/Branchloom/branchloom';
const uuid = () => randomUUID();
const chat: ChatStart = { title: 'Möwen zählen', agent: 'Claude Code', agentId: uuid(), repository: false };

let db: Database.Database, clock: number, list: RunningProcess[], run: TeamMemberRun | null;
beforeEach(() => { db = new Database(':memory:'); clock = START; list = []; });

const branchloom = (pid: number): AppIdentity => ({ id: uuid(), pid, startedAt: START - 60_000, program: APP });
const memberRun = (change: Partial<TeamMemberRun> = {}): TeamMemberRun => ({ id: uuid(), workspaceId: uuid(), projectId: uuid(), cardId: uuid(), actorId: uuid(), deviceId: uuid(),
  mutationId: uuid(), cardRevision: 0, baseCommit: 'a'.repeat(40), cardTitle: 'Möwen zählen', cardBrief: '', state: 'running', createdAt: '', expiresAt: '', updatedAt: '',
  exitCode: null, stopRequestedAt: null, changedPaths: [], ...change });

/** A run that began in an earlier Branchloom. Without `until` its agent was at work when that ended. */
function began(app: AppIdentity, until?: 'claiming' | 'launching' | 'ended', about: Partial<{ executable: string; kind: 'claude' | 'codex' | 'custom'; chat: ChatStart | null }> = {}) {
  run ??= memberRun();
  const trace = new MemberRunNotes(db, app, () => clock).trace({ kind: about.kind ?? 'claude', chat: about.chat === undefined ? chat : about.chat });
  trace.claiming(run, { sharePaths: true, handoff: false });
  if (until === 'claiming') return trace;
  trace.launching(about.executable ?? CLAUDE);
  if (until === 'launching') return trace;
  clock += 20; trace.launched(4711);
  if (until === 'ended') trace.ended();
  return trace;
}

/** Branchloom starts again. */
function again({ saved = [] as string[] | Error, member = run!.actorId, denied = false, offline = false, app = { ...branchloom(process.pid), startedAt: START + 3_600_000 }, script = false } = {}) {
  clock = START + 3_600_000;
  const notes = new MemberRunNotes(db, app, () => clock), freed = vi.fn<(note: MemberRunNote) => void>(), ended: number[] = [];
  const lookUp = async <T>(value: T) => { if (offline) throw new Error('Coordinator is unavailable.'); if (denied) throw new TeamRemoteAccessDeniedError(403); return value; };
  const remote = {
    memberRunForCard: vi.fn(async () => lookUp(run)),
    reportMemberRun: vi.fn(async (report: { state: string }) => { if (offline) throw new Error('Coordinator is unavailable.'); run = { ...run!, state: report.state as 'failed' }; return run; }),
    cancelMemberRun: vi.fn(async () => { run = { ...run!, state: 'cancelled' }; return run; }),
  };
  const processes: Processes = { exists: pid => list.some(item => item.pid === pid), read: vi.fn(async () => list), runsScript: vi.fn(async () => script),
    end: async item => { ended.push(item.pid); list = list.filter(other => other !== item); } };
  const lost = new LostMemberRuns({ notes, remote, processes, freed, now: () => clock, work: () => ({ changedPaths: ['index.html'] }),
    connections: { get: async () => ({ memberId: member }) as never },
    outbox: { list: async () => { if (saved instanceof Error) throw saved; return saved.map(runId => ({ runId })) as never; } } });
  const card = () => lost.forCard({ workspaceId: run!.workspaceId, projectId: run!.projectId, cardId: run!.cardId, actorId: run!.actorId });
  return { notes, lost, remote, processes, freed, ended, card };
}
const agent = (change: Partial<RunningProcess> = {}): RunningProcess => ({ pid: 4711, parentPid: 1, startedAt: START + 5, program: CLAUDE, ...change });
beforeEach(() => { run = null; });

it('reports a run as failed after Branchloom was closed in the middle of it, once and with what it left', async () => {
  began(branchloom(100));
  const { lost, remote, freed, card, notes } = again();
  await Promise.all([lost.look(), lost.look()]);
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledExactlyOnceWith({ workspaceId: run!.workspaceId, projectId: run!.projectId, runId: run!.id, deviceId: run!.deviceId,
    expectedMemberId: run!.actorId, state: 'failed', exitCode: null, changedPaths: ['index.html'] });
  expect(freed).toHaveBeenCalledOnce();
  expect(freed.mock.calls[0]![0]).toMatchObject({ runId: run!.id, chat });
  expect(card()).toEqual({ runId: run!.id, state: 'freed' });
  // The sentence on the card goes with the next run.
  const next = memberRun({ workspaceId: run!.workspaceId, projectId: run!.projectId, cardId: run!.cardId, actorId: run!.actorId });
  notes.trace({ kind: 'claude', chat: null }).claiming(next, { sharePaths: true, handoff: false });
  expect(card()).toBeNull();
  expect(db.prepare('SELECT run_id FROM team_member_run_notes').pluck().all()).toEqual([next.id]);
});

it('never reports a run whose agent still works', async () => {
  began(branchloom(100));
  list = [agent()];
  const { lost, remote, card, ended } = again();
  await lost.look(); await lost.look();
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  expect(ended).toEqual([]);
  expect(card()).toEqual({ runId: run!.id, state: 'working' });
  // It ends by itself.
  list = [];
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it.each([
  ['a start script, seen by its command line', agent({ program: '/usr/bin/node' }), { executable: '/opt/bin/claude' }, true],
  ['a program that could not be proven', agent({ program: '/usr/bin/node' }), { executable: '/opt/bin/claude' }, false],
  ['a clock that was set in between', agent({ startedAt: START - 300_000 }), {}, false],
  ['an agent whose start script has ended', agent({ pid: 4800, parentPid: 4711, program: '/opt/codex', startedAt: START + 900 }), { kind: 'codex' as const, executable: '/opt/bin/start-codex.sh' }, false],
])('takes %s for the living agent', async (_name, process, about, script) => {
  began(branchloom(100), undefined, about);
  list = [process];
  const { lost, remote, card } = again({ script });
  await lost.look();
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  expect(card()?.state).toBe('working');
});

it.each([
  ['another program', agent({ program: '/usr/bin/vim', startedAt: START + 1_800_000 })],
  ['a later run of the same program', agent({ startedAt: START + 1_800_000 })],
])('is not fooled by %s that got the same number', async (_name, process) => {
  began(branchloom(100));
  list = [process];
  const { lost, remote } = again();
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it('leaves a run alone while the Branchloom that started it is still open', async () => {
  began(branchloom(100));
  // Its agent has just ended. The other window reports that itself.
  list = [{ pid: 100, parentPid: 1, startedAt: START - 60_500, program: APP }];
  const { lost, remote, card } = again();
  await lost.look();
  expect(remote.memberRunForCard).not.toHaveBeenCalled();
  expect(card()).toBeNull();
  // The number of the closed window now belongs to a part of another one.
  list = [{ pid: 100, parentPid: 90, startedAt: START, program: APP }, { pid: 90, parentPid: 1, startedAt: START - 1, program: APP }];
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it('does not take its own process number for the Branchloom from before', async () => {
  began(branchloom(process.pid));
  list = [{ pid: process.pid, parentPid: 1, startedAt: START, program: APP }];
  const { lost, remote } = again();
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it('reports nothing if the processes of this computer cannot be read', async () => {
  began(branchloom(100));
  list = [agent()];
  const { lost, remote, processes } = again();
  vi.mocked(processes.read).mockRejectedValue(new Error('PowerShell is blocked.'));
  await lost.look();
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  // Without anything under its number no list is needed.
  list = [];
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it('waits for a start of which the number was not written down any more', async () => {
  began(branchloom(100), 'launching');
  list = [agent({ pid: 5000 })];
  const { lost, remote } = again();
  await lost.look();
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  list = [agent({ pid: 5000, startedAt: START + 1_800_000 })];
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it('ends an agent that goes on without Branchloom only after somebody asked for it', async () => {
  began(branchloom(100));
  list = [agent(), { pid: 4712, parentPid: 1, startedAt: START + 5, program: CLAUDE }];
  const { lost, remote, ended, freed, card } = again();
  await lost.look();
  expect(ended).toEqual([]);
  run = { ...run!, stopRequestedAt: '2026-12-24T19:00:00.000Z' };
  await lost.look();
  expect(ended).toEqual([4711]);
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
  // Whoever stopped it does not need a message about it.
  expect(freed).not.toHaveBeenCalled();
  expect(card()?.state).toBe('freed');
});

it('does not end a process that it cannot prove, also not on request', async () => {
  run = memberRun({ stopRequestedAt: '2026-12-24T19:00:00.000Z' });
  began(branchloom(100), undefined, { executable: '/opt/bin/claude' });
  list = [agent({ program: '/usr/bin/node' })];
  const { lost, remote, ended, card } = again();
  await lost.look();
  expect(ended).toEqual([]);
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  expect(card()?.state).toBe('working');
});

it('keeps the run for later without a connection and tells the card', async () => {
  began(branchloom(100));
  const first = again({ offline: true });
  await first.lost.look();
  expect(first.card()).toEqual({ runId: run!.id, state: 'waiting' });
  const second = again();
  await second.lost.look();
  expect(second.remote.reportMemberRun).toHaveBeenCalledOnce();
  expect(second.freed).toHaveBeenCalledOnce();
});

it('reports only for the member who started the run', async () => {
  began(branchloom(100));
  const other = again({ member: uuid() });
  await other.lost.look();
  expect(other.remote.memberRunForCard).not.toHaveBeenCalled();
  expect(other.remote.reportMemberRun).not.toHaveBeenCalled();
  expect(other.notes.left()).toHaveLength(1);
});

it('still ends its own run after the member lost the right to read the card', async () => {
  began(branchloom(100));
  const { lost, remote } = again({ denied: true });
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});

it('leaves the last word to a report that is saved already', async () => {
  began(branchloom(100), 'ended');
  const { lost, remote, notes } = again({ saved: [run!.id] });
  await lost.look();
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  expect(notes.left()).toEqual([]);
});

it('does not call a finished run cut off, and waits if the saved reports cannot be read', async () => {
  began(branchloom(100), 'ended');
  const locked = again({ saved: new Error('Protected member report storage is unavailable.') });
  await locked.lost.look();
  expect(locked.remote.reportMemberRun).not.toHaveBeenCalled();
  const { lost, remote, freed, card, notes } = again();
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
  expect(freed).not.toHaveBeenCalled();
  expect(card()).toBeNull();
  expect(notes.left()).toEqual([]);
});

it.each(['succeeded', 'failed', 'cancelled', 'expired'] as const)('drops the note if the team already knows the run as %s', async state => {
  run = memberRun({ state });
  began(branchloom(100));
  const { lost, remote, notes, freed } = again();
  await lost.look();
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  expect(freed).not.toHaveBeenCalled();
  expect(notes.left()).toEqual([]);
});

it('drops the note if the card has another run or is gone', async () => {
  for (const now of [memberRun(), null]) {
    run = memberRun();
    began(branchloom(100));
    const { lost, remote, notes } = again();
    remote.memberRunForCard.mockResolvedValue(now);
    await lost.look();
    expect(remote.reportMemberRun).not.toHaveBeenCalled();
    expect(notes.left()).toEqual([]);
  }
});

it('says why the card is free even if the answer of the team got lost', async () => {
  began(branchloom(100));
  const { lost, remote, freed, card } = again();
  remote.reportMemberRun.mockImplementationOnce(async () => { run = { ...run!, state: 'failed' }; throw new Error('Coordinator is unavailable.'); });
  await lost.look();
  expect(freed).not.toHaveBeenCalled();
  await lost.look();
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
  expect(freed).toHaveBeenCalledOnce();
  expect(card()?.state).toBe('freed');
});

it('gives back a card that was only reserved, and one whose claim was never answered, without a word about an agent', async () => {
  run = memberRun({ state: 'reserved' });
  began(branchloom(100), 'claiming');
  const first = again();
  await first.lost.look();
  expect(first.remote.cancelMemberRun).toHaveBeenCalledOnce();
  expect(first.remote.reportMemberRun).not.toHaveBeenCalled();
  // The answer to the claim got lost, and Branchloom is still open.
  run = memberRun({ state: 'dispatching' });
  const app = branchloom(process.pid), trace = began(app, 'claiming');
  const second = again({ app });
  const other = again({ app: { ...app } });
  trace.close();
  await second.lost.look();
  expect(second.remote.reportMemberRun).toHaveBeenCalledOnce();
  expect(second.freed).not.toHaveBeenCalled();
  expect(other.notes.left()).toEqual([]);
});

it('never touches a run of this Branchloom that has started an agent', async () => {
  const app = branchloom(process.pid), notes = new MemberRunNotes(db, app, () => clock), trace = notes.trace({ kind: 'claude', chat });
  run = memberRun();
  trace.claiming(run, { sharePaths: true, handoff: false });
  expect(notes.left()).toEqual([]);
  trace.launching(CLAUDE); trace.launched(4711);
  // Its end could not be confirmed. Only the next start may judge that.
  trace.close();
  const { lost, remote } = again({ app });
  await lost.look();
  expect(remote.memberRunForCard).not.toHaveBeenCalled();
});

it('keeps the note of whoever wrote it first and forgets very old ones', () => {
  run = memberRun();
  const first = began(branchloom(100)), second = new MemberRunNotes(db, branchloom(200), () => clock).trace({ kind: 'claude', chat: null });
  second.claiming(run, { sharePaths: false, handoff: true });
  second.launching('/other'); second.settled();
  expect(db.prepare('SELECT app_pid, executable FROM team_member_run_notes').all()).toEqual([{ app_pid: 100, executable: CLAUDE }]);
  first.settled();
  expect(db.prepare('SELECT count(*) FROM team_member_run_notes').pluck().get()).toBe(0);
  began(branchloom(100));
  new MemberRunNotes(db, branchloom(200), () => START + 91 * 86_400_000);
  expect(db.prepare('SELECT count(*) FROM team_member_run_notes').pluck().get()).toBe(0);
});

it('frees a card of an earlier version after somebody asked to stop it, once nothing speaks for the run any more', async () => {
  const at = (ms: number) => new Date(START + ms).toISOString();
  run = memberRun({ agent: { kind: 'claude', model: null, effort: null }, createdAt: at(0), updatedAt: at(120_000) });
  const { lost, remote, notes } = again(), here = { deviceId: run.deviceId, memberId: run.actorId };
  const look = async (after: number) => { clock += after; await lost.look(); };
  lost.seen(run, here);
  run = { ...run, stopRequestedAt: at(3_000_000) };
  lost.seen(run, { ...here, deviceId: uuid() }); lost.seen(run, { ...here, memberId: uuid() });
  await look(90_000);
  expect(remote.memberRunForCard).not.toHaveBeenCalled();
  lost.seen(run, here); lost.seen(run, here);
  await look(30_000);
  // An older Branchloom that still reports is at work.
  run = { ...run, updatedAt: at(130_000) };
  await look(90_000);
  await look(30_000);
  list = [agent({ program: '/usr/bin/node', startedAt: START + 4_000 })];
  await look(90_000);
  expect(remote.reportMemberRun).not.toHaveBeenCalled();
  list = [agent({ startedAt: START + 3_000_000 }), agent({ pid: 1, program: '/sbin/init' })];
  await look(30_000);
  await look(30_000);
  expect(remote.reportMemberRun).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ runId: run.id, state: 'failed', changedPaths: [] }));
  // A run that is written down goes the other way.
  run = memberRun({ stopRequestedAt: at(0) });
  notes.trace({ kind: 'claude', chat: null }).claiming(run, { sharePaths: true, handoff: false });
  lost.seen(run, { deviceId: run.deviceId, memberId: run.actorId });
  await look(90_000);
  expect(remote.reportMemberRun).toHaveBeenCalledOnce();
});
