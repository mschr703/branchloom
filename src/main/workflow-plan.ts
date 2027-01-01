import { createHash, randomUUID } from 'node:crypto';
import { realpathSync } from 'node:fs';
import type Database from 'better-sqlite3';
import type { StudioStore } from './store';
import type { AgentPreset, Column, Workflow, WorkflowStep } from '../shared/types';
import { resolveAgentLauncher } from './agent-launcher';
import { agentBrowserPolicy } from './agent-browser-policy';
import { agentCardMetadataEnabled } from './agent-card-metadata';
import { runRights } from '../shared/agent-run-rights';
import { claudeCommands } from './claude-commands';
import { projectCodexWorkflowAccess } from './project-agent-rights';
import { busyCards } from './team-coordination';
import { validateCardRunDependencyAddition } from './parallel-runs';
import { checkSplitOrder, splitOrder } from './run-dependency-query';
import { projectPauseRequested } from './project-pause';
import { openWorkflowRound } from './workflow-round-ledger';
import { directWorkflowLinks } from './workflow-card-link';
import { workflowPlanAgentReady, workflowPlanLevels, validateWorkflowPlan, type ApplyWorkflowPlan, type SavedWorkflowPlan, type SaveWorkflowPlan,
  type WorkflowPlan, type WorkflowPlanMember, type WorkflowPlanRef, type WorkflowPlanStep,
  type WorkflowProfileRequest, type WorkflowProfileReview } from '../shared/workflow-plan';

