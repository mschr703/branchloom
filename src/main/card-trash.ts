import { randomUUID } from 'node:crypto';
import type Database from 'better-sqlite3';
import type { CardTrash, LocalTrashEffects, TrashedCard, TrashEffectsRequest, TrashRequest } from '../shared/card-trash';
import { protectedLinks } from '../shared/team-card-trash';
import type { Card } from '../shared/types';
import type { StudioStore } from './store';
import { cardLinks } from './card-links';
import { syncTasks } from './project-memory-index';
import { cardSessionOccupied } from './local-session-occupancy';

const changed = 'Kartenstand geändert. Prüfe den Papierkorb erneut.';
const localOnly = 'Der Papierkorb ist nur für lokale Projekte verfügbar.';
const linked = 'An dieser Karte hängt noch verknüpfte Arbeit. Sie bleibt im Papierkorb.';
const sharing = 'Stelle vor der Teamfreigabe alle Karten im Papierkorb dieses Projekts wieder her.';

/** Older desktops see an archived card. Even their direct archive and delete operations cannot remove the marker. */
export function installCardTrash(db: Database.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS local_card_trash (
      card_id TEXT PRIMARY KEY NOT NULL REFERENCES cards(id) ON DELETE RESTRICT,
      deleted_at TEXT NOT NULL, prior_archive TEXT, stamp TEXT NOT NULL, indexed INTEGER NOT NULL
    );
    CREATE TRIGGER IF NOT EXISTS trash_protect_delete BEFORE DELETE ON cards
      WHEN EXISTS (SELECT 1 FROM local_card_trash WHERE card_id=OLD.id)
      BEGIN SELECT RAISE(ABORT, 'Karte zuerst aus dem Papierkorb wiederherstellen.'); END;
    CREATE TRIGGER IF NOT EXISTS trash_protect_restore BEFORE UPDATE OF id,project_id,column_id,archived_at ON cards
      WHEN EXISTS (SELECT 1 FROM local_card_trash WHERE card_id=OLD.id)
      AND (NEW.archived_at IS NOT OLD.archived_at OR NEW.id<>OLD.id OR NEW.project_id<>OLD.project_id OR NEW.column_id<>OLD.column_id)
      BEGIN SELECT RAISE(ABORT, 'Karte zuerst aus dem Papierkorb wiederherstellen.'); END;
    CREATE TRIGGER IF NOT EXISTS trash_before_team_share BEFORE INSERT ON team_projects
      WHEN EXISTS (SELECT 1 FROM local_card_trash t JOIN cards c ON c.id=t.card_id WHERE c.project_id=NEW.project_id)
      BEGIN SELECT RAISE(ABORT, '${sharing}'); END;
    CREATE TRIGGER IF NOT EXISTS trash_skip_old_index BEFORE INSERT ON project_memory_sources
      WHEN NEW.kind='task' AND EXISTS (SELECT 1 FROM local_card_trash WHERE card_id=NEW.source_id)
      BEGIN SELECT RAISE(IGNORE); END;
  `);
}

/** Structured sources live inside turns_json, outside the existing foreign-key scan. */
export function linkedInProjectChat(db: Database.Database, projectId: string, cardId: string) {
  return !!db.prepare(`SELECT 1 FROM project_chat_threads thread,
    json_each(thread.turns_json) turn, json_each(turn.value,'$.sources') source
    WHERE thread.project_id=? AND (json_extract(source.value,'$.cardId')=? OR
      (json_extract(source.value,'$.kind')='task' AND json_extract(source.value,'$.sourceId')=?)) LIMIT 1`)
    .get(projectId, cardId, cardId);
}

export function localTrashCount(db: Database.Database, projectId: string): number {
  return db.prepare('SELECT count(*) FROM local_card_trash t JOIN cards c ON c.id=t.card_id WHERE c.project_id=?')
    .pluck().get(projectId) as number;
}

export function trashSummary(db: Database.Database, projectId: string) {
  const rows = db.prepare(`SELECT c.column_id, count(*) AS n FROM local_card_trash t
    JOIN cards c ON c.id=t.card_id WHERE c.project_id=? GROUP BY c.column_id`).all(projectId) as { column_id: string; n: number }[];
  return rows.length ? { count: rows.reduce((count, row) => count + row.n, 0), columnIds: rows.map(row => row.column_id) } : undefined;
}

function list(db: Database.Database, projectId: string): CardTrash {
  const rows = db.prepare(`SELECT c.id, c.title, col.name AS columnName, t.deleted_at AS deletedAt,
    t.prior_archive IS NOT NULL AS archived, t.stamp FROM local_card_trash t
    JOIN cards c ON c.id=t.card_id JOIN columns col ON col.id=c.column_id AND col.project_id=c.project_id
    WHERE c.project_id=? ORDER BY t.deleted_at DESC, c.id`).all(projectId) as Array<Omit<TrashedCard, 'archived'> & { archived: number }>;
  return { projectId, items: rows.map(row => ({ ...row, archived: Boolean(row.archived) })) };
}

/** A shared card counts every change, also one that leaves its archive date alone. */
function touch(db: Database.Database, id: string, now: string) {
  db.prepare(`UPDATE cards SET updated_at=?, content_revision=content_revision+
    EXISTS (SELECT 1 FROM team_projects WHERE project_id=cards.project_id) WHERE id=?`).run(now, id);
}

/** Call within the authorized transaction. The row, its position and its original archive date stay in place. */
export function putInTrash(store: StudioStore, card: Card, now: string) {
  const { db } = store;
  if (!card.archivedAt) store.setCardArchived({ id: card.id, archived: true });
  else touch(db, card.id, now);
  const { changes } = db.prepare("DELETE FROM project_memory_sources WHERE project_id=? AND kind='task' AND source_id=?").run(card.projectId, card.id);
  db.prepare('INSERT INTO local_card_trash(card_id,deleted_at,prior_archive,stamp,indexed) VALUES(?,?,?,?,?)')
    .run(card.id, now, card.archivedAt, randomUUID(), changes);
}

/** Returns the card to the board or, if it was archived before, to the archive. */
export function takeFromTrash(store: StudioStore, projectId: string, id: string, now: string) {
  const { db } = store;
  const row = db.prepare('SELECT prior_archive,indexed FROM local_card_trash WHERE card_id=?').get(id) as
    { prior_archive: string | null; indexed: number };
  db.prepare('DELETE FROM local_card_trash WHERE card_id=?').run(id);
  if (row.prior_archive === null) store.setCardArchived({ id, archived: false });
  else touch(db, id, now);
  if (row.indexed) syncTasks(store, projectId, id);
}

/** What stays connected while the card is in the trash, and what keeps it from being removed for good. */
export function localTrashEffects(store: StudioStore, { projectId, cardId }: TrashEffectsRequest): LocalTrashEffects {
  const { db } = store;
  return db.transaction(() => {
    if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)) throw Error(localOnly);
    if (store.card(cardId).projectId !== projectId) throw Error(changed);
    const locked = store.projectQueue(projectId).state === 'running' || cardSessionOccupied(db, cardId) ||
      !!db.prepare("SELECT 1 FROM workflows w,json_each(w.card_ids_json) c WHERE w.project_id=? AND w.state='running' AND c.value=?")
        .get(projectId, cardId);
    return { projectId, cardId, locked, ...cardLinks(db, projectId, cardId, true) };
  })();
}

/** Moving preserves the actual row, its links, its position and its original archive date. Only purging removes it. */
export function localCardTrash(store: StudioStore, input: TrashRequest): CardTrash {
  const db = store.db;
  return db.transaction(() => {
    const { projectId } = input;
    store.project(projectId);
    if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(projectId)) throw Error(localOnly);
    if (input.action === 'list') return list(db, projectId);
    if (input.confirmed !== true || typeof input.cardId !== 'string') throw Error(changed);
    if (store.projectQueue(projectId).state === 'running') throw Error('Warteschlange zuerst pausieren.');
    const id = input.cardId;
    const now = new Date().toISOString();
    if (input.action === 'move') {
      const card = store.card(id);
      const { expected } = input;
      if (!expected || card.projectId !== projectId || card.columnId !== expected.columnId || card.title !== expected.title ||
        card.updatedAt !== expected.updatedAt || card.archivedAt !== expected.archivedAt) throw Error(changed);
      putInTrash(store, card, now);
    } else if ((input.action === 'restore' || input.action === 'purge' && input.permanent === true) && typeof input.stamp === 'string') {
      if (!db.prepare(`SELECT 1 FROM local_card_trash t JOIN cards c ON c.id=t.card_id
        WHERE c.project_id=? AND c.id=? AND c.archived_at IS NOT NULL AND t.stamp=?`).get(projectId, id, input.stamp)) throw Error(changed);
      if (input.action === 'restore') takeFromTrash(store, projectId, id, now);
      else if (protectedLinks(cardLinks(db, projectId, id, true))) throw Error(linked);
      else {
        db.prepare('DELETE FROM local_card_trash WHERE card_id=?').run(id);
        db.prepare('DELETE FROM cards WHERE id=?').run(id);
      }
    } else throw Error(changed);
    return list(db, projectId);
  }).immediate();
}
