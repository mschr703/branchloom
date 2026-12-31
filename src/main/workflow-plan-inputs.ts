import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { managerDecisionStale } from './manager-run-decisions';
import { pendingPlanUses, planInputBlocker } from './workflow-manual-review';
import { requireBoardReviews } from './board-reviews';
import type { Workflow } from '../shared/types';
import type { StudioStore } from './store';
import { adoptionStands } from './adopted-card';
import { reviewCardWorktree, assertCleanWorktreeBase, verifiedCardWorktreePath } from './git-worktree';
import { exactRunSave, RUN_SAVE } from './run-saves';
import { localProject } from './worktree-basis';
import { cardBase, commitOf, git } from './git-defaults';
import { missingPredecessorCode } from './predecessor-code';
import { cleanStatus } from './worktree-basis-guards';
import { standingExtras } from './worktree-extras';
import { oid } from './worktree-inspection';
import { removedFolder } from './worktree-removal';
import { fitsCard } from './card-work-revision';

export function openRoundQuestion(store: StudioStore, sessionId: string): boolean {
  return !!store.db.prepare(`SELECT 1 FROM agent_questions WHERE session_id = ?
    AND (answer_id IS NULL OR delivery <> 'delivered')`).get(sessionId);
}

/** Branch names can move after a successful run. Retain the recorded result as
 * a second input when there is one, even while the old checkout still exists. */
function parentResult(store: StudioStore, projectId: string, cardId: string, path: string | null): string | undefined {
  const head = store.db.prepare(`SELECT coalesce(${RUN_SAVE}, CASE WHEN g.git_dirty=0 THEN g.git_head END)
    FROM sessions s JOIN session_run_git_result g ON g.session_id=s.id AND g.git_scope=?
    WHERE s.project_id=? AND s.worktree_path IS ? AND s.state='exited' AND s.exit_code=0
      AND s.id=(SELECT id FROM sessions WHERE card_id=? AND worktree_path IS s.worktree_path ORDER BY started_at DESC, rowid DESC LIMIT 1)`)
    .pluck().get(path === null ? 'project' : 'card-worktree', projectId, path, cardId);
  return typeof head === 'string' && oid.test(head) ? head : undefined;
}

/** Mirror the branch choice in ensureCardWorktree without creating or changing files.
 * A checkout may already exist after a crash between Git and the database write. */
function unopenedBase(store: StudioStore, projectId: string, cardId: string): string | undefined {
  const tree = store.cardWorktree(cardId);
  const ref = 'refs/heads/jarvis/card-' + cardId;
  if (!tree && existsSync(join(store.worktreeBase, projectId, cardId))) return ref;
  if (tree && commitOf(store.project(projectId).path, ref)) return ref;
  return cardBase(store, projectId, cardId)?.commit;
}

/** Branchloom keeps the branch after cleanup. The checkout can have switched to
 * a different branch since then. Neither the old folder entry nor the name of
 * the retained branch alone proves that the project contains the work. */
function checkRemovedParent(store: StudioStore, projectId: string, cardId: string): string | undefined {
  const tree = store.cardWorktree(cardId);
  if (!tree) return;
  const head = parentResult(store, projectId, cardId, tree.path);
  if (tree.projectId === projectId && tree.branch === 'jarvis/card-' + cardId && removedFolder(store, tree)?.gone
    && head) {
    try {
      const missing = git(store.project(projectId).path, 'rev-list', '--max-count=1', head,
        'refs/heads/' + tree.branch, '^HEAD', '--');
      if (!missing) return head;
    } catch { /* Missing refs or unreadable history cannot establish inclusion. */ }
  }
  throw Error('Prüfe „' + store.card(cardId).title + '“. Nach dem Aufräumen ist der Stand dieser Karte im aktuellen Projekt nicht belegt.');
}

/** A subsequent step of this task can intentionally review the previous step's
 * open files. The first handoff from another card does not have that claim. */
