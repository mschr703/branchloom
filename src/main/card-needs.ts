import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import { CREATION_CARD_GONE, creationLine, fitsNeed, isCreationId, isCreationKind, NEED_GONE, NEED_NAME, NEED_OTHER, NEED_PLACE, NEEDS_CARD, NEEDS_FOUND, NEEDS_FULL, NEEDS_MOST, type BuiltNeed, type CardNeed, type CreationKind, type FoundNeed, type NeedChange } from '../shared/creations';
import type { StudioStore } from './store';
import { containsKnownCredential } from './team-member-content-scan';

type Store = Pick<StudioStore, 'db'>;
export type StoredNeed = Omit<CardNeed, 'by'> & { memberId: string | null };
interface Row { id: string; card_id: string; kind: CreationKind; name: string; wait: number; reported: number; place: string | null; creation_id: string | null; member_id: string | null }
const wrong = () => new Error('Ungültige Sammlung.');
const same = (one: string, other: string) => one.toLocaleLowerCase() === other.toLocaleLowerCase();

/** What cards still need. Like the collection it belongs to the project, and in a team its server keeps it. */
export function installCardNeeds(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS card_needs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE, card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    kind TEXT NOT NULL, name TEXT NOT NULL, wait INTEGER NOT NULL, reported INTEGER NOT NULL DEFAULT 0, place TEXT,
    creation_id TEXT REFERENCES project_creations(id) ON DELETE SET NULL, member_id TEXT, created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS card_needs_card ON card_needs(card_id);
  CREATE INDEX IF NOT EXISTS card_needs_creation ON card_needs(creation_id)`);
}

const read = ({ id, card_id: cardId, kind, name, wait, reported, place, creation_id: creationId, member_id: memberId }: Row): StoredNeed =>
  ({ id, cardId, kind, name, wait: wait === 1, ...(reported && { reported: true as const }), ...(place && { place }), ...(creationId && { creationId }), memberId });

export const projectNeeds = ({ db }: Store, projectId: string): StoredNeed[] =>
  (db.prepare(`SELECT n.* FROM card_needs n JOIN cards c ON c.id = n.card_id AND c.archived_at IS NULL WHERE n.project_id = ? ORDER BY n.rowid`).all(projectId) as Row[]).map(read);
export const cardNeeds = ({ db }: Store, cardId: string): StoredNeed[] => (db.prepare('SELECT * FROM card_needs WHERE card_id = ? ORDER BY rowid').all(cardId) as Row[]).map(read);

/** The names of what is missing on these cards while their agents have to wait for it. What nobody has looked at yet is missing as well. */
export function waitedNeeds(db: Database.Database, cardIds: readonly string[]): Map<string, string[]> {
  const found = new Map<string, string[]>();
  for (const { card_id: cardId, name } of db.prepare('SELECT card_id, name FROM card_needs WHERE wait = 1 AND (creation_id IS NULL OR creation_id IN (SELECT creation_id FROM creation_checks)) AND card_id IN (SELECT value FROM json_each(?)) ORDER BY rowid').all(JSON.stringify(cardIds)) as Row[])
    found.set(cardId, [...found.get(cardId) ?? [], name]);
  return found;
}

export function changeNeeds(store: Store, projectId: string, change: NeedChange, memberId: string | null = null): void {
  const { db } = store;
  db.transaction(() => {
    const openCard = (cardId: string) => { if (!db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL').get(cardId, projectId)) throw new Error(CREATION_CARD_GONE); };
    const room = (cardId: string) => (db.prepare('SELECT count(*) FROM card_needs WHERE card_id = ?').pluck().get(cardId) as number) < NEEDS_CARD
      && (db.prepare('SELECT count(*) FROM card_needs WHERE project_id = ?').pluck().get(projectId) as number) < NEEDS_MOST;
    const insert = (id: string, cardId: string, kind: CreationKind, name: string, wait: boolean, reported = false, place: string | null = null) =>
      db.prepare('INSERT INTO card_needs (id, project_id, card_id, kind, name, wait, reported, place, member_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
        .run(id, projectId, cardId, kind, name, Number(wait), Number(reported), place, memberId, new Date().toISOString());
    if (change.action === 'reportNeeds') {
      const { cardId, found, built } = change;
      if (!Array.isArray(found) || found.length > NEEDS_FOUND || !Array.isArray(built) || built.length > NEEDS_CARD) throw wrong();
      openCard(cardId);
      const still = new Set<string>(), hung = db.prepare('SELECT p.id, p.kind, p.name FROM creation_cards l JOIN project_creations p ON p.id = l.creation_id WHERE l.card_id = ?').all(cardId) as { id: string; kind: CreationKind; name: string }[];
      for (const { kind, name: said, place: at } of found) {
        if (!isCreationKind(kind)) throw wrong();
        const name = safeLine(said, NEED_NAME), place = at === undefined ? null : safeLine(at, NEED_PLACE), known = cardNeeds(store, cardId).find(need => same(need.name, name) && fitsNeed(need.kind, kind));
        if (known) { still.add(known.id); if (place) db.prepare('UPDATE card_needs SET place = ? WHERE id = ?').run(place, known.id); }
        else if (room(cardId)) {
          // It hangs here already and is not in the project yet, for example because its file lies on another device.
          const there = hung.find(item => same(item.name, name) && fitsNeed(kind, item.kind)), id = randomUUID();
          insert(id, cardId, kind, name, false, true, place);
          still.add(id);
          if (there) db.prepare('UPDATE card_needs SET creation_id = ? WHERE id = ?').run(there.id, id);
        }
      }
      for (const { needId, creationId } of built) if (!still.has(needId)) db.prepare('DELETE FROM card_needs WHERE id = ? AND card_id = ? AND creation_id = ?').run(needId, cardId, creationId);
      return;
    }
    if (!isCreationId(change.needId)) throw wrong();
    const saved = db.prepare('SELECT card_id, kind, name FROM card_needs WHERE id = ? AND project_id = ?').get(change.needId, projectId) as Pick<Row, 'card_id' | 'kind' | 'name'> | undefined;
    if (change.action === 'addNeed') {
      if (!isCreationKind(change.kind) || typeof change.wait !== 'boolean') throw wrong();
      const name = safeLine(change.name, NEED_NAME);
      // An answer that got lost is asked for once more.
      if (saved?.card_id === change.cardId && saved.kind === change.kind && saved.name === name) return;
      if (db.prepare('SELECT 1 FROM card_needs WHERE id = ?').get(change.needId)) throw wrong();
      openCard(change.cardId);
      if (!room(change.cardId)) throw new Error(NEEDS_FULL);
      insert(change.needId, change.cardId, change.kind, name, change.wait);
      return;
    }
    if (!['changeNeed', 'removeNeed'].includes(change.action)) throw wrong();
    if (!saved) throw new Error(NEED_GONE);
    if (change.action === 'removeNeed') db.prepare('DELETE FROM card_needs WHERE id = ?').run(change.needId);
    else if (typeof change.wait !== 'boolean') throw wrong();
    else db.prepare('UPDATE card_needs SET wait = ? WHERE id = ?').run(Number(change.wait), change.needId);
  }).immediate();
}

/** What a run on this device says about its card. A card that is gone or full is no reason for it to fail. */
export function reportRun(store: Store, { projectId, cardId }: { projectId: string; cardId: string }, { found, built }: { found: FoundNeed[]; built: BuiltNeed[] }): void {
  if (!found.length && !built.length) return;
  try { changeNeeds(store, projectId, { action: 'reportNeeds', cardId, found, built }); } catch { /* The card still says what was missing before. */ }
}

/** Something was hung on the card. With a need it takes its place, otherwise only where the name says so. */
export function fillNeed(store: Store, cardId: string, creation: { id: string; kind: CreationKind; name: string }, needId?: string): void {
  const needs = cardNeeds(store, cardId), need = needId === undefined ? needs.find(item => !item.creationId && fitsNeed(item.kind, creation.kind) && same(item.name, creation.name)) : needs.find(({ id }) => id === needId);
  if (needId !== undefined && !need) throw new Error(NEED_GONE);
  if (!need) return;
  if (!fitsNeed(need.kind, creation.kind)) throw new Error(NEED_OTHER);
  store.db.prepare('UPDATE card_needs SET creation_id = ? WHERE id = ?').run(creation.id, need.id);
}
export const moveNeeds = ({ db }: Store, from: string, to: string): void => { db.prepare('UPDATE card_needs SET creation_id = ? WHERE creation_id = ?').run(to, from); };
export const openNeedAgain = ({ db }: Store, cardId: string, creationId: string): void => { db.prepare('UPDATE card_needs SET creation_id = NULL WHERE card_id = ? AND creation_id = ?').run(cardId, creationId); };

/** It goes to agents and, in a team, to everybody. */
function safeLine(value: unknown, most: number): string {
  const line = creationLine(value, most);
  if (containsKnownCredential(line)) throw new Error('Zugangsdaten aus dem Namen entfernen.');
  return line;
}
