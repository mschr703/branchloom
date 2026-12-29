import { createHash } from 'node:crypto';
import { planDepths, taskLayers, TASK_SOURCE_LIMIT, type SectionContent, type TaskRequest } from '../shared/idea-task-plan';
import type { PlanningScope, ProjectPlanningState } from '../shared/project-planning';
import { placeOf } from './idea-task-plan-recovery';
import { withheldCardDescription } from './team-card-brief';
import { checkedPlanningDraft } from './idea-task-content';
import type { StudioStore } from './store';

type SectionRequest = Extract<TaskRequest, { action: 'taskSection' }>;
const hash = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');
function asId(key: string) {
  return [key.slice(0, 8), key.slice(8, 12), '8' + key.slice(13, 16), '8' + key.slice(17, 20), key.slice(20, 32)].join('-');
}
// Task keys are generated afresh by some planners. Titles are unique within a plan.
// Include the original idea IDs, independently of click order and revision. Legacy
// approvals without source IDs conservatively match the same title in this membership.
export const transferOrigin = (ids?: string[]) => ids ? hash([...ids].sort()) : '';
export const transferItem = (place: string[], card: { title: string }) =>
  hash([place, card.title.trim().normalize('NFKC').toLowerCase()]);
const invalid = 'Invalid planning section.';

function checked(section: SectionContent): SectionContent {
  if (!section || !planDepths.includes(section.depth) || typeof section.text !== 'string' ||
    section.text.length > TASK_SOURCE_LIMIT || section.text.includes('\0')) throw Error(invalid);
  const plan = checkedPlanningDraft(section.plan);
  if (!plan.tasks.length || withheldCardDescription(section.text)) throw Error(invalid);
  return { text: section.text, depth: section.depth, plan };
}

/** Only after a fresh authorized inventory read. Never send these snapshots to the team or a model. */
export function taskSections(store: StudioStore, scope: PlanningScope,
  sources: NonNullable<ProjectPlanningState['taskSources']>, request?: SectionRequest, checkPlan?: SectionContent['plan']) {
  const db = store.db, place = placeOf(scope);
  const owner = hash(place), taskSelection = hash([place, [...sources].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)]);
  if (request && request.selection !== taskSelection) throw Error(invalid);
  const exists = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const identity = (plan: SectionContent['plan']) => asId(hash([taskSelection,
    taskLayers(plan.tasks).flat().filter(task => !task.later)]));
  const link = exists('task_plan_bindings') ? db.prepare(`SELECT 1 FROM task_plan_bindings
    WHERE project_id=? AND workspace_id=? AND member_id=? AND plan_id=?`) : undefined;
  const origin = transferOrigin(sources.map(source => source.id));
  const item = exists('task_plan_items') ? db.prepare("SELECT 1 FROM task_plan_items WHERE identity=? AND (origin=? OR origin='')") : undefined;
  function lookup(plan: SectionContent['plan']) {
    const transferId = identity(plan);
    const reserved = plan.tasks.filter(task => item?.get(transferItem(place, task), origin)).map(task => task.key);
    return { transferId, bound: !!link?.get(...place, transferId), reserved };
  }
  let taskIdentity = checkPlan && lookup(checkedPlanningDraft(checkPlan));
  let taskSavedId: string | undefined;
  if (request?.operation === 'save') {
    if (request.confirmed !== true) throw Error(invalid);
    const section = checked(request.section);
    const label = section.plan.stage || section.plan.tasks[0]!.title;
    db.exec(`CREATE TABLE IF NOT EXISTS idea_task_sections (
      owner TEXT NOT NULL, transfer_id TEXT NOT NULL, selection TEXT NOT NULL, id TEXT NOT NULL UNIQUE, label TEXT NOT NULL, count INTEGER NOT NULL, data TEXT NOT NULL,
      PRIMARY KEY (selection, id))`);
    // Different draft settings and deferred tasks may describe the very same transfer.
    const wire = JSON.stringify(section);
    taskSavedId = asId(hash([taskSelection, wire]));
    const savedTransfer = identity(section.plan);
    db.prepare(`INSERT OR IGNORE INTO idea_task_sections (owner,transfer_id,selection,id,label,count,data)
      VALUES (?,?,?,?,?,?,?)`).run(owner, savedTransfer, taskSelection, taskSavedId, label, section.plan.tasks.length, wire);
    if (db.prepare('SELECT data FROM idea_task_sections WHERE selection=? AND id=?').pluck().get(taskSelection, taskSavedId) !== wire)
      throw Error(invalid);
  }
  if (!exists('idea_task_sections')) {
    if (request) throw Error(invalid);
    return { taskSelection, taskIdentity, taskSections: [] };
  }
  let taskSection: SectionContent | undefined;
  if (request?.operation === 'clearOthers' && request.confirmed === true) {
    db.prepare('DELETE FROM idea_task_sections WHERE owner=? AND selection<>?').run(owner, taskSelection);
  } else if (request?.operation === 'remove' && request.confirmed === true) {
    db.prepare('DELETE FROM idea_task_sections WHERE selection=? AND id=?').run(taskSelection, request.id);
  } else if (request?.operation === 'open') {
    const raw = db.prepare('SELECT data FROM idea_task_sections WHERE selection=? AND id=?').pluck()
      .get(taskSelection, request.id);
    if (typeof raw !== 'string') throw Error(invalid);
    taskSection = checked(JSON.parse(raw));
    taskIdentity = lookup(taskSection.plan);
  } else if (request && request.operation !== 'save') throw Error(invalid);
  const otherTaskSections = db.prepare('SELECT COUNT(*) FROM idea_task_sections WHERE owner=? AND selection<>?')
    .pluck().get(owner, taskSelection) as number;
  const rows = db.prepare('SELECT id,transfer_id AS transferId,label,count FROM idea_task_sections WHERE selection=? ORDER BY rowid DESC')
    .all(taskSelection) as { id: string; transferId: string; label: string; count: number }[];
  return { taskSelection, taskSavedId, taskIdentity, otherTaskSections, taskSections: rows.map(row => ({ ...row, bound: !!link?.get(...place, row.transferId) })),
    ...(taskSection && { taskSection }) };
}
