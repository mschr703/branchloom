import { addStarterRules } from '../../src/main/review-rules';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { recordCodexObservedEvents } from '../../src/main/codex-observed-events';
import { directAutoReviewOutcome, directReviewRoute, reserveDirectAutoReview,
  setDirectReviewRoute, settleDirectAutoReview } from '../../src/main/direct-auto-review';
import { reserveCardSession } from '../../src/main/parallel-runs';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import type { PhaseRules } from '../../src/shared/phase-rules';
import { captureRunGit, recordSessionGitResult, recordSessionLaunch } from '../../src/main/session-evidence';
import { recordGitCaptureSettled, recordProcessExited, sessionFinalization } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-direct-review-'));
  roots.push(root);
  const projectPath = join(root, 'project');
  mkdirSync(projectPath);
  execFileSync('git', ['-c', 'core.autocrlf=false', 'init', '-q'], { cwd: projectPath });
  writeFileSync(join(projectPath, 'readme.txt'), 'before\n');
  execFileSync('git', ['-c', 'core.autocrlf=false', 'add', 'readme.txt'], { cwd: projectPath });
  execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Initial'], { cwd: projectPath });
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: projectPath });
  const columns = store.snapshot(project.id).columns;
  const card = store.createCard({ projectId: project.id, columnId: columns[2]!.id, title: 'Build sample' });
  const agent = store.agents().find((item) => item.kind === 'codex')!;
  return { root, projectPath, store, project, columns, card, agent };
}

function reserve(f: ReturnType<typeof fixture>) {
  return reserveCardSession(f.store, { cardId: f.card.id, agentId: f.agent.id, codexEphemeral: true });
}

function launch(f: ReturnType<typeof fixture>, sessionId: string) {
  recordSessionLaunch(f.store, { sessionId, agentName: f.agent.name, agentKind: 'codex', mode: 'one-shot',
    configuredModel: null, configuredEffort: null, profileArgumentCount: 0, sources: ['manual-prompt'],
    promptDelivery: 'argv', git: captureRunGit(f.projectPath, 'project') });
}

async function finish(f: ReturnType<typeof fixture>, sessionId: string, input: {
  exitCode?: number; git?: boolean; turn?: boolean; error?: boolean; change?: boolean; commit?: boolean;
} = {}) {
  const exitCode = input.exitCode ?? 0;
  recordCodexObservedEvents(f.store, sessionId, [
    { kind: 'turn-started' },
    ...(input.turn === false ? [] : [{ kind: 'turn-completed' as const }]),
    ...(input.error ? [{ kind: 'error' as const, result: 'failed' as const }] : []),
  ]);
  recordProcessExited(f.store, sessionId, exitCode);
  f.store.finishSession(sessionId, exitCode === 0 ? 'exited' : 'failed', exitCode);
  if (input.change !== false) writeFileSync(join(f.projectPath, 'readme.txt'), 'after\n');
  if (input.commit) {
    execFileSync('git', ['-c', 'core.autocrlf=false', 'add', 'readme.txt'], { cwd: f.projectPath });
    execFileSync('git', ['-c', 'core.autocrlf=false', '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', 'commit', '-qm', 'Result'], { cwd: f.projectPath });
  }
  const captured = input.git === false ? false : await recordSessionGitResult(f.store, sessionId, f.projectPath);
  recordGitCaptureSettled(f.store, sessionId, captured);
}

