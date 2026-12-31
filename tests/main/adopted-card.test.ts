import { spawnSync } from 'node:child_process';
import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { adoptedResultStands } from '../../src/main/adopted-card';
import { boardReviewData } from '../../src/main/board-reviews';
import { createCardCriterion } from '../../src/main/card-acceptance';
import { cardWaits, freeCards, releaseCardWaits } from '../../src/main/card-waits';
import { markCardReferences } from '../../src/main/card-reference';
import type { SessionRunner } from '../../src/main/cli';
import { ensureCardWorktree } from '../../src/main/git-worktree';
import { attestIntegrationReview } from '../../src/main/integration-evidence';
import { approveIntegration, cardFingerprint, enqueueIntegration, finishEarlierAdoptions, integrationQueue, prepareIntegration } from '../../src/main/integration-queue';
import { integrationResultFolder } from '../../src/main/integration-results';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { phaseRules, setPhaseRules } from '../../src/main/phase-rules';
import { addStarterRules } from '../../src/main/review-rules';
import { StudioStore } from '../../src/main/store';
import { lookAtTakeBack, takeBack } from '../../src/main/take-back';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { workflowRunEvidence } from '../../src/main/workflow-evidence';
import { globalInboxItems } from '../../src/main/global-inbox';
import { workflowManualIssues } from '../../src/main/workflow-manual-review';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';
import { checkPlanInputs } from '../../src/main/workflow-plan-inputs';
import { WorkflowEngine } from '../../src/main/workflows';
import { cardWorkflowSignal } from '../../src/renderer/board-workflow-signals';
import { changedSinceCardWait } from '../../src/renderer/workflow-step-progress';

const cleanup: Array<() => void> = [];
afterEach(() => { vi.restoreAllMocks(); for (const run of cleanup.splice(0).reverse()) run(); });

function git(cwd: string, ...args: string[]): string {
  const result = spawnSync('git', ['-c', 'user.name=Branchloom Test', '-c', 'user.email=branchloom-test@example.invalid', ...args], { cwd, encoding: 'utf8', windowsHide: true });
  if (result.status !== 0) throw new Error(String(result.stderr || result.error));
  return result.stdout.trim();
}

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-adopted-')), repo = join(root, 'repo'), file = join(root, 'studio.sqlite');
  mkdirSync(repo);
  git(repo, 'init', '-q', '--initial-branch=main');
  writeFileSync(join(repo, 'base.txt'), 'base\n');
  git(repo, 'add', '.'); git(repo, 'commit', '-qm', 'Base');
  let store = new StudioStore(file);
  cleanup.push(() => { if (store.db.open) store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); });
  const projectId = store.createProject({ name: 'Synthetic', path: repo }).id;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'], enabled: true, role: 'coding', model: null });
  const column = (name: string) => store.snapshot(projectId).columns.find(item => item.name === name)!.id;
  const card = (title: string, at = 'Executing') => store.createCard({ projectId, columnId: column(at), title }).id;
  /** A simulated agent worked in the folder of the card and committed. */
  const work = (cardId: string, during?: () => void) => {
    const tree = ensureCardWorktree(store, cardId);
    const session = reserveCardSession(store, { cardId, agentId: agent.id, worktreePath: tree.path });
    during?.();
    appendFileSync(join(tree.path, `${cardId}.txt`), 'work\n');
    git(tree.path, 'add', '.'); git(tree.path, 'commit', '-qm', 'Work');
    store.finishSession(session.id, 'exited', 0);
    return session.id;
  };
  const prepare = (cardId: string) => {
    enqueueIntegration(store, cardId); prepareIntegration(store, cardId);
    attestIntegrationReview(store, { cardId, confirm: true });
  };
  const adopt = (cardId: string) => { prepare(cardId); return approveIntegration(store, { cardId, confirm: true }); };
  const stage = (cardId: string) => store.column(store.card(cardId).columnId).name;
  const route = (cardIds: string[], ...steps: Array<[column: string, agentId: string | null]>) => store.createWorkflow({ projectId, name: 'Route', cardIds,
    steps: steps.map(([name, agentId], index) => ({ id: `step-${index}`, columnId: column(name), agentId, requireApproval: false, ...(agentId && { useWorktree: true }) })) });
  return { get store() { return store; }, root, repo, projectId, agent, column, card, work, prepare, adopt, stage, route,
    restart: () => { store.close(); store = new StudioStore(file); return store; } };
}
type Setup = ReturnType<typeof setup>;

/** The state of a result that was adopted before cards were finished with it. */
const forget = (f: Setup, cardId: string, at: string) => {
  f.store.db.prepare('DELETE FROM card_adoptions WHERE card_id = ?').run(cardId);
  f.store.db.prepare('DELETE FROM card_column_events WHERE card_id = ?').run(cardId);
  f.store.db.prepare('UPDATE cards SET column_id = ?, completed_at = NULL WHERE id = ?').run(f.column(at), cardId);
};

