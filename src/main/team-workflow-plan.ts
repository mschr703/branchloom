import { createHash, randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { teamPlanDetail as detail } from './team-workflow-detail';
import { matchesSelectedStep } from './team-workflow-worker';
import { checkedPlanRequest, libraryLimit, invalidPlan,
  type TeamPlanLibrary, type TeamPlanOperation, type TeamWorkflowPlanRequest, type PlanDetail, type PlanSummary,
  type PlanScope, type CardBinding } from '../shared/team-workflow-plan';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_CYCLE, TEAM_ORDER_DENIED, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { projectPauseRequested } from './project-pause';
import { WORK_CHANGED } from './card-work-revision';
import { insertManualRunDependency, runDependencyRows, validateCardRunDependencyAddition } from './parallel-runs';
import { redactSensitiveText } from './sensitive-content';
import type { StudioStore } from './store';
import { applyTeamBoardChange } from './team-board-change';
import { busyCards, teamCoordinationBlocker } from './team-coordination';
import { basisSessionBlocker } from './worktree-basis-receipts';
import { currentMemberEvidence, teamRunGate } from './team-run-gate';
import { bindInputSelection, recordHumanInputs } from './team-input-renewal';
import { initializeProgress, installTeamWorkflowProgress, latestStepRuns, provedHostStep, recordStep } from './team-workflow-progress';
import { READ_DESCRIPTION } from './team-card-brief';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

type Command = Exclude<TeamPlanOperation, { action: 'read' }>;
const changed = (): never => { throw Error(TEAM_ORDER_CHANGED); };
const locked = (): never => { throw Error(TEAM_ORDER_LOCKED); };
const denied = (): never => { throw Error(TEAM_ORDER_DENIED); };

export function installTeamWorkflowPlans(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_workflow_plans (
      id TEXT PRIMARY KEY, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, name TEXT NOT NULL, size INTEGER NOT NULL, plan_json TEXT NOT NULL, cards_json TEXT
    );
    CREATE INDEX IF NOT EXISTS team_workflow_library ON team_workflow_plans(project_id, workspace_id);
    CREATE TABLE IF NOT EXISTS team_workflow_bindings (
      card_id TEXT PRIMARY KEY, plan_id TEXT NOT NULL REFERENCES team_workflow_plans(id) ON DELETE CASCADE,
      after_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS team_workflow_bound_plan ON team_workflow_bindings(plan_id);
    CREATE TABLE IF NOT EXISTS team_workflow_commands (
      workspace_id TEXT NOT NULL, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      mutation_id TEXT NOT NULL, actor_id TEXT NOT NULL, action TEXT NOT NULL, digest TEXT NOT NULL, result_id TEXT,
      created_at TEXT NOT NULL, PRIMARY KEY(workspace_id, mutation_id)
    );`);
  installTeamWorkflowProgress(db);
}

function authorize(store: StudioStore, credential: string, input: TeamWorkflowPlanRequest): void {
  try {
    const actor = requireTeamProjectCapability(store.db, credential, input.projectId, 'read');
    if (actor.workspaceId !== input.workspaceId || actor.id !== input.expectedMemberId) return denied();
    if (input.operation.action === 'read') return;
    if (actor.role !== 'owner' && actor.role !== 'admin') return denied();
    requireTeamProjectCapability(store.db, credential, input.projectId, 'accept_plan');
    requireTeamProjectCapability(store.db, credential, input.projectId, 'manage_task');
  } catch { denied(); }
}

function checkCard(store: StudioStore, projectId: string, input: CardBinding) {
  const card = store.db.prepare(`SELECT column_id FROM cards WHERE id = ? AND project_id = ? AND content_revision = ?
    AND archived_at IS NULL AND completed_at IS NULL`).get(input.cardId, projectId, input.revision) as { column_id: string } | undefined;
  if (!card) return changed();
  if (busyCards(store.db, new Set([input.cardId])) || store.db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) c
    WHERE w.project_id = ? AND w.state IN ('running','paused') AND c.value = ? LIMIT 1`).get(projectId, input.cardId)) return locked();
  return card.column_id;
}

