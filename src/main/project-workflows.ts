import { randomUUID } from 'node:crypto';
import type { ProjectSnapshot, Workflow } from '../shared/types';
import { PLAN_LIMITS, validateWorkflowPlan, type SavedWorkflowPlan, type WorkflowPlan } from '../shared/workflow-plan';
import { runDependencyRows } from './parallel-runs';
import { openWorkflowDependencies } from './workflow-plan-dependencies';
import { UNMAPPED_COLUMN, type PackageLink, type PackageTemplate, type ProjectPackage } from './project-package';
import type { StudioStore } from './store';

/** Only the template text, role, column and graph are portable. Even task identifiers can
 * originate in an application of an older template, so use package-local references. */
function portable(plan: WorkflowPlan, columns: Set<string>): WorkflowPlan {
  const keys = new Map(plan.tasks.map((task, i) => [task.id, 'task-' + (i + 1)]));
  return validateWorkflowPlan({ name: plan.name, tasks: plan.tasks.map(task => ({
    id: keys.get(task.id), title: task.title, description: task.description,
    after: task.after.map(id => keys.get(id)),
    steps: task.steps.map(step => ({
      columnId: columns.has(step.columnId) ? step.columnId : UNMAPPED_COLUMN,
      role: step.role, instruction: step.instruction, requireApproval: step.requireApproval,
      ...(step.agentId || step.role || step.unassigned ? { unassigned: true } : {}),
    })),
  })) }, { allowUnassigned: true });
}

