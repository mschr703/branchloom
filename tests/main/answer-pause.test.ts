import { afterEach, describe, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { Session } from '../../src/shared/types';
import { agentQuestionDecisionCount, agentQuestions, answerAgentQuestions, recordAgentQuestion } from '../../src/main/agent-questions';
import { AnswerPauseMonitor, answerPauseMinutes, continueCodexSession, endAnswerPause, markPausedSessions, setAnswerPauseMinutes } from '../../src/main/answer-pause';
import { deviceRunOverview } from '../../src/main/device-run-overview';
import { deviceRunCount } from '../../src/main/device-runs';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { recordProcessExited, recordStopRequested } from '../../src/main/session-finalization';
import { recordSessionProcess } from '../../src/main/session-processes';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
const stores: StudioStore[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 });
});

const START = Date.parse('2026-12-01T10:00:00.000Z');
const minute = (count: number) => new Date(START + count * 60_000).toISOString();

/** Synthetic runs. Only the process and the clock are replaced; reservation, questions and receipts are the real ones. */
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-answer-pause-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  stores.push(store);
  const path = join(root, 'project');
  mkdirSync(path);
  const project = store.createProject({ name: 'Pause', path });
  const codex = store.agents().find(agent => agent.kind === 'codex')!;
  const lookups: Array<{ cwd: string; startedAt: string; until: string; known?: string | null }> = [];
  const state = { now: START, conversation: randomUUID() as string | null, stopFails: false, drafts: new Set<string>(),
    lookup: null as null | (() => void) };
  const live = new Set<string>();
  const run = (title: string, options: { agentId?: string; mode?: 'interactive' | 'one-shot' | 'resume'; cardId?: string; thread?: string | null; elsewhere?: boolean } = {}): Session => {
    const folder = join(root, title);
    if (options.elsewhere) mkdirSync(folder);
    const home = options.elsewhere ? store.createProject({ name: title, path: folder }) : project;
    const agent = store.agent(options.agentId ?? codex.id);
    const session = reserveCardSession(store, { agentId: agent.id, codexThreadId: options.thread ?? null,
      cardId: options.cardId ?? store.createCard({ projectId: home.id, columnId: store.snapshot(home.id).columns[0]!.id, title }).id });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode: options.mode ?? 'interactive',
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argument',
      git: { scope: 'project', head: null, dirty: null, checkedAt: minute(0) } });
    recordSessionProcess(store.db, { sessionId: session.id, pid: 4711, executable: '/synthetic/codex', cwd: path, spawnedAt: minute(0) });
    store.db.prepare('UPDATE sessions SET started_at = ?, last_output_at = NULL WHERE id = ?').run(new Date(state.now).toISOString(), session.id);
    live.add(session.id);
    return store.session(session.id);
  };
  const ask = (session: Session, at: number, text = 'Which colour?') => {
    const question = recordAgentQuestion(store, { sessionId: session.id, requestId: randomUUID(), question: text });
    store.db.prepare('UPDATE agent_questions SET asked_at = ? WHERE id = ?').run(minute(at), question.id);
    return question.id;
  };
  const output = (session: Session, at: number) => store.db.prepare('UPDATE sessions SET last_output_at = ? WHERE id = ?').run(minute(at), session.id);
  const runner = {
    hasLiveProcess: (id: string) => live.has(id),
    hasUnsentInput: (id: string) => state.drafts.has(id),
    stop: (id: string) => {
      if (state.stopFails) throw new Error('Session is not running');
      recordStopRequested(store, id);
      store.finishSession(id, 'stopped', null);
    },
    resumeCodex: ({ sessionId }: { sessionId: string; picker?: boolean }) => {
      const previous = store.session(sessionId);
      return run('', { cardId: previous.cardId, mode: 'resume', thread: previous.codexThreadId });
    },
  };
  const monitor = new AnswerPauseMonitor(store, runner, { now: () => state.now,
    conversation: async input => { lookups.push(input); state.lookup?.(); return state.conversation; } });
  const at = async (count: number) => { state.now = START + count * 60_000; await monitor.poll(); };
  const exited = (session: Session) => { live.delete(session.id); recordProcessExited(store, session.id, null); };
  const overview = () => deviceRunOverview(store);
  return { file, store, project, codex, path, state, lookups, runner, monitor, run, ask, output, at, exited, overview };
}