/** One lookup for a board page or an entire apply. Never expose the local
 * workflow's identity, instructions or state to another member. */
export function workflowBoundCards(db: Database.Database, projectId: string, ids: readonly string[]): Set<string> {
  if (!ids.length) return new Set();
  const result = db.prepare(`WITH visible(id) AS (
      SELECT id FROM cards WHERE project_id = @projectId AND archived_at IS NULL
        AND id IN (SELECT value FROM json_each(@ids))
    )
    SELECT card_id FROM team_workflow_bindings WHERE card_id IN (SELECT id FROM visible)
    UNION SELECT c.value FROM workflows w, json_each(w.card_ids_json) c
      WHERE w.project_id = @projectId AND w.state NOT IN ('done','cancelled') AND c.value IN (SELECT id FROM visible)`)
    .pluck().all({ projectId, ids: JSON.stringify(ids) }) as string[];
  return new Set(result);
}

function apply(store: StudioStore, scope: PlanScope, plan: PlanDetail, command: Extract<Command, { action: 'apply' }>) {
  const { db } = store;
  const { projectId } = scope;
  const { tasks } = plan.plan;
  if (command.bindings.length !== tasks.length) return invalidPlan();
  const safeColumn = db.prepare('SELECT 1 FROM columns WHERE project_id = ? AND id = ? AND auto_start = 0');
  if (!safeColumn.get(projectId, command.columnId) ||
    tasks.some(task => task.steps.some(step => !safeColumn.get(projectId, step.columnId)))) return changed();
  const taken = workflowBoundCards(db, projectId, command.bindings.flatMap(item => item ? [item.cardId] : []));
  const cards = tasks.map((task, i) => {
    const binding = command.bindings[i];
    if (binding) {
      checkCard(store, projectId, binding);
      if (taken.has(binding.cardId)) return locked();
      return { cardId: binding.cardId, step: 0 };
    }
    const card = store.createCard({ projectId, columnId: command.columnId, title: task.title, description: task.description });
    return { cardId: card.id, step: 0 };
  });
  const targets = new Map(tasks.map((task, i) => [task.id, cards[i]!.cardId]));
  // Existing prerequisites and their proof remain intact. Newly added edges must pass the same
  // cycle and fan-in checks as a single reorder, including all earlier inserts in this transaction.
  const existing = runDependencyRows(store, cards.map(item => item.cardId));
  const created = new Map<string, string[]>();
  const refresh = db.prepare(`UPDATE cards SET ${WORK_CHANGED}, updated_at = ?
    WHERE id = ? AND project_id = ?`);
  for (const task of tasks) {
    const child = targets.get(task.id)!;
    let amended = false;
    for (const parent of task.after) {
      const prerequisite = targets.get(parent)!;
      if (existing.some(row => row.child_card_id === child && row.prerequisite_id === prerequisite)) continue;
      try { validateCardRunDependencyAddition(store, child, prerequisite); }
      catch (reason) {
        if (reason instanceof Error && reason.message === TEAM_ORDER_CYCLE) throw reason;
        return changed();
      }
      insertManualRunDependency(store, child, prerequisite);
      created.set(child, [...(created.get(child) ?? []), prerequisite]);
      amended = true;
    }
    if (amended) refresh.run(new Date().toISOString(), child, projectId);
  }
  return { cards, created };
}

/** A separate workflow may already be using this exact confirmation. Only
 * resetting or archiving the producer checks this. Stopping a consumer or
 * withdrawing access must remain possible. */
