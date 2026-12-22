import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { IdeaTransfer, IdeaTransferRequest, TransferStay } from '../shared/idea-transfer';
import { embeddedCards, linkedTables } from './card-links';
import { finishTransfer } from './project-planning-held';
import { assertProjectCanStart } from './project-pause';
import { localIdeaPlanning, type TransferredIdea } from './project-planning-ideas';
import type { StudioStore } from './store';

const changed = 'An den Karten hat sich etwas geändert. Bitte erneut prüfen.';
/** The transfer writes these itself or every card has them. They are checked one by one below. */
const ownTables = new Set(['ideas', 'trello_imports', 'whiteboard_nodes', 'card_run_dependencies', 'team_card_archive_states', 'local_card_trash']);

type Saved = { transferred_at: string; rows_json: string };
type CardRow = { id: string; title: string; updatedAt: string; idea: string | null; reference: number; trashed: number; after: string };

/** Everything outside of the card row itself. A table added later counts as activity until it is listed on purpose. */
function usedCards(db: Database.Database, projectId: string, rows: TransferredIdea[]): Set<string> {
  const ids = JSON.stringify(rows.map(row => row.cardId)), ideas = JSON.stringify(rows.map(row => row.ideaId));
  const chosen = '(SELECT value FROM json_each(@ids))', known = '(SELECT value FROM json_each(@ideas))';
  const queries = [
    ...linkedTables(db).filter(({ name }) => !ownTables.has(name))
      .flatMap(({ name, columns }) => columns.map(column => `SELECT ${column} FROM "${name}" WHERE ${column} IN ${chosen}`)),
    ...embeddedCards.map(([table, column]) => `SELECT value FROM json_each(@ids) WHERE EXISTS
      (SELECT 1 FROM ${table} WHERE project_id=@projectId AND instr(${column},value))`),
    `SELECT source_id FROM idea_match_links WHERE project_id=@projectId AND source_kind='card' AND source_id IN ${chosen}`,
    `SELECT card_id FROM ideas WHERE card_id IN ${chosen} AND id NOT IN ${known}`,
    `SELECT card_id FROM trello_imports t WHERE card_id IN ${chosen} AND NOT EXISTS (SELECT 1 FROM trello_idea_imports s
      WHERE s.project_id=t.project_id AND s.source_id=t.source_id AND s.idea_id IN ${known})`,
    `SELECT card_id FROM whiteboard_nodes WHERE card_id IN ${chosen} AND (idea_id IS NULL OR idea_id NOT IN ${known} OR plan_state='accepted')`,
    `SELECT prerequisite_card_id FROM card_run_dependencies WHERE prerequisite_card_id IN ${chosen} AND child_card_id NOT IN ${chosen}`,
  ];
  return new Set(queries.flatMap(query => {
    const statement = db.prepare(query).pluck();
    return statement.all({ ids, ...(query.includes('@ideas') && { ideas }), ...(query.includes('@projectId') && { projectId }) }) as string[];
  }));
}

function review(store: StudioStore, projectId: string) {
  const { db } = store;
  // A shared board belongs to the whole team. Taking cards away there needs its own release.
  if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)) return null;
  const saved = db.prepare('SELECT transferred_at, rows_json FROM idea_transfers WHERE project_id=?').get(projectId) as Saved | undefined;
  if (!saved) return null;
  const rows = JSON.parse(saved.rows_json) as TransferredIdea[];
  const cards = new Map((db.prepare(`SELECT c.id, c.title, c.updated_at AS updatedAt, (SELECT id FROM ideas WHERE card_id=c.id AND project_id=c.project_id
      AND id IN (SELECT value FROM json_each(@ideas))) AS idea,
    EXISTS (SELECT 1 FROM card_references WHERE id=c.id) AS reference, EXISTS (SELECT 1 FROM local_card_trash WHERE card_id=c.id) AS trashed,
    (SELECT json_group_array(prerequisite_card_id) FROM card_run_dependencies WHERE child_card_id=c.id) AS after
    FROM cards c WHERE c.project_id=@projectId AND c.id IN (SELECT value FROM json_each(@ids))`)
    .all({ projectId, ids: JSON.stringify(rows.map(row => row.cardId)), ideas: JSON.stringify(rows.map(row => row.ideaId)) }) as CardRow[]).map(card => [card.id, card]));
  const present = rows.filter(row => cards.get(row.cardId)?.idea === row.ideaId);
  const used = usedCards(db, projectId, present);
  const reasons = new Map<string, TransferStay>();
  for (const row of present) {
    const card = cards.get(row.cardId)!, after = JSON.parse(card.after) as string[];
    if (card.updatedAt !== row.updatedAt || card.trashed || !!card.reference !== row.reference ||
      after.length !== row.after.length || after.some(id => !row.after.includes(id))) reasons.set(row.cardId, 'edited');
    else if (used.has(row.cardId)) reasons.set(row.cardId, 'used');
  }
  // Follow the chain down, so no staying card loses its basis.
  const open = [...reasons.keys()];
  for (let id = open.pop(); id; id = open.pop())
    for (const basis of JSON.parse(cards.get(id)!.after) as string[])
      if (present.some(row => row.cardId === basis) && !reasons.has(basis)) { reasons.set(basis, 'needed'); open.push(basis); }
  const back = present.filter(row => !reasons.has(row.cardId));
  if (!back.length) return null;
  const title = (row: TransferredIdea) => cards.get(row.cardId)!.title;
  const result = { at: saved.transferred_at, back: back.map(row => ({ ideaId: row.ideaId, cardId: row.cardId, title: title(row) })),
    stay: present.filter(row => reasons.has(row.cardId)).map(row => ({ cardId: row.cardId, title: title(row), reason: reasons.get(row.cardId)! })) };
  const preview: IdeaTransfer = { ...result, stamp: createHash('sha256').update(JSON.stringify(result)).digest('hex') };
  return { rows: back, preview };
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
