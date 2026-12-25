import type Database from 'better-sqlite3';
import { blockModel } from '../shared/block-model';
import { checkedSource, CREATION_CARD_GONE, CREATION_GONE, CREATION_LINKS, CREATION_LINKS_FULL, CREATION_NAME, creationLine, CREATIONS_FULL, CREATIONS_MOST, isCreationId, isCreationKind, type Creation, type CreationChange, type Drawn } from '../shared/creations';
import { readIcon } from '../shared/icon-svg';
import { fillNeed, openNeedAgain } from './card-needs';
import { askForCheck } from './creation-checks';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';

type Store = Pick<StudioStore, 'db'>;
export type StoredCreation = Pick<Creation, 'id' | 'kind' | 'name' | 'file' | 'roblox' | 'built' | 'waits' | 'cards'> & { memberId: string | null };
export type CardCreation = Pick<Creation, 'id' | 'kind' | 'name' | 'svg' | 'file' | 'roblox' | 'model' | 'waits'>;
type Row = Pick<Creation, 'id' | 'kind' | 'name'> & { content: string };
/** Whether somebody still has to look at it. */
const WAITS = 'EXISTS (SELECT 1 FROM creation_checks w WHERE w.creation_id = p.id) AS waits';
type Checked = Row & { waits: number };
const wrong = () => new Error('Ungültige Sammlung.');
/** A built model is a list of its parts, a file an object. */
const BUILT = "p.kind = 'model' AND p.content LIKE '[%'";
/** Next to files there is only the number of a sound. */
const source = (content: string): Pick<Creation, 'file' | 'roblox'> => { const value = JSON.parse(content); return 'roblox' in value ? { roblox: value.roblox } : { file: value }; };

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
  return (db.prepare(`SELECT id, kind, name, CASE WHEN kind = 'icon' OR ${BUILT} THEN '' ELSE content END AS content, ${BUILT} AS built, member_id AS memberId, ${WAITS} FROM project_creations p WHERE project_id = ? ORDER BY rowid`).all(projectId) as (Checked & { built: number; memberId: string | null })[])
    .map(({ id, kind, name, content, built, waits, memberId }) => ({ id, kind, name, ...(content && source(content)), ...(built && { built: true as const }), ...(waits && { waits: true as const }), cards: cards.get(id) ?? [], memberId }));
}

/** In the order they were asked for. What is no longer there is left out. */
export function creationPictures({ db }: Store, projectId: string, ids: readonly string[]): Drawn[] {
  const read = db.prepare(`SELECT kind, content FROM project_creations p WHERE id = ? AND project_id = ? AND (kind = 'icon' OR ${BUILT})`);
  return ids.flatMap(id => { const found = read.get(id, projectId) as Row | undefined; return found ? [found.kind === 'icon' ? { id, svg: found.content } : { id, model: found.content }] : []; });
}

/** What the agent of this card gets. */
export const cardCreations = ({ db }: Store, cardId: string): CardCreation[] =>
  (db.prepare(`SELECT p.id, p.kind, p.name, p.content, ${WAITS} FROM creation_cards l JOIN project_creations p ON p.id = l.creation_id JOIN cards c ON c.id = l.card_id AND c.project_id = p.project_id
    WHERE l.card_id = ? ORDER BY l.rowid`).all(cardId) as Checked[]).map(({ content, waits, ...item }) => ({ ...item, ...(item.kind === 'icon' ? { svg: content } : item.kind === 'model' && content.startsWith('[') ? { model: content } : source(content)), ...(waits && { waits: true as const }) }));

const sourceText = (change: Parameters<typeof checkedSource>[0]) => { const about = checkedSource(change); return JSON.stringify(about.file ?? about); };
function builtModel({ model }: { model: string }): string {
  if (containsKnownCredential(model)) throw new Error('Zugangsdaten aus dem Modell entfernen.');
  return blockModel(model);
}

/** Only a click of a person gets here. An agent can draw, never put something into the collection. */
export function changeCreations({ db }: Store, projectId: string, change: CreationChange, memberId: string | null = null): void {
  db.transaction(() => {
    if (!isCreationId(change.creationId)) throw wrong();
    const { creationId } = change, saved = db.prepare('SELECT id, kind, name, content FROM project_creations WHERE id = ? AND project_id = ?').get(creationId, projectId) as Row | undefined;
    if (change.action === 'keepCreation') {
      if (!isCreationKind(change.kind)) throw wrong();
      const name = safeName(change.name), content = change.kind === 'icon' ? readIcon(change.svg) : change.kind === 'model' && 'model' in change ? builtModel(change) : sourceText(change);
      // An answer that got lost is asked for once more.
      if (saved?.content === content) return;
      if (db.prepare('SELECT 1 FROM project_creations WHERE id = ?').get(creationId)) throw wrong();
      if (db.prepare('SELECT count(*) FROM project_creations WHERE project_id = ?').pluck().get(projectId) as number >= CREATIONS_MOST) throw new Error(CREATIONS_FULL);
      db.prepare('INSERT INTO project_creations VALUES (?, ?, ?, ?, ?, ?, ?)').run(creationId, projectId, change.kind, name, content, memberId, new Date().toISOString());
      askForCheck({ db }, projectId, { id: creationId, kind: change.kind }, memberId);
      return;
    }
    if (!['renameCreation', 'removeCreation', 'hangCreation'].includes(change.action)) throw wrong();
    if (!saved) throw new Error(CREATION_GONE);
    if (change.action === 'renameCreation') db.prepare('UPDATE project_creations SET name = ? WHERE id = ?').run(safeName(change.name), creationId);
    else if (change.action === 'removeCreation') db.prepare('DELETE FROM project_creations WHERE id = ?').run(creationId);
    else if (change.on === false) {
      db.prepare('DELETE FROM creation_cards WHERE creation_id = ? AND card_id = ?').run(creationId, change.cardId);
      openNeedAgain({ db }, change.cardId, creationId);
    }
    else {
      if (!db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL').get(change.cardId, projectId)) throw new Error(CREATION_CARD_GONE);
      const fill = () => fillNeed({ db }, change.cardId, saved, change.needId);
      if (db.prepare('SELECT 1 FROM creation_cards WHERE creation_id = ? AND card_id = ?').get(creationId, change.cardId)) return fill();
      if (db.prepare('SELECT count(*) FROM creation_cards l JOIN project_creations p ON p.id = l.creation_id WHERE p.project_id = ?').pluck().get(projectId) as number >= CREATION_LINKS)
        throw new Error(CREATION_LINKS_FULL);
      db.prepare('INSERT INTO creation_cards VALUES (?, ?)').run(creationId, change.cardId);
      fill();
    }
  }).immediate();
}

/** The name goes to agents and, in a team, to everybody. */
function safeName(value: unknown): string {
  const name = creationLine(value, CREATION_NAME);
  if (containsKnownCredential(name)) throw new Error('Zugangsdaten aus dem Namen entfernen.');
  return name;
}