function requireCleanDestination(store: StudioStore, flow: Workflow, cardId: string, path: string, isolated: boolean) {
  const prior = flow.currentStep > 0 && store.db.prepare(`SELECT 1 FROM workflow_progress p JOIN sessions s ON s.id=p.session_id
    WHERE p.workflow_id=? AND p.card_id=? AND p.step_index<? AND p.state='complete' AND s.worktree_path IS ?`)
    .get(flow.id, cardId, flow.currentStep, isolated ? store.cardWorktree(cardId)?.path : null);
  if (!prior && git(path, ...cleanStatus('project', isolated ? standingExtras(store, cardId, path) : undefined)))
    throw Error('Prüfe die offenen Änderungen im Zielordner der Folgekarte. Sichere sie vor dem ersten Start.');
}

/** An older board route may depend on a card without an applied plan.
 * A completion marker says nothing about which checkout contains its files.
 * A previous decision to run one card without code is not a workflow approval. */
export function checkLinkedWorkflowInputs(store: StudioStore, flow: Workflow, cardId: string, isolated: boolean, parents: readonly string[]): void {
  const { projectId } = flow;
  const sources: string[] = [];
  let outside = false;
  for (const id of parents) {
    const tree = store.cardWorktree(id);
    const projectHead = parentResult(store, projectId, id, null);
    if (projectHead) sources.push(projectHead);
    if (!tree) { outside = true; continue; }
    const path = verifiedCardWorktreePath(store, { projectId, cardId: id });
    if (!path) {
      const head = checkRemovedParent(store, projectId, id);
      if (head) sources.push(head);
    } else {
      if (git(path, ...cleanStatus('project', standingExtras(store, id, path))))
        throw Error('Sichere die offenen Änderungen von „' + store.card(id).title + '“ und übernimm sie ins Projekt.');
      const head = parentResult(store, projectId, id, tree.path);
      if (head) sources.push(head);
    }
    sources.push('refs/heads/' + tree.branch);
  }
  if (outside && missingPredecessorCode(store, cardId, isolated).length)
    throw Error('Der Code einer Vorgängerkarte fehlt im Arbeitsordner. Prüfe die Änderungen vor dem Fortsetzen.');
  if (!sources.length) return;
  const project = store.project(projectId).path;
  // Test inclusion in the project and in the destination separately. The latter
  // can be an existing or retained card branch or an explicitly chosen base.
  const missing = (target: string) => git(project, 'rev-list', '--max-count=1', ...sources, '^' + target, '--');
  if (missing('HEAD')) throw Error('Übernimm zuerst die Änderungen der Vorgängerkarten ins Projekt.');
  const path = isolated ? verifiedCardWorktreePath(store, { projectId, cardId }) : project;
  if (isolated) {
    const target = path ? 'refs/heads/jarvis/card-' + cardId : unopenedBase(store, projectId, cardId);
    if (target && missing(target))
      throw Error('Aktualisiere den Arbeitsordner oder die gewählte Basis der Folgekarte auf den gemeinsamen Projektstand.');
  }
  if (path) requireCleanDestination(store, flow, cardId, path, isolated);
}

