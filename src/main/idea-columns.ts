import { holdsPassage } from '../shared/card-passage';
import { finishesWork } from '../shared/planning-columns';
import type { PlanningCard, PlanningChange, PlanningEdit, PlanningInventory } from '../shared/project-planning';
import { TEAM_ORDER_INVALID } from '../shared/team-run-order';
import { recordFirstState } from './card-state-source';
import type { StudioStore } from './store';

type Columns = NonNullable<PlanningInventory['ideaColumns']>;
type Transfer = Extract<PlanningChange, { source: 'ideas'; action: 'apply' }>;

/** Names that the inventory shows for entries without a Trello list. */
const noList = ['Ideenraum', 'Whiteboard', 'Trello'];
export const ideaList = ({ column }: PlanningCard) => noList.includes(column) ? '' : 'Trello-Liste: ' + column;
/** Everything that an entry says about its own state. The list comes first, because a title may contain its name by chance. */
export const ideaTexts = (entry: PlanningCard) => [ideaList(entry), entry.title, entry.description ?? ''];

/** Neither kind of destination starts an agent. A finished column only takes single cards that a person picked. */
export const ideaDestinations = (columns: Columns) => ({ ideaColumns: columns.filter(column => !finishesWork(column.name)), boardColumns: columns });

/** Checks every own column and passage against the current entries, then tells where each new card goes.
 *  `excerpts` are the same entries as an older app shows them. */
export function ideaPlaces(change: Transfer, columns: Columns, entries: PlanningCard[], excerpts: PlanningCard[] = []) {
  const open = new Set(columns.map(column => column.id));
  const [shown, shorter] = [entries, excerpts].map(cards => new Map(cards.map(card => [card.id, card])));
  const says = (entry: PlanningCard | undefined, passage: string) => !!entry && holdsPassage(ideaTexts(entry), passage);
  if (change.edits.some(({ id, columnId, passage }) => !shown!.has(id) || columnId && !open.has(columnId) ||
    passage && !says(shown!.get(id), passage) && !says(shorter!.get(id), passage))) throw Error(TEAM_ORDER_INVALID);
  return ({ columnId = change.columnId }: PlanningEdit) => columnId;
}

/** The last step before a transfer is recorded. A take-back compares with the cards as they are after it. */
export function settleIdeaCards(store: StudioStore, change: Transfer, placeOf: (edit: PlanningEdit) => string, cardIds: Map<string, string>) {
  for (const { id, passage } of change.edits) if (passage) recordFirstState(store.db, cardIds.get(id)!, passage);
  if (change.place !== 'start') return;
  for (const columnId of new Set(change.edits.map(placeOf)))
    placeCardsFirst(store, columnId, change.edits.filter(edit => placeOf(edit) === columnId).map(edit => cardIds.get(edit.id)!));
}

/** New cards were appended in confirmed order. Existing cards only move back and keep their order, revision and evidence. */
function placeCardsFirst({ db }: StudioStore, columnId: string, cardIds: string[]) {
  const added = new Set(cardIds);
  const order = db.prepare('SELECT id FROM cards WHERE column_id=? ORDER BY position, created_at, id').pluck().all(columnId) as string[];
  const move = db.prepare('UPDATE cards SET position=? WHERE id=?');
  [...cardIds, ...order.filter(id => !added.has(id))].forEach((id, position) => move.run(position, id));
}
