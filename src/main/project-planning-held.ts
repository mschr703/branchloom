import { planningKinds, validPlanningArea, type HeldIdeas, type PlanningCard, type PlanningChoice, type PlanningEdit, type PlanningInventory,
  type PlanningKind, type PlanningScope, type PlanningSuggestion } from '../shared/project-planning';
import { effectiveKind } from '../shared/planning-triage';
import { ideaSplitRoles } from './idea-split';
import type { StudioStore } from './store';

const owner = ({projectId, team}: PlanningScope) => JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);
const key = (scope: PlanningScope) => 'held-ideas/' + owner(scope);
const pendingKey = (scope: PlanningScope) => 'pending-ideas/' + owner(scope);
const rulesKey = (scope: PlanningScope) => 'shared-rules/' + owner(scope);
const invalid = 'Invalid planning choice.';

function choices(rows: PlanningChoice[]) {
  const seen = new Set<string>();
  if (!Array.isArray(rows) || rows.length > 5000) throw Error(invalid);
  return Array.from(rows, row => {
    if (!row || typeof row.id !== 'string' || seen.has(row.id) || !planningKinds.includes(row.kind) ||
        !['now','later'].includes(row.timing) || !['none','low','medium','high','urgent'].includes(row.priority) ||
        row.area !== undefined && !validPlanningArea(row.area)) throw Error(invalid);
    seen.add(row.id);
    const {id,kind,timing,priority,area} = row;
    return {id,kind,timing,priority,...(area && {area})};
  });
}

/** Reclassification is a local decision. Only explicitly chosen tasks can become startable cards.
 * A concept or reference can only arrive as a reference. Mixed and unclear entries need a decision first. */
export function checkedChoices(suggestions: PlanningSuggestion[], edits: PlanningEdit[], input?: PlanningChoice[]) {
  const rows = choices(input ?? suggestions.map(({id, kind, timing, priority, area}) =>
    ({id,kind:kind ?? 'unclear',timing:timing ?? 'later',priority,...(area && {area})})));
  const byId = new Map(rows.map(row => [row.id, row]));
  if (rows.length !== suggestions.length || suggestions.some(row => !byId.has(row.id)) ||
      edits.some(edit => {
        const row = byId.get(edit.id);
        // Dividing is the decision that a mixed note still needs. Its task becomes the card.
        const kinds: (PlanningKind | undefined)[] = edit.division ? ['mixed'] : edit.reference ? ['concept', 'reference'] : ['task'];
        return !kinds.includes(row?.kind) || input && (!edit.reference && row!.priority !== edit.priority ||
          !!row!.area && row!.area !== edit.area);
      })) throw Error(invalid);
  return rows;
}

/** Only call after a fresh authorized read. A changed inventory never inherits a task approval. */
export function heldIdeas(store: StudioStore, scope: PlanningScope, data: PlanningInventory): HeldIdeas | undefined {
  if (scope.source !== 'ideas') return;
  const raw = store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(key(scope));
  const saved = typeof raw === 'string' ? JSON.parse(raw) : undefined;
  const open = new Set(data.cards.map(card => card.id));
  const rows = choices(saved?.rows ?? []).filter(row => open.has(row.id));
  const known = new Set(rows.map(row => row.id));
  const rules = dividedRules(store, scope).filter(row => open.has(row.id) && !known.has(row.id));
  if (rows.length || rules.length) return {changed:rows.length > 0 && saved.digest !== data.digest, rows:[...rows, ...rules]};
}

/** For showing only. The planning dialog compares the inventory first and asks again where it has changed. */
export function knownChoices(store: StudioStore, scope: PlanningScope): PlanningChoice[] {
  const raw = store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(key(scope));
  const presets = dividedRules(store, scope);
  // The later explicit choice replaces the preset of the same note. An unreadable record never closes the collection.
  try { return typeof raw === 'string' ? [...presets, ...choices(JSON.parse(raw).rows)] : presets; } catch { return presets; }
}

/** One line for a list: what the person has decided, or that the title itself still asks for a decision. */
export function knownReview(title: string, choice?: PlanningChoice): { kind?: PlanningKind; area?: string; priority?: PlanningChoice['priority'] } | undefined {
  const kind = effectiveKind({ title } as PlanningCard, undefined, choice);
  const review = { ...(kind && { kind }), ...(choice?.area && { area: choice.area }), ...(choice && choice.priority !== 'none' && { priority: choice.priority }) };
  return Object.keys(review).length ? review : undefined;
}