describe('pause while an agent waits for an answer', () => {
  it('is off at first, accepts whole minutes only and survives a restart', () => {
    const { store, file } = fixture();
    expect(answerPauseMinutes(store.db)).toBeNull();
    for (const value of [0, 241, 1.5, -1, Number.NaN, '5']) expect(() => setAnswerPauseMinutes(store.db, value as number)).toThrow('zwischen 1 und 240');
    expect(setAnswerPauseMinutes(store.db, 15)).toBe(15);
    store.close();
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(answerPauseMinutes(reopened.db)).toBe(15);
    expect(setAnswerPauseMinutes(reopened.db, null)).toBeNull();
  });

  it('pauses nothing without the setting', async () => {
    const { store, run, ask, at } = fixture();
    const session = run('Free');
    ask(session, 1);
    await at(200);
    expect(store.session(session.id).state).toBe('running');
  });

  it('pauses after the chosen silence, keeps the conversation and frees the slot only after the process has ended', async () => {
    const { store, run, ask, output, at, exited, overview, state, lookups, path } = fixture();
    setAnswerPauseMinutes(store.db, 10);
    const session = run('Ask');
    const question = ask(session, 2);
    output(session, 3);
    await at(12);
    expect(store.session(session.id).state).toBe('running');
    expect(overview().running[0]).toMatchObject({ lastOutputAt: minute(3), question: { id: question, askedAt: minute(2) },
      wait: { silentSince: minute(3), pauseAt: minute(13), kept: null } });
    await at(13);
    expect(lookups).toEqual([{ cwd: path, startedAt: minute(0), until: minute(13), known: null }]);
    expect(store.session(session.id)).toMatchObject({ state: 'stopped', exitCode: null, codexThreadId: state.conversation });
    expect(store.session(session.id).output).toContain('Branchloom: pausiert');
    expect(deviceRunCount(store.db)).toBe(1);
    expect(overview().running[0]).toMatchObject({ id: session.id, stopping: true });
    exited(session);
    expect(deviceRunCount(store.db)).toBe(0);
    expect(overview()).toMatchObject({ running: [], paused: [{ kind: 'session', sourceId: session.id, title: 'Ask', reason: 'answer', since: minute(13),
      detail: 'Which colour?', wait: { questionId: question, askedAt: minute(2), silentSince: minute(3), minutes: 10 } }] });
    expect(markPausedSessions(store.db, [store.session(session.id)])[0]).toMatchObject({ state: 'stopped', answerPausedAt: minute(13) });
  });

  it('starts counting again after every output and never judges silence without a question', async () => {
    const { store, run, ask, output, at } = fixture();
    setAnswerPauseMinutes(store.db, 5);
    const working = run('Still working'), silent = run('Long quiet test', { elsewhere: true });
    ask(working, 1);
    output(silent, 1);
    for (const at_ of [6, 11, 16]) { output(working, at_ - 1); await at(at_); }
    expect(store.session(working.id).state).toBe('running');
    await at(200);
    expect(store.session(working.id).state).toBe('stopped');
    expect(store.session(silent.id).state).toBe('running');
  });

  it('only warns when the conversation cannot be continued safely', async () => {
    const { store, codex, run, ask, at, overview, state, lookups } = fixture();
    setAnswerPauseMinutes(store.db, 5);
    const other = store.agents().find(agent => agent.kind !== 'codex')!;
    const foreign = run('Other CLI', { agentId: other.id }), single = run('One shot', { mode: 'one-shot', elsewhere: true }), draft = run('Draft', { elsewhere: true });
    for (const session of [foreign, single, draft]) ask(session, 1);
    state.drafts.add(draft.id);
    await at(30);
    const kept = () => Object.fromEntries(overview().running.map(item => [item.title, item.wait]));
    expect(kept()).toEqual({
      'Other CLI': { silentSince: minute(1), pauseAt: null, kept: 'agent' },
      'One shot': { silentSince: minute(1), pauseAt: null, kept: 'one-shot' },
      Draft: { silentSince: minute(1), pauseAt: null, kept: 'draft' },
    });
    expect(lookups).toEqual([]);
    state.drafts.clear();
    state.conversation = null;
    await at(31); await at(32); await at(33);
    expect(lookups).toHaveLength(1);
    expect(kept().Draft).toEqual({ silentSince: minute(1), pauseAt: null, kept: 'conversation' });
    expect(store.session(draft.id).state).toBe('running');
    store.db.prepare('UPDATE agents SET enabled = 0 WHERE id = ?').run(codex.id);
    expect(kept().Draft?.kept).toBe('agent');
  });

  it('leaves a run alone while its project works through a queue', async () => {
    const { store, project, run, ask, at, overview } = fixture();
    setAnswerPauseMinutes(store.db, 5);
    const session = run('Beside the queue');
    ask(session, 1);
    store.db.prepare(`INSERT INTO project_queues (project_id, state, updated_at) VALUES (?, 'running', ?)
      ON CONFLICT(project_id) DO UPDATE SET state = 'running'`).run(project.id, minute(0));
    await at(30);
    expect(store.session(session.id).state).toBe('running');
    expect(overview().running[0]!.wait?.kept).toBe('route');
  });

  it.each(['answer', 'output', 'setting', 'draft', 'exit'] as const)('checks again after the lookup and respects a change by then: %s', async change => {
    const { store, runner, project, run, ask, output, at, state } = fixture();
    setAnswerPauseMinutes(store.db, 5);
    const session = run('Race');
    const question = ask(session, 1);
    state.lookup = () => {
      if (change === 'answer') answerAgentQuestions(store, { projectId: project.id, questionIds: [question], expectedRevisions: { [question]: agentQuestions(store, project.id)[0]!.cardRevision }, answer: 'Blue' }, () => {});
      if (change === 'output') output(session, 9);
      if (change === 'setting') setAnswerPauseMinutes(store.db, null);
      if (change === 'draft') state.drafts.add(session.id);
      if (change === 'exit') runner.hasLiveProcess = () => false;
    };
    await at(10);
    expect(store.session(session.id).state).toBe('running');
    expect(markPausedSessions(store.db, [store.session(session.id)])[0]).not.toHaveProperty('answerPausedAt');
  });

  it('records no pause when the stop fails', async () => {
    const { store, run, ask, at, overview, state } = fixture();
    setAnswerPauseMinutes(store.db, 5);
    const session = run('Stuck');
    ask(session, 1);
    state.stopFails = true;
    await at(10);
    expect(store.session(session.id).state).toBe('running');
    expect(overview()).toMatchObject({ paused: [], running: [{ wait: { pauseAt: null, kept: 'stop' } }] });
    state.stopFails = false;
    await at(11);
    expect(store.session(session.id).state).toBe('stopped');
  });
});