describe('a card whose result came into the project', () => {
  it('goes to the column for finished work and keeps the evidence of its result', () => {
    const f = setup(), id = f.card('Shelf');
    f.work(id);
    expect(f.adopt(id).state).toBe('integrated');
    expect(f.stage(id)).toBe('Done');
    // Its column says it, so nobody has to mark it as well.
    expect(f.store.card(id).completedAt).toBeNull();
    expect(f.store.db.prepare('SELECT from_column_name AS source, to_column_name AS target FROM card_column_events WHERE card_id = ?').all(id)).toEqual([{ source: 'Executing', target: 'Done' }]);
    expect(integrationResultFolder(f.store, f.projectId).entries[0]).toMatchObject({ state: 'integrated', review: { matchesSavedSnapshot: true } });
    expect(integrationQueue(f.store, f.projectId)[0]!.cardFingerprint).toBe(cardFingerprint(f.store, id));
    // The same result is not offered a second time.
    expect(enqueueIntegration(f.store, id).state).toBe('integrated');
  });

  it('finds a renamed column by its symbol and marks the card as completed there', () => {
    const f = setup(), id = f.card('Shelf');
    f.store.updateColumn({ id: f.column('Done'), name: 'Im Regal' });
    f.store.db.prepare("UPDATE columns SET symbol = 'done' WHERE name = 'Im Regal'").run();
    f.work(id); f.adopt(id);
    expect(f.stage(id)).toBe('Im Regal');
    expect(f.store.card(id).completedAt).toBeTruthy();
    // Pulling it back means that it is not finished after all.
    expect(f.store.moveCard({ id, columnId: f.column('Planning') }).completedAt).toBeNull();
    expect(f.store.card(id).completedAt).toBeNull();
    expect(f.store.cardScheduleEvents(id).map(event => Boolean(event.after))).toEqual([false, true]);
  });

  it('keeps a mark that a person set when the card moves back', () => {
    const f = setup(), id = f.card('Shelf');
    f.store.updateColumn({ id: f.column('Done'), name: 'Im Regal' });
    f.work(id); f.store.setCardCompleted({ id, completed: true }); f.adopt(id);
    const marked = f.store.card(id).completedAt;
    f.store.bulkUpdateCards({ projectId: f.projectId, action: 'move', cardIds: [id], columnId: f.column('Planning') });
    expect(f.store.card(id).completedAt).toBe(marked);
  });

  it('stays in its column and is only marked when the board has no place for finished work', () => {
    const f = setup(), id = f.card('Shelf');
    f.store.updateColumn({ id: f.column('Done'), name: 'Backlog' });
    f.work(id); f.adopt(id);
    expect(f.stage(id)).toBe('Executing');
    expect(f.store.card(id).completedAt).toBeTruthy();
  });

  it('frees the cards that waited for it, and only for this result', () => {
    const f = setup(), first = f.card('First'), next = f.card('Next', 'To Do'), other = f.card('Other', 'To Do');
    setCardRunDependencies(f.store, { cardId: next, prerequisiteCardIds: [first] });
    setCardRunDependencies(f.store, { cardId: other, prerequisiteCardIds: [next] });
    f.work(first);
    expect(cardRunGate(f.store, next).canStart).toBe(false);
    f.adopt(first);
    expect(cardRunGate(f.store, next)).toMatchObject({ canStart: true, blockers: [] });
    expect(cardRunGate(f.store, other).canStart).toBe(false);
    f.store.moveCard({ id: first, columnId: f.column('Executing') });
    expect(cardRunGate(f.store, next).canStart).toBe(false);
  });

  it('frees them in a team in the name of the person who holds the project', () => {
    const f = setup(), first = f.card('First'), next = f.card('Next', 'To Do');
    createTeamWorkspace(f.store.db, { workspaceName: 'Team', projectId: f.projectId, ownerName: 'Owner' });
    setCardRunDependencies(f.store, { cardId: next, prerequisiteCardIds: [first] });
    f.work(first); f.adopt(first);
    expect(f.stage(first)).toBe('Done');
    expect(cardRunGate(f.store, next).canStart).toBe(true);
    expect(f.store.db.prepare('SELECT released_by FROM card_dependency_releases WHERE child_card_id = ?').pluck().get(next)).toBe(f.store.db.prepare("SELECT id FROM team_members WHERE role = 'owner'").pluck().get());
  });
});

