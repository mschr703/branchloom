import { createHash } from 'node:crypto';
import { planDepths, taskLayers, TASK_SOURCE_LIMIT, type SectionContent, type TaskIdentity, type TaskNode, type TaskRequest } from '../shared/idea-task-plan';
import { deferSection, type TaskAncestor } from '../shared/idea-task-ancestors';
import { STARTER_TITLE, type StarterCard } from '../shared/starter-pack';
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

/** Bind both ends of a transfer without retaining the task or card text. A reservation by title is not a receipt. */
export const transferSelection = (place: string[], id: string, origin: string, approval: string,
  cards: (StarterCard | TaskNode)[]) =>
  hash([place, id, origin, approval, cards.map(card => {
    const fixed = [card.key, card.title.trim(), card.after, card.priority];
    if (!('description' in card)) return [...fixed, card.result, card.test];
    // IdeaTaskPlan puts the result on its own first line. Only team cards put the test
    // in the second paragraph, after a localized label. Unknown formats prove nothing.
    const [result, check = ''] = card.description.trim().split('\n\n');
    const mark = check.indexOf(' · ');
    const test = place[1] ? mark > 0 ? check.slice(mark + 3) : undefined : card.criterion?.trim();
    return [...fixed, result, test];
  })]);
export const transferDelivery = (approval: string, cards: { key?: string; cardId?: string }[]) =>
  hash([approval, cards.map(({ key, cardId }) => [key, cardId])]);
const uuid = (id: unknown): id is string => typeof id === 'string' && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id);
const invalid = 'Invalid planning section.';

function checked(section: SectionContent): SectionContent {
  if (!section || !planDepths.includes(section.depth) || typeof section.text !== 'string' ||
    section.text.length > TASK_SOURCE_LIMIT || section.text.includes('\0')) throw Error(invalid);
  const plan = checkedPlanningDraft(section.plan);
  if (!plan.tasks.length || withheldCardDescription(section.text)) throw Error(invalid);
  const plain = { text: section.text, depth: section.depth, plan };
  if (section.ancestors === undefined) return plain;
  if (!Array.isArray(section.ancestors) || section.ancestors.length > 8 * plan.tasks.length) throw Error(invalid);
  const left = new Map(plan.tasks.map(task => [task.key, 8 - task.after.length]));
  const seen = new Set<string>();
  const ancestors = Array.from(section.ancestors, ({ child, key, title, transferId, cardId }) => {
    const ref = JSON.stringify([child, transferId, key]);
    if (!left.get(child) || typeof key !== 'string' || !/^[a-zA-Z0-9_-]{1,40}$/.test(key) ||
        typeof title !== 'string' || !title || title !== title.trim() || title.length > STARTER_TITLE ||
        /[\x00-\x1f\x7f]/.test(title) || withheldCardDescription(title) || seen.has(ref) ||
        transferId !== '' && !uuid(transferId) || cardId !== undefined && (!uuid(cardId) || !transferId)) throw Error(invalid);
    seen.add(ref);
    left.set(child, left.get(child)! - 1);
    // A previous board read never proves present access, title or revision.
    return { child, key, title, transferId, ...(cardId && { cardId }) };
  });
  return ancestors.length ? { ...plain, ancestors } : plain;
}