/** Whoever divided a mixed note has already said that this part is a rule. A later explicit choice still wins. */
function dividedRules(store: StudioStore, scope: PlanningScope): PlanningChoice[] {
  const ids = scope.team ? sharedRules(store, scope) : [...ideaSplitRoles(store.db, scope.projectId)].flatMap(([id, split]) => split.role === 'rule' ? id : []);
  return ids.map(id => ({id, kind:'concept', timing:'later', priority:'none'}));
}

function sharedRules(store: StudioStore, scope: PlanningScope): string[] {
  const raw = store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(rulesKey(scope));
  return typeof raw === 'string' ? JSON.parse(raw) as string[] : [];
}

/** The planning answer of the team server has no place for this, and an older app would refuse a new field there.
 * The shared list is always read first, so its rules are kept here. Identifiers only. */
export function rememberSharedRules(store: StudioStore, scope: PlanningScope, ids: string[]) {
  if (JSON.stringify(ids) === JSON.stringify(sharedRules(store, scope))) return;
  if (!ids.length) store.db.prepare('DELETE FROM settings WHERE key=?').run(rulesKey(scope));
  else store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json')
    .run(rulesKey(scope), JSON.stringify(ids));
}

/** Keep no titles, goals, descriptions or reasons. The confirmed topic is the only name that stays.
 * Never send these preferences to a coordinator. */
export function rememberHeld(store: StudioStore, scope: PlanningScope, data: PlanningInventory, rows: PlanningChoice[]) {
  if (scope.source !== 'ideas') return;
  const open = new Set(data.cards.map(card => card.id));
  const rules = new Set(dividedRules(store, scope).map(row => row.id));
  // The untouched preset of a divided note follows from the note itself. Saving it would later report a changed collection.
  const remaining = rows.filter(row => open.has(row.id) &&
    !(rules.has(row.id) && row.kind === 'concept' && row.timing === 'later' && row.priority === 'none' && !row.area));
  if (!remaining.length) {
    store.db.prepare('DELETE FROM settings WHERE key=?').run(key(scope));
    return;
  }
  store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json')
    .run(key(scope), JSON.stringify({digest:data.digest,rows:remaining}));
}

/** One confirmed set whose answer has not arrived yet. Identifiers and local classifications only. */
export type PendingTransfer = { digest: string; completed: number; ids: string[]; choices?: PlanningChoice[] };

/** Written before the request leaves this device, so a lost answer can still be checked after a restart. */
export function rememberTransfer(store: StudioStore, scope: PlanningScope, pending: PendingTransfer) {
  store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json')
    .run(pendingKey(scope), JSON.stringify(pending));
}

export function forgetTransfer(store: StudioStore, scope: PlanningScope) {
  store.db.prepare('DELETE FROM settings WHERE key=?').run(pendingKey(scope));
}

export function pendingTransfer(store: StudioStore, scope: PlanningScope): PendingTransfer | undefined {
  if (scope.source !== 'ideas') return;
  const raw = store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(pendingKey(scope));
  return typeof raw === 'string' ? JSON.parse(raw) as PendingTransfer : undefined;
}

/** Each confirmed set is saved completely or not at all. An idea that is still open therefore rules out success.
 * A removed idea is gone as well, so the number of promoted sources has to match before claiming a result. */
export function transferOutcome({digest, completed, ids}: PendingTransfer, data: PlanningInventory): 'saved' | 'unsaved' | 'changed' {
  if (data.digest === digest) return 'unsaved';
  const open = new Set(data.cards.map(card => card.id));
  return !ids.some(id => open.has(id)) && data.excluded.completed >= completed + ids.length ? 'saved' : 'changed';
}

/** Carry the classifications of the remaining ideas over to the confirmed inventory. After a lost answer, others may
 * have edited these ideas in the meantime. The earlier digest then marks them for another look. */
export function finishTransfer(store: StudioStore, scope: PlanningScope, result: PlanningInventory,
  {digest, choices: reviewed}: PendingTransfer, recovered: boolean) {
  store.db.transaction(() => {
    const held = heldIdeas(store, scope, {...result, digest});
    const data = recovered ? {...result, digest} : result;
    if (reviewed) {
      const known = new Set(reviewed.map(row => row.id));
      const previous = held?.rows.filter(row => !known.has(row.id))
        .map(row => held.changed && row.kind === 'task' ? {...row, kind: 'unclear' as const} : row) ?? [];
      rememberHeld(store, scope, data, [...reviewed, ...previous]);
    } else if (held && !held.changed) rememberHeld(store, scope, data, held.rows);
    forgetTransfer(store, scope);
  })();
}