describe('the route of an adopted card', () => {
  it('ends properly when it only waited for a person', () => {
    const f = setup(), id = f.card('Shelf');
    const flow = f.route([id], ['Executing', f.agent.id], ['Review', null]);
    const session = f.work(id);
    f.store.setWorkflowState(flow.id, 'running');
    f.store.ensureWorkflowProgress(flow.id, 0, [id]);
    f.store.db.prepare("UPDATE workflow_progress SET state = 'complete', session_id = ? WHERE workflow_id = ?").run(session, flow.id);
    f.store.advanceWorkflow(flow.id);
    f.store.moveCard({ id, columnId: f.column('Review') });
    f.store.ensureWorkflowProgress(flow.id, 1, [id]);
    f.store.db.prepare("UPDATE workflow_progress SET state = 'manual_wait' WHERE workflow_id = ? AND step_index = 1").run(flow.id);
    f.store.setWorkflowState(flow.id, 'paused');
    expect(f.store.workflow(flow.id).pauseReason).toBe('manual');
    f.adopt(id);
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'done', currentStep: 2 });
    expect(f.store.workflow(flow.id).adoptedAt).toBeUndefined();
    expect(f.store.workflowProgress(flow.id, 1)).toMatchObject([{ state: 'complete' }]);
  });

  it('ends without claiming the steps that never ran', () => {
    const f = setup(), id = f.card('Shelf', 'Planning');
    const flow = f.route([id], ['Executing', f.agent.id], ['Testing', f.agent.id]);
    f.work(id);
    f.store.setWorkflowState(flow.id, 'paused');
    f.adopt(id);
    expect(f.stage(id)).toBe('Done');
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'done', currentStep: 2, adoptedAt: expect.any(String) });
    expect(f.store.db.prepare("SELECT count(*) FROM workflow_progress WHERE workflow_id = ? AND state = 'complete'").pluck().get(flow.id)).toBe(0);
  });

  it('keeps a revised card in the count after a later run in its own folder, without relabelling the step run', () => {
    const f = setup(), a = f.card('Names'), b = f.card('Ranking');
    const flow = f.route([a, b], ['Executing', f.agent.id]);
    const original = f.work(a);
    f.store.setWorkflowState(flow.id, 'paused');
    f.store.ensureWorkflowProgress(flow.id, 0, [a, b]);
    f.store.db.prepare("UPDATE workflow_progress SET state='complete', session_id=? WHERE workflow_id=? AND card_id=?")
      .run(original, flow.id, a);
    const shown = () => f.store.snapshot(f.projectId).workflows.find(item => item.id === flow.id)!;
    const later = f.work(a);
    expect(shown().stepCards?.[0]).toEqual({ cardId: a, state: 'complete', sessionId: original });
    f.adopt(a);
    f.restart();
    expect(shown()).toMatchObject({ state: 'paused', cardIds: [b], stepCards: [
      { cardId: a, state: 'complete', sessionId: original, revisedCardAdoptedAt: expect.any(String) },
      { cardId: b, state: 'pending', sessionId: null },
    ] });
    expect(shown().stepCards?.[0]).not.toHaveProperty('adoptedAt');
    expect(f.store.workflowProgress(flow.id, 0).map(row => row.cardId)).toEqual([b]);
    expect(f.store.workflow(flow.id).cardIds).toEqual([b]);
    expect(f.store.latestSession(a)?.id).toBe(later);
    // Each single mismatch must be enough to withhold the additional card.
    const db = f.store.db;
    for (const sql of [
      "UPDATE sessions SET worktree_path='other' WHERE id=?",
      "UPDATE sessions SET state='failed', exit_code=1 WHERE id=?",
      "UPDATE sessions SET ended_at='2999-01-01T00:00:00.000Z' WHERE id=?",
      "UPDATE session_card_revisions SET content_revision=content_revision+1 WHERE session_id=?",
    ]) {
      db.exec('SAVEPOINT changed');
      try {
        expect(db.prepare(sql).run(later).changes).toBe(1);
        expect(shown().stepCards).toBeUndefined();
      } finally { db.exec('ROLLBACK TO changed; RELEASE changed'); }
    }
    expect(shown().stepCards).toHaveLength(2);
    f.store.updateCard({ id: a, labels: ['checked'], priority: 'high' });
    expect(shown().stepCards).toHaveLength(2);
    f.store.moveCard({ id: a, columnId: f.column('To Do') });
    expect(shown().stepCards).toBeUndefined();
  });

  it('keeps an adoption request current until every direct input of the paused step has a receipt', () => {
    const f = setup(), a = f.card('First'), b = f.card('Middle'), c = f.card('Last');
    setCardRunDependencies(f.store, { cardId: c, prerequisiteCardIds: [b] });
    const flow = f.route([a, b, c], ['Executing', f.agent.id]);
    f.store.setWorkflowState(flow.id, 'paused');
    f.store.ensureWorkflowProgress(flow.id, 0, [a, b, c]);
    const mark = f.store.db.prepare("UPDATE workflow_progress SET state='complete', session_id=? WHERE workflow_id=? AND card_id=?");
    mark.run(f.work(a), flow.id, a);
    const earlyAttempt = new Date().toISOString();
    f.adopt(a);
    mark.run(f.work(b), flow.id, b);
    const reason = 'Karte „Last“: Übernimm zuerst die Änderungen der Vorgängerkarten ins Projekt.';
    f.store.saveWorkflowStartError(flow.id, new Error(reason));
    const detail = () => globalInboxItems(f.store).items.find(item => item.sourceId === flow.id)!.detail;
    expect(detail()).toContain(reason);
    f.adopt(b);
    f.restart();
    const shown = () => f.store.snapshot(f.projectId).workflows.find(item => item.id === flow.id)!;
    expect(shown().stepCards).toHaveLength(3);
    const db = f.store.db;
    const hint = (changed: boolean) => {
      const current = shown();
      expect(current.state).toBe('paused');
      expect(current.startError?.message).toBe(reason);
      expect(Boolean(changedSinceCardWait(current))).toBe(changed);
      const text = detail();
      expect(text).toContain(changed ? 'Seit dem letzten Startversuch' : reason);
      if (changed) expect(text).not.toContain(reason);
    };
    const variant = (check: () => void) => {
      db.exec('SAVEPOINT wait_variant');
      try { check(); } finally { db.exec('ROLLBACK TO wait_variant; RELEASE wait_variant'); }
      hint(true);
    };
    const created = db.prepare('SELECT created_at FROM card_run_dependencies WHERE child_card_id=?').pluck().get(c) as string;
    const add = db.prepare('INSERT INTO card_run_dependencies (child_card_id, prerequisite_card_id, created_at) VALUES (?, ?, ?)');
    hint(true);
    variant(() => {
      // Both receipts came after this earlier pause. C needs only B, then both.
      db.prepare('UPDATE workflow_start_errors SET failed_at=? WHERE workflow_id=?').run(earlyAttempt, flow.id);
      hint(true);
      add.run(c, a, created);
      hint(true);
      // A receipt for an adopted card remains necessary even after it left the active route.
      expect(db.prepare('DELETE FROM card_adoptions WHERE card_id=?').run(b).changes).toBe(1);
      hint(false);
    });
    variant(() => {
      // Somebody sorts the adopted cards. That takes nothing back.
      f.store.updateCard({ id: b, labels: ['checked'], priority: 'high' });
      f.store.moveCard({ id: b, columnId: f.store.createColumn({ projectId: f.projectId, name: 'Shipped' }).id });
      hint(true);
      f.store.updateCard({ id: b, description: 'Now it has to do something else.' });
      hint(false);
    });
    variant(() => {
      // Nobody knows what an earlier version of the app adopted, so every edit counts there.
      db.prepare('UPDATE card_adoptions SET content_revision=NULL WHERE card_id=?').run(b);
      hint(true);
      f.store.updateCard({ id: b, labels: ['checked'] });
      hint(false);
    });
    variant(() => {
      // A later independent run has no bearing on the inputs of C.
      const independent = f.store.createSession({ cardId: a, agentId: f.agent.id });
      f.store.finishSession(independent.id, 'exited', 0);
      hint(true);
    });
    variant(() => {
      // A second waiting child uses A. Only B changed since the recorded pause.
      const d = f.card('Another task');
      db.prepare('UPDATE workflows SET card_ids_json=? WHERE id=?').run(JSON.stringify([c, d]), flow.id);
      db.prepare("INSERT INTO workflow_progress (workflow_id, step_index, card_id, state) VALUES (?, 0, ?, 'pending')").run(flow.id, d);
      add.run(d, a, created);
      expect(shown().cardIds).toEqual([c, d]);
      hint(true);
      variant(() => {
        f.store.setCardArchived({ id: d, archived: true });
        hint(false);
      });
      const again = f.store.createSession({ cardId: a, agentId: f.agent.id });
      f.store.finishSession(again.id, 'exited', 0);
      hint(false);
    });
    // The first adoption predates the pause. The second completes the prerequisites.
    const extraParent = (insert: (createdAt: string) => void, outside = false) => variant(() => {
      insert(created);
      expect(cardRunGate(f.store, c).dependencies.map(edge => edge.prerequisiteCardId).sort()).toEqual([a, b].sort());
      hint(true);
      // Only the split or whiteboard link remains. The later adoption of B
      // does not satisfy A, whatever the two card titles happen to be.
      expect(db.prepare('DELETE FROM card_run_dependencies WHERE child_card_id=?').run(c).changes).toBe(1);
      expect(cardRunGate(f.store, c).dependencies.map(edge => edge.prerequisiteCardId)).toEqual([a]);
      hint(false);
      add.run(c, b, created);
      if (outside) {
        // A whiteboard prerequisite can be outside the step, with or without a matching receipt.
        expect(db.prepare('DELETE FROM workflow_progress WHERE workflow_id=? AND card_id=?').run(flow.id, a).changes).toBe(1);
        expect(shown().stepCards?.some(row => row.cardId === a)).toBe(false);
        hint(true);
        variant(() => {
          // Only C is in the step. A is linked by the whiteboard, B by a split.
          const parent = f.card('Original');
          expect(db.prepare('DELETE FROM workflow_progress WHERE workflow_id=? AND card_id=?').run(flow.id, b).changes).toBe(1);
          expect(db.prepare('DELETE FROM card_run_dependencies WHERE child_card_id=?').run(c).changes).toBe(1);
          db.prepare(`INSERT INTO card_splits (id, parent_card_id, child_card_id, depends_on_card_id, position, created_at)
            VALUES ('part-1', ?, ?, NULL, 0, ?), ('part-2', ?, ?, ?, 1, ?)`).run(parent, b, created, parent, c, b, created);
          expect(cardRunGate(f.store, c).dependencies.map(edge => edge.prerequisiteCardId).sort()).toEqual([a, b].sort());
          expect(shown().cardIds).toEqual([c]);
          hint(true);
          for (const id of [a, b]) variant(() => {
            expect(db.prepare('DELETE FROM card_adoptions WHERE card_id=?').run(id).changes).toBe(1);
            hint(false);
          });
        });
      }
      expect(db.prepare('DELETE FROM card_adoptions WHERE card_id=?').run(a).changes).toBe(1);
      hint(false);
    });
    extraParent(at => {
      const parent = f.card('Original');
      db.prepare(`INSERT INTO card_splits (id, parent_card_id, child_card_id, depends_on_card_id, position, created_at)
        VALUES ('part-1', ?, ?, NULL, 0, ?), ('part-2', ?, ?, ?, 1, ?)`).run(parent, a, at, parent, c, a, at);
    });
    extraParent(at => {
      const node = db.prepare(`INSERT INTO whiteboard_nodes (id, project_id, title, description, x, y, reference_kind, card_id, created_at, updated_at)
        VALUES (?, ?, ?, '', ?, 0, 'card', ?, ?, ?)`);
      node.run('from', f.projectId, 'First', 0, a, at, at);
      node.run('to', f.projectId, 'Last', 350, c, at, at);
      db.prepare(`INSERT INTO whiteboard_edges (id, project_id, source_id, target_id, label, end_marker, created_at, updated_at)
        VALUES ('edge', ?, 'from', 'to', '', 'arrow', ?, ?)`).run(f.projectId, at, at);
      db.prepare(`INSERT INTO whiteboard_edge_dependencies (edge_id, child_card_id, prerequisite_card_id, created_at)
        VALUES ('edge', ?, ?, ?)`).run(c, a, at);
    }, true);
    variant(() => {
      expect(db.prepare('UPDATE card_run_dependencies SET prerequisite_card_id=? WHERE child_card_id=?').run(a, c).changes).toBe(1);
      hint(false);
      db.prepare("UPDATE card_run_dependencies SET prerequisite_card_id=?, created_at='2999-01-01T00:00:00.000Z' WHERE child_card_id=?").run(b, c);
      hint(false);
    });
    expect(f.store.workflow(flow.id).cardIds).toEqual([c]);
  });

  it('keeps an adopted result in the current step display without offering its card to the runner again', () => {
    const f = setup(), a = f.card('A'), b = f.card('B');
    setCardRunDependencies(f.store, { cardId: b, prerequisiteCardIds: [a] });
    const flow = f.route([a, b], ['Executing', f.agent.id]);
    const sessionId = f.work(a);
    f.store.setWorkflowState(flow.id, 'paused');
    f.store.ensureWorkflowProgress(flow.id, 0, [a, b]);
    f.store.db.prepare("UPDATE workflow_progress SET state='complete', session_id=? WHERE workflow_id=? AND card_id=?")
      .run(sessionId, flow.id, a);
    f.store.saveWorkflowStartError(flow.id, new Error('Karte „B“: Übernimm zuerst das Ergebnis.'));
    const crossProject = () => globalInboxItems(f.store).items.find(item => item.sourceId === flow.id)!.detail;
    expect(crossProject()).toContain('Übernimm zuerst');
    const shown = () => f.store.snapshot(f.projectId).workflows.find(item => item.id === flow.id)!;
    expect(shown().stepCards?.[0]?.adoptedAt).toBeUndefined();
    expect(cardWaits(f.store, f.projectId)[b]).toMatchObject([{ cardId: a, state: 'done', reviewInWorkflow: true }]);
    expect(freeCards(f.store).has(b)).toBe(false);
    f.adopt(a);
    f.restart();
    expect(cardWaits(f.store, f.projectId)[b]![0]).not.toHaveProperty('reviewInWorkflow');
    expect(crossProject()).toBe('Seit dem letzten Startversuch wurde eine Karte übernommen. Prüfe den nächsten Schritt im Workflow.');
    expect(globalInboxItems(f.store, { query: 'Übernimm zuerst' }).items).toHaveLength(0);
    expect(shown().startError?.message).toContain('Übernimm zuerst');
    // Keep the original timestamp and the exact same adoption receipt.
    f.store.db.exec('SAVEPOINT wireframe');
    try {
      const reason = 'Karte „B“ wartet auf die aktuelle Wireframe-Freigabe.';
      expect(f.store.db.prepare('UPDATE workflow_start_errors SET message=? WHERE workflow_id=?').run(reason, flow.id).changes).toBe(1);
      expect(crossProject()).toContain(reason);
      expect(globalInboxItems(f.store, { query: 'Wireframe' }).items.some(item => item.sourceId === flow.id)).toBe(true);
    } finally { f.store.db.exec('ROLLBACK TO wireframe; RELEASE wireframe'); }
    expect(freeCards(f.store).has(b)).toBe(true);
    expect(shown()).toMatchObject({ state: 'paused', cardIds: [b], stepCards: [
      { cardId: a, state: 'complete', sessionId, adoptedAt: expect.any(String) },
      { cardId: b, state: 'pending', sessionId: null },
    ] });
    expect(f.store.workflowProgress(flow.id, 0).map(row => row.cardId)).toEqual([b]);
    expect(f.store.workflow(flow.id).cardIds).toEqual([b]);
    expect(f.store.workflow(flow.id).stepCards).toBeUndefined();

    // A card reopened by its owner no longer has the same accepted state.
    f.store.moveCard({ id: a, columnId: f.column('To Do') });
    expect(crossProject()).toContain('Übernimm zuerst');
    expect(shown().stepCards).toBeUndefined();
    expect(f.store.workflowProgress(flow.id, 0).map(row => row.cardId)).toEqual([b]);
  });

  it('goes on with the other cards when it holds several', () => {
    const f = setup(), a = f.card('A'), b = f.card('B');
    const flow = f.route([a, b], ['Executing', f.agent.id], ['Testing', null]);
    f.work(a);
    f.store.setWorkflowState(flow.id, 'paused');
    f.store.ensureWorkflowProgress(flow.id, 0, [a, b]);
    f.store.db.prepare("UPDATE workflow_progress SET state = 'needs_review' WHERE workflow_id = ? AND card_id = ?").run(flow.id, a);
    f.adopt(a);
    expect(f.stage(a)).toBe('Done');
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', cardIds: [b] });
    expect(f.store.workflowProgress(flow.id, 0).map(row => row.cardId)).toEqual([b]);
    f.work(b); f.adopt(b);
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'done', cardIds: [b] });
  });

  it('leaves no open mark of a route that was set aside, and its reason stays', () => {
    const f = setup(), id = f.card('Shelf');
    const flow = f.route([id], ['Executing', f.agent.id]);
    f.work(id);
    f.store.setWorkflowState(flow.id, 'paused');
    f.store.ensureWorkflowProgress(flow.id, 0, [id]);
    f.store.db.prepare("UPDATE workflow_progress SET state = 'needs_review' WHERE workflow_id = ?").run(flow.id);
    f.store.db.prepare("INSERT INTO queue_run_skips (workflow_id, reason, skipped_at) VALUES (?, 'Done by hand', ?)").run(flow.id, new Date().toISOString());
    const mark = () => cardWorkflowSignal(id, f.store.snapshot(f.projectId).workflows, { [flow.id]: workflowRunEvidence(f.store, { projectId: f.projectId, workflowId: flow.id }) });
    expect(mark()).toMatchObject({ states: ['needs_review'] });
    f.adopt(id);
    expect(mark()).toBeNull();
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'done', queueSkip: { reason: 'Done by hand' } });
  });

  it('leaves a route alone that somebody only prepared for later', () => {
    const f = setup(), id = f.card('Shelf');
    const flow = f.route([id], ['Testing', f.agent.id]);
    f.work(id); f.adopt(id);
    expect(f.store.workflow(flow.id).state).toBe('draft');
  });

  it('gives its place in the queue back, and a paused queue says how it goes on', () => {
    const f = setup(), a = f.card('A'), b = f.card('B');
    const template = f.route([f.card('Template')], ['Executing', f.agent.id]);
    const flows = [a, b].map(id => f.route([id], ['Executing', f.agent.id], ['Testing', f.agent.id]));
    f.work(a); f.work(b);
    for (const flow of flows) f.store.setWorkflowState(flow.id, 'paused');
    f.store.saveProjectQueue({ projectId: f.projectId, state: 'paused', templateWorkflowId: template.id, activeWorkflowId: flows[0]!.id, activeWorkflowIds: flows.map(flow => flow.id), pauseReason: 'Vom Nutzer pausiert.' });
    f.adopt(a);
    expect(f.store.projectQueue(f.projectId)).toMatchObject({ state: 'paused', activeWorkflowId: flows[1]!.id, pauseReason: 'Vom Nutzer pausiert.' });
    git(f.store.cardWorktree(b)!.path, 'rebase', '-q', 'main');
    f.adopt(b);
    expect(f.store.projectQueue(f.projectId)).toMatchObject({ state: 'paused', activeWorkflowId: null,
      pauseReason: 'Das Ergebnis der Karte ist im Projekt. Setze die Automatik für die nächste Karte fort.' });
  });
});

