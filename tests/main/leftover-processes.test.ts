import { spawn, type ChildProcess } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import type { AgentPreset, Session } from '../../src/shared/types';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { endProcess, knownLeftovers, LeftoverMonitor, macProcesses, readProcesses, windowsProcesses, type RunningProcess } from '../../src/main/leftover-processes';
import { cardRunGate, reserveCardSession } from '../../src/main/parallel-runs';
import { recordProcessExited } from '../../src/main/session-finalization';
import { recordSessionProcess } from '../../src/main/session-processes';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [], stores: StudioStore[] = [], children: ChildProcess[] = [];
afterEach(() => {
  for (const child of children.splice(0)) if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

const SPAWNED = Date.parse('2026-12-01T10:00:00.000Z');
const NODE = '/opt/node/bin/node', CODEX = '/opt/codex/bin/codex';
const running = (pid: number, parentPid: number, program: string, seconds = 0): RunningProcess => ({ pid, parentPid, program, startedAt: SPAWNED + seconds * 1000 });

/** A run that the app lost with a restart. Its process was recorded when it started. */
function fixture(processes: RunningProcess[] | (() => Promise<RunningProcess[]>), options: { kind?: AgentPreset['kind']; executable?: string; pid?: number } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-leftover-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const first = new StudioStore(file);
  const project = first.createProject({ name: 'Leftovers', path: root });
  const agent = first.agents().find(item => item.kind === (options.kind ?? 'codex'))!;
  const card = first.createCard({ projectId: project.id, columnId: first.snapshot(project.id).columns[0]!.id, title: 'Interrupted' });
  const session = reserveCardSession(first, { cardId: card.id, agentId: agent.id });
  recordSessionProcess(first.db, { sessionId: session.id, pid: options.pid ?? 500, executable: options.executable ?? CODEX, cwd: root, spawnedAt: new Date(SPAWNED).toISOString() });
  // The recording notes the present. Here the run belongs to the synthetic time.
  first.db.prepare('UPDATE session_processes SET identified_at = ? WHERE session_id = ?').run(new Date(SPAWNED + 100).toISOString(), session.id);
  first.db.prepare('UPDATE sessions SET last_output_at = ? WHERE id = ?').run(new Date(SPAWNED + 25_000).toISOString(), session.id);
  first.close();
  const store = new StudioStore(file);
  stores.push(store);
  const ended: number[] = [];
  const state = { processes: Array.isArray(processes) ? processes : [] };
  const monitor = new LeftoverMonitor(store, () => false, {
    read: typeof processes === 'function' ? processes : async () => state.processes,
    end: async ({ pid }) => { ended.push(pid); state.processes = state.processes.filter(item => item.pid !== pid); },
  });
  return { store, project, card, session: store.session(session.id) as Session, monitor, ended, state, agent };
}

describe('own processes after a restart', () => {
  it('recognises the recorded process by ID, start time and program', async () => {
    const { store, card, session, monitor } = fixture([running(500, 1, CODEX), running(900, 1, CODEX, 3)]);
    await monitor.scan();
    expect(knownLeftovers(store.db)).toMatchObject([{ sessionId: session.id, cardId: card.id, own: [{ pid: 500 }], candidates: [] }]);
    expect(deviceRunOverview(store).leftovers).toMatchObject([{ sessionId: session.id, title: 'Interrupted', projectName: 'Leftovers', certain: true,
      processes: [{ pid: 500, program: 'codex' }] }]);
    expect(cardRunGate(store, card.id)).toMatchObject({ canStart: false });
    expect(cardRunGate(store, card.id).blockers.join(' ')).toContain('früheren Laufs');
  });

  it('does not touch another process that got the same ID later', async () => {
    const { store, card, session, monitor, ended } = fixture([running(500, 1, CODEX, 3600)]);
    await monitor.scan();
    expect(knownLeftovers(store.db)).toEqual([]);
    expect(cardRunGate(store, card.id).canStart).toBe(true);
    await expect(monitor.end({ projectId: session.projectId, sessionId: session.id })).rejects.toThrow('nicht mehr');
    expect(ended).toEqual([]);
  });

  it('only shows a process when ID and time fit but the program does not', async () => {
    const { store, session, monitor, ended } = fixture([running(500, 1, '/usr/bin/other')]);
    await monitor.scan();
    expect(deviceRunOverview(store).leftovers).toMatchObject([{ certain: false, processes: [{ pid: 500, program: 'other' }] }]);
    await expect(monitor.end({ projectId: session.projectId, sessionId: session.id })).rejects.toThrow('nicht sicher');
    expect(ended).toEqual([]);
  });

  it('ends the agent behind its start script and protects everything else it started', async () => {
    const { store, session, monitor, ended, state } = fixture([running(500, 1, NODE), running(501, 500, CODEX, 1), running(502, 501, '/bin/bash', 20),
      running(503, 502, NODE, 21), running(504, 501, '/opt/codex/packages/app-server-daemon/releases/1/bin/codex', 2), running(505, 501, 'C:\\Windows\\System32\\conhost.exe', 2)], { executable: NODE });
    await monitor.scan();
    const [found] = knownLeftovers(store.db);
    expect(found!.own.map(item => item.pid)).toEqual([500, 501]);
    expect(found!.candidates.map(item => item.pid)).toEqual([502, 503]);
    await monitor.end({ projectId: session.projectId, sessionId: session.id });
    expect(ended).toEqual([501, 500]);
    expect(state.processes.map(item => item.pid)).toEqual([502, 503, 504, 505]);
    // The shell and the server of the agent keep running. They stay visible as a hint.
    expect(deviceRunOverview(store).leftovers).toMatchObject([{ certain: false, processes: [{ pid: 502, program: 'bash' }, { pid: 503, program: 'node' }] }]);
  });

  it('shows children of a process that is already gone, but offers no end for them', async () => {
    const { store, card, monitor } = fixture([running(600, 500, CODEX, 2), running(601, 500, NODE, 20), running(602, 500, NODE, -500), running(603, 500, NODE, 30)], { executable: NODE });
    await monitor.scan();
    expect(deviceRunOverview(store).leftovers).toMatchObject([{ certain: false, processes: [{ pid: 600 }, { pid: 601 }] }]);
    expect(cardRunGate(store, card.id).canStart).toBe(true);
  });

  it('does not look at a run again after its process is confirmed gone', async () => {
    let reads = 0;
    const { store, monitor } = fixture(async () => { reads += 1; return []; });
    await monitor.scan();
    await monitor.scan();
    expect(reads).toBe(1);
    expect(knownLeftovers(store.db)).toEqual([]);
  });

  it('shows what a finished run left behind', async () => {
    const { store, card, session, monitor } = fixture([running(700, 500, NODE, 60)]);
    recordProcessExited(store, session.id, 0);
    await monitor.scan();
    expect(deviceRunOverview(store).leftovers).toMatchObject([{ certain: false, processes: [{ pid: 700 }] }]);
    expect(cardRunGate(store, card.id).canStart).toBe(true);
  });

  it('continues a conversation only after a fresh check', async () => {
    const { session, monitor, state } = fixture([running(500, 1, CODEX)]);
    await expect(monitor.assertGone(session.id)).rejects.toThrow('läuft noch');
    state.processes = [running(601, 500, NODE, 30)];
    await expect(monitor.assertGone(session.id)).resolves.toBeUndefined();
  });

  it('does not continue while the agent behind a finished start script may still run', async () => {
    const { session, monitor, state } = fixture([running(600, 500, CODEX, 2)], { executable: NODE });
    await expect(monitor.assertGone(session.id)).rejects.toThrow('PID 600');
    state.processes = [running(600, 500, CODEX, 3600)];
    await expect(monitor.assertGone(session.id)).resolves.toBeUndefined();
  });

  it('checks the card again before a new start and only when a run was lost there', async () => {
    let reads = 0;
    const { store, card, session, monitor } = fixture(async () => { reads += 1; return [running(500, 1, CODEX)]; });
    await monitor.refresh(card.id);
    expect(cardRunGate(store, card.id).canStart).toBe(false);
    store.db.prepare('UPDATE session_processes SET gone_at = ? WHERE session_id = ?').run(new Date().toISOString(), session.id);
    await monitor.refresh(card.id);
    expect(reads).toBe(1);
  });

  it('refuses to continue when the processes of this device cannot be read', async () => {
    const { store, session, monitor } = fixture(async () => { throw new Error('denied'); });
    await expect(monitor.assertGone(session.id)).rejects.toThrow('nicht prüfen');
    await monitor.scan();
    expect(knownLeftovers(store.db)).toEqual([]);
    expect(deviceRunOverview(store).leftovers).toEqual([]);
  });

  it('ends a real process of this device and nothing beside it', async () => {
    const start = () => { const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' }); children.push(child); return child; };
    const own = start(), foreign = start();
    const { store, session, project } = fixture([], { executable: process.execPath, pid: own.pid });
    store.db.prepare('UPDATE session_processes SET spawned_at = @now, identified_at = @now WHERE session_id = @id').run({ now: new Date().toISOString(), id: session.id });
    const monitor = new LeftoverMonitor(store, () => false);
    await monitor.scan();
    expect(knownLeftovers(store.db)).toMatchObject([{ own: [{ pid: own.pid }] }]);
    await monitor.end({ projectId: project.id, sessionId: session.id });
    await expect.poll(() => own.exitCode ?? own.signalCode, { timeout: 5_000 }).not.toBeNull();
    expect(foreign.exitCode ?? foreign.signalCode).toBeNull();
    expect((await readProcesses()).some(item => item.pid === foreign.pid)).toBe(true);
    expect(knownLeftovers(store.db)).toEqual([]);
    await expect(monitor.end({ projectId: randomUUID(), sessionId: session.id })).rejects.toThrow();
  }, 60_000);
});

/** Other Codex and Claude sessions of the person have nothing to do with a run here, however similar they look. */
describe('sessions that were not started here', () => {
  const nothing = async ({ store, card, session, monitor, ended }: ReturnType<typeof fixture>) => {
    await monitor.scan();
    expect(deviceRunOverview(store).leftovers).toEqual([]);
    expect(cardRunGate(store, card.id).canStart).toBe(true);
    await expect(monitor.assertGone(session.id)).resolves.toBeUndefined();
    await expect(monitor.end({ projectId: session.projectId, sessionId: session.id })).rejects.toThrow('nicht mehr');
    expect(ended).toEqual([]);
  };

  it.each([['codex', CODEX], ['claude', '/opt/claude/bin/claude']] as const)('ignores a %s session with the same program and start time', async (kind, program) => {
    await nothing(fixture([running(900, 1, program), running(901, 900, program, 1), running(902, 1, NODE), running(903, 902, program, 1)], { kind, executable: program }));
  });

  it('ignores the same program under a number that was given out again right after this run', async () => {
    await nothing(fixture([running(500, 1, CODEX, 1.5)]));
  });

  it('never takes a process for its own once the end of the run is confirmed', async () => {
    const run = fixture([running(500, 1, CODEX), running(501, 500, CODEX, 1)]);
    recordProcessExited(run.store, run.session.id, 0);
    run.store.db.prepare('UPDATE session_finalizations SET process_exited_at = ? WHERE session_id = ?').run(new Date(SPAWNED - 1).toISOString(), run.session.id);
    await nothing(run);
  });

  it('ignores a session below a terminal that had the number of this run later', async () => {
    // Windows keeps the number of the parent after the parent has ended.
    await nothing(fixture([running(700, 500, CODEX, 30), running(701, 700, NODE, 31)], { executable: NODE }));
  });

  it('does not take an older session for the agent behind its own start script', async () => {
    const { store, session, monitor, ended } = fixture([running(500, 1, NODE), running(400, 500, CODEX, -1), running(501, 500, CODEX, 1)], { executable: NODE });
    await monitor.scan();
    expect(knownLeftovers(store.db)).toMatchObject([{ own: [{ pid: 500 }, { pid: 501 }], candidates: [] }]);
    await monitor.end({ projectId: session.projectId, sessionId: session.id });
    expect(ended).toEqual([501, 500]);
  });

  it('says that a process is still there when ending it did not work', async () => {
    const { store, session } = fixture([]);
    const monitor = new LeftoverMonitor(store, () => false, { read: async () => [running(500, 1, CODEX)], end: async () => { throw new Error('denied'); } });
    await expect(monitor.end({ projectId: session.projectId, sessionId: session.id })).rejects.toThrow('läuft noch');
  }, 15_000);

  it('ends nothing when the number changed hands after the last look', async () => {
    const { store, session, monitor, ended, state } = fixture([running(500, 1, CODEX)]);
    await monitor.scan();
    expect(knownLeftovers(store.db)).toHaveLength(1);
    state.processes = [running(500, 1, CODEX, 90)];
    await expect(monitor.end({ projectId: session.projectId, sessionId: session.id })).rejects.toThrow('nicht mehr');
    expect(ended).toEqual([]);
    expect(knownLeftovers(store.db)).toEqual([]);
  });

  it('checks a real process once more at the moment of ending it', async () => {
    const child = spawn(process.execPath, ['-e', 'setInterval(() => {}, 1000)'], { stdio: 'ignore' });
    children.push(child);
    await expect.poll(async () => (await readProcesses()).some(item => item.pid === child.pid), { timeout: 10_000 }).toBe(true);
    const item = (await readProcesses()).find(found => found.pid === child.pid)!;
    await endProcess({ ...item, startedAt: item.startedAt - 60_000 });
    expect(child.exitCode ?? child.signalCode).toBeNull();
    await endProcess(item);
    await expect.poll(() => child.exitCode ?? child.signalCode, { timeout: 5_000 }).not.toBeNull();
    await expect(endProcess(item)).resolves.toBeUndefined();
  }, 60_000);
});

describe('process lists of the systems', () => {
  it('reads the Windows list and skips entries without a start time', () => {
    expect(windowsProcesses('500|4|639001440000000000|C:\\Program Files\\nodejs\\node.exe\r\n4|0||\r\n501|500|639001440012345678|C:\\Tools\\codex.exe\r\nbroken\r\n')).toEqual([
      { pid: 500, parentPid: 4, startedAt: (639001440000000000 / 10_000) - 62_135_596_800_000, program: 'C:\\Program Files\\nodejs\\node.exe' },
      { pid: 501, parentPid: 500, startedAt: Math.floor(639001440012345678 / 10_000) - 62_135_596_800_000, program: 'C:\\Tools\\codex.exe' },
    ]);
  });

  it('reads the macOS list with spaces in the program path', () => {
    expect(macProcesses('  500     1 Tue Dec  1 10:00:00 2026     /Applications/My Tool/bin/codex\n  bad\n')).toEqual([
      { pid: 500, parentPid: 1, startedAt: Date.parse('Tue Dec 1 10:00:00 2026'), program: '/Applications/My Tool/bin/codex' }]);
  });
});
