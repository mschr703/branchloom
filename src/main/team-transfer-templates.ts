import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { TeamPlan, TransferTemplateRef, TransferTemplates } from '../shared/team-plan-transfer';
import { checkedSharedPlan, libraryLimit, sharedPlanBytes } from '../shared/team-workflow-plan';
import { PLAN_LIMITS, validateWorkflowPlan, type WorkflowPlan } from '../shared/workflow-plan';
import { validManagerId } from '../shared/team-manager-check-validation';
import { redactSensitiveText } from './sensitive-content';
import { suspiciousTeamPlanText } from './team-plan-snapshot';

const invalid = (): never => { throw Error('PLAN_INVALID'); };
const uploadLimit = 2 * 1024 * 1024;
const issue = (reason: 'limit' | 'unavailable') => ({ issue: reason });
type Reading = { plan: WorkflowPlan } | ReturnType<typeof issue>;

export function checkedTemplateRefs(input: unknown): TransferTemplateRef[] {
  if (!Array.isArray(input) || input.length > libraryLimit) return invalid();
  const ids = new Set<string>();
  const result = input.map(item => {
    if (!item || Object.keys(item).length !== 2 || !validManagerId(item.id) || item.id !== item.id.toLowerCase()
      || ids.has(item.id) || !Number.isSafeInteger(item.revision) || item.revision < 1) return invalid();
    ids.add(item.id);
    return { id: item.id as string, revision: item.revision as number };
  });
  return result.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
}

/** UUIDv8 from ordinal positions only. No local template, task, profile or device ID is encoded. */
function taskIds(plan: TeamPlan) {
  const used = new Set<string>();
  for (const list of [plan.columns, plan.cards, plan.ideas, plan.sections, plan.nodes, plan.edges, plan.lines])
    for (const item of list) used.add(item.id.toLowerCase());
  for (const card of plan.cards) for (const item of card.criteria) used.add(item.id.toLowerCase());
  for (const node of plan.nodes) for (const item of node.checklistItems) used.add(item.id.toLowerCase());
  let index = 0;
  return () => {
    for (;;) {
      const digest = createHash('sha256').update('branchloom/team/template-task/v1/' + index++).digest();
      digest[6] = 0x80 | (digest[6]! & 0x0f);
      digest[8] = 0x80 | (digest[8]! & 0x3f);
      const hex = digest.toString('hex', 0, 16);
      const id = [hex.slice(0, 8), hex.slice(8, 12), hex.slice(12, 16), hex.slice(16, 20), hex.slice(20)].join('-');
      if (used.has(id)) continue;
      used.add(id);
      return id;
    }
  };
}

function privateText(value: string) {
  return /[\p{Cs}\u0000-\u0008\u000b\u000c\u000e-\u001f]/u.test(value)
    || suspiciousTeamPlanText(value) || redactSensitiveText(value).redacted;
}

/** Read the template only. In particular, never resolve the local executable or carry
 * imported card suggestions, previous approvals or worktree choices to the team. */
function read(db: Database.Database, projectId: string, ref: TransferTemplateRef,
  columns: Set<string>, uuid: () => string): Reading {
  const json = db.prepare(`SELECT plan_json FROM workflow_plans WHERE project_id=? AND id=? AND revision=?
    AND length(CAST(plan_json AS BLOB))<=?`).pluck().get(projectId, ref.id, ref.revision, uploadLimit);
  if (typeof json !== 'string') return issue('unavailable');
  try {
    const source = validateWorkflowPlan(JSON.parse(json), { allowUnassigned: true });
    if (privateText(source.name)) return issue('unavailable');
    const ids = new Map(source.tasks.map(task => [task.id, uuid()]));
    const tasks = source.tasks.map(task => {
      if (privateText(task.title) || privateText(task.description)) return invalid();
      const steps = task.steps.map(step => {
        if (!columns.has(step.columnId) || privateText(step.instruction) ||
          ((step.agentId || step.unassigned) && !step.role)) return invalid();
        return { columnId: step.columnId, role: step.role, requireApproval: !!step.role || step.requireApproval,
          instruction: step.instruction };
      });
      return { id: ids.get(task.id)!, title: task.title, description: task.description,
        after: task.after.map(id => ids.get(id)!), steps };
    });
    const data = { name: source.name, tasks };
    if (Buffer.byteLength(JSON.stringify(data)) > sharedPlanBytes) return issue('limit');
    return { plan: checkedSharedPlan(data) };
  } catch { return issue('unavailable'); }
}

/** Only safe names and the explicitly requested text travel to the local UI. */
function catalog(db: Database.Database, projectId: string): TransferTemplates['choices'] {
  const rows = db.prepare(`SELECT id,revision,CASE WHEN json_valid(plan_json)
    THEN substr(json_extract(plan_json,'$.name'),1,?) END AS name FROM workflow_plans
    WHERE project_id=? ORDER BY rowid DESC`).iterate(PLAN_LIMITS.name + 1, projectId);
  const choices: TransferTemplates['choices'] = [];
  for (const row of rows as Iterable<TransferTemplateRef & { name: unknown }>) {
    if (!validManagerId(row.id) || !Number.isSafeInteger(row.revision) || row.revision < 1) continue;
    const name = typeof row.name === 'string' && row.name.length <= PLAN_LIMITS.name && !privateText(row.name)
      ? row.name : '';
    choices.push({ id: row.id, revision: row.revision, name });
  }
  return choices;
}

export function projectTemplates(db: Database.Database, projectId: string, base: TeamPlan,
  refs: TransferTemplateRef[], recovering: boolean, preview?: { inspect?: TransferTemplateRef }) {
  const columns = new Set(base.columns.map(column => column.id));
  const uuid = taskIds(base);
  const selected: TransferTemplates['selected'] = [];
  const templates: WorkflowPlan[] = [];
  // Charge the exact wire envelope and the additional commas, including multibyte text.
  let bytes = Buffer.byteLength(JSON.stringify({ requestId: '0'.repeat(36), digest: '0'.repeat(64),
    plan: { ...base, workflowTemplates: [] } }));
  function candidate(ref: TransferTemplateRef): Reading {
    const result = read(db, projectId, ref, columns, uuid);
    if ('issue' in result) return result;
    bytes += Buffer.byteLength(JSON.stringify(result.plan)) + Number(templates.length > 0);
    return bytes > uploadLimit || templates.length >= libraryLimit ? issue('limit') : result;
  }
  for (const ref of refs) {
    const result = candidate(ref);
    if ('issue' in result) {
      // A stale local selection may need cancellation or a receipt-only recovery.
      // Never send a subset under the original request ID.
      if (recovering) return { plan: base, changed: true };
      throw Error(result.issue === 'limit' ? 'PLAN_LIMIT' : 'PLAN_CHANGED');
    }
    selected.push({ ...ref, plan: result.plan });
    templates.push(result.plan);
  }
  const plan = templates.length ? { ...base, workflowTemplates: templates } : base;
  if (!preview) return { plan };
  const inspected = preview.inspect;
  const templatePreview: TransferTemplates = {
    choices: catalog(db, projectId), selected, columns: base.columns.map(({ id, name }) => ({ id, name })),
    ...(inspected && { inspecting: { ...inspected, ...candidate(inspected) } }),
  };
  return { plan, templatePreview };
}