describe('a planned route behind an adopted card', () => {
  const planned = (f: Setup, manual = false) => {
    const step = (instruction: string) => ({ columnId: f.column('Executing'), instruction, requireApproval: false, ...(manual ? { role: null } : { role: 'coding' as const, agentId: f.agent.id }) });
    const saved = saveWorkflowPlan(f.store, { projectId: f.projectId, previous: null, plan: { name: 'Game', tasks: [
      { id: 'first', title: 'First', description: 'Sample', after: [], steps: [step('Build'), step('Polish')] },
      { id: 'second', title: 'Second', description: 'Sample', after: ['first'], steps: [step('Extend')] }] } });
    applyWorkflowPlan(f.store, { ...saved, requestId: 'run', bindings: [{ taskId: 'first', card: null }, { taskId: 'second', card: null }] });
    const flow = (title: string) => f.store.snapshot(f.projectId).workflows.find(item => item.plan?.task === title)!;
    return { first: flow('First').cardIds[0]!, flow };
  };

  it('takes the adopted result as finished until the card changes', () => {
    const f = setup(), { first, flow } = planned(f);
    f.work(first);
    expect(() => checkPlanInputs(f.store, flow('Second'), true)).toThrow('Abschluss');
    f.adopt(first);
    expect(flow('First')).toMatchObject({ state: 'done', adoptedAt: expect.any(String) });
    expect(() => checkPlanInputs(f.store, flow('Second'), true)).not.toThrow();
    f.store.updateCard({ id: first, labels: ['checked'], priority: 'high' });
    expect(() => checkPlanInputs(f.store, flow('Second'), true)).not.toThrow();
    f.store.updateCard({ id: first, title: 'First, but different' });
    expect(() => checkPlanInputs(f.store, flow('Second'), true)).toThrow('Abschluss');
  });

  it('does not ask again for what a person had confirmed', () => {
    const f = setup(), { first, flow } = planned(f, true);
    const engine = new WorkflowEngine(f.store, { start: vi.fn() } as unknown as SessionRunner);
    while (flow('First').state !== 'done') engine.setState({ id: flow('First').id, state: 'running' });
    expect(workflowManualIssues(f.store, f.projectId)).toEqual([]);
    f.store.db.prepare("INSERT INTO sessions (id, project_id, card_id, agent_id, state, started_at, ended_at, exit_code, worktree_path) VALUES ('own', ?, ?, ?, 'exited', ?, ?, 0, ?)")
      .run(f.projectId, first, f.agent.id, new Date().toISOString(), new Date().toISOString(), ensureCardWorktree(f.store, first).path);
    expect(workflowManualIssues(f.store, f.projectId)).toHaveLength(1);
  });
});