describe('explicit automatic Review routing for direct Codex one-shot cards', () => {
  it('is off by default and requires an explicit current target that cannot auto-start an agent', () => {
    const f = fixture();
    try {
      expect(directReviewRoute(f.store, f.project.id)).toMatchObject({ enabled: false, targetColumnId: null, revision: 0 });
      const session = reserve(f);
      reserveDirectAutoReview(f.store, session.id);
      expect(directAutoReviewOutcome(f.store, session.id)).toBeNull();
      expect(() => setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: null, expectedRevision: 0 })).toThrow(/Zielspalte/);
      f.store.updateColumn({ id: f.columns.at(-1)!.id, name: 'Renamed terminal stage' });
      expect(() => setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns.at(-1)!.id, expectedRevision: 0 })).toThrow(/letzte oder/);
      f.store.updateColumn({ id: f.columns[3]!.id, autoStart: true, agentId: f.agent.id });
      expect(() => setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 })).toThrow(/automatisch/);
      f.store.updateColumn({ id: f.columns[3]!.id, autoStart: false, agentId: null });
      const route = setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      expect(route.revision).toBe(1);
      expect(() => setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: false, targetColumnId: null, expectedRevision: 0 })).toThrow(/inzwischen geändert/);
    } finally { f.store.close(); }
  });

  it('rejects a clearly named Done stage even when moved away from the board edge', () => {
    const f = fixture();
    try {
      f.store.createColumn({ projectId: f.project.id, name: 'After Done' });
      expect(() => setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true,
        targetColumnId: f.columns.at(-1)!.id, expectedRevision: 0 })).toThrow(/Abschluss-Spalte/);
    } finally { f.store.close(); }
  });

  it('keeps the explicit opt-in and target across a database restart', () => {
    const f = fixture();
    setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
    f.store.close();
    const reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    try { expect(directReviewRoute(reopened, f.project.id)).toMatchObject({ enabled: true, targetColumnId: f.columns[3]!.id, revision: 1 }); }
    finally { reopened.close(); }
  });

  it('leaves the card where it is when project rules change during Git capture', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      await finish(f, session.id);
      addStarterRules(f.store, { projectId: f.project.id, rules: ['Retain the public API.'] });
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'revision' });
      expect(f.store.card(f.card.id).columnId).toBe(f.card.columnId);
    } finally { f.store.close(); }
  });

  it('moves only after a structured final turn, exit 0, real Git result and unchanged card revision', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      expect(directAutoReviewOutcome(f.store, session.id)?.state).toBe('pending');
      expect(f.store.card(f.card.id).columnId).toBe(f.card.columnId);
      await finish(f, session.id);
      expect(sessionFinalization(f.store, session.id)?.gitCapture).toBe('captured');
      expect(settleDirectAutoReview(f.store, session.id)?.columnId).toBe(f.columns[3]!.id);
      expect(f.store.card(f.card.id).columnId).toBe(f.columns[3]!.id);
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'moved', reason: null });
      expect(sessionFinalization(f.store, session.id)?.reviewColumnId).toBe(f.columns[3]!.id);
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(f.store.card(f.card.id).completedAt).toBeNull();
    } finally { f.store.close(); }
  });

  it('does not auto-route an output-only or refusal-like run with exit 0 and a Git snapshot', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      await finish(f, session.id, { change: false });
      expect(sessionFinalization(f.store, session.id)?.gitCapture).toBe('captured');
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'no-change' });
      expect(f.store.card(f.card.id).columnId).toBe(f.card.columnId);
    } finally { f.store.close(); }
  });

  it('does not attribute preexisting dirty files to the run', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      writeFileSync(join(f.projectPath, 'readme.txt'), 'preexisting\n');
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      await finish(f, session.id, { change: false });
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'no-change' });
    } finally { f.store.close(); }
  });

  it('keeps an observed commit without moving the card when the starting index was unknown', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      f.store.db.prepare('UPDATE session_run_evidence SET git_dirty=NULL WHERE session_id=?').run(session.id);
      reserveDirectAutoReview(f.store, session.id);
      await finish(f, session.id, { commit: true });
      expect(f.store.db.prepare('SELECT preexisting_changes FROM session_run_git_result WHERE session_id=?').pluck().get(session.id)).toBe(1);
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'git' });
    } finally { f.store.close(); }
  }, 45_000);

  it('accepts a new commit as a concrete Git result even with a clean final checkout', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      await finish(f, session.id, { commit: true });
      expect(settleDirectAutoReview(f.store, session.id)?.columnId).toBe(f.columns[3]!.id);
    } finally { f.store.close(); }
  });

  it('rechecks the terminal position after a column reorder', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      f.store.reorderColumn({ id: f.columns[3]!.id, direction: 'right' });
      f.store.reorderColumn({ id: f.columns[3]!.id, direction: 'right' });
      await finish(f, session.id);
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'route' });
    } finally { f.store.close(); }
  });

  it('rechecks a target renamed as a terminal stage before moving', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      f.store.updateColumn({ id: f.columns[3]!.id, name: 'Erledigt' });
      await finish(f, session.id);
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'route' });
    } finally { f.store.close(); }
  });

  it('retains a skipped candidate and route warning after its destination is deleted', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      f.store.deleteColumn(f.columns[3]!.id);
      expect(directReviewRoute(f.store, f.project.id)).toMatchObject({ enabled: true, targetColumnId: null });
      expect(directAutoReviewOutcome(f.store, session.id)?.state).toBe('pending');
      await finish(f, session.id);
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'route' });
    } finally { f.store.close(); }
  });

  it('retains a skipped candidate when its source column is removed after the card moved', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      const session = reserve(f);
      launch(f, session.id);
      reserveDirectAutoReview(f.store, session.id);
      f.store.moveCard({ id: f.card.id, columnId: f.columns[1]!.id });
      f.store.deleteColumn(f.columns[2]!.id);
      expect(directAutoReviewOutcome(f.store, session.id)?.state).toBe('pending');
      await finish(f, session.id);
      expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
      expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'revision' });
    } finally { f.store.close(); }
  });

  it('reconciles a stored exit and Git receipt on restart without replaying the agent', async () => {
    const f = fixture();
    setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
    const session = reserve(f);
    launch(f, session.id);
    reserveDirectAutoReview(f.store, session.id);
    await finish(f, session.id);
    expect(directAutoReviewOutcome(f.store, session.id)?.state).toBe('pending');
    f.store.close();
    const reopened = new StudioStore(join(f.root, 'studio.sqlite'));
    try {
      expect(directAutoReviewOutcome(reopened, session.id)).toMatchObject({ state: 'moved', reason: null });
      expect(reopened.card(f.card.id).columnId).toBe(f.columns[3]!.id);
    } finally { reopened.close(); }
  });

  for (const scenario of ['no-turn', 'failed-exit', 'failed-git', 'changed-card', 'changed-column', 'changed-route', 'target-autostart', 'workflow-origin', 'error-event', 'superseded-run'] as const) {
    it(`leaves the card unchanged for ${scenario}`, async () => {
      const f = fixture();
      try {
        setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
        const session = reserve(f);
        launch(f, session.id);
        reserveDirectAutoReview(f.store, session.id);
        if (scenario === 'changed-card') f.store.updateCard({ id: f.card.id, description: 'Revised while running' });
        if (scenario === 'changed-column') f.store.moveCard({ id: f.card.id, columnId: f.columns[1]!.id });
        if (scenario === 'changed-route') setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: false, targetColumnId: f.columns[3]!.id, expectedRevision: 1 });
        if (scenario === 'target-autostart') f.store.updateColumn({ id: f.columns[3]!.id, autoStart: true, agentId: f.agent.id });
        if (scenario === 'workflow-origin') f.store.db.prepare("UPDATE session_usage_origins SET origin = 'workflow' WHERE session_id = ?").run(session.id);
        await finish(f, session.id, { exitCode: scenario === 'failed-exit' ? 1 : 0,
          git: scenario !== 'failed-git', turn: scenario !== 'no-turn', error: scenario === 'error-event' });
        if (scenario === 'superseded-run') reserve(f);
        expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
        expect(f.store.card(f.card.id).columnId).toBe(scenario === 'changed-column' ? f.columns[1]!.id : f.card.columnId);
        expect(directAutoReviewOutcome(f.store, session.id)?.state).toBe('skipped');
      } finally { f.store.close(); }
    });
  }
});

