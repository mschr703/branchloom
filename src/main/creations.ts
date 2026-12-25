import type Database from 'better-sqlite3';
import { CREATION_CARD_GONE, CREATION_GONE, CREATION_LINKS, CREATION_LINKS_FULL, CREATION_NAME, creationLine, CREATIONS_FULL, CREATIONS_MOST, isCreationId, type Creation, type CreationChange } from '../shared/creations';
import { readIcon } from '../shared/icon-svg';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';

type Store = Pick<StudioStore, 'db'>;
export type StoredCreation = Pick<Creation, 'id' | 'kind' | 'name' | 'cards'> & { memberId: string | null };
export interface CardCreation { id: string; name: string; svg: string }
const wrong = () => new Error('Ungültige Sammlung.');

/** The collection belongs to the project. In a team its server keeps it, otherwise this device. */
export function installCreations(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS project_creations (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, name TEXT NOT NULL, content TEXT NOT NULL, member_id TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS project_creations_project ON project_creations(project_id);
  CREATE TABLE IF NOT EXISTS creation_cards (
    creation_id TEXT NOT NULL REFERENCES project_creations(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE, PRIMARY KEY (creation_id, card_id)
  );
  CREATE INDEX IF NOT EXISTS creation_cards_card ON creation_cards(card_id)`);
}

export function projectCreations({ db }: Store, projectId: string): StoredCreation[] {
  const cards = new Map<string, string[]>();
  for (const { creation_id: id, card_id: cardId } of db.prepare(`SELECT l.creation_id, l.card_id FROM creation_cards l JOIN project_creations p ON p.id = l.creation_id WHERE p.project_id = ? ORDER BY l.rowid`).all(projectId) as { creation_id: string; card_id: string }[])
    cards.set(id, [...cards.get(id) ?? [], cardId]);
  return (db.prepare('SELECT id, kind, name, member_id AS memberId FROM project_creations WHERE project_id = ? ORDER BY rowid').all(projectId) as Omit<StoredCreation, 'cards'>[])
    .map(({ id, kind, name, memberId }) => ({ id, kind, name, cards: cards.get(id) ?? [], memberId }));
}

/** In the order they were asked for. What is no longer there is left out. */
export function creationPictures({ db }: Store, projectId: string, ids: readonly string[]): { id: string; svg: string }[] {
  const read = db.prepare('SELECT id, content AS svg FROM project_creations WHERE id = ? AND project_id = ?');
  return ids.flatMap(id => read.get(id, projectId) as { id: string; svg: string } | undefined ?? []);
}

/** What the agent of this card gets. */
export const cardCreations = ({ db }: Store, cardId: string): CardCreation[] =>
  db.prepare(`SELECT p.id, p.name, p.content AS svg FROM creation_cards l JOIN project_creations p ON p.id = l.creation_id JOIN cards c ON c.id = l.card_id AND c.project_id = p.project_id
    WHERE l.card_id = ? ORDER BY l.rowid`).all(cardId) as CardCreation[];

/** Only a click of a person gets here. An agent can draw, never put something into the collection. */
export function changeCreations({ db }: Store, projectId: string, change: CreationChange, memberId: string | null = null): void {
  db.transaction(() => {
    if (!isCreationId(change.creationId)) throw wrong();
    const { creationId } = change, saved = db.prepare('SELECT name, content FROM project_creations WHERE id = ? AND project_id = ?').get(creationId, projectId) as { name: string; content: string } | undefined;
    if (change.action === 'keepCreation') {
      if (change.kind !== 'icon') throw wrong();
      const name = safeName(change.name), svg = readIcon(change.svg);
      // An answer that got lost is asked for once more.
      if (saved?.content === svg) return;
      if (db.prepare('SELECT 1 FROM project_creations WHERE id = ?').get(creationId)) throw wrong();
      if (db.prepare('SELECT count(*) FROM project_creations WHERE project_id = ?').pluck().get(projectId) as number >= CREATIONS_MOST) throw new Error(CREATIONS_FULL);
      db.prepare('INSERT INTO project_creations VALUES (?, ?, ?, ?, ?, ?, ?)').run(creationId, projectId, change.kind, name, svg, memberId, new Date().toISOString());
      return;
    }
    if (!['renameCreation', 'removeCreation', 'hangCreation'].includes(change.action)) throw wrong();
    if (!saved) throw new Error(CREATION_GONE);
    if (change.action === 'renameCreation') db.prepare('UPDATE project_creations SET name = ? WHERE id = ?').run(safeName(change.name), creationId);
    else if (change.action === 'removeCreation') db.prepare('DELETE FROM project_creations WHERE id = ?').run(creationId);
    else if (change.on === false) db.prepare('DELETE FROM creation_cards WHERE creation_id = ? AND card_id = ?').run(creationId, change.cardId);
    else {
      if (!db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL').get(change.cardId, projectId)) throw new Error(CREATION_CARD_GONE);
      if (db.prepare('SELECT 1 FROM creation_cards WHERE creation_id = ? AND card_id = ?').get(creationId, change.cardId)) return;
      if (db.prepare('SELECT count(*) FROM creation_cards l JOIN project_creations p ON p.id = l.creation_id WHERE p.project_id = ?').pluck().get(projectId) as number >= CREATION_LINKS)
        throw new Error(CREATION_LINKS_FULL);
      db.prepare('INSERT INTO creation_cards VALUES (?, ?)').run(creationId, change.cardId);
    }
  }).immediate();
}

/** The name goes to agents and, in a team, to everybody. */
function safeName(value: unknown): string {
  const name = creationLine(value, CREATION_NAME);
  if (containsKnownCredential(name)) throw new Error('Zugangsdaten aus dem Namen entfernen.');
  return name;
}
