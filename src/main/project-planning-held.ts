import { planningKinds, type HeldIdeas, type PlanningChoice, type PlanningEdit, type PlanningInventory,
  type PlanningScope, type PlanningSuggestion } from '../shared/project-planning';
import type { StudioStore } from './store';

const key = ({projectId, team}: PlanningScope) =>
  'held-ideas/' + JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId]);
const invalid = 'Invalid planning choice.';

function choices(rows: PlanningChoice[]) {
  const seen = new Set<string>();
  if (!Array.isArray(rows) || rows.length > 5000) throw Error(invalid);
  return Array.from(rows, row => {
    if (!row || typeof row.id !== 'string' || seen.has(row.id) || !planningKinds.includes(row.kind) ||
        !['now','later'].includes(row.timing) || !['none','low','medium','high','urgent'].includes(row.priority)) throw Error(invalid);
    seen.add(row.id);
    const {id,kind,timing,priority} = row;
    return {id,kind,timing,priority};
  });
}

/** Reclassification is a local decision. Only explicitly chosen tasks can become cards. */
export function checkedChoices(suggestions: PlanningSuggestion[], edits: PlanningEdit[], input?: PlanningChoice[]) {
  const rows = choices(input ?? suggestions.map(({id, kind, timing, priority}) =>
    ({id,kind:kind ?? 'unclear',timing:timing ?? 'later',priority})));
  const byId = new Map(rows.map(row => [row.id, row]));
  if (rows.length !== suggestions.length || suggestions.some(row => !byId.has(row.id)) ||
      edits.some(edit => byId.get(edit.id)?.kind !== 'task' || input && byId.get(edit.id)?.priority !== edit.priority))
    throw Error(invalid);
  return rows;
}

/** Only call after a fresh authorized read. A changed inventory never inherits a task approval. */
export function heldIdeas(store: StudioStore, scope: PlanningScope, data: PlanningInventory): HeldIdeas | undefined {
  if (scope.source !== 'ideas') return;
  const raw = store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(key(scope));
  if (typeof raw !== 'string') return;
  const saved = JSON.parse(raw);
  const open = new Set(data.cards.map(card => card.id));
  const rows = choices(saved.rows).filter(row => open.has(row.id));
  if (rows.length) return {changed:saved.digest !== data.digest, rows};
}

/** Keep no titles, goals, descriptions, reasons or model text. Never send these preferences to a coordinator. */
export function rememberHeld(store: StudioStore, scope: PlanningScope, data: PlanningInventory, rows: PlanningChoice[]) {
  if (scope.source !== 'ideas') return;
  const open = new Set(data.cards.map(card => card.id));
  const remaining = rows.filter(row => open.has(row.id));
  if (!remaining.length) {
    store.db.prepare('DELETE FROM settings WHERE key=?').run(key(scope));
    return;
  }
  store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json')
    .run(key(scope), JSON.stringify({digest:data.digest,rows:remaining}));
}