describe('going on by the rule of a column after a proven change', () => {
  const rule = (f: ReturnType<typeof fixture>, change: Partial<PhaseRules>, index = 2) => {
    const columnId = f.columns[index]!.id, expected = phaseRules(f.store, columnId);
    return setPhaseRules(f.store, { projectId: f.project.id, columnId, rules: { ...expected, ...change }, expected });
  };
  const run = async (f: ReturnType<typeof fixture>, input: Parameters<typeof finish>[2] = {}) => {
    const session = reserve(f);
    launch(f, session.id);
    reserveDirectAutoReview(f.store, session.id);
    await finish(f, session.id, input);
    settleDirectAutoReview(f.store, session.id);
    return directAutoReviewOutcome(f.store, session.id);
  };
  const at = (f: ReturnType<typeof fixture>) => f.columns.findIndex(column => column.id === f.store.card(f.card.id).columnId);

  it('moves the card once without a review column of the project', async () => {
    const f = fixture();
    try {
      rule(f, { next: 'move', nextColumnId: f.columns[3]!.id });
      expect(await run(f)).toMatchObject({ state: 'moved' });
      expect(at(f)).toBe(3);
    } finally { f.store.close(); }
  });

  it('leaves the card where it is without a proven change', async () => {
    const f = fixture();
    try {
      rule(f, { next: 'move', nextColumnId: f.columns[3]!.id });
      expect(await run(f, { change: false })).toMatchObject({ state: 'skipped', reason: 'no-change' });
      expect(at(f)).toBe(2);
    } finally { f.store.close(); }
  });

  it('goes before the review column of the project', async () => {
    const f = fixture();
    try {
      setDirectReviewRoute(f.store, { projectId: f.project.id, enabled: true, targetColumnId: f.columns[3]!.id, expectedRevision: 0 });
      rule(f, { next: 'stay' });
      expect(await run(f)).toBeNull();
      expect(at(f)).toBe(2);
      rule(f, { next: 'approval', nextColumnId: f.columns[3]!.id });
      expect(await run(f)).toBeNull();
      expect(at(f)).toBe(2);
    } finally { f.store.close(); }
  });

  it('does not follow a rule that changed or lost its column while the agent was working', async () => {
    for (const change of [(f: ReturnType<typeof fixture>) => void rule(f, { next: 'stay', nextColumnId: null }), (f: ReturnType<typeof fixture>) => void f.store.deleteColumn(f.columns[3]!.id)]) {
      const f = fixture();
      try {
        rule(f, { next: 'move', nextColumnId: f.columns[3]!.id });
        const session = reserve(f);
        launch(f, session.id);
        reserveDirectAutoReview(f.store, session.id);
        change(f);
        await finish(f, session.id);
        expect(settleDirectAutoReview(f.store, session.id)).toBeNull();
        expect(directAutoReviewOutcome(f.store, session.id)).toMatchObject({ state: 'skipped', reason: 'route' });
        expect(at(f)).toBe(2);
      } finally { f.store.close(); }
    }
  });
});
