import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Session } from '../../src/shared/types';
import { recordAgentQuestion } from '../../src/main/agent-questions';
import { noticeSources } from '../../src/main/event-notice-source';
import { globalInboxItems } from '../../src/main/global-inbox';
import { continueCodexSession } from '../../src/main/answer-pause';
import type { CodexUsageLimit } from '../../src/main/codex-usage-limit';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { deviceRunCount, setDeviceRunLimit } from '../../src/main/device-runs';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { recordProcessExited, recordStopRequested } from '../../src/main/session-finalization';
import { recordSessionProcess } from '../../src/main/session-processes';
import { StudioStore } from '../../src/main/store';
import { UsageLimitMonitor } from '../../src/main/usage-limit-monitor';
import { endLimitWait, endedAtUsageLimit, limitContinueEnabled, markLimitWaits, planLimitContinue, setLimitContinue } from '../../src/main/usage-limit-wait';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

const START = Date.parse('2026-12-01T10:00:00.000Z');
const minute = (count: number) => new Date(START + count * 60_000).toISOString();

/** Synthetic runs. Only the process, the record of Codex and the clock are replaced. No agent is started. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-usage-limit-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const path = join(root, 'project');
  mkdirSync(path);
  let store = new StudioStore(file);
  stores.push(store);
  const project = store.createProject({ name: 'Limit', path });
  const codex = store.agents().find(agent => agent.kind === 'codex')!;
  const state = { now: START, limits: new Map<string, CodexUsageLimit>(), drafts: new Set<string>(), stopFails: false,
    resumeFails: null as string | null, before: null as null | (() => Promise<void>), looks: 0, changes: [] as string[] };
  const live = new Set<string>();
  const resumed: Array<{ sessionId: string; picker?: boolean; continueTurn?: boolean }> = [];
  const run = (title: string, options: { agentId?: string; mode?: 'interactive' | 'one-shot' | 'resume'; cardId?: string; thread?: string | null; elsewhere?: boolean } = {}): Session => {
    const agent = store.agent(options.agentId ?? codex.id);
    if (options.elsewhere) mkdirSync(join(root, title));
    const home = options.elsewhere ? store.createProject({ name: title, path: join(root, title) }) : project;
    const session = reserveCardSession(store, { agentId: agent.id, codexThreadId: options.thread ?? null,
      cardId: options.cardId ?? store.createCard({ projectId: home.id, columnId: store.snapshot(home.id).columns[0]!.id, title }).id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: options.mode ?? 'interactive',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argument',
      git: { scope: 'project', head: null, dirty: null, checkedAt: minute(0) } });
    recordSessionProcess(store.db, { sessionId: session.id, pid: 4711, executable: '/synthetic/codex', cwd: path, spawnedAt: minute(0) });
    store.db.prepare('UPDATE sessions SET started_at = ?, last_output_at = ? WHERE id = ?').run(new Date(state.now).toISOString(), new Date(state.now).toISOString(), session.id);
    live.add(session.id);
    return store.session(session.id);
  };
  const runner = {
    hasLiveProcess: (id: string) => live.has(id),
    hasUnsentInput: (id: string) => state.drafts.has(id),
    stop: (id: string) => {
      if (state.stopFails) throw new Error('Session is not running');
      recordStopRequested(store, id);
      store.finishSession(id, 'stopped', null);
      live.delete(id);
      recordProcessExited(store, id, null);
    },
    resumeCodex: (input: { sessionId: string; picker?: boolean; continueTurn?: boolean }) => {
      if (state.resumeFails) throw new Error(state.resumeFails);
      resumed.push(input);
      const previous = store.session(input.sessionId);
      return run('', { cardId: previous.cardId, mode: 'resume', thread: previous.codexThreadId });
    },
  };
  const monitorOf = () => new UsageLimitMonitor(store, runner, { now: () => state.now, beforeResume: async () => { await state.before?.(); },
    onChange: session => state.changes.push(session.id),
    look: async input => { state.looks += 1; const limit = [...state.limits].find(([id]) => store.session(id).startedAt === input.startedAt)?.[1];
      return limit ? { conversation: input.known ?? randomUUID(), limit } : null; } });
  let monitor = monitorOf();
  const at = async (count: number) => { state.now = START + count * 60_000; await monitor.poll(); };
  /** Poll every minute like a computer that stays on. */
  const until = async (from: number, to: number) => { for (let next = from; next <= to; next += 1) await at(next); };
  /** Codex ended the turn at its limit and has been silent since. */
  const reach = (session: Session, count: number, resets: number | null, minutes = 300) => {
    store.db.prepare('UPDATE sessions SET last_output_at = ? WHERE id = ?').run(minute(count), session.id);
    state.limits.set(session.id, { reachedAt: minute(count), reachedType: null,
      windows: resets === null ? [] : [{ usedPercent: 100, minutes, resetsAt: minute(resets) }] });
  };
  const restart = () => { store.close(); store = new StudioStore(file); stores.push(store); monitor = monitorOf(); };
  const latest = (session: Session) => markLimitWaits(store.db, [store.latestSession(session.cardId)!])[0]!;
  return { get store() { return store; }, project, codex, state, run, runner, at, until, reach, restart, latest, resumed };
}