describe('the result behind a finished card', () => {
  /** Every change starts from the same adopted card. */
  const after = (f: Setup, id: string, changes: Record<string, () => unknown>) => Object.fromEntries(Object.entries(changes).map(([name, change]) => {
    f.store.db.exec('SAVEPOINT adopted');
    try { change(); return [name, adoptedResultStands(f.store, id)]; } finally { f.store.db.exec('ROLLBACK TO adopted; RELEASE adopted'); }
  }));
  const all = (changes: Record<string, () => unknown>, stands: boolean) => Object.fromEntries(Object.keys(changes).map(name => [name, stands]));
  const again = (f: Setup, id: string) => takeBack(f.store, { projectId: f.projectId, cardId: id, confirm: true,
    token: lookAtTakeBack(f.store, { projectId: f.projectId, cardId: id })!.token });

  it('stands while the card is only sorted, and falls once somebody asks for more', () => {
    const f = setup(), plan = f.card('Plan', 'Done'), other = f.card('Neighbour', 'Done'), id = f.card('Shelf');
    setCardRunDependencies(f.store, { cardId: id, prerequisiteCardIds: [plan] });
    releaseCardWaits(f.store, { prerequisiteCardId: plan, revision: 0, cardIds: [id], released: true });
    expect(adoptedResultStands(f.store, id)).toBe(false);
    f.work(id);
    expect(adoptedResultStands(f.store, id)).toBe(false);
    f.adopt(id);
    const later = f.store.createColumn({ projectId: f.projectId, name: 'Shipped' }).id;
    const to = (columnId: string) => f.store.moveCard({ id, columnId });
    const mark = (completed: boolean) => f.store.setCardCompleted({ id, completed });
    const toTheFront = (columnId: string) => { while (f.store.snapshot(f.projectId).columns[0]!.id !== columnId) f.store.reorderColumn({ id: columnId, direction: 'left' }); };
    const nextMoment = () => { const now = Date.now(); while (Date.now() === now); };
    const sorted = {
      nothing: () => undefined,
      label: () => f.store.updateCard({ id, labels: ['checked'] }),
      priority: () => f.store.updateCard({ id, priority: 'high' }),
      area: () => f.store.updateCard({ id, planningArea: 'Kitchen' }),
      date: () => f.store.updateCard({ id, plannedDueDate: '2027-01-08' }),
      place: () => f.store.reorderCard({ id, direction: 'up' }),
      neighbour: () => f.store.reorderCard({ id: other, direction: 'down' }),
      further: () => to(later),
      mistake: () => { to(f.column('Executing')); to(f.column('Done')); },
      archive: () => { f.store.setCardArchived({ id, archived: true }); f.store.setCardArchived({ id, archived: false }); },
      rule: () => addStarterRules(f.store, { projectId: f.projectId, rules: ['Every shelf has two boards.'] }),
      unlinked: () => setCardRunDependencies(f.store, { cardId: id, prerequisiteCardIds: [] }),
      renamed: () => f.store.updateColumn({ id: f.column('Done'), name: 'On the wall' }),
      markedAgain: () => { mark(true); mark(false); mark(true); },
      markedOnTheLeft: () => { to(f.column('Executing')); nextMoment(); mark(true); },
      doneAgain: () => { mark(true); mark(false); to(f.column('Executing')); nextMoment(); to(f.column('Done')); },
      // Nobody touched the card, only its board has another order.
      itsColumnInFront: () => { to(later); toTheFront(later); },
      doneInFront: () => toTheFront(f.column('Done')),
      doneGone: () => { for (const cardId of [plan, other, id]) f.store.moveCard({ id: cardId, columnId: later }); f.store.deleteColumn(f.column('Done')); },
    };
    expect(after(f, id, sorted)).toEqual(all(sorted, true));
    const session = () => f.store.createSession({ cardId: id, agentId: f.agent.id }).id;
    const asked = {
      title: () => f.store.updateCard({ id, title: 'Shelf with a door' }),
      description: () => f.store.updateCard({ id, description: 'It needs a door.' }),
      step: () => f.store.updateCard({ id, nextStep: 'Add the door' }),
      criterion: () => createCardCriterion(f.store, { cardId: id, text: 'The door closes.' }),
      linked: () => setCardRunDependencies(f.store, { cardId: id, prerequisiteCardIds: [plan, other] }),
      running: session,
      stopped: () => f.store.finishSession(session(), 'stopped', null),
      reopened: () => to(f.column('Executing')),
      reopenedForGood: () => {
        for (const cardId of [plan, other, id]) f.store.moveCard({ id: cardId, columnId: f.column('Executing') });
        f.store.deleteColumn(f.column('Done'));
      },
      reopenedBehindDone: () => { to(f.column('Executing')); toTheFront(f.column('Done')); },
      unmarked: () => { mark(true); mark(false); },
      // The last word counts, and the mark is older than the way back.
      markedAndReopened: () => { mark(true); to(f.column('Executing')); },
      unmarkedAndFurther: () => { mark(true); mark(false); to(later); },
      // Neither its column nor another label makes the old result fit the new task.
      finishedByHand: () => { f.store.updateCard({ id, description: 'It needs a door.' }); to(f.column('Executing')); to(f.column('Done')); },
      sortedAfterwards: () => { f.store.updateCard({ id, title: 'Shelf with a door' }); f.store.updateCard({ id, labels: ['checked'] }); },
    };
    expect(after(f, id, asked)).toEqual(all(asked, false));
    f.store.updateCard({ id, labels: ['checked'] });
    f.restart();
    expect(adoptedResultStands(f.store, id)).toBe(true);
    asked.reopenedBehindDone();
    f.restart();
    expect(adoptedResultStands(f.store, id)).toBe(false);
  });

  it('falls with its mark on a board without a column for finished work', () => {
    const f = setup(), id = f.card('Shelf'), marked = f.card('Table');
    f.store.updateColumn({ id: f.column('Done'), name: 'On the wall' });
    f.store.db.prepare("UPDATE columns SET symbol = 'done' WHERE name = 'On the wall'").run();
    f.work(id); f.adopt(id);
    f.work(marked); f.store.setCardCompleted({ id: marked, completed: true });
    git(f.store.cardWorktree(marked)!.path, 'rebase', '-q', 'main');
    f.adopt(marked);
    const unmark = (cardId: string) => () => f.store.setCardCompleted({ id: cardId, completed: false });
    const label = (cardId: string) => () => f.store.updateCard({ id: cardId, labels: ['checked'] });
    expect(after(f, id, { label: label(id), unmarked: unmark(id), reopened: () => f.store.moveCard({ id, columnId: f.column('Planning') }) }))
      .toEqual({ label: true, unmarked: false, reopened: false });
    expect(after(f, marked, { label: label(marked), unmarked: unmark(marked), markedAgain: () => { unmark(marked)(); f.store.setCardCompleted({ id: marked, completed: true }); } }))
      .toEqual({ label: true, unmarked: false, markedAgain: true });
  });

  it('falls when the result is taken back, and stands again with the next adoption', () => {
    const f = setup(), id = f.card('Shelf');
    f.work(id); f.adopt(id);
    again(f, id);
    expect(adoptedResultStands(f.store, id)).toBe(false);
    f.store.updateCard({ id, labels: ['once more'] });
    expect(adoptedResultStands(f.store, id)).toBe(false);
    again(f, id);
    expect(adoptedResultStands(f.store, id)).toBe(true);
    f.store.updateCard({ id, labels: ['checked'] });
    expect(adoptedResultStands(f.store, id)).toBe(true);
    f.store.updateCard({ id, title: 'Shelf with a door' });
    expect(adoptedResultStands(f.store, id)).toBe(false);
  });

  it('answers the version its last run worked on unless a person looked at the card', () => {
    const f = setup(), queued = (title: string) => {
      const id = f.card(title);
      git(ensureCardWorktree(f.store, id).path, 'rebase', '-q', 'main');
      return id;
    };
    /** The queue adopts by itself what an agent reviewed. */
    const unattended = (id: string) => {
      enqueueIntegration(f.store, id); prepareIntegration(f.store, id);
      f.store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = 999999999, approval_mode = 'automatic', review_mode = 'queue-unattended' WHERE card_id = ?").run(id);
      git(f.repo, 'merge', '-q', '--ff-only', f.store.cardWorktree(id)!.branch);
      integrationQueue(f.store, f.projectId);
    };
    const sorted = queued('Sorted');
    f.work(sorted, () => f.store.updateCard({ id: sorted, labels: ['soon'] })); unattended(sorted);
    const changed = queued('Changed');
    f.work(changed, () => f.store.updateCard({ id: changed, description: 'Two boards' })); unattended(changed);
    const confirmed = queued('Confirmed');
    f.work(confirmed, () => f.store.updateCard({ id: confirmed, description: 'Two boards' })); f.adopt(confirmed);
    expect([sorted, changed, confirmed].map(id => [f.store.card(id).title, f.stage(id), adoptedResultStands(f.store, id)]))
      .toEqual([['Sorted', 'Done', true], ['Changed', 'Done', false], ['Confirmed', 'Done', true]]);
  });

  it('is only taken as it is when an earlier version adopted it', () => {
    const f = setup(), id = f.card('Shelf'), edited = f.card('Table');
    f.work(id); f.adopt(id);
    git(ensureCardWorktree(f.store, edited).path, 'rebase', '-q', 'main');
    f.work(edited); f.adopt(edited);
    f.store.db.exec('ALTER TABLE card_adoptions DROP COLUMN content_revision');
    f.restart();
    const change = { nothing: () => undefined, label: () => f.store.updateCard({ id, labels: ['checked'] }), title: () => f.store.updateCard({ id, title: 'Shelf with a door' }) };
    expect(after(f, id, change)).toEqual({ nothing: true, label: false, title: false });
    // Finishing old results later must not vouch for a task that changed in the meantime.
    forget(f, edited, 'Planning');
    f.store.updateCard({ id: edited, title: 'Table for two' });
    expect(finishEarlierAdoptions(f.store)).toEqual([f.projectId]);
    expect(f.stage(edited)).toBe('Done');
    expect(adoptedResultStands(f.store, edited)).toBe(false);
  });
});