function activeWorkflowConsumer(db: Database.Database, { workspaceId, projectId }: PlanScope,
  planId: string, cardId: string | null = null) {
  // Match the active-project index. A reservation has not received a handoff.
  return db.prepare(`SELECT 1 FROM team_member_runs r
    WHERE r.project_id=@projectId AND r.workspace_id=@workspaceId
      AND r.state IN ('reserved','dispatching','running') AND r.state<>'reserved'
      AND EXISTS (
        SELECT 1 FROM team_workflow_handoffs h JOIN team_workflow_confirmations s
          ON s.plan_id=h.plan_id AND s.card_id=h.card_id AND s.confirmation=h.confirmation AND s.step=s.total
        WHERE h.run_id=r.id AND h.plan_id=@planId AND (@cardId IS NULL OR h.card_id=@cardId)
      ) LIMIT 1`).get({ workspaceId, projectId, planId, cardId });
}

function changeStep(store: StudioStore, credential: string, scope: PlanScope, plan: PlanDetail,
  command: Extract<Command, { action: 'advance' | 'confirm' | 'restart' }>, hosted: boolean) {
  const { projectId } = scope;
  const from = checkCard(store, projectId, command.card);
  const index = plan.cards.findIndex(item => item.cardId === command.card.cardId);
  const position = plan.cards[index];
  const task = plan.plan.tasks[index];
  const progress = position?.progress;
  let firstSelection: (() => void) | undefined;
  if (!position || !task || !progress || position.step !== command.step || progress.cardRevision !== command.card.revision
    || (command.stepRevision !== undefined && command.stepRevision !== progress.revision)) return changed();
  const safeColumn = store.db.prepare('SELECT 1 FROM columns WHERE project_id=? AND id=? AND auto_start=0');
  if (command.action === 'restart') {
    // Drop the selected position, leaving the actual board and every other card in place.
    if (busyCards(store.db, new Set(plan.cards.map(item => item.cardId))) ||
      activeWorkflowConsumer(store.db, scope, plan.id, position.cardId)) return locked();
    position.step = 0;
  } else {
    if (progress.state === 'stale' || (position.step > 0 && task.steps[position.step - 1]?.columnId !== from)) return changed();
    // A human-only receipt is valid for this workflow action, never for a launch.
    const manual = task.steps[position.step - 1]?.role === null;
    const gate = teamRunGate(store, projectId, position.cardId, hosted, manual || (command.action === 'advance' && position.step === 0));
    if (!gate.canStart) return locked();
    for (const parent of task.after) {
      const id = plan.cards[plan.plan.tasks.findIndex(item => item.id === parent)]!.cardId;
      if (!gate.dependencies.some(dep => dep.prerequisiteCardId === id && dep.source === 'plan')) return changed();
    }
    if (command.action === 'confirm') {
      if (progress.state !== 'selected' || !safeColumn.get(projectId, from)) return changed();
      if (progress.needsRun || progress.unchanged !== command.acceptedUnchanged) return locked();
      const step = task.steps[position.step - 1];
      if (manual) recordHumanInputs(store.db, gate, command.mutationId);
      if (step?.role && !stepRunProved(store, projectId, position.cardId, hosted, step, command.acceptedUnchanged)) return locked();
    } else {
      const step = task.steps[position.step];
      if (!step || (position.step === 0 ? progress.state !== 'waiting' : progress.state !== 'confirmed')
        || !safeColumn.get(projectId, step.columnId)) return changed();
      if (position.step === 0) firstSelection = () => bindInputSelection(store, projectId, gate, command.mutationId, from !== step.columnId);
      if (from !== step.columnId) {
        applyTeamBoardChange(store, credential, { workspaceId: scope.workspaceId, projectId,
          expectedMemberId: scope.expectedMemberId, action: 'move', mutationId: command.mutationId,
          columnId: step.columnId, cards: [{ ...command.card, from }] });
      }
      position.step++;
    }
  }
  recordStep(store.db, plan, position, scope.expectedMemberId, command.action, command.mutationId);
  const bindings = plan.cards.map(({ cardId, step }) => ({ cardId, step }));
  store.db.prepare('UPDATE team_workflow_plans SET cards_json=?, revision=revision+1 WHERE id=?')
    .run(JSON.stringify(bindings), plan.id);
  firstSelection?.();
  return plan.id;
}