describe('continuing after the pause', () => {
  async function paused() {
    const context = fixture();
    setAnswerPauseMinutes(context.store.db, 10);
    const session = context.run('Ask');
    const question = context.ask(session, 1);
    await context.at(20);
    context.exited(session);
    return { ...context, session, question };
  }

  it('starts nothing by itself, also after a restart, and keeps asking for the answer', async () => {
    const { file, store, project, session, question, monitor } = await paused();
    await monitor.poll();
    expect(store.db.prepare('SELECT count(*) FROM sessions').pluck().get()).toBe(1);
    store.close();
    const reopened = new StudioStore(file);
    stores.push(reopened);
    expect(deviceRunOverview(reopened)).toMatchObject({ running: [], paused: [{ reason: 'answer', sourceId: session.id }] });
    expect(agentQuestions(reopened, project.id)).toMatchObject([{ id: question, receivable: false, paused: true }]);
    expect(agentQuestionDecisionCount(reopened, project.id)).toBe(1);
  });

  it('carries the open question into the same conversation, where the answer arrives once', async () => {
    const { store, runner, project, session, question, state, overview } = await paused();
    const next = continueCodexSession(store, runner, { sessionId: session.id });
    expect(next.codexThreadId).toBe(state.conversation);
    const [open, old] = agentQuestions(store, project.id);
    expect(open).toMatchObject({ sessionId: next.id, question: 'Which colour?', askedAt: next.startedAt, receivable: true, paused: false });
    expect(old).toMatchObject({ id: question, sessionId: session.id, delivery: 'stale', receivable: false, paused: false, continued: true });
    expect(overview()).toMatchObject({ paused: [], running: [{ id: next.id, question: { id: open!.id } }] });
    const sent: string[] = [];
    answerAgentQuestions(store, { projectId: project.id, questionIds: [open!.id], expectedRevisions: { [open!.id]: open!.cardRevision }, answer: 'Blue' },
      (id, text) => sent.push(`${id} ${text}`));
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain(next.id);
    expect(sent[0]).toContain('Blue');
    expect(agentQuestionDecisionCount(store, project.id)).toBe(0);
  });

  it('carries the question over although somebody sorted the card during the pause', async () => {
    const { store, runner, project, session } = await paused(), sent: string[] = [];
    store.updateCard({ id: session.cardId, labels: ['later'] });
    expect(agentQuestions(store, project.id)).toMatchObject([{ paused: true }]);
    expect(agentQuestionDecisionCount(store, project.id)).toBe(1);
    const next = continueCodexSession(store, runner, { sessionId: session.id });
    const [open] = agentQuestions(store, project.id);
    expect(open).toMatchObject({ sessionId: next.id, question: 'Which colour?', receivable: true });
    // The continued run has read the card as it is now.
    expect(open!.cardRevision).toBe(open!.currentRevision);
    answerAgentQuestions(store, { projectId: project.id, questionIds: [open!.id], expectedRevisions: { [open!.id]: open!.cardRevision }, answer: 'Blue' }, id => sent.push(id));
    expect(sent).toEqual([next.id]);
  });

  it('counts the silence of the continued run from its own start', async () => {
    const { store, runner, session, state, at, lookups } = await paused();
    state.now = Date.parse(minute(60));
    const next = continueCodexSession(store, runner, { sessionId: session.id });
    await at(61);
    expect(store.session(next.id).state).toBe('running');
    await at(70);
    expect(lookups.at(-1)).toMatchObject({ known: next.codexThreadId });
    expect(store.session(next.id).state).toBe('stopped');
  });

  it('keeps the pause when the start is refused', async () => {
    const { store, runner, session, overview } = await paused();
    runner.resumeCodex = () => { throw new Error('Obergrenze dieses Geräts erreicht'); };
    expect(() => continueCodexSession(store, runner, { sessionId: session.id })).toThrow('Obergrenze');
    expect(overview().paused).toMatchObject([{ reason: 'answer', sourceId: session.id }]);
  });

  it('does not carry a question over when the card changed or another conversation is picked', async () => {
    const changed = await paused();
    changed.store.updateCard({ id: changed.session.cardId, title: 'New title' });
    const next = continueCodexSession(changed.store, changed.runner, { sessionId: changed.session.id });
    expect(agentQuestions(changed.store, changed.project.id).filter(item => item.sessionId === next.id)).toEqual([]);
    expect(changed.overview().paused).toEqual([]);
    const picked = await paused();
    continueCodexSession(picked.store, picked.runner, { sessionId: picked.session.id, picker: true });
    expect(agentQuestions(picked.store, picked.project.id)).toHaveLength(1);
    expect(picked.overview().paused).toEqual([]);
  });

  it('ends the pause only on request, or when the card already has a newer run', async () => {
    const { store, project, session, overview } = await paused();
    expect(() => endAnswerPause(store, { projectId: randomUUID(), sessionId: session.id })).toThrow();
    endAnswerPause(store, { projectId: project.id, sessionId: session.id });
    expect(overview().paused).toEqual([]);
    expect(store.session(session.id).state).toBe('stopped');
    expect(agentQuestionDecisionCount(store, project.id)).toBe(0);
    expect(() => endAnswerPause(store, { projectId: project.id, sessionId: session.id })).toThrow('nicht mehr pausiert');
    const other = await paused();
    other.run('', { cardId: other.session.cardId });
    expect(other.overview().paused).toEqual([]);
    expect(agentQuestionDecisionCount(other.store, other.project.id)).toBe(0);
  });
});