describe('a card that may not move', () => {
  it('stays when its required review is open, and the result still counts as adopted', () => {
    const f = setup(), id = f.card('Shelf'), log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    f.work(id); f.prepare(id);
    // Somebody asks for the review while Git is already at work.
    const row = f.store.db.prepare('SELECT id FROM integration_items WHERE card_id = ?').pluck().get(id);
    f.store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = 999999999, approval_mode = 'manual' WHERE id = ?").run(row);
    git(f.repo, 'merge', '-q', '--ff-only', f.store.cardWorktree(id)!.branch);
    boardReviewData(f.store.db, f.projectId, { action: 'assign', role: 'qa', cardIds: [id], required: true, revision: 0 }, true, null);
    expect(integrationQueue(f.store, f.projectId)[0]).toMatchObject({ state: 'integrated' });
    expect(f.stage(id)).toBe('Executing');
    expect(log).not.toHaveBeenCalled();
  });

  it('needs the approval of its column when nobody adopted it by hand', () => {
    const f = setup(), a = f.card('A'), b = f.card('B');
    const expected = phaseRules(f.store, f.column('Executing'));
    setPhaseRules(f.store, { projectId: f.projectId, columnId: f.column('Executing'), rules: { ...expected, next: 'approval', nextColumnId: f.column('Review') }, expected });
    f.work(a);
    // The person accepted exactly this result.
    f.adopt(a);
    expect(f.stage(a)).toBe('Done');
    f.work(b); f.prepare(b);
    f.store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = 999999999, approval_mode = 'automatic' WHERE card_id = ?").run(b);
    git(f.repo, 'merge', '-q', '--ff-only', f.store.cardWorktree(b)!.branch);
    expect(integrationQueue(f.store, f.projectId).find(item => item.cardId === b)).toMatchObject({ state: 'integrated' });
    expect(f.stage(b)).toBe('Executing');
  });

  it('keeps everything as it was when finishing it fails in the middle', () => {
    const f = setup(), id = f.card('Shelf'), log = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const flow = f.route([id], ['Executing', f.agent.id], ['Testing', f.agent.id]);
    f.work(id); f.store.setWorkflowState(flow.id, 'paused');
    vi.spyOn(f.store, 'moveCard').mockImplementation(() => { throw new Error('disk full'); });
    expect(f.adopt(id).state).toBe('integrated');
    expect(f.stage(id)).toBe('Executing');
    expect(f.store.workflow(flow.id).state).toBe('paused');
    expect(log).toHaveBeenCalledOnce();
  });
});