function stepRunProved(store: StudioStore, projectId: string, cardId: string, hosted: boolean,
  step: PlanDetail['plan']['tasks'][number]['steps'][number], acceptingUnchanged?: true) {
  const previous = store.db.prepare('SELECT local_id,member_id FROM team_workflow_progress WHERE card_id=?')
    .get(cardId) as { local_id: string | null; member_id: string | null };
  const { local, member } = latestStepRuns(store.db, cardId);
  if (member && member !== previous.member_id) return matchesSelectedStep(store.db, member, cardId)
    && currentMemberEvidence(store, projectId, [{ id: member, cardId }], hosted,
      acceptingUnchanged && step.role === 'coding' ? member : undefined, true);
  return !step.instruction && !acceptingUnchanged && !!local && local !== previous.local_id &&
    provedHostStep(store.db, cardId, local, step.role === 'coding') && !basisSessionBlocker(store, local) &&
    !teamCoordinationBlocker(store, cardId, local);
}

/** Applied, these texts are card descriptions. The shared plan must not show them to anyone who may not read those. */
function withheld(plan: PlanDetail): PlanDetail {
  if (!plan.plan.tasks.some(task => task.description)) return plan;
  return { ...plan, descriptionsWithheld: true,
    plan: { ...plan.plan, tasks: plan.plan.tasks.map(task => ({ ...task, description: '' })) } };
}

function mutate(store: StudioStore, credential: string, scope: PlanScope, command: Command, hosted: boolean, readable: boolean) {
  const { db } = store;
  const { workspaceId, projectId } = scope;
  const add = (plan: PlanDetail['plan'], applied: ReturnType<typeof apply> | null) => {
    const cards = applied?.cards ?? null;
    const id = randomUUID();
    const count = db.prepare('SELECT count(*) AS n FROM team_workflow_plans WHERE project_id = ?').get(projectId) as { n: number };
    if (count.n >= libraryLimit) return invalidPlan();
    db.prepare(`INSERT INTO team_workflow_plans(id, workspace_id, project_id, revision, name, size, plan_json, cards_json)
      VALUES (?, ?, ?, 1, ?, ?, ?, ?)`).run(id, workspaceId, projectId, plan.name, plan.tasks.length,
      JSON.stringify(plan), cards && JSON.stringify(cards));
    if (cards) {
      const insert = db.prepare('INSERT INTO team_workflow_bindings (card_id, plan_id, after_json) VALUES (?, ?, ?)');
      const ids = new Map(plan.tasks.map((task, i) => [task.id, cards[i]!.cardId]));
      for (const task of plan.tasks) insert.run(ids.get(task.id), id, JSON.stringify(task.after.map(item => ids.get(item))));
      initializeProgress(db, id, plan, cards, applied!.created);
    }
    return id;
  };
  if (command.action === 'save') {
    const { plan, previous } = command;
    const column = db.prepare('SELECT 1 FROM columns WHERE project_id = ? AND id = ? AND auto_start = 0');
    const restricted = (text: string) => redactSensitiveText(text).redacted;
    if (restricted(plan.name) || plan.tasks.some(task => restricted(task.title) || restricted(task.description) ||
        task.steps.some(step => !column.get(projectId, step.columnId) || restricted(step.instruction)))) return invalidPlan();
    if (!previous) return add(plan, null);
    const old = detail(db, scope, previous.id);
    if (old.active || old.revision !== previous.revision) return changed();
    // Whoever did not see a text cannot mean to delete it.
    const kept = readable ? plan : { ...plan, tasks: plan.tasks.map(task => ({ ...task,
      description: task.description || (old.plan.tasks.find(item => item.id === task.id)?.description ?? '') })) };
    db.prepare('UPDATE team_workflow_plans SET revision = revision + 1, name = ?, size = ?, plan_json = ? WHERE id = ?')
      .run(plan.name, plan.tasks.length, JSON.stringify(kept), old.id);
    return old.id;
  }
  const plan = detail(db, scope, command.source.id);
  if (plan.revision !== command.source.revision ||
      plan.active !== (command.action !== 'apply' && command.action !== 'remove')) return changed();
  if (command.action === 'remove' || command.action === 'archive') {
    if (plan.active && (store.projectQueue(projectId).state !== 'off' ||
      busyCards(db, new Set(plan.cards.map(item => item.cardId))) || activeWorkflowConsumer(db, scope, plan.id))) return locked();
    // Drop the view only. Cards, dependency gates and history are independent project records.
    db.prepare('DELETE FROM team_workflow_plans WHERE id = ?').run(plan.id);
    return null;
  }
  if (projectPauseRequested(store, projectId) || store.projectQueue(projectId).state === 'running') return locked();
  if (command.action === 'apply') return add(plan.plan, apply(store, scope, plan, command));
  if (command.action === 'advance' || command.action === 'confirm' || command.action === 'restart')
    return changeStep(store, credential, scope, plan, command, hosted);
  return invalidPlan();
}

