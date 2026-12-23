import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { IdeaTransfer, IdeaTransferRequest, TransferStay } from '../shared/idea-transfer';
import { embeddedCards, linkedTables } from './card-links';
import { finishTransfer } from './project-planning-held';
import { assertProjectCanStart } from './project-pause';
import { localIdeaPlanning, type TransferredIdea } from './project-planning-ideas';
import type { StudioStore } from './store';

const changed = 'An den Karten hat sich etwas geändert. Bitte erneut prüfen.';
/** Every transfer writes these itself or every card has them. They are checked one by one below. A later move changes the card row. */
const everyTransfer = ['card_column_events', 'trello_imports', 'whiteboard_nodes', 'card_run_dependencies', 'team_card_archive_states', 'local_card_trash'];

/** The state of a card right after its transfer. An undo only takes back what still looks exactly like this. */
export type TransferredCard = Pick<TransferredIdea, 'ideaId' | 'cardId' | 'updatedAt' | 'reference' | 'after'> & { revision?: number };
/** Where the transferred cards came from. Queries name cards in use and may read the lists @ids and @ideas. */
export type TransferSource = { own: string[]; queries: string[] };
export const chosenCards = '(SELECT value FROM json_each(@ids))', chosenIdeas = '(SELECT value FROM json_each(@ideas))';
type CardRow = { id: string; title: string; updatedAt: string; revision: number; reference: number; trashed: number; after: string };

/** Everything outside of the card row itself. A table added later counts as activity until it is listed on purpose. */
function usedCards(db: Database.Database, projectId: string, rows: TransferredCard[], source: TransferSource): Set<string> {
  const ids = JSON.stringify(rows.map(row => row.cardId)), ideas = JSON.stringify(rows.map(row => row.ideaId));
  const own = new Set([...everyTransfer, ...source.own]);
  const queries = [
    ...linkedTables(db).filter(({ name }) => !own.has(name))
      .flatMap(({ name, columns }) => columns.map(column => `SELECT ${column} FROM "${name}" WHERE ${column} IN ${chosenCards}`)),
    ...embeddedCards.map(([table, column]) => `SELECT value FROM json_each(@ids) WHERE EXISTS
      (SELECT 1 FROM ${table} WHERE project_id=@projectId AND instr(${column},value))`),
    `SELECT source_id FROM idea_match_links WHERE project_id=@projectId AND source_kind='card' AND source_id IN ${chosenCards}`,
    `SELECT id FROM card_knowledge WHERE id IN ${chosenCards}`,
    `SELECT prerequisite_card_id FROM card_run_dependencies WHERE prerequisite_card_id IN ${chosenCards} AND child_card_id NOT IN ${chosenCards}`,
    ...source.queries,
  ];
  return new Set(queries.flatMap(query => {
    const statement = db.prepare(query).pluck();
    return statement.all({ ids, ...(query.includes('@ideas') && { ideas }), ...(query.includes('@projectId') && { projectId }) }) as string[];
  }));
}

/** Sorts the transferred cards into those that can go back and those that stay, each with its reason. */
export function reviewTransfer<Row extends TransferredCard>(db: Database.Database, projectId: string, rows: Row[], source: TransferSource,
  known: ReadonlyMap<string, TransferStay> = new Map()) {
  const cards = new Map((db.prepare(`SELECT c.id, c.title, c.updated_at AS updatedAt, c.content_revision AS revision,
    EXISTS (SELECT 1 FROM card_references WHERE id=c.id) AS reference, EXISTS (SELECT 1 FROM local_card_trash WHERE card_id=c.id) AS trashed,
    (SELECT json_group_array(prerequisite_card_id) FROM card_run_dependencies WHERE child_card_id=c.id) AS after
    FROM cards c WHERE c.project_id=@projectId AND c.id IN ${chosenCards}`)
    .all({ projectId, ids: JSON.stringify(rows.map(row => row.cardId)) }) as CardRow[]).map(card => [card.id, card]));
  const present = rows.filter(row => cards.has(row.cardId)), ids = new Set(present.map(row => row.cardId));
  const used = usedCards(db, projectId, present, source);
  const reasons = new Map<string, TransferStay>();
  for (const row of present) {
    const card = cards.get(row.cardId)!, after = JSON.parse(card.after) as string[], early = known.get(row.cardId);
    if (early) reasons.set(row.cardId, early);
    else if (card.updatedAt !== row.updatedAt || row.revision !== undefined && card.revision !== row.revision || card.trashed || !!card.reference !== row.reference ||
      after.length !== row.after.length || after.some(id => !row.after.includes(id))) reasons.set(row.cardId, 'edited');
    else if (used.has(row.cardId)) reasons.set(row.cardId, 'used');
  }
  // Follow the chain down, so no staying card loses its basis.
  const open = [...reasons.keys()];
  for (let id = open.pop(); id; id = open.pop())
    for (const basis of JSON.parse(cards.get(id)!.after) as string[])
      if (ids.has(basis) && !reasons.has(basis)) { reasons.set(basis, 'needed'); open.push(basis); }
  const rowsBack = present.filter(row => !reasons.has(row.cardId));
  const title = (row: Row) => cards.get(row.cardId)!.title;
  return { rows: rowsBack, back: rowsBack.map(row => ({ ideaId: row.ideaId, cardId: row.cardId, title: title(row) })),
    stay: present.filter(row => reasons.has(row.cardId)).map(row => ({ cardId: row.cardId, title: title(row), reason: reasons.get(row.cardId)! })) };
}