/** Only after a fresh authorized inventory read. Never send these snapshots to the team or a model. */
export function taskSections(store: StudioStore, scope: PlanningScope,
  sources: NonNullable<ProjectPlanningState['taskSources']>, request?: SectionRequest, checkPlan?: SectionContent['plan'], checkAncestors?: TaskAncestor[]) {
  const db = store.db, place = placeOf(scope);
  const owner = hash(place), taskSelection = hash([place, [...sources].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0)]);
  if (request && request.selection !== taskSelection) throw Error(invalid);
  const exists = (name: string) => !!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name);
  const active = (plan: SectionContent['plan']) => taskLayers(plan.tasks).flat().filter(task => !task.later);
  const identity = (tasks: TaskNode[]) => asId(hash([taskSelection, tasks]));
  const link = exists('task_plan_bindings') ? db.prepare(`SELECT approval FROM task_plan_bindings
    WHERE project_id=? AND workspace_id=? AND member_id=? AND plan_id=?`) : undefined;
  const origin = transferOrigin(sources.map(source => source.id));
  const item = exists('task_plan_items') ? db.prepare("SELECT 1 FROM task_plan_items WHERE identity=? AND (origin=? OR origin='')") : undefined;
  function appliedCards(transferId: string, approval: string, tasks: TaskNode[]) {
    if (!tasks.length || !item || !['task_plan_proofs', 'task_plan_receipts', 'task_plan_appends', 'task_plan_stopped'].every(exists)) return;
    const proof = db.prepare(`SELECT selected, delivered, ids_json AS ids FROM task_plan_proofs
      JOIN task_plan_receipts USING (approval)
      WHERE approval=? AND delivered IS NOT NULL AND approval NOT IN (SELECT approval FROM task_plan_appends)
        AND approval NOT IN (SELECT approval FROM task_plan_stopped)`).get(approval) as
        { selected: string; delivered: string; ids: string } | undefined;
    if (!proof || proof.selected !== transferSelection(place, transferId, origin, approval, tasks)) return;
    const items = db.prepare('SELECT identity, origin, position FROM task_plan_items WHERE approval=? ORDER BY position')
      .all(approval) as { identity: string; origin: string; position: number }[];
    if (items.length !== tasks.length || items.some((row, i) => row.position !== i || row.origin !== origin ||
      row.identity !== transferItem(place, tasks[i]!))) return;
    let ids: unknown;
    try { ids = JSON.parse(proof.ids); } catch { return; }
    if (!Array.isArray(ids) || ids.length !== tasks.length || !ids.every(uuid) ||
      new Set(ids.map(id => id.toLowerCase())).size !== ids.length) return;
    const pairs = ids.map((cardId, i) => ({ key: tasks[i]!.key, cardId }));
    return proof.delivered === transferDelivery(approval, pairs) ? pairs : undefined;
  }
  function lookup(plan: SectionContent['plan']): TaskIdentity {
    const tasks = active(plan), transferId = identity(tasks);
    const reserved = plan.tasks.filter(task => item?.get(transferItem(place, task), origin)).map(task => task.key);
    const binding = link?.get(...place, transferId) as { approval: string } | undefined;
    const applied = binding && appliedCards(transferId, binding.approval, tasks);
    return { transferId, bound: !!binding, reserved, ...(applied && { applied }) };
  }
  function restore(section: SectionContent): SectionContent {
    if (!section.ancestors?.length) return section;
    const verified = new Set<string>();
    const edge = ({ child, key, title, transferId, cardId }: TaskAncestor) =>
      JSON.stringify([child, key, title, transferId, cardId]);
    // Different deferred drafts may share one confirmed transfer. Reconstruct only
    // direct links from the same selection and its original, still verifiable receipt.
    const saved = db.prepare('SELECT id,data FROM idea_task_sections WHERE owner=? AND selection=? AND transfer_id=?');
    const ids = new Set(section.ancestors.filter(item => item.cardId).map(item => item.transferId));
    for (const id of ids) {
      for (const row of saved.iterate(owner, taskSelection, id) as Iterable<{ id: string; data: string }>) {
        if (row.id !== asId(hash([taskSelection, row.data]))) continue;
        const prior = checked(JSON.parse(row.data)).plan;
        const proof = lookup(prior);
        if (proof.transferId !== id || !proof.applied) continue;
        for (const item of deferSection(prior, active(prior), proof).ancestors)
          if (item.cardId) verified.add(edge(item));
      }
    }
    return { ...section, ancestors: section.ancestors.map(item => {
      const { child, key, title, transferId } = item;
      return item.cardId && verified.has(edge(item)) ? item : { child, key, title, transferId };
    }) };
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
    const wire = JSON.stringify(restore(section));
    taskSavedId = asId(hash([taskSelection, wire]));
    const savedTransfer = identity(active(section.plan));
    db.prepare(`INSERT OR IGNORE INTO idea_task_sections (owner,transfer_id,selection,id,label,count,data)
      VALUES (?,?,?,?,?,?,?)`).run(owner, savedTransfer, taskSelection, taskSavedId, label, section.plan.tasks.length, wire);
    if (db.prepare('SELECT data FROM idea_task_sections WHERE selection=? AND id=?').pluck().get(taskSelection, taskSavedId) !== wire)
      throw Error(invalid);
  }
  if (!exists('idea_task_sections')) {
    if (request) throw Error(invalid);
    return { taskSelection, taskIdentity, taskSections: [] };
  }
  // Reopen an unsaved continuation against the original receipt. Never trust a
  // title, a revision or a card identifier left over from an earlier window.
  let taskSection: SectionContent | undefined = checkPlan && checkAncestors?.length
    ? restore(checked({ text: '', depth: 'full', plan: checkPlan, ancestors: checkAncestors })) : undefined;
  if (request?.operation === 'clearOthers' && request.confirmed === true) {
    db.prepare('DELETE FROM idea_task_sections WHERE owner=? AND selection<>?').run(owner, taskSelection);
  } else if (request?.operation === 'remove' && request.confirmed === true) {
    db.prepare('DELETE FROM idea_task_sections WHERE selection=? AND id=?').run(taskSelection, request.id);
  } else if (request?.operation === 'open') {
    const raw = db.prepare('SELECT data FROM idea_task_sections WHERE selection=? AND id=?').pluck()
      .get(taskSelection, request.id);
    if (typeof raw !== 'string' || request.id !== asId(hash([taskSelection, raw]))) throw Error(invalid);
    taskSection = restore(checked(JSON.parse(raw)));
    taskIdentity = lookup(taskSection.plan);
  } else if (request && request.operation !== 'save') throw Error(invalid);
  const otherTaskSections = db.prepare('SELECT COUNT(*) FROM idea_task_sections WHERE owner=? AND selection<>?')
    .pluck().get(owner, taskSelection) as number;
  const rows = db.prepare('SELECT id,transfer_id AS transferId,label,count FROM idea_task_sections WHERE selection=? ORDER BY rowid DESC')
    .all(taskSelection) as { id: string; transferId: string; label: string; count: number }[];
  return { taskSelection, taskSavedId, taskIdentity, otherTaskSections, taskSections: rows.map(row => ({ ...row, bound: !!link?.get(...place, row.transferId) })),
    ...(taskSection && { taskSection }) };
}