describe('continue after the usage limit', () => {
  it('is on at first and keeps the choice after a restart', () => {
    const f = fixture();
    expect(limitContinueEnabled(f.store.db)).toBe(true);
    for (const value of [null, 1, 'true', undefined]) expect(() => setLimitContinue(f.store.db, value as unknown as boolean)).toThrow('Ungültige Auswahl');
    setLimitContinue(f.store.db, false);
    f.restart();
    expect(limitContinueEnabled(f.store.db)).toBe(false);
    setLimitContinue(f.store.db, true);
    expect(limitContinueEnabled(f.store.db)).toBe(true);
  });

  it('ends the idle process at the limit, frees its slot and shows when it continues', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(5);
    expect(f.store.session(session.id).state).toBe('running');
    await f.at(6);
    expect(f.store.session(session.id)).toMatchObject({ state: 'stopped', codexThreadId: expect.any(String) });
    expect(f.store.session(session.id).output).toContain('Nutzungslimit');
    expect(deviceRunCount(f.store.db)).toBe(0);
    expect(f.latest(session).limitWait).toEqual({ program: 'Codex', reachedAt: minute(5), resetsAt: minute(60), resumeAt: minute(61), ask: null, detail: null, waitsForSlot: false });
    expect(deviceRunOverview(f.store)).toMatchObject({ limitContinue: true, running: [], paused: [{ kind: 'session', sourceId: session.id, cardId: session.cardId,
      title: 'Work', reason: 'limit', since: minute(5), limit: { resumeAt: minute(61) } }] });
    expect(endedAtUsageLimit(f.store.db, session.id)).toBe(true);
  });

  it('continues the same conversation at that time with a short message and only once', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.until(6, 60);
    expect(f.resumed).toEqual([]);
    await f.until(61, 65);
    expect(f.resumed).toEqual([{ sessionId: session.id, continueTurn: true }]);
    const next = f.latest(session);
    expect(next).toMatchObject({ state: 'running', codexThreadId: f.store.session(session.id).codexThreadId });
    expect(next.limitWait).toBeUndefined();
    expect(deviceRunOverview(f.store).paused).toEqual([]);
    expect(endedAtUsageLimit(f.store.db, session.id)).toBe(true);
    expect(endedAtUsageLimit(f.store.db, next.id)).toBe(false);
  });

  it('continues three times in a row and then asks. A yes starts the count again', async () => {
    const f = fixture();
    let session = f.run('Work');
    for (const round of [0, 1, 2]) {
      f.reach(session, round * 100 + 5, round * 100 + 60);
      await f.until(round * 100 + 6, round * 100 + 61);
      session = f.latest(session);
      expect(session.state).toBe('running');
    }
    f.reach(session, 305, 360);
    await f.until(306, 400);
    expect(f.resumed).toHaveLength(3);
    expect(f.latest(session)).toMatchObject({ state: 'stopped', limitWait: { ask: 'rounds', resumeAt: null, resetsAt: minute(360) } });
    planLimitContinue(f.store, { projectId: f.project.id, sessionId: session.id }, f.state.now);
    await f.at(401);
    expect(f.resumed).toHaveLength(4);
    session = f.latest(session);
    f.reach(session, 405, 460);
    await f.at(406);
    expect(f.latest(session).limitWait).toMatchObject({ ask: null, resumeAt: minute(461) });
  });

  it('asks first at the weekly limit and continues at the reset after a yes, also with the setting off', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 3_000, 10_080);
    await f.at(6);
    expect(f.latest(session).limitWait).toMatchObject({ ask: 'weekly', resumeAt: null, resetsAt: minute(3_000) });
    setLimitContinue(f.store.db, false);
    planLimitContinue(f.store, { projectId: f.project.id, sessionId: session.id }, f.state.now);
    expect(f.latest(session).limitWait).toMatchObject({ ask: null, resumeAt: minute(3_001) });
    await f.at(3_000);
    expect(f.resumed).toEqual([]);
    await f.until(3_001, 3_004);
    expect(f.resumed).toHaveLength(1);
  });

  it('plans nothing without a stated time', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, null);
    await f.at(6);
    expect(f.latest(session).limitWait).toMatchObject({ ask: 'time', resumeAt: null, resetsAt: null });
    expect(() => planLimitContinue(f.store, { projectId: f.project.id, sessionId: session.id })).toThrow('keine Uhrzeit');
    await f.until(7, 400);
    expect(f.resumed).toEqual([]);
  });

  it('never continues after a cancel', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    endLimitWait(f.store, { projectId: f.project.id, sessionId: session.id });
    expect(f.latest(session)).toMatchObject({ state: 'stopped' });
    expect(f.latest(session).limitWait).toBeUndefined();
    await f.until(7, 90);
    expect(f.resumed).toEqual([]);
    expect(() => endLimitWait(f.store, { projectId: f.project.id, sessionId: session.id })).toThrow('wartet nicht mehr');
    expect(() => planLimitContinue(f.store, { projectId: f.project.id, sessionId: session.id })).toThrow('wartet nicht mehr');
  });

  it('keeps the plan over a restart and leaves time to cancel when the moment has already passed', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    f.restart();
    await f.at(20);
    expect(f.latest(session).limitWait).toMatchObject({ resumeAt: minute(61) });
    f.restart();
    await f.at(500);
    expect(f.latest(session).limitWait).toMatchObject({ resumeAt: minute(502) });
    await f.at(501);
    expect(f.resumed).toEqual([]);
    await f.at(502);
    expect(f.resumed).toHaveLength(1);
  });

  it('leaves the same time after the computer slept', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    await f.at(300);
    expect(f.resumed).toEqual([]);
    expect(f.latest(session).limitWait).toMatchObject({ resumeAt: minute(302) });
    await f.until(301, 302);
    expect(f.resumed).toHaveLength(1);
  });

  it('does nothing while it is switched off and holds a planned continuation that was switched off meanwhile', async () => {
    const f = fixture();
    setLimitContinue(f.store.db, false);
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.until(6, 8);
    expect(f.store.session(session.id).state).toBe('running');
    setLimitContinue(f.store.db, true);
    await f.at(9);
    expect(f.latest(session).limitWait).toMatchObject({ ask: null, resumeAt: minute(61) });
    setLimitContinue(f.store.db, false);
    expect(f.latest(session).limitWait).toMatchObject({ ask: 'off', resumeAt: null });
    await f.until(10, 70);
    expect(f.resumed).toEqual([]);
    setLimitContinue(f.store.db, true, f.state.now);
    expect(f.latest(session).limitWait).toMatchObject({ ask: null, resumeAt: minute(72) });
  });

  it('looks once per silence and never ends a run that is not at its limit', async () => {
    const f = fixture();
    const session = f.run('Work');
    await f.until(1, 5);
    expect(f.state.looks).toBe(1);
    expect(f.store.session(session.id).state).toBe('running');
    // An older limit of the same conversation is not the end of this run.
    f.store.db.prepare('UPDATE sessions SET last_output_at = ? WHERE id = ?').run(minute(6), session.id);
    f.state.limits.set(session.id, { reachedAt: minute(-30), reachedType: null, windows: [{ usedPercent: 100, minutes: 300, resetsAt: minute(200) }] });
    await f.until(7, 9);
    expect(f.state.looks).toBe(2);
    expect(f.store.session(session.id).state).toBe('running');
  });

  it('waits while the terminal holds text that was not sent', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.state.drafts.add(session.id);
    f.reach(session, 5, 60);
    await f.until(6, 8);
    expect(f.store.session(session.id).state).toBe('running');
    f.state.drafts.clear();
    await f.at(9);
    expect(f.store.session(session.id).state).toBe('stopped');
  });

  it('leaves other agents and one-shot runs alone', async () => {
    const f = fixture();
    const claude = f.store.agents().find(agent => agent.kind === 'claude')!;
    setDeviceRunLimit(f.store.db, null);
    const sessions = [f.run('Claude', { agentId: claude.id })];
    for (const session of sessions) f.reach(session, 5, 60);
    await f.at(6);
    expect(f.state.looks).toBe(0);
    expect(sessions.map(session => f.store.session(session.id).state)).toEqual(['running']);
    f.runner.stop(sessions[0]!.id);
    const single = f.run('Single', { mode: 'one-shot' });
    f.reach(single, 6, 60);
    await f.at(7);
    expect(f.state.looks).toBe(0);
    expect(f.store.session(single.id).state).toBe('running');
  });

  it('waits for a free slot instead of failing', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    setDeviceRunLimit(f.store.db, 1);
    const other = f.run('Other', { elsewhere: true });
    await f.until(7, 63);
    expect(f.resumed).toEqual([]);
    expect(f.latest(session).limitWait).toMatchObject({ ask: null, resumeAt: minute(61), waitsForSlot: true });
    f.runner.stop(other.id);
    await f.at(64);
    expect(f.resumed).toHaveLength(1);
  });

  it('tries once and then shows why it did not continue', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    f.state.before = async () => { throw new Error('Der frühere Agent läuft noch.'); };
    await f.until(7, 61);
    expect(f.latest(session).limitWait).toMatchObject({ ask: 'blocked', resumeAt: null, detail: 'Der frühere Agent läuft noch.' });
    expect(f.state.changes.at(-1)).toBe(session.id);
    f.state.before = null;
    await f.until(62, 70);
    expect(f.resumed).toEqual([]);
    f.state.resumeFails = 'Synthetischer Startfehler';
    planLimitContinue(f.store, { projectId: f.project.id, sessionId: session.id }, f.state.now);
    await f.at(71);
    expect(f.latest(session).limitWait).toMatchObject({ ask: 'blocked', detail: 'Synthetischer Startfehler' });
  });

  it('asks when the card moved or its task changed meanwhile, and when the project was paused', async () => {
    const f = fixture();
    const columns = f.store.snapshot(f.project.id).columns;
    const moved = f.run('Moved');
    f.reach(moved, 5, 60);
    await f.at(6);
    f.store.moveCard({ id: moved.cardId, columnId: columns[1]!.id, position: 0 });
    const changed = f.run('Changed');
    f.reach(changed, 7, 60);
    await f.at(8);
    f.store.updateCard({ id: changed.cardId, title: 'Changed', description: 'Something else' });
    await f.until(9, 62);
    expect(f.resumed).toEqual([]);
    expect(f.latest(moved).limitWait).toMatchObject({ ask: 'changed', resumeAt: null });
    expect(f.latest(changed).limitWait).toMatchObject({ ask: 'changed', resumeAt: null });
    // The person has seen the change and decides.
    planLimitContinue(f.store, { projectId: f.project.id, sessionId: moved.id }, f.state.now);
    await f.at(63);
    expect(f.resumed).toEqual([{ sessionId: moved.id, continueTurn: true }]);
  });

  it('is over once the card got another run or was archived', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    f.store.setCardArchived({ id: session.cardId, archived: true });
    expect(f.latest(session).limitWait).toBeUndefined();
    await f.until(7, 8);
    // Restoring the card later starts nothing by itself.
    f.store.setCardArchived({ id: session.cardId, archived: false });
    expect(f.latest(session).limitWait).toBeUndefined();
    await f.until(9, 62);
    expect(f.resumed).toEqual([]);
    const second = f.run('Second');
    f.reach(second, 63, 90);
    await f.at(64);
    f.runner.stop(f.run('', { cardId: second.cardId }).id);
    await f.until(65, 95);
    expect(f.resumed).toEqual([]);
    expect(deviceRunOverview(f.store).paused.filter(item => item.sourceId === second.id)).toEqual([]);
  });

  it('continues at once when the person asks for it, and the picker sends nothing', async () => {
    const f = fixture();
    const session = f.run('Work');
    const question = recordAgentQuestion(f.store, { sessionId: session.id, requestId: randomUUID(), question: 'Which colour?' });
    f.reach(session, 5, 60);
    await f.at(6);
    const next = continueCodexSession(f.store, f.runner, { sessionId: session.id });
    expect(f.resumed).toEqual([{ sessionId: session.id, continueTurn: true }]);
    expect(f.store.db.prepare("SELECT session_id FROM agent_questions WHERE question = 'Which colour?' AND delivery = 'open'").pluck().all()).toEqual([next.id]);
    expect(f.store.db.prepare('SELECT delivery FROM agent_questions WHERE id = ?').pluck().get(question.id)).toBe('stale');
    f.reach(next, 7, 60);
    await f.at(8);
    expect(f.latest(next).limitWait).toMatchObject({ ask: null });
    continueCodexSession(f.store, f.runner, { sessionId: next.id, picker: true });
    expect(f.resumed.at(-1)).toEqual({ sessionId: next.id, picker: true });
    await f.until(9, 70);
    expect(f.resumed).toHaveLength(2);
  });

  it('leaves the run as it is when stopping fails', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    f.state.stopFails = true;
    await f.at(6);
    expect(f.store.session(session.id).state).toBe('running');
    expect(f.latest(session).limitWait).toBeUndefined();
    expect(endedAtUsageLimit(f.store.db, session.id)).toBe(false);
  });

  it('lists a needed decision in the bell and among the events, but not a planned continuation', async () => {
    const f = fixture();
    const inbox = () => globalInboxItems(f.store).items.filter(item => item.id.startsWith('card:'));
    const events = () => noticeSources(f.store, 'waiting', minute(0), new Date(f.state.now), new Set(), []);
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    expect([inbox(), events()]).toEqual([[], []]);
    f.state.resumeFails = 'Synthetischer Startfehler';
    await f.until(7, 61);
    expect(inbox()).toMatchObject([{ kind: 'card', category: 'approval', sourceId: session.cardId, title: 'Work', recordedAt: minute(5),
      detail: 'Nutzungslimit erreicht. Entscheide auf der Karte, ob und wann es weitergeht.' }]);
    expect(events()).toMatchObject([{ key: `waiting:limit:${session.id}`, title: 'Work', cards: [session.cardId], open: { kind: 'card', sourceId: session.cardId } }]);
    endLimitWait(f.store, { projectId: f.project.id, sessionId: session.id });
    expect([inbox(), events()]).toEqual([[], []]);
  });

  it('refuses a run of another project', async () => {
    const f = fixture();
    const session = f.run('Work');
    f.reach(session, 5, 60);
    await f.at(6);
    expect(() => endLimitWait(f.store, { projectId: randomUUID(), sessionId: session.id })).toThrow();
    expect(f.latest(session).limitWait).toMatchObject({ resumeAt: minute(61) });
  });
});
