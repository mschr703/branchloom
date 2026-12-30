import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { recordCodexObservedEvents } from '../../src/main/codex-observed-events';
import { localRunEvidence, recordFinalReport } from '../../src/main/local-session-report';
import { recordSessionLaunch, sessionRunEvidence } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import type { RunGitPoint } from '../../src/shared/session-evidence';
import { StudioStore } from '../../src/main/store';

const stores: StudioStore[] = [];
const roots: string[] = [];
afterEach(() => {
  for (const store of stores.splice(0)) if (store.db.open) store.close();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-local-report-'));
  roots.push(root);
  const open = () => {
    const store = new StudioStore(join(root, 'studio.sqlite'));
    stores.push(store);
    return store;
  };
  const store = open();
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Search' });
  const agent = store.saveAgent({ name: 'Synthetic Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true });
  function start(mode: 'interactive' | 'one-shot' = 'one-shot', copy?: Pick<RunGitPoint, 'head' | 'dirty'>) {
    const session = store.createSession({ cardId: card.id, agentId: agent.id, codexEphemeral: mode === 'one-shot',
      worktreePath: copy ? join(root, 'copy') : null });
    recordSessionLaunch(store, { sessionId: session.id, agentName: agent.name, agentKind: agent.kind, mode,
      configuredModel: null, configuredEffort: null, profileArgumentCount: 0, promptDelivery: 'argv', sources: ['card-text'],
      git: copy ? { ...copy, scope: 'card-worktree', checkedAt: session.startedAt }
        : { scope: 'project', head: null, dirty: null, checkedAt: session.startedAt } });
    return session;
  }
  const input = (sessionId: string) => ({ projectId, sessionId });
  return { root, store, projectId, start, input, open };
}

it('keeps the first successful one-shot answer across restart, separate from later runs and generic evidence', () => {
  const { root, store, projectId, start, input, open } = fixture();
  const path = join(root, 'other');
  mkdirSync(path);
  const other = store.createProject({ name: 'Other', path });
  const session = start();
  store.appendOutput(session.id, 'Synthetic terminal output');
  const finished = store.finishSession(session.id, 'exited', 0);
  recordFinalReport(store, finished, '  Search updated.\r\nTests pending.\r\n[JARVIS_STEP_DONE]  ');
  recordFinalReport(store, finished, 'Replayed response');
  const retry = store.finishSession(start().id, 'exited', 0);
  store.close();
  const reopened = open();
  const key = input(session.id);
  expect(localRunEvidence(reopened, key).finalMessage).toBe('Search updated.\nTests pending.');
  expect(localRunEvidence(reopened, input(retry.id))).not.toHaveProperty('finalMessage');
  expect(() => localRunEvidence(reopened, { ...key, projectId: other.id })).toThrow();
  expect(sessionRunEvidence(reopened, key)).not.toHaveProperty('finalMessage');
  expect(JSON.stringify(reopened.snapshot(projectId))).not.toContain('Search updated.');
  const usage = reopened.usageSessions({ projectId, since: session.startedAt });
  expect(usage.sessions.map(row => row.id)).toContain(session.id);
  expect(JSON.stringify(usage)).not.toContain('Search updated.');
  reopened.db.prepare('DELETE FROM sessions WHERE id = ?').run(session.id);
  expect(reopened.db.prepare('SELECT * FROM session_local_reports').all()).toEqual([]);
});

it('persists only visible JSON text fields, after decoding strings and removing unsafe values', () => {
  const { store, start, input } = fixture();
  const finished = store.finishSession(start().id, 'exited', 0);
  const response = { result: 'Search updated.', message: 'Hidden alternative', reasoning: 'Private notes',
    changes: ['Index added', { text: 'Nested event' }], tests: ['Passed', 'token=synthetic-value'],
    blocker: 'Review pending', logs: ['Internal output'], context: 'Hidden context'.repeat(1_000) };
  recordFinalReport(store, finished, ['```json', JSON.stringify(response).replace('token=', 'to\\u006ben='), '```'].join('\n'));
  const expected = JSON.stringify({ summary: 'Search updated.', changes: ['Index added'], tests: ['Passed'], blockers: 'Review pending' });
  expect(store.db.prepare('SELECT message FROM session_local_reports').all()).toEqual([{ message: expected }]);
  expect(localRunEvidence(store, input(finished.id)).finalMessage).toBe(expected);
});

it('discards event streams, internal reasoning, malformed payloads and credential assignments before writing', () => {
  const { store, start } = fixture();
  const finished = store.finishSession(start().id, 'exited', 0);
  const event = '{"type":"item.completed","message":"Internal event"}';
  for (const value of [null, '', '[JARVIS_STEP_DONE]', event, event + '\n' + event, '[' + event + ']',
    '{"role":"assistant","message":"Partial output"}', '{"summary":"Unfinished', '{"reasoning":"Internal text"}',
    JSON.stringify({ summary: event, message: 'Hidden alternative' }), '<think>Internal</think>', 'Details\n<analysis>Internal</analysis>',
    'Authorization: Bearer synthetic', 'TOKEN=synthetic', '{"summary":"password: synthetic"}',
    'x'.repeat(64_001)]) recordFinalReport(store, finished, value);
  expect(store.db.prepare('SELECT * FROM session_local_reports').all()).toEqual([]);
});

it('checks the saved launch and exact session even if a stale caller supplies a successful state', () => {
  const { store, start, input } = fixture();
  const running = start();
  const forged = { ...running, state: 'exited' as const, exitCode: 0, endedAt: running.startedAt };
  recordFinalReport(store, forged, 'Still running');
  const failed = store.finishSession(running.id, 'failed', 0);
  recordFinalReport(store, failed, 'Incomplete change');
  recordFinalReport(store, { ...failed, state: 'exited' }, 'Contradicts stored failure');
  const interactive = store.finishSession(start('interactive').id, 'exited', 0);
  recordFinalReport(store, { ...interactive, codexEphemeral: true }, 'Interactive transcript');
  const exit = store.finishSession(start().id, 'exited', 0);
  recordFinalReport(store, { ...exit, projectId: 'other' }, 'Wrong project');
  recordFinalReport(store, { ...exit, cardId: 'other' }, 'Wrong card');
  expect(store.db.prepare('SELECT * FROM session_local_reports').all()).toEqual([]);
  store.db.prepare('INSERT INTO session_local_reports VALUES (?, ?)').run(failed.id, 'Invalid old failure report');
  store.db.prepare('INSERT INTO session_local_reports VALUES (?, ?)').run(exit.id, '{"type":"error","message":"Internal"}');
  expect(localRunEvidence(store, input(failed.id))).not.toHaveProperty('finalMessage');
  expect(localRunEvidence(store, input(exit.id))).not.toHaveProperty('finalMessage');
});

it('bounds long text without breaking Unicode or persisting an incomplete JSON document', () => {
  const { store, start, input } = fixture();
  const finished = store.finishSession(start().id, 'exited', 0);
  const prefix = 'x'.repeat(7_998);
  recordFinalReport(store, finished, JSON.stringify({ summary: prefix + '🪵 tail', tests: 'More' }));
  expect(localRunEvidence(store, input(finished.id)).finalMessage).toBe(prefix + '…');
});

it('shows only a requested live update for the matching local card without saving it as an answer', () => {
  const { store, input, start, projectId } = fixture();
  const run = start();
  const scope = { ...input(run.id), overviewCardId: run.cardId };
  const draft = 'Checking the smaller layout.';
  const send = (id: string) => { expect(id).toBe(run.id); return draft; };
  const once = localRunEvidence(store, scope, send);
  expect(once.progressMessage).toBe(draft);
  expect(once).not.toHaveProperty('finalMessage');
  expect(localRunEvidence(store, scope)).not.toHaveProperty('progressMessage');
  expect(sessionRunEvidence(store, scope)).not.toHaveProperty('progressMessage');
  const deny = () => { throw new Error('must not inspect this stream'); };
  expect(localRunEvidence(store, input(run.id), deny)).not.toHaveProperty('progressMessage');
  expect(localRunEvidence(store, { ...scope, overviewCardId: 'other' }, deny)).not.toHaveProperty('progressMessage');
  expect(() => localRunEvidence(store, { ...scope, projectId: projectId + 'x' }, send)).toThrow();
  for (const hidden of ['{"type":"item.completed","text":"hidden"}', '<analysis>hidden</analysis>', 'x'.repeat(8001)]) {
    expect(localRunEvidence(store, scope, () => hidden)).not.toHaveProperty('progressMessage');
  }
  store.finishSession(run.id, 'exited', 0);
  expect(localRunEvidence(store, scope, deny)).not.toHaveProperty('progressMessage');
  expect(localRunEvidence(store, scope, deny)).not.toHaveProperty('finalMessage');
  const interactive = start('interactive');
  expect(localRunEvidence(store, { ...input(interactive.id), overviewCardId: interactive.cardId }, deny))
    .not.toHaveProperty('progressMessage');
});

it('keeps an open handoff item with the matching successful local overview only', () => {
  const { store, input, start, projectId } = fixture();
  const first = start();
  const scope = { ...input(first.id), overviewCardId: first.cardId };
  const at = first.startedAt;
  const put = store.db.prepare('INSERT OR REPLACE INTO run_handoffs(session_id, notes_json, received_at) VALUES (?, ?, ?)');
  const pending = 'The browser could not start.';
  const notes = JSON.stringify({ new: 'Unrelated note', checked: 'Other claim', open: pending });
  put.run(first.id, notes, at);
  expect(localRunEvidence(store, scope)).not.toHaveProperty('handoffOpen');
  recordFinalReport(store, store.finishSession(first.id, 'exited', 0), 'Changes ready.');
  expect(localRunEvidence(store, scope)).toMatchObject({ finalMessage: 'Changes ready.', handoffOpen: pending });
  expect(JSON.stringify(localRunEvidence(store, scope))).not.toMatch(/Unrelated note|Other claim/);
  expect(localRunEvidence(store, input(first.id))).not.toHaveProperty('handoffOpen');
  expect(localRunEvidence(store, { ...scope, overviewCardId: 'other' })).not.toHaveProperty('handoffOpen');
  expect(sessionRunEvidence(store, scope)).not.toHaveProperty('handoffOpen');
  const second = start();
  store.finishSession(second.id, 'exited', 0);
  expect(localRunEvidence(store, { ...scope, sessionId: second.id })).not.toHaveProperty('handoffOpen');
  expect(localRunEvidence(store, scope).handoffOpen).toBe(pending);
  const failed = start();
  put.run(failed.id, notes, at);
  store.finishSession(failed.id, 'failed', 1);
  expect(localRunEvidence(store, { ...scope, sessionId: failed.id })).not.toHaveProperty('handoffOpen');
  for (const raw of ['{', JSON.stringify({ open: '   ' }), JSON.stringify({ open: '{"type":"item.completed"}' })]) {
    put.run(first.id, raw, at);
    expect(localRunEvidence(store, scope)).not.toHaveProperty('handoffOpen');
  }
  put.run(first.id, notes, at);
  store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', ?)").run(at);
  store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', ?)").run(projectId, at);
  expect(localRunEvidence(store, scope)).not.toHaveProperty('handoffOpen');
});

it('distinguishes a missing file comparison from one that is still in progress', () => {
  const { store, start, input, open, projectId } = fixture();
  const copy = { head: 'a'.repeat(40), dirty: true };
  const first = start('one-shot', copy);
  const scope = { ...input(first.id), overviewCardId: first.cardId };
  recordProcessExited(store, first.id, 0);
  const finished = store.finishSession(first.id, 'exited', 0);
  recordFinalReport(store, finished, 'Ready for review.');
  expect(localRunEvidence(store, scope)).not.toHaveProperty('fileCheckIssue');
  recordGitCaptureSettled(store, first.id, false);
  expect(localRunEvidence(store, scope)).toMatchObject({ finalMessage: 'Ready for review.', fileCheckIssue: 'result' });
  expect(localRunEvidence(store, input(first.id))).not.toHaveProperty('fileCheckIssue');
  expect(localRunEvidence(store, { ...scope, overviewCardId: 'other' })).not.toHaveProperty('fileCheckIssue');
  expect(sessionRunEvidence(store, scope)).not.toHaveProperty('fileCheckIssue');
  const next = start('one-shot', copy);
  recordProcessExited(store, next.id, 0);
  store.finishSession(next.id, 'exited', 0);
  recordGitCaptureSettled(store, next.id, true);
  store.close();
  const reopened = open();
  expect(localRunEvidence(reopened, { ...scope, sessionId: next.id })).not.toHaveProperty('fileCheckIssue');
  expect(localRunEvidence(reopened, scope).fileCheckIssue).toBe('result');
  const at = new Date().toISOString();
  reopened.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', ?)").run(at);
  reopened.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', ?)").run(projectId, at);
  expect(localRunEvidence(reopened, scope)).not.toHaveProperty('fileCheckIssue');
});

it('flags an uncertain start only on a successful run in a separate working copy', () => {
  const { store, start, input } = fixture();
  for (const head of [null, 'b'.repeat(40)]) {
    const run = start('one-shot', { head, dirty: null });
    const scope = { ...input(run.id), overviewCardId: run.cardId };
    expect(localRunEvidence(store, scope)).not.toHaveProperty('fileCheckIssue');
    recordProcessExited(store, run.id, 0);
    store.finishSession(run.id, 'exited', 0);
    recordGitCaptureSettled(store, run.id, !!head);
    expect(localRunEvidence(store, scope).fileCheckIssue).toBe('start');
  }
  const ordinary = store.finishSession(start().id, 'exited', 0);
  const failed = store.finishSession(start('one-shot', { head: null, dirty: null }).id, 'failed', 1);
  for (const run of [ordinary, failed]) {
    expect(localRunEvidence(store, { ...input(run.id), overviewCardId: run.cardId })).not.toHaveProperty('fileCheckIssue');
  }
});

it('does not request a private progress message for a project shared with a team', () => {
  const { store, input, start, projectId } = fixture();
  const run = start();
  const at = new Date().toISOString();
  store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', ?)").run(at);
  store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', ?)").run(projectId, at);
  expect(localRunEvidence(store, { ...input(run.id), overviewCardId: run.cardId }, () => {
    throw new Error('shared project');
  })).not.toHaveProperty('progressMessage');
});

it('exposes only the four latest observed event metadata rows for the selected session', () => {
  const { store, start, input } = fixture();
  const session = start();
  store.startCodexRawLog(session.id);
  store.appendCodexRawLog(session.id, '{"type":"item.completed","text":"Private log"}\n');
  store.appendOutput(session.id, 'Private terminal output');
  recordCodexObservedEvents(store, session.id, [
    { kind: 'turn-started' }, { kind: 'command-started' }, { kind: 'command-finished', result: 'completed', exitCode: 0 },
    { kind: 'file-change', fileCount: 2 }, { kind: 'turn-completed' },
  ]);
  const key = input(session.id);
  const local = localRunEvidence(store, key);
  expect(local.recentEvents).toEqual([
    { at: expect.any(String), kind: 'turn-completed', result: null, fileCount: null },
    { at: expect.any(String), kind: 'file-change', result: null, fileCount: 2 },
    { at: expect.any(String), kind: 'command-finished', result: 'completed', fileCount: null },
    { at: expect.any(String), kind: 'command-started', result: null, fileCount: null },
  ]);
  expect(local).not.toHaveProperty('finalMessage');
  expect(JSON.stringify(local)).not.toContain('Private');
  expect(sessionRunEvidence(store, key)).not.toHaveProperty('recentEvents');
  store.finishSession(session.id, 'exited', 0);
  expect(localRunEvidence(store, input(start().id))).not.toHaveProperty('recentEvents');
});
