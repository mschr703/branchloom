import { afterEach, describe, expect, it } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Database from 'better-sqlite3';
import { cardSessionOccupied } from '../../src/main/local-session-occupancy';
import { cardRunGate } from '../../src/main/parallel-runs';
import { setProjectRunPause } from '../../src/main/project-pause';
import { CommandTerminalRunner } from '../../src/main/command-terminal';
import { SessionRunner } from '../../src/main/cli';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { directSessionReviewGate, markDirectSessionForReview, recordGitCaptureSettled,
  recordProcessExited, recordStopRequested, sessionFinalization } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-finalization-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  const project = store.createProject({ name: 'Synthetic recovery', path: root });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[2]!.id, title: 'Implement something' });
  const agent = store.agents()[0]!;
  return { root, file, store, project, card, columns, agent };
}

function launch(f: ReturnType<typeof fixture>, sessionId: string, mode: 'interactive' | 'one-shot' = 'interactive') {
  recordSessionLaunch(f.store, { sessionId, agentName: f.agent.name, agentKind: f.agent.kind,
    mode, configuredModel: null, configuredEffort: null, profileArgumentCount: 0,
    sources: ['card-text'], promptDelivery: 'argv',
    git: { scope: 'project', head: null, dirty: null, checkedAt: new Date().toISOString() } });
}

