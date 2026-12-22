import type { PlanningCard, PlanningEdit } from '../../shared/project-planning';

export type PlannedRow = {
  card: PlanningCard;
  suggestion: PlanningEdit;
  from: number;
  to: number;
  changed: boolean;
  omitted: string[];
};

export function planningPreview(cards: PlanningCard[], draft: PlanningEdit[], selected: Set<string>, reorder: boolean, ideas = false) {
  // A reference never delivers a result. It cannot wait for a task, and no task can wait for it.
  const references = new Set(draft.filter(row => row.reference && selected.has(row.id)).map(row => row.id));
  const sources = new Map<string, { card: PlanningCard; position: number }>();
  const columns = new Map<string, { count: number; slots: number[]; next: number }>();
  for (const card of cards) {
    const column = columns.get(card.columnId) ?? { count: 0, slots: [], next: 0 };
    columns.set(card.columnId, column);
    sources.set(card.id, { card, position: ++column.count });
    if (selected.has(card.id) && !references.has(card.id)) column.slots.push(column.count);
  }

  const linked = (peer: string) => !references.has(peer) && (!ideas || selected.has(peer));
  const edits: PlanningEdit[] = [];
  let moved = 0, priorities = 0, links = 0, skipped = 0;
  const rows: PlannedRow[] = [];
  for (const suggestion of draft) {
    const source = sources.get(suggestion.id);
    if (!source || !selected.has(suggestion.id)) continue;
    const { card, position: from } = source;
    const column = columns.get(card.columnId)!;
    const { id, reference } = suggestion;
    // An existing card that becomes a reference keeps its place and priority.
    const to = ideas ? rows.length + 1 : reorder && !reference ? column.slots[column.next++]! : from;
    const priority = !reference ? suggestion.priority : ideas ? 'none' : card.priority;
    // Only selected ideas become cards. Links to unselected ideas have no destination.
    const omitted = reference ? [] : suggestion.after.filter(peer => !linked(peer));
    const after = reference ? [] : suggestion.after.filter(peer => linked(peer) && (ideas || !card.after.includes(peer)));
    const changed = ideas || !!reference || from !== to || priority !== card.priority || !!after.length;
    rows.push({ card, suggestion: { ...suggestion, after }, from, to, changed, omitted });
    skipped += omitted.length;
    // Removing fixed points leaves the same permutation on the remaining selected slots.
    if (!changed) continue;
    edits.push({ id, priority, after, ...(suggestion.area && { area: suggestion.area }), ...(reference && { reference }) });
    if (!ideas && from !== to) moved++;
    if (priority !== card.priority) priorities++;
    links += after.length;
  }
  return { rows, edits, moved, priorities, links, skipped, references: references.size };
}