/** Authorize again even on retries. Receipts store only a digest, never a second copy of the brief. */
export function teamWorkflowPlans(store: StudioStore, credential: string, value: unknown, hosted = false): TeamPlanLibrary {
  const input = checkedPlanRequest(value);
  const { workspaceId, projectId, expectedMemberId: memberId, operation: op } = input;
  const { db } = store;
  const work = db.transaction((): TeamPlanLibrary => {
    authorize(store, credential, input);
    const readable = teamMemberHasProjectCapability(db, memberId, projectId, READ_DESCRIPTION);
    let select: string | null = null;
    let receipt: TeamPlanLibrary['receipt'] = null;
    if (op.action === 'read') select = op.select;
    else {
      const digest = createHash('sha256').update(JSON.stringify(input)).digest('hex');
      const previous = db.prepare('SELECT digest, result_id FROM team_workflow_commands WHERE workspace_id = ? AND mutation_id = ?')
        .get(workspaceId, op.mutationId) as { digest: string; result_id: string | null } | undefined;
      receipt = { mutationId: op.mutationId, repeated: !!previous };
      if (previous) {
        if (previous.digest !== digest) return changed();
        select = previous.result_id;
      } else {
        select = mutate(store, credential, input, op, hosted, readable);
        db.prepare(`INSERT INTO team_workflow_commands
          (workspace_id, project_id, mutation_id, actor_id, action, digest, result_id, created_at)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(workspaceId, projectId, op.mutationId, memberId,
          op.action, digest, select, new Date().toISOString());
      }
    }
    const rows = db.prepare(`SELECT id, revision, name, size, cards_json IS NOT NULL AS active
      FROM team_workflow_plans WHERE workspace_id = ? AND project_id = ? ORDER BY rowid DESC`).all(workspaceId, projectId) as Array<Omit<PlanSummary, 'active'> & { active: number }>;
    const entries = rows.map(row => ({ ...row, active: Boolean(row.active) }));
    if (receipt?.repeated && !entries.some(entry => entry.id === select)) select = null;
    let selected = select ? detail(db, input, select) : null;
    if (selected && !readable) {
      selected = withheld(selected);
      // The saved plan comes back as it was sent, with the texts this person wrote just now.
      if (op.action === 'save' && !receipt?.repeated) selected = { ...selected, plan: op.plan };
    }
    return { workspaceId, projectId, memberId, entries, selected, receipt,
      supportsConfirmedSteps: true };
  });
  return op.action === 'read' ? work() : work.immediate();
}
