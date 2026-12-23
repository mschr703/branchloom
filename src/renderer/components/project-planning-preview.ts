import type { PlanningCard, PlanningEdit } from '../../shared/project-planning';

export type PlannedRow = {
  card: PlanningCard;
  suggestion: PlanningEdit;
  /** The sentences that a division assigns. */ passages?: string[];
  from: number;
  to: number;
  /** The other column of an existing card, or the own column of a new one. */ target?: string;
  changed: boolean;
  omitted: string[];
};
/** `still`: the type is open. Only the column and the area of the card may change. */
type DraftRow = PlanningEdit & { still?: boolean; passages?: string[] };

export function planningPreview(cards: PlanningCard[], draft: DraftRow[], selected: Set<string>, reorder: boolean, ideas = false) {
  // A reference never delivers a result. It cannot wait for a task, and no task can wait for it.
  const references = new Set(draft.filter(row => row.reference && selected.has(row.id)).map(row => row.id));
  const still = new Set(draft.flatMap(row => row.still ? [row.id] : []));
  const sources = new Map<string, { card: PlanningCard; position: number }>();
  const columns = new Map<string, { count: number; slots: number[]; next: number }>();
  const targets = new Map(draft.flatMap(row => row.columnId && selected.has(row.id) ? [[row.id, row.columnId]] : []));
  for (const card of cards) {
    const column = columns.get(card.columnId) ?? { count: 0, slots: [], next: 0 };
    columns.set(card.columnId, column);
    if (targets.get(card.id) === card.columnId) targets.delete(card.id);
    // Cards that leave a column free their place. The remaining ones are counted without them.
    const leaves = targets.has(card.id);
    sources.set(card.id, { card, position: leaves ? column.count + 1 : ++column.count });
    if (!leaves && selected.has(card.id) && !references.has(card.id) && !still.has(card.id)) column.slots.push(column.count);
  }

  const linked = (peer: string) => !references.has(peer) && (!ideas || selected.has(peer));
  const edits: PlanningEdit[] = [];
  /** New cards with their own column. All others go to the common one. */
  const own = new Map<string, number>();
  let moved = 0, columnMoves = 0, areas = 0, priorities = 0, links = 0, skipped = 0;
  const rows: PlannedRow[] = [];
  for (const suggestion of draft) {
    const source = sources.get(suggestion.id);
    if (!source || !selected.has(suggestion.id)) continue;
    const { card, position: from } = source;
    const column = columns.get(card.columnId)!;
    const { id, reference } = suggestion, kept = !!reference || still.has(id);
    const target = targets.get(id);
    // An existing card that becomes a reference or has no clear type keeps its priority and takes no part in the order.
    const to = ideas ? rows.filter(row => row.target === target).length + 1 : reorder && !kept && !target ? column.slots[column.next++]! : from;
    const priority = !kept ? suggestion.priority : ideas ? 'none' : card.priority;
    // Only selected ideas become cards. Links to unselected ideas have no destination.
    const omitted = kept ? [] : suggestion.after.filter(peer => !linked(peer));
    const after = kept ? [] : suggestion.after.filter(peer => linked(peer) && (ideas || !card.after.includes(peer)));
    const area = suggestion.area && (ideas || suggestion.area !== card.area) ? suggestion.area : undefined;
    const changed = ideas || !!reference || !!target || !!area || from !== to || priority !== card.priority || !!after.length;
    rows.push({ card, suggestion: { ...suggestion, priority, after, area }, passages: suggestion.passages, from, to, ...(target && { target }), changed, omitted });
    skipped += omitted.length;
    // Removing fixed points leaves the same permutation on the remaining selected slots.
    if (!changed) continue;
    edits.push({ id, priority, after, ...(area && { area }), ...(target && { columnId: target, ...(suggestion.passage && { passage: suggestion.passage }) }), ...(reference && { reference }),
      ...(suggestion.division && { division: suggestion.division }) });
    if (target) {
      columnMoves++;
      own.set(target, (own.get(target) ?? 0) + 1);
    } else if (!ideas && from !== to) moved++;
    if (area) areas++;
    if (priority !== card.priority) priorities++;
    links += after.length;
  }
  return { rows, edits, moved, columns: columnMoves, own, areas, priorities, links, skipped, references: references.size };
}
