import { managerDecisionStale } from './manager-run-decisions';
import { planInputBlocker } from './workflow-manual-review';
import type { Workflow } from '../shared/types';
import type { StudioStore } from './store';
import { adoptionStands } from './adopted-card';
import { reviewCardWorktree, assertCleanWorktreeBase } from './git-worktree';

export function openRoundQuestion(store: StudioStore, sessionId: string): boolean {
  return !!store.db.prepare(`SELECT 1 FROM agent_questions WHERE session_id = ?
    AND (answer_id IS NULL OR delivery <> 'delivered')`).get(sessionId);
}

/** A done route alone cannot establish that the current task and checkout still match the evidence. */
function verifyParent(store: StudioStore, parent: Workflow): string {
  const cardId = parent.cardIds[0]!;
  // Adoption can replace unfinished steps, but never a withdrawn source or a new decision.
  const adopted = parent.state === 'done' && adoptionStands(store, parent.id);
  const steps = store.db.prepare(`SELECT p.step_index, p.state, p.session_id, s.exit_code, s.state AS session_state,
    s.worktree_path, r.content_revision = c.content_revision AS current
    FROM workflow_progress p JOIN cards c ON c.id = p.card_id
    LEFT JOIN sessions s ON s.id = p.session_id AND s.card_id = p.card_id
    LEFT JOIN session_card_revisions r ON r.session_id = s.id AND r.card_id = c.id
    WHERE p.workflow_id = ? AND p.card_id = ? ORDER BY p.step_index`).all(parent.id, cardId) as Array<{
      step_index: number; state: string; session_id: string | null; exit_code: number | null;
      session_state: string | null; worktree_path: string | null; current: number | null;
    }>;
  const sessions = new Set(steps.flatMap(step => step.session_id ? [step.session_id] : []));
  if (adopted) {
    const last = store.latestSession(cardId);
    if (last) sessions.add(last.id);
  }
  for (const id of sessions) {
    if (managerDecisionStale(store, id))
      throw new Error('Prüfe „' + parent.name + '“. Eine Vorgabe oder die Freigabe einer Quelle hat sich geändert.');
  }
  if (adopted) return cardId;
  const latest = steps.filter(step => step.session_id).at(-1)?.session_id;
  const tree = store.cardWorktree(cardId);
  if (parent.state !== 'done' || parent.currentStep !== parent.steps.length || steps.length !== parent.steps.length
    || store.card(cardId).archivedAt || (latest && store.db.prepare('SELECT id FROM sessions WHERE card_id=? ORDER BY started_at DESC, rowid DESC LIMIT 1')
      .pluck().get(cardId) !== latest)
    || steps.some((row, i) => row.step_index !== i || row.state !== 'complete' || (parent.steps[i]!.agentId
      && (!row.session_id || row.session_state !== 'exited' || row.exit_code !== 0 || !row.current
        || (row.worktree_path && tree?.path !== row.worktree_path) || openRoundQuestion(store, row.session_id))))) {
    throw new Error('Prüfe den aktuellen Abschluss von „' + parent.name + '“. Öffne die Vorgängerkarte und prüfe Änderungen, offene Fragen und den letzten Lauf.');
  }
  return cardId;
}

/** Use the same evidence for an individual step and a round, including manually confirmed stages.
 * Standalone card dependencies keep their existing rules unless the round passes them explicitly. */
export function checkPlanInputs(store: StudioStore, flow: Workflow, isolated: boolean,
  parents = new Set<string>()): void {
  const blocker = planInputBlocker(store, flow);
  if (blocker) throw Error(blocker);
  const cardId = flow.cardIds[0]!;
  // A completed intermediate task cannot make an earlier agent's stale result current.
  // Visit a common source only once, even when both branches reach the same join.
  const pending = new Set(flow.plan!.after);
  for (const id of pending) {
    const parent = store.workflow(id);
    if (parent.projectId !== flow.projectId || !parent.plan || parent.plan.runId !== flow.plan!.runId)
      throw new Error('Der Ablauf ist nicht mehr vollständig. Prüfe die Zuordnung der Vorgängerkarten.');
    parents.add(verifyParent(store, parent));
    for (const ancestor of parent.plan.after) pending.add(ancestor);
  }
  if (!isolated && (flow.steps[flow.currentStep - 1]?.useWorktree || store.cardWorktree(cardId))) parents.add(cardId);
  for (const id of parents) {
    const review = reviewCardWorktree(store, id);
    if (review && (review.ahead > 0 || review.sourceStatus.length))
      throw new Error('Öffne „' + store.card(id).title + '“. Prüfe den Worktree und übernimm seine Änderungen ins Projekt, bevor du fortfährst.');
  }
  const enteringTree = flow.currentStep > 0 && !flow.steps[flow.currentStep - 1]!.useWorktree;
  if (isolated && (parents.size || enteringTree)) {
    assertCleanWorktreeBase(store.project(flow.projectId).path);
    const review = reviewCardWorktree(store, cardId);
    if (review && (review.behind > 0 || ((!flow.currentStep || enteringTree) && (review.ahead > 0 || review.sourceStatus.length))))
      throw new Error('Aktualisiere zuerst den Worktree der Folgeaufgabe auf den gemeinsamen Projektstand.');
  }
}

/** A direct start, resume or another route on the same card must respect an unfinished plan.
 * Independent tasks can also change checkout between stages. Include those once they have
 * a prior step. This can read Git, so keep it out of board polling. */
export function checkPlanCardInputs(store: StudioStore, cardId: string, isolated: boolean): void {
  const rows = store.db.prepare(`SELECT m.workflow_id FROM workflow_plan_members m
    JOIN workflows w ON w.id = m.workflow_id WHERE m.card_id = ? AND w.state NOT IN ('done','cancelled')
      AND (json_array_length(m.after_json) > 0 OR w.current_step > 0)`).all(cardId) as { workflow_id: string }[];
  for (const { workflow_id } of rows) checkPlanInputs(store, store.workflow(workflow_id), isolated);
}