export function exportProjectWorkflows(store: StudioStore, snapshot: ProjectSnapshot) {
  const columns = new Set(snapshot.columns.map(column => column.id));
  const cards = new Map(snapshot.cards.map(card => [card.id, card]));
  const roles = new Map(snapshot.agents.map(agent => [agent.id, agent.role ?? null]));
  const trashed = new Set(store.db.prepare(`SELECT t.card_id FROM local_card_trash t JOIN cards c ON c.id=t.card_id
    WHERE c.project_id=?`).pluck().all(snapshot.project.id) as string[]);
  const links = new Map<string, PackageLink>();
  // A card in the trash stays out of the package and takes its links and workflow places with it.
  const connect = (firstId: string, nextId: string) => {
    if (cards.has(firstId) && cards.has(nextId)) links.set(JSON.stringify([firstId, nextId]), { firstId, nextId });
  };
  // Split and board provenance stays local. Keep its blocking order as ordinary card links,
  // including direct links temporarily held by an applied plan.
  for (const edge of runDependencyRows(store, [...cards.keys()], true))
    connect(edge.prerequisite_id, edge.child_card_id);
  for (const edge of openWorkflowDependencies(store.db, snapshot.project.id, new Set([...cards.keys(), ...trashed])))
    connect(edge.prerequisiteCardId, edge.childCardId);

  const templates: PackageTemplate[] = [];
  const unbound = new Map<string, PackageTemplate>();
  const recorded = new Set<string>();
  const rows = store.db.prepare('SELECT plan_json FROM workflow_plans WHERE project_id=? ORDER BY rowid')
    .pluck().all(snapshot.project.id) as string[];
  for (const json of rows) {
    const raw = JSON.parse(json) as SavedWorkflowPlan;
    const plan = validateWorkflowPlan(raw, { allowUnassigned: true });
    const suggestions = new Map(raw.importedCards?.map(item => [item.taskId, item.cardId]));
    const template = { plan: portable(plan, columns), cards: plan.tasks.map(task => {
      const id = suggestions.get(task.id);
      return id && cards.has(id) ? id : null;
    }) };
    templates.push(template);
    if (template.cards.every(id => !id)) unbound.set(JSON.stringify(template.plan), template);
    else recorded.add(JSON.stringify(template));
  }

  // Group the immutable applied routes in original author order, even after the source
  // template was edited or deleted. Never export the member workflows as independent jobs.
  const groups = new Map<string, Workflow[]>();
  const byId = new Map(snapshot.workflows.map(workflow => [workflow.id, workflow]));
  const order = store.db.prepare(`SELECT w.id FROM workflows w JOIN workflow_plan_members m ON m.workflow_id=w.id
    WHERE w.project_id=? ORDER BY w.rowid`).pluck().all(snapshot.project.id) as string[];
  for (const id of order) {
    const flow = byId.get(id)!;
    const run = flow.plan!.runId;
    const members = groups.get(run) ?? [];
    members.push(flow);
    groups.set(run, members);
  }
  for (const members of groups.values()) {
    if (members.some(flow => flow.state === 'cancelled')) continue;
    const name = members[0]!.plan!.name;
    const tasks = members.map(flow => {
      const member = flow.plan!;
      const id = flow.cardIds[0]!, card = cards.get(id);
      if ((!card && !trashed.has(id)) || flow.cardIds.length !== 1 || member.name !== name || member.instructions.length !== flow.steps.length)
        throw Error('Prüfe die Karten und Schrittaufträge des übernommenen Ablaufs.');
      return { id: flow.id, title: member.task, after: member.after,
        // Existing cards keep their full text separately even when it exceeds the template limit.
        description: card && card.description.length <= PLAN_LIMITS.description ? card.description : '',
        steps: flow.steps.map((step, index) => ({
          columnId: step.columnId, role: step.agentId ? roles.get(step.agentId) ?? null : null,
          instruction: member.instructions[index]!, requireApproval: step.requireApproval,
          ...(step.agentId ? { unassigned: true as const } : {}),
        })) };
    });
    const template = { plan: portable({ name, tasks }, columns), cards: members.map(flow => cards.has(flow.cardIds[0]!) ? flow.cardIds[0]! : null) };
    const exact = JSON.stringify(template);
    if (recorded.has(exact)) continue;
    recorded.add(exact);
    const key = JSON.stringify(template.plan);
    const match = unbound.get(key);
    if (match) {
      match.cards = template.cards;
      unbound.delete(key);
    } else templates.push(template);
  }
  const workflows = snapshot.workflows.filter(item => !item.plan && item.state !== 'cancelled')
    .map(item => ({ name: item.name, cardIds: item.cardIds.filter(id => !trashed.has(id)),
      steps: item.steps.map(step => ({ columnId: step.columnId, requireApproval: step.requireApproval })) }))
    .filter(item => item.cardIds.length);
  return { workflows, templates, links: [...links.values()] };
}

/** Called only inside the new project's import transaction, after graph validation.
 * No runs, grants, approvals, profile digests or workflow progress are created. */
export function importProjectWorkflows(store: StudioStore, projectId: string, data: ProjectPackage,
  columns: Map<string, string>, cards: Map<string, string>, stamp: string): void {
  const link = store.db.prepare('INSERT INTO card_run_dependencies (child_card_id, prerequisite_card_id, created_at) VALUES (?,?,?)');
  for (const edge of data.links) link.run(cards.get(edge.nextId), cards.get(edge.firstId), stamp);
  const insert = store.db.prepare('INSERT INTO workflow_plans (id, project_id, revision, plan_json) VALUES (?,?,1,?)');
  for (const { plan, cards: suggestions } of data.templates) {
    const ids = new Map(plan.tasks.map(task => [task.id, randomUUID()]));
    const tasks = plan.tasks.map(task => ({ ...task, id: ids.get(task.id)!, after: task.after.map(id => ids.get(id)!),
      steps: task.steps.map(step => ({ ...step, columnId: columns.get(step.columnId) ?? UNMAPPED_COLUMN })) }));
    const importedCards = tasks.flatMap((task, index) => {
      const id = suggestions[index];
      return id ? [{ taskId: task.id, cardId: cards.get(id)! }] : [];
    });
    insert.run(randomUUID(), projectId, JSON.stringify({ name: plan.name, tasks, ...(importedCards.length && { importedCards }) }));
  }
}