export function installWorkflowPlans(db: Database.Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS workflow_plans (
      id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
      revision INTEGER NOT NULL, plan_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workflow_plans_project ON workflow_plans(project_id);
    CREATE TABLE IF NOT EXISTS workflow_plan_members (
      workflow_id TEXT PRIMARY KEY REFERENCES workflows(id) ON DELETE CASCADE,
      run_id TEXT NOT NULL, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      name TEXT NOT NULL, task TEXT NOT NULL, instructions_json TEXT NOT NULL, after_json TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS workflow_plan_run ON workflow_plan_members(run_id);
    CREATE INDEX IF NOT EXISTS workflow_plan_card ON workflow_plan_members(card_id);
    CREATE TABLE IF NOT EXISTS workflow_plan_manual_results (
      workflow_id TEXT PRIMARY KEY REFERENCES workflow_plan_members(workflow_id) ON DELETE CASCADE,
      digest TEXT NOT NULL, confirmed_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workflow_plan_links (
      child TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      parent TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
      workflow_id TEXT REFERENCES workflow_plan_members(workflow_id) ON DELETE SET NULL,
      generation INTEGER NOT NULL, PRIMARY KEY(child, parent)
    );
    CREATE INDEX IF NOT EXISTS workflow_plan_link_owners ON workflow_plan_links(workflow_id);
    CREATE VIEW IF NOT EXISTS workflow_active_links AS
      SELECT l.child, l.parent FROM workflow_plan_links l
      JOIN workflow_plan_members m ON m.workflow_id=l.workflow_id AND m.card_id=l.child
      JOIN workflows w ON w.id=m.workflow_id AND w.state NOT IN ('done','cancelled');
    CREATE TRIGGER IF NOT EXISTS workflow_cancelled_final BEFORE UPDATE OF state ON workflows
      WHEN OLD.state = 'cancelled' AND NEW.state <> OLD.state
      BEGIN SELECT RAISE(ABORT, 'Cancelled workflow cannot be resumed'); END;
    CREATE TABLE IF NOT EXISTS workflow_template_profiles (
      plan_id TEXT PRIMARY KEY REFERENCES workflow_plans(id) ON DELETE CASCADE, digest TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS workflow_plan_step_profiles (
      workflow_id TEXT NOT NULL REFERENCES workflow_plan_members(workflow_id) ON DELETE CASCADE,
      step_index INTEGER NOT NULL, digest TEXT NOT NULL, PRIMARY KEY (workflow_id, step_index)
    );
  `);
}

interface PlanRow { id: string; project_id: string; revision: number; plan_json: string }
function read(row: PlanRow): SavedWorkflowPlan {
  const raw = JSON.parse(row.plan_json);
  const plan = validateWorkflowPlan(raw, { allowUnassigned: true });
  const importedCards = raw.importedCards as SavedWorkflowPlan['importedCards'];
  return { ...plan, id: row.id, projectId: row.project_id, revision: row.revision,
    ...(importedCards?.length && { importedCards }) };
}

export function workflowPlans(store: StudioStore, projectId: string): SavedWorkflowPlan[] {
  const profiles = profileReader(store, projectId);
  const rows = store.db.prepare(`SELECT t.*, p.digest FROM workflow_plans t
    LEFT JOIN workflow_template_profiles p ON p.plan_id = t.id WHERE project_id = ? ORDER BY t.rowid DESC`)
    .all(projectId) as (PlanRow & { digest: string | null })[];
  return rows.map(row => {
    const plan = read(row);
    // Keep stale and historical templates editable. Never bless the current configuration on a read.
    try { if (templateMatches(checkReferences(profiles, plan), row.digest)) return plan; }
    catch { /* Missing columns or profiles also need review. */ }
    return { ...plan, profileReviewRequired: true };
  });
}

function current(store: StudioStore, ref: WorkflowPlanRef) {
  const row = store.db.prepare('SELECT * FROM workflow_plans WHERE project_id = ? AND id = ?')
    .get(ref.projectId, ref.id) as PlanRow | undefined;
  if (!row || row.revision !== ref.revision) throw new Error('Workflow template changed or removed. Reload and review it.');
  return read(row);
}

const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const changed = 'Prüfe das geänderte Profil unter „Übernommene Abläufe“. Bestätige es für diesen Schritt oder stelle die vorherigen Einstellungen wieder her.';

function agentDigest(agent: AgentPreset) {
  try {
    const launcher = resolveAgentLauncher(agent.command);
    const target = launcher && [realpathSync.native(launcher.executable), ...launcher.prefixArgs.map(path => realpathSync.native(path))];
    return hash([agent.id, agent.kind, agent.role ?? null, agent.command, target, agent.args, agent.model, agent.enabled]);
  } catch { throw new Error('Check the executable in the agent settings.'); }
}

/** Reuse lookups only within one read or transaction. Neither the arguments nor paths enter a receipt. */
export function profileReader(store: StudioStore, projectId: string) {
  const project = store.project(projectId);
  const mode = projectCodexWorkflowAccess(store, projectId).mode, commands = claudeCommands(store.db, projectId).allowed;
  const browser = agentBrowserPolicy(store, projectId);
  const browserOrigin = browser.enabled ? browser.origin : null;
  const editMetadata = agentCardMetadataEnabled(store, projectId);
  const agents = new Map(store.agents().map(agent => [agent.id, agent]));
  const columns = new Map<string, Column>();
  const digests = new Map<string, string>();
  return (step: WorkflowPlanStep | WorkflowStep): WorkflowProfileReview | null => {
    const column = columns.get(step.columnId) ?? store.column(step.columnId);
    if (column.projectId !== projectId) throw new Error('Column belongs to another project.');
    columns.set(column.id, column);
    if (!step.agentId) {
      if ('role' in step && (step.role || step.unassigned)) throw new Error('Choose an enabled preset for this role.');
      return null;
    }
    const agent = agents.get(step.agentId);
    if (!agent?.enabled || ('role' in step && (agent.role ?? null) !== step.role))
      throw new Error('Choose an enabled preset for this role.');
    if (!workflowPlanAgentReady(agent))
      throw new Error('Custom workflow profiles need a {prompt} argument to receive the task.');
    const base = digests.get(agent.id) ?? agentDigest(agent);
    digests.set(agent.id, base);
    const inherits = column.agentId === agent.id;
    const model = ('model' in step ? step.model : null) ?? (inherits ? column.model : null) ?? agent.model;
    const effort = ('effort' in step ? step.effort : null) ?? (inherits ? column.effort : null);
    const access = agent.kind === 'codex' ? mode : runRights(agent, commands).type === 'commands' ? 'commands' : null;
    const digest = hash(['plan-step-v1', projectId, project.path, column.id, base, model, effort, access, browserOrigin, editMetadata,
      step.requireApproval, !!step.useWorktree, 'qualityReview' in step && !!step.qualityReview]);
    return { digest, name: agent.name, kind: agent.kind, role: agent.role ?? null, model, effort, access,
      browserOrigin, editMetadata, argumentCount: agent.args.length };
  };
}

function checkReferences(profiles: ReturnType<typeof profileReader>, plan: WorkflowPlan) {
  return new Map(plan.tasks.map(task => [task.id, task.steps.map(step => profiles(step)?.digest ?? null)]));
}

function templateMatches(bindings: Map<string, (string | null)[]>, saved: string | null | undefined) {
  return saved ? saved === hash([...bindings]) : [...bindings.values()].every(steps => steps.every(digest => !digest));
}

function profileChange(store: StudioStore, workflow: Workflow) {
  const step = workflow.steps[workflow.currentStep];
  if (!workflow.plan || !step?.agentId) return null;
  const current = profileReader(store, workflow.projectId)(step)!;
  const previous = store.db.prepare('SELECT digest FROM workflow_plan_step_profiles WHERE workflow_id = ? AND step_index = ?')
    .pluck().get(workflow.id, workflow.currentStep) as string | undefined;
  if (previous === current.digest) return null;
  const digest = hash([workflow.id, workflow.currentStep, step.id, workflow.updatedAt, workflow.state, previous, current]);
  return { current, review: { ...current, digest } };
}

export function assertWorkflowPlanProfile(store: StudioStore, workflow: Workflow) {
  if (profileChange(store, workflow)) throw new Error(changed);
}

/** Only rebind the current applied step. Never release a haltpoint, approve it or launch a process. */
export function confirmWorkflowPlanProfile(store: StudioStore, input: WorkflowProfileRequest): WorkflowProfileReview | null {
  if (!input || !['preview', 'confirm'].includes(input.action) || typeof input.workflowId !== 'string')
    throw new Error('Invalid workflow profile request.');
  const work = store.db.transaction(() => {
    const flow = store.workflow(input.workflowId);
    if (!flow.plan || flow.projectId !== input.projectId || flow.updatedAt !== input.updatedAt ||
      flow.currentStep !== input.stepIndex || !flow.steps[input.stepIndex]?.agentId ||
      (flow.state !== 'paused' && flow.state !== 'draft')) throw new Error(changed);
    const next = profileChange(store, flow);
    if (input.action === 'preview') return next?.review ?? null;
    if (!next || input.confirmed !== true || input.digest !== next.review.digest ||
      busyCards(store.db, new Set(flow.cardIds))) throw new Error(changed);
    store.db.prepare(`INSERT INTO workflow_plan_step_profiles(workflow_id, step_index, digest) VALUES (?, ?, ?)
      ON CONFLICT(workflow_id, step_index) DO UPDATE SET digest = excluded.digest`)
      .run(flow.id, flow.currentStep, next.current.digest);
    // A previous approval was granted to different launch settings. Require a new, separate action.
    store.db.prepare('DELETE FROM workflow_step_approvals WHERE workflow_id = ? AND step_index = ?')
      .run(flow.id, flow.currentStep);
    const stamp = new Date(Math.max(Date.now(), Date.parse(flow.updatedAt) + 1)).toISOString();
    store.db.prepare('UPDATE workflows SET updated_at = ? WHERE id = ?').run(stamp, flow.id);
    store.db.prepare('DELETE FROM workflow_start_errors WHERE workflow_id = ? AND message = ?').run(flow.id, changed);
    return null;
  });
  return input.action === 'preview' ? work() : work.immediate();
}

export function saveWorkflowPlan(store: StudioStore, input: SaveWorkflowPlan): SavedWorkflowPlan {
  return store.db.transaction(() => {
    store.project(input.projectId);
    const plan = validateWorkflowPlan(input.plan);
    const profiles = checkReferences(profileReader(store, input.projectId), plan);
    const previous = input.previous === null ? null : current(store, { ...input.previous, projectId: input.projectId });
    const id = previous?.id ?? randomUUID();
    const revision = (previous?.revision ?? 0) + 1;
    // Renderer input can neither introduce nor replace a card suggestion. Retain it only for the same task.
    const retained = previous?.importedCards?.filter(link => plan.tasks.some(task => task.id === link.taskId));
    const saved = retained?.length ? { ...plan, importedCards: retained } : plan;
    if (previous) store.db.prepare('UPDATE workflow_plans SET revision = ?, plan_json = ? WHERE id = ?')
      .run(revision, JSON.stringify(saved), id);
    else store.db.prepare('INSERT INTO workflow_plans (id, project_id, revision, plan_json) VALUES (?, ?, ?, ?)')
      .run(id, input.projectId, revision, JSON.stringify(plan));
    store.db.prepare(`INSERT INTO workflow_template_profiles(plan_id, digest) VALUES (?, ?)
      ON CONFLICT(plan_id) DO UPDATE SET digest = excluded.digest`).run(id, hash([...profiles]));
    return { ...saved, id, revision, projectId: input.projectId };
  }).immediate();
}

export function deleteWorkflowPlan(store: StudioStore, input: WorkflowPlanRef): void {
  store.db.transaction(() => {
    current(store, input);
    store.db.prepare('DELETE FROM workflow_plans WHERE project_id = ? AND id = ?').run(input.projectId, input.id);
  }).immediate();
}

export function workflowPlanMember(db: Database.Database, workflowId: string): WorkflowPlanMember | undefined {
  const row = db.prepare(`SELECT run_id, name, task, instructions_json, after_json FROM workflow_plan_members
    WHERE workflow_id = ?`).get(workflowId) as {
      run_id: string; name: string; task: string; instructions_json: string; after_json: string;
    } | undefined;
  return row && { runId: row.run_id, name: row.name, task: row.task,
    instructions: JSON.parse(row.instructions_json), after: JSON.parse(row.after_json) };
}

/** Apply a specific revision in one transaction. No runner, auto-start hook or queue pump is invoked. */
export function applyWorkflowPlan(store: StudioStore, input: ApplyWorkflowPlan): string {
  return store.db.transaction(() => {
    const plan = current(store, input);
    const { projectId, requestId } = input;
    if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,100}$/.test(requestId)
      || store.db.prepare('SELECT 1 FROM workflow_plan_members WHERE run_id = ?').get(requestId))
      throw new Error('Invalid or already applied workflow request.');
    const profiles = checkReferences(profileReader(store, projectId), plan);
    const saved = store.db.prepare('SELECT digest FROM workflow_template_profiles WHERE plan_id = ?').pluck().get(plan.id);
    if (!templateMatches(profiles, saved as string | undefined))
      throw new Error('Prüfe die Profilzuordnung und speichere die Vorlage vor der Übernahme erneut.');
    if (!Array.isArray(input.bindings) || input.bindings.length !== plan.tasks.length)
      throw new Error('Confirm every task.');
    if (busyCards(store.db, new Set(input.bindings.flatMap(item => item?.card?.id ? [item.card.id] : []))))
      throw new Error('Wait until the selected cards are free.');
    const snapshot = store.snapshot(projectId);
    const start = snapshot.columns.find(column => column.name.trim().toLowerCase() === 'to do') ?? snapshot.columns[0];
    if (!start) throw new Error('Project needs a board column.');
    const busy = new Set(snapshot.workflows.filter(flow => flow.state !== 'done' && flow.state !== 'cancelled' && !flow.queueSkip).flatMap(flow => flow.cardIds));
    for (const session of store.runningSessionsForProject(projectId)) busy.add(session.cardId);
    const before = splitOrder(store.db, projectId);
    const members = new Map(plan.tasks.map(task => {
      const match = input.bindings.find(binding => binding?.taskId === task.id);
      if (!match) throw new Error('Missing workflow task.');
      const card = match.card === null
        ? store.createCard({ projectId, columnId: start.id, title: task.title, description: task.description })
        : store.card(match.card.id);
      if (card.projectId !== projectId || busy.has(card.id) || card.archivedAt || card.completedAt
        || (match.card && match.card.updatedAt !== card.updatedAt))
        throw new Error('Choose a distinct, current and available card from this project for each task.');
      busy.add(card.id);
      const workflow = store.createWorkflow({ projectId, name: plan.name + ' · ' + task.title, cardIds: [card.id],
        steps: task.steps.map(step => ({ id: randomUUID(), columnId: step.columnId, agentId: step.agentId ?? null,
          requireApproval: step.requireApproval, useWorktree: step.useWorktree === true })) });
      return [task.id, { card, workflow }] as const;
    }));
    // Retain the original direct link and its QA history. The applied route owns this pair only
    // while the child is unfinished. Never infer consent from matching card IDs.
    const reuse = input.reuseLinks ?? [];
    const conflict = 'Eine Verbindung hat sich geändert. Prüfe die Reihenfolge und bestätige sie erneut.';
    if (!Array.isArray(reuse) || reuse.length > plan.tasks.length * 8 || (!!reuse.length && (input.confirmReuse !== true ||
      projectPauseRequested(store, projectId) || openWorkflowRound(store.db, projectId) ||
      store.projectQueue(projectId).state === 'running'))) throw Error(conflict);
    const editable = reuse.length ? directWorkflowLinks(store, projectId, true) : [];
    const borrowed = new Set<string>();
    for (const link of reuse) {
      if (!link || typeof link.stamp !== 'string' || !editable.some(edge =>
        edge.firstId === link.firstId && edge.nextId === link.nextId && edge.revision === link.revision && edge.stamp === link.stamp)
        || borrowed.has(link.stamp)) throw Error(conflict);
      borrowed.add(link.stamp);
    }
    // Persist the generation even after a draft is discarded. A second window cannot replay its old review.
    const hold = store.db.prepare(`INSERT INTO workflow_plan_links (workflow_id, child, parent, generation) VALUES (?,?,?,1)
      ON CONFLICT(child,parent) DO UPDATE SET workflow_id=excluded.workflow_id, generation=generation+1`);
    const insert = store.db.prepare(`INSERT INTO workflow_plan_members
      (workflow_id, run_id, card_id, name, task, instructions_json, after_json) VALUES (?, ?, ?, ?, ?, ?, ?)`);
    const freeze = store.db.prepare('INSERT INTO workflow_plan_step_profiles(workflow_id, step_index, digest) VALUES (?, ?, ?)');
    // Parent rows must exist while checking a child, even if the author added them later.
    // Otherwise an existing board dependency can close a cycle through an unresolvable plan edge.
    for (const task of workflowPlanLevels(plan.tasks).flat()) {
      const { card, workflow } = members.get(task.id)!;
      const existing: string[] = [];
      let added = 0;
      const after = task.after.map(id => {
        const previous = members.get(id)!;
        const link = reuse.find(item => item.firstId === previous.card.id && item.nextId === card.id);
        if (link) {
          if (!borrowed.delete(link.stamp!)) throw Error(conflict);
          existing.push(previous.card.id);
        } else validateCardRunDependencyAddition(store, card.id, previous.card.id, added++);
        return previous.workflow.id;
      });
      insert.run(workflow.id, requestId, card.id, plan.name, task.title,
        JSON.stringify(task.steps.map(step => step.instruction)), JSON.stringify(after));
      for (const id of existing) hold.run(workflow.id, card.id, id);
      profiles.get(task.id)!.forEach((digest, index) => {
        if (digest) freeze.run(workflow.id, index, digest);
      });
    }
    if (borrowed.size) throw Error(conflict);
    // Several parents for the same task may together exceed the limit after a split.
    if (before) checkSplitOrder(store.db, projectId, { before });
    return requestId;
  }).immediate();
}

export function discardWorkflowPlanRun(store: StudioStore, input: { projectId: string; runId: string }): string {
  return store.db.transaction(() => {
    const ids = store.db.prepare('SELECT workflow_id FROM workflow_plan_members WHERE run_id = ?')
      .all(input.runId) as Array<{ workflow_id: string }>;
    if (!ids.length || store.projectQueue(input.projectId).state !== 'off'
      || ids.some(row => store.workflow(row.workflow_id).projectId !== input.projectId))
      throw new Error('Select a draft from this project and turn the queue off first.');
    if (busyCards(store.db, new Set(ids.flatMap(row => store.workflow(row.workflow_id).cardIds))))
      throw new Error('Wait until the selected cards are free.');
    store.db.prepare('DELETE FROM workflow_plan_members WHERE run_id = ?').run(input.runId);
    for (const row of ids) store.deleteDraftWorkflow(row.workflow_id);
    return input.runId;
  }).immediate();
}