/** A done route alone cannot establish that the current task and checkout still match the evidence. */
function verifyParent(store: StudioStore, parent: Workflow): string {
  const cardId = parent.cardIds[0]!;
  // Adoption can replace unfinished steps, but never a withdrawn source or a new decision.
  const adopted = parent.state === 'done' && adoptionStands(store, parent.id);
  const steps = store.db.prepare(`SELECT p.step_index, p.state, p.session_id, s.exit_code, s.state AS session_state,
    s.worktree_path, ${fitsCard('r')} AS current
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
  requireBoardReviews(store.db, parent.projectId, cardId);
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

/** A direct run can supersede an earlier plan session, but cannot be used to
 * bypass a pending step or replace the reviewed input of a downstream task.
 * Explicit single-card adoption has its own confirmation and evidence. */
export function requireBatchPlanResult(store: StudioStore, projectId: string, cardId: string,
  source: { id: string; git_head: string; open: number }): void {
  const plans = store.db.prepare(`SELECT w.id, w.state, p.session_id AS reviewed
    FROM workflow_plan_members m JOIN workflows w ON w.id=m.workflow_id
    LEFT JOIN workflow_progress p ON p.workflow_id=w.id AND p.card_id=m.card_id
      AND p.step_index=json_array_length(w.steps_json)-2 AND json_extract(w.steps_json,'$[#-2].useWorktree')=1
      AND json_extract(w.steps_json,'$[#-1].agentId') IS NULL
    WHERE m.card_id=? AND w.project_id=? AND w.state<>'cancelled'`).all(cardId, projectId) as
    Array<{ id: string; state: string; reviewed: string | null }>;
  if (!plans.length) return;
  if (plans.some(plan => plan.state !== 'done'))
    throw Error('Schließe zuerst den offenen Ablauf von „' + store.card(cardId).title + '“ ab, bevor du die Ergebnisse gemeinsam übernimmst.');
  // A second save can belong to the same session yet contain other edits.
  for (const plan of plans) if (plan.reviewed === source.id)
    checkManualWorktree(store, store.workflow(plan.id), cardId, source.git_head, source.open === 0);
  for (const id of pendingPlanUses(store, projectId, cardId)) verifyParent(store, store.workflow(id));
}

/** A final human decision looks at this workflow's own work. It does not switch
 * checkouts or grant a process access to the project. Its input must still be the
 * last successful step, including any commit saved for that same session. */
function checkManualWorktree(store: StudioStore, flow: Workflow, cardId: string, head: string | undefined, clean: boolean) {
  const prior = flow.steps.length - 2;
  const run = head && localProject(store, flow.projectId) && store.db.prepare(`SELECT s.id, g.git_head, g.git_dirty
    FROM workflow_progress p
    JOIN cards c ON c.id=p.card_id AND c.project_id=@project AND c.archived_at IS NULL
    JOIN sessions s ON s.id=p.session_id AND s.card_id=c.id AND s.project_id=c.project_id
      AND s.agent_id=@agent AND s.state='exited' AND s.exit_code=0 AND s.ended_at IS NOT NULL AND s.interrupted_at IS NULL
    JOIN session_finalizations f ON f.session_id=s.id AND f.stop_requested_at IS NULL
      AND f.process_exit_code=0 AND f.git_capture_state='captured'
    JOIN session_usage_origins o ON o.session_id=s.id AND o.workflow_id=p.workflow_id AND o.origin='workflow'
    JOIN session_card_revisions r ON r.session_id=s.id AND r.card_id=c.id AND r.content_revision=c.content_revision
    JOIN card_worktrees t ON t.card_id=c.id AND t.project_id=c.project_id AND t.path=s.worktree_path AND t.created_at<=s.started_at
    JOIN session_run_git_result g ON g.session_id=s.id AND g.git_scope='card-worktree' AND g.preexisting_changes=0
    WHERE p.workflow_id=@flow AND p.step_index=@prior AND p.card_id=@card AND p.state='complete'
      AND s.id=(SELECT id FROM sessions WHERE card_id=c.id ORDER BY started_at DESC, rowid DESC LIMIT 1)
      AND coalesce(${RUN_SAVE},g.git_head)=@head`).get({ flow: flow.id, prior, project: flow.projectId,
        agent: flow.steps[prior]!.agentId, card: cardId, head }) as { id: string; git_head: string; git_dirty: number } | undefined;
  if (!head || !run || managerDecisionStale(store, run.id) || openRoundQuestion(store, run.id)
    || (flow.pauseReason === 'manual' && store.card(cardId).columnId !== flow.steps[flow.currentStep]!.columnId))
    throw Error('Prüfe den letzten Lauf und den Worktree dieser Karte vor dem manuellen Abschluss erneut.');
  // Entering Review is allowed with open files. Only a clean, proven result can be confirmed.
  if (flow.state !== 'done' && flow.pauseReason !== 'manual') return;
  if (!clean) throw Error('Prüfe die offenen Änderungen. Sichere sie unter „Änderungen“ mit „Diese Karte vormerken“, bevor du bestätigst.');
  if (run.git_dirty === 0 ? run.git_head !== head : !exactRunSave(store.db, run.id, head))
    throw Error('Der gesicherte Stand lässt sich dem letzten Lauf nicht eindeutig zuordnen. Prüfe die Änderungen und übernimm diese Karte bei Bedarf einzeln ins Projekt.');
}

/** Use the same evidence for an individual step and a round, including manually confirmed stages.
 * Standalone card dependencies keep their existing rules unless the round passes them explicitly. */
export function checkPlanInputs(store: StudioStore, flow: Workflow, isolated: boolean,
  parents = new Set<string>(), reviewWorkflowId?: string): void {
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
  const recorded = new Set<string>();
  let fromWorktree = false;
  for (const id of parents) {
    const review = reviewCardWorktree(store, id);
    const previous = flow.steps[flow.currentStep - 1];
    if (!isolated && id === cardId && reviewWorkflowId === flow.id && flow.cardIds.length === 1
      && flow.currentStep === flow.steps.length - 1 && !flow.steps[flow.currentStep]!.agentId
      && previous?.agentId && previous.useWorktree) {
      checkManualWorktree(store, flow, cardId, review?.sourceHead, review?.sourceStatus.length === 0 && !review.mergeHead);
      continue;
    }
    if (review && (review.ahead > 0 || review.sourceStatus.length))
      throw new Error('Öffne „' + store.card(id).title + '“. Prüfe den Worktree und übernimm seine Änderungen ins Projekt, bevor du fortfährst.');
    if (id !== cardId) {
      // A predecessor may have worked directly in the project folder. Switching
      // branches between tasks can otherwise lose its files even in a clean tree.
      const head = parentResult(store, flow.projectId, id, null);
      if (head) recorded.add(head);
      const tree = store.cardWorktree(id);
      if (tree) fromWorktree = true;
      if (!review) checkRemovedParent(store, flow.projectId, id);
      else {
        if (!tree || tree.projectId !== flow.projectId || review.cardId !== id ||
            tree.path !== review.path || tree.branch !== review.branch)
          throw Error('Prüfe die Zuordnung zum Worktree der Vorgängerkarte „' + store.card(id).title + '“ erneut.');
        const expected = parentResult(store, flow.projectId, id, tree.path);
        if (expected && expected !== review.sourceHead) recorded.add(expected);
      }
    }
  }
  const project = store.project(flow.projectId).path;
  if (recorded.size && git(project, 'rev-list', '--max-count=1', ...recorded, '^HEAD', '--'))
    throw Error('Der gesicherte Abschluss einer Vorgängerkarte fehlt im Projekt. Prüfe den übernommenen Stand.');
  if (!isolated && (fromWorktree || recorded.size) && (reviewWorkflowId !== flow.id || flow.steps[flow.currentStep]?.agentId))
    requireCleanDestination(store, flow, cardId, project, false);
  const enteringTree = flow.currentStep > 0 && !flow.steps[flow.currentStep - 1]!.useWorktree;
  if (isolated && (parents.size || enteringTree)) {
    assertCleanWorktreeBase(project);
    const review = reviewCardWorktree(store, cardId);
    const base = !review && unopenedBase(store, flow.projectId, cardId);
    if (base && git(project, 'rev-list', '--max-count=1', 'HEAD', '^' + base, '--'))
      throw Error('Aktualisiere die gewählte Basis der Folgekarte auf den gemeinsamen Projektstand.');
    if (review && (review.behind > 0 || ((!flow.currentStep || enteringTree) && (review.ahead > 0 || review.sourceStatus.length))))
      throw new Error('Aktualisiere zuerst den Worktree der Folgeaufgabe auf den gemeinsamen Projektstand.');
  }
}

/** A direct start, resume or another route on the same card must respect an unfinished plan.
 * Independent tasks can also change checkout between stages. Include those once they have
 * a prior step. This can read Git, so keep it out of board polling. */
export function checkPlanCardInputs(store: StudioStore, cardId: string, isolated: boolean, reviewWorkflowId?: string,
  boardParents: readonly string[] = []): void {
  const rows = store.db.prepare(`SELECT m.workflow_id FROM workflow_plan_members m
    JOIN workflows w ON w.id = m.workflow_id WHERE m.card_id = ? AND w.state NOT IN ('done','cancelled')
      AND (json_array_length(m.after_json) > 0 OR w.current_step > 0 OR ?)`).all(cardId, Number(boardParents.length > 0)) as { workflow_id: string }[];
  for (const { workflow_id } of rows) checkPlanInputs(store, store.workflow(workflow_id), isolated, new Set(boardParents), reviewWorkflowId);
}