const waitUntil = async (condition: () => boolean, timeoutMs = 8_000) => {
  const deadline = Date.now() + timeoutMs;
  while (!condition()) {
    if (Date.now() > deadline) throw new Error('Timed out waiting for actual process exit or capture');
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
};

describe('direct session finalization and manual Review routing', () => {
  it('holds a stopped checkout across app connections until exit, including a read-only legacy connection', () => {
    const f = fixture();
    const reader = new Database(f.file, { readonly: true });
    const projectId = f.project.id;
    try {
      const session = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
      recordStopRequested(f.store, session.id);
      f.store.finishSession(session.id, 'stopped', null);
      expect(cardSessionOccupied(reader, f.card.id)).toBe(true);
      const gate = cardRunGate(f.store, f.card.id);
      expect(gate.canStart).toBe(false);
      expect(gate.blockers[0]).toContain('Stopp angefordert');
      expect(() => f.store.setCardArchived({ id: f.card.id, archived: true })).toThrow();
      expect(() => new CommandTerminalRunner(f.store, () => {}, () => { throw Error('unexpected spawn'); })
        .start({ projectId, shell: 'cmd' })).toThrow(/Prozessende/);
      expect(setProjectRunPause(f.store, { projectId, paused: true }).state).toBe('requested');
      expect(() => setProjectRunPause(f.store, { projectId, paused: false })).toThrow(/Warte/);
      recordProcessExited(f.store, session.id, 1);
      expect(cardSessionOccupied(reader, f.card.id)).toBe(false);
      expect(setProjectRunPause(f.store, { projectId, paused: false }).state).toBe('active');
      expect(cardRunGate(f.store, f.card.id).canStart).toBe(true);
      expect(f.store.session(session.id).state).toBe('stopped');
    } finally { reader.close(); f.store.close(); }
  });

  it('keeps an unconfirmed restart receipt without fabricating an exit or permanently occupying the card', () => {
    const f = fixture();
    const session = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
    recordStopRequested(f.store, session.id);
    f.store.finishSession(session.id, 'stopped', null);
    f.store.close();
    const restarted = new StudioStore(f.file);
    try {
      expect(cardSessionOccupied(restarted.db, f.card.id)).toBe(false);
      expect(sessionFinalization(restarted, session.id)).toMatchObject({ processExitedAt: null, processExitCode: null, gitCapture: 'pending' });
      expect(directSessionReviewGate(restarted, session.id).eligible).toBe(false);
      expect(restarted.session(session.id).state).toBe('stopped');
    } finally { restarted.close(); }
  });

  it('persists stop intent separately from process exit and Git capture, then requires an explicit current-card move', () => {
    const f = fixture();
    let closed = false;
    try {
      const session = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
      launch(f, session.id);
      recordStopRequested(f.store, session.id);
      f.store.finishSession(session.id, 'stopped', null);
      expect(sessionFinalization(f.store, session.id)).toMatchObject({ stopRequestedAt: expect.any(String), processExitedAt: null, gitCapture: 'pending' });
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(false);
      expect(() => recordGitCaptureSettled(f.store, session.id, true)).toThrow(/Prozessende/);
      recordProcessExited(f.store, session.id, 1);
      expect(directSessionReviewGate(f.store, session.id).reason).toMatch(/Git-Ergebnisaufnahme/);
      recordGitCaptureSettled(f.store, session.id, false);
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(true);
      const before = f.store.card(f.card.id);
      const request = { projectId: f.project.id, cardId: f.card.id, sessionId: session.id,
        targetColumnId: f.columns[3]!.id, expectedColumnId: before.columnId, expectedCardUpdatedAt: before.updatedAt };
      expect(() => markDirectSessionForReview(f.store, { ...request, targetColumnId: f.columns[0]!.id, expectedCardUpdatedAt: 'stale' })).toThrow(/geändert/);
      expect(f.store.card(f.card.id).columnId).toBe(before.columnId);
      const moved = markDirectSessionForReview(f.store, request);
      expect(moved.columnId).toBe(f.columns[3]!.id);
      expect(sessionFinalization(f.store, session.id)).toMatchObject({ processExitCode: 1, gitCapture: 'failed', reviewColumnId: f.columns[3]!.id, reviewMarkedAt: expect.any(String) });
      expect(() => markDirectSessionForReview(f.store, request)).toThrow(/bereits/);
      f.store.close();
      closed = true;
      const reopened = new StudioStore(f.file);
      try { expect(sessionFinalization(reopened, session.id)?.reviewColumnId).toBe(f.columns[3]!.id); }
      finally { reopened.close(); }
    } finally { if (!closed) f.store.close(); }
  });

  it('rejects a stale session, another project and an automatically starting target', () => {
    const f = fixture();
    try {
      const first = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
      launch(f, first.id);
      f.store.finishSession(first.id, 'stopped', null);
      recordProcessExited(f.store, first.id, 0);
      recordGitCaptureSettled(f.store, first.id, true);
      const newer = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
      expect(directSessionReviewGate(f.store, first.id).eligible).toBe(false);
      f.store.finishSession(newer.id, 'failed', 1);
      expect(directSessionReviewGate(f.store, first.id).eligible).toBe(false);
      launch(f, newer.id);
      recordProcessExited(f.store, newer.id, 1);
      recordGitCaptureSettled(f.store, newer.id, false);
      expect(directSessionReviewGate(f.store, newer.id).eligible).toBe(false);
      const third = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
      launch(f, third.id);
      f.store.finishSession(third.id, 'stopped', null);
      recordProcessExited(f.store, third.id, 1);
      recordGitCaptureSettled(f.store, third.id, true);
      const request = { projectId: f.project.id, cardId: f.card.id, sessionId: third.id,
        targetColumnId: f.columns[3]!.id, expectedColumnId: f.card.columnId, expectedCardUpdatedAt: f.card.updatedAt };
      expect(() => markDirectSessionForReview(f.store, { ...request, projectId: 'other' })).toThrow();
      f.store.updateColumn({ id: f.columns[3]!.id, autoStart: true, agentId: f.agent.id });
      expect(() => markDirectSessionForReview(f.store, request)).toThrow(/Automatisch startende/);
      expect(f.store.card(f.card.id).columnId).toBe(f.card.columnId);
    } finally { f.store.close(); }
  });

  it('allows an output-only direct one-shot only after exit and Git settlement, with an explicit Review choice', () => {
    const f = fixture();
    try {
      const session = f.store.createSession({ cardId: f.card.id, agentId: f.agent.id });
      launch(f, session.id, 'one-shot');
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(false);
      recordProcessExited(f.store, session.id, 0);
      f.store.finishSession(session.id, 'exited', 0);
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(false);
      recordGitCaptureSettled(f.store, session.id, true);
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(true);
      const request = { projectId: f.project.id, cardId: f.card.id, sessionId: session.id,
        targetColumnId: f.columns[3]!.id, expectedColumnId: f.card.columnId, expectedCardUpdatedAt: f.card.updatedAt };
      expect(() => markDirectSessionForReview(f.store, { ...request, targetColumnId: f.columns.at(-1)!.id })).toThrow(/Abschluss-Spalte/);
      expect(markDirectSessionForReview(f.store, request).columnId).toBe(f.columns[3]!.id);
      expect(f.store.card(f.card.id).completedAt).toBeNull();
    } finally { f.store.close(); }
  });

  it('records a real PTY exit before completing the bounded Git capture', async () => {
    const f = fixture();
    const agent = f.store.saveAgent({ name: 'Waiting fixture', kind: 'custom', command: process.execPath,
      args: ['-e', 'setInterval(() => {}, 1000)'], model: null, enabled: true });
    let finishCapture!: (captured: boolean) => void;
    const capture = new Promise<boolean>((resolve) => { finishCapture = resolve; });
    const updates: string[] = [];
    const runner = new SessionRunner(f.store, event => {
      if (event.type === 'evidence' && sessionFinalization(f.store, event.sessionId)?.gitCapture === 'failed') updates.push(event.sessionId);
    }, () => undefined, null, null, async () => capture);
    try {
      const session = runner.start({ cardId: f.card.id, agentId: agent.id, prompt: '' });
      runner.stop(session.id);
      expect(f.store.session(session.id).state).toBe('stopped');
      expect(() => runner.send({ sessionId: session.id, text: 'late input' })).toThrow(/not running/);
      expect(sessionFinalization(f.store, session.id)?.stopRequestedAt).toBeTruthy();
      await waitUntil(() => Boolean(sessionFinalization(f.store, session.id)?.processExitedAt));
      expect(sessionFinalization(f.store, session.id)?.gitCapture).toBe('pending');
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(false);
      finishCapture(false);
      await waitUntil(() => sessionFinalization(f.store, session.id)?.gitCapture === 'failed');
      expect(updates).toContain(session.id);
      expect(runner.hasLiveProcess(session.id)).toBe(false);
      expect(directSessionReviewGate(f.store, session.id).eligible).toBe(true);
    } finally { runner.dispose(); f.store.close(); }
  }, 15_000);
});