describe('results from before', () => {
  it('finishes the card after a crash between Git and the note about it', () => {
    const f = setup(), id = f.card('Shelf');
    f.work(id); f.prepare(id);
    f.store.db.prepare("UPDATE integration_items SET state = 'integrating', owner_pid = 999999999, approval_mode = 'manual' WHERE card_id = ?").run(id);
    git(f.repo, 'merge', '-q', '--ff-only', f.store.cardWorktree(id)!.branch);
    f.restart();
    expect(f.stage(id)).toBe('Executing');
    expect(integrationQueue(f.store, f.projectId)[0]!.state).toBe('integrated');
    expect(f.stage(id)).toBe('Done');
  });

  it('catches up once with cards that were adopted earlier and starts nothing', () => {
    const f = setup(), first = f.card('First'), next = f.card('Next', 'To Do');
    setCardRunDependencies(f.store, { cardId: next, prerequisiteCardIds: [first] });
    f.work(first); f.adopt(first);
    forget(f, first, 'Planning');
    f.store.db.prepare('DELETE FROM card_dependency_releases').run();
    f.restart();
    expect(finishEarlierAdoptions(f.store)).toEqual([f.projectId]);
    expect(f.stage(first)).toBe('Done');
    // An update of the app must not set the next agent in motion.
    expect(cardRunGate(f.store, next).canStart).toBe(false);
    f.store.moveCard({ id: first, columnId: f.column('Review') });
    expect(finishEarlierAdoptions(f.store)).toEqual([]);
    expect(f.stage(first)).toBe('Review');
  });

  it('leaves cards alone that somebody moved or worked on since, and results that left the branch again', async () => {
    const f = setup(), base = git(f.repo, 'rev-parse', 'HEAD');
    const moved = f.card('Moved');
    f.work(moved); f.adopt(moved); forget(f, moved, 'Planning');
    await new Promise(resolve => setTimeout(resolve, 5));
    f.store.moveCard({ id: moved, columnId: f.column('Testing') });
    expect(finishEarlierAdoptions(f.store)).toEqual([]);
    expect(f.stage(moved)).toBe('Testing');

    const again = f.card('Again');
    f.work(again); f.adopt(again); forget(f, again, 'Planning');
    await new Promise(resolve => setTimeout(resolve, 5));
    f.work(again);
    expect(finishEarlierAdoptions(f.store)).toEqual([]);
    expect(f.stage(again)).toBe('Planning');

    const undone = f.card('Undone');
    f.work(undone); f.adopt(undone); forget(f, undone, 'Planning');
    git(f.repo, 'reset', '-q', '--hard', base);
    expect(finishEarlierAdoptions(f.store)).toEqual([]);
    expect(f.stage(undone)).toBe('Planning');
  });

  it('never touches a card that became a reference or went into the archive', () => {
    const f = setup(), archived = f.card('Archived');
    f.work(archived); f.adopt(archived); forget(f, archived, 'Planning');
    f.store.setCardArchived({ id: archived, archived: true });
    const reference = f.card('Reference');
    git(ensureCardWorktree(f.store, reference).path, 'rebase', '-q', 'main');
    f.work(reference); f.adopt(reference); forget(f, reference, 'Planning');
    markCardReferences(f.store, [reference]);
    expect(finishEarlierAdoptions(f.store)).toEqual([]);
    expect(f.stage(archived)).toBe('Planning');
    expect(f.stage(reference)).toBe('Planning');
  });

  it('lets the card go for good later, with everything the adoption noted', () => {
    const f = setup(), id = f.card('Shelf');
    f.work(id); f.adopt(id);
    expect(f.store.db.prepare('SELECT count(*) FROM card_adoptions').pluck().get()).toBe(1);
    f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(id);
    expect(f.store.db.prepare('SELECT count(*) FROM card_adoptions').pluck().get()).toBe(0);
  });
});
