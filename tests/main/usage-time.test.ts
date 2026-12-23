import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';

describe('time a run worked and time it had a question open', () => {
  let root: string;
  let file: string;
  let store: StudioStore;
  let projectId: string;
  let cardId: string;
  const start = Date.now() - 3 * 3_600_000;
  const at = (minutes: number) => new Date(start + minutes * 60_000).toISOString();
  const minutes = (count: number) => count * 60_000;
  /** A stored run of the given length. Without a length it is still running. */
  const run = (mode: 'one-shot' | 'interactive' | 'resume' | null, length?: number) => {
    cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Task' }).id;
    const { id } = store.createSession({ cardId, agentId: store.agents()[0]!.id });
    if (mode) store.db.prepare(`INSERT INTO session_run_evidence (session_id, agent_name, agent_kind, mode, profile_argument_count, sources_json,
      prompt_delivery, git_scope, git_checked_at, version_check, recorded_at) VALUES (?, 'Synthetic', 'codex', ?, 0, '[]', 'none', 'none', 'now', 'unchecked', 'now')`).run(id, mode);
    if (length !== undefined) store.finishSession(id, 'exited', 0);
    store.db.prepare('UPDATE sessions SET started_at = ?, ended_at = ? WHERE id = ?').run(at(0), length === undefined ? null : at(length), id);
    return id;
  };
  const question = (sessionId: string, asked: number, answered?: number) => {
    const answer = answered === undefined ? null : randomUUID();
    if (answer) store.db.prepare('INSERT INTO agent_question_answers (id, project_id, answer, created_at) VALUES (?, ?, ?, ?)').run(answer, projectId, 'PRIVATE ANSWER', at(answered!));
    store.db.prepare(`INSERT INTO agent_questions (id, project_id, card_id, session_id, request_id, card_revision, question, asked_at, answer_id)
      VALUES (?, ?, ?, ?, ?, 1, 'PRIVATE QUESTION', ?, ?)`).run(randomUUID(), projectId, cardId, sessionId, randomUUID(), at(asked), answer);
  };
  const page = () => store.usageSessions({ projectId, since: new Date(Date.now() - 86_400_000).toISOString() });
  const read = (id: string) => page().sessions.find(session => session.id === id)!;
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'branchloom-usage-time-'));
    file = join(root, 'studio.sqlite');
    store = new StudioStore(file);
    projectId = store.createProject({ name: 'Time', path: root }).id;
  });
  afterEach(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

  it('counts overlapping questions once and ends an unanswered one with the run', () => {
    const id = run('one-shot', 60);
    question(id, 10, 20); question(id, 15, 25); // open from 10 to 25
    question(id, 50);                           // open until the run ends
    question(id, 58, 90);                       // answered after the end, inside the last one
    expect(read(id).time).toEqual({ activeMs: minutes(60 - 15 - 10), waitingMs: minutes(25), questions: 4 });
    expect(JSON.stringify(page())).not.toContain('PRIVATE');
  });

  it('proves working time only for single runs, and only once they have ended', () => {
    expect(read(run('one-shot', 12)).time).toEqual({ activeMs: minutes(12), waitingMs: 0, questions: 0 });
    for (const mode of ['interactive', 'resume', null] as const) expect(read(run(mode, 12)).time).toBeUndefined();
    const terminal = run('interactive', 30);
    question(terminal, 5, 9);
    expect(read(terminal).time).toEqual({ activeMs: null, waitingMs: minutes(4), questions: 1 });
    const open = run('one-shot');
    question(open, 1);
    expect(read(open).time).toBeUndefined();
  });

  it('does not take the next start of Branchloom for the end of a run after a crash', () => {
    const crashed = run('one-shot');
    question(crashed, 1);
    const closed = run('one-shot');
    store.interruptSessionOnShutdown(closed);
    store.close();
    store = new StudioStore(file);
    expect(read(crashed)).toMatchObject({ state: 'failed', endedAt: null });
    expect(read(crashed).time).toBeUndefined();
    expect(read(closed).endedAt).not.toBeNull();
    expect(read(closed).time!.activeMs).toBeGreaterThan(minutes(170));
  });
});