/** Names exactly this preview. Any change to one of its cards moves that card or its reason, and with it the stamp. */
export const transferStamp = (preview: Omit<IdeaTransfer, 'stamp'>) => createHash('sha256').update(JSON.stringify(preview)).digest('hex');

const localSource: TransferSource = { own: ['ideas'], queries: [
  `SELECT card_id FROM ideas WHERE card_id IN ${chosenCards} AND id NOT IN ${chosenIdeas}`,
  `SELECT card_id FROM trello_imports t WHERE card_id IN ${chosenCards} AND NOT EXISTS (SELECT 1 FROM trello_idea_imports s
    WHERE s.project_id=t.project_id AND s.source_id=t.source_id AND s.idea_id IN ${chosenIdeas})`,
  `SELECT card_id FROM whiteboard_nodes WHERE card_id IN ${chosenCards} AND (idea_id IS NULL OR idea_id NOT IN ${chosenIdeas} OR plan_state='accepted')`,
] };

function review(store: StudioStore, projectId: string) {
  const { db } = store;
  // The team server keeps its own record. Taking shared cards away needs the right to release plans.
  if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)) return null;
  const saved = db.prepare('SELECT transferred_at, rows_json FROM idea_transfers WHERE project_id=?').get(projectId) as { transferred_at: string; rows_json: string } | undefined;
  if (!saved) return null;
  const made = JSON.parse(saved.rows_json) as TransferredIdea[];
  const linked = new Map((db.prepare(`SELECT id, card_id AS cardId FROM ideas WHERE project_id=? AND card_id IS NOT NULL`).all(projectId) as { id: string; cardId: string }[])
    .map(idea => [idea.id, idea.cardId]));
  const { rows, back, stay } = reviewTransfer(db, projectId, made.filter(row => linked.get(row.ideaId) === row.cardId), localSource);
  if (!rows.length) return null;
  const result = { at: saved.transferred_at, back, stay };
  return { rows, preview: { ...result, stamp: transferStamp(result) } satisfies IdeaTransfer };
}

/** Only cards that are still exactly as the transfer made them go back. Their whole content lives on in the note. */
export function ideaTransfer(store: StudioStore, input: IdeaTransferRequest): IdeaTransfer | null {
  const { db } = store, { projectId } = input;
  if (input.action === 'read') return db.transaction(() => review(store, projectId)?.preview ?? null)();
  return db.transaction(() => {
    const current = review(store, projectId);
    if (input.confirmed !== true || !current || current.preview.stamp !== input.stamp) throw Error(changed);
    const before = localIdeaPlanning(store, projectId, { action: 'read', source: 'ideas' });
    if (store.projectQueue(projectId).state === 'running') throw Error('Warteschlange zuerst pausieren. Es wurde nichts zurückgenommen.');
    assertProjectCanStart(store, projectId);
    const later = (value: string) => new Date(Math.max(Date.now(), Date.parse(value) + 1)).toISOString();
    const time = db.prepare('SELECT updated_at FROM ideas WHERE id=?').pluck(), place = db.prepare('SELECT id, updated_at FROM whiteboard_nodes WHERE project_id=? AND idea_id=? AND card_id=?');
    const reopen = db.prepare('UPDATE ideas SET card_id=NULL, updated_at=? WHERE id=? AND project_id=? AND card_id=?');
    const unplace = db.prepare("UPDATE whiteboard_nodes SET reference_kind='idea', card_id=NULL, updated_at=?, content_revision=content_revision+1 WHERE id=?");
    const unlink = db.prepare('DELETE FROM trello_imports WHERE project_id=? AND card_id=?');
    const forget = db.prepare("DELETE FROM project_memory_sources WHERE project_id=? AND kind='task' AND source_id=?");
    const remove = db.prepare('DELETE FROM cards WHERE id=? AND project_id=?');
    for (const { ideaId, cardId } of current.rows) {
      if (reopen.run(later(time.get(ideaId) as string), ideaId, projectId, cardId).changes !== 1) throw Error(changed);
      const node = place.get(projectId, ideaId, cardId) as { id: string; updated_at: string } | undefined;
      if (node) unplace.run(later(node.updated_at), node.id);
      unlink.run(projectId, cardId);
      forget.run(projectId, cardId);
      if (remove.run(cardId, projectId).changes !== 1) throw Error(changed);
    }
    db.prepare('DELETE FROM idea_transfers WHERE project_id=?').run(projectId);
    // Topic, type and priority were confirmed for exactly these texts, so nobody has to sort them again.
    const choices = current.rows.flatMap(row => row.choice ?? []);
    finishTransfer(store, { projectId, source: 'ideas' }, localIdeaPlanning(store, projectId, { action: 'read', source: 'ideas' }),
      { digest: before.digest, completed: 0, ids: [], ...(choices.length && { choices }) }, false);
    return null;
  }).immediate();
}
