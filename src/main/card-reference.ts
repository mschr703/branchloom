import { createHash, randomUUID } from 'node:crypto';
import { REFERENCE_LIMIT, type CardReference, type CardReferences, type ReferenceProtection, type ReferencePreview,
  type ReferenceRequest } from '../shared/card-reference';
import { obviousTerminalColumnName } from '../shared/review-destination';
import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { runDependencyRows } from './parallel-runs';
import type { StudioStore } from './store';

const changed = 'Kartenstand geändert. Prüfe die Auswahl erneut.';
const localOnly = 'Referenzen eines Teamprojekts änderst du in der Teamansicht.';

/** A team server answers with fixed codes. Only this device may see a card title in an error. */
export type ReferenceRefusals = { changed: string; queue: string; guarded: (title: string) => string };
const local: ReferenceRefusals = { changed, queue: 'Warteschlange zuerst pausieren.',
  guarded: title => `„${title}“ ist geschützt und bleibt eine Aufgabe.` };

type Row = { id: string; title: string; columnId: string; columnName: string; revision: number; updated: string;
  archived: string | null; completed: string | null; reference: string | null; runs: number;
  trashed: number; running: number; planned: number; finished: number; reviewed: number };

function protection(row: Row): ReferenceProtection | null {
  if (row.archived || row.trashed) return 'archived';
  if (row.running) return 'running';
  if (row.planned) return 'planned';
  if (row.completed || row.finished || obviousTerminalColumnName(row.columnName)) return 'done';
  return row.reviewed ? 'reviewed' : null;
}

function preview(store: StudioStore, projectId: string, ids: string[], { changed }: ReferenceRefusals): ReferencePreview[] {
  const { db } = store;
  if (!Array.isArray(ids) || !ids.length || ids.length > REFERENCE_LIMIT || new Set(ids).size !== ids.length ||
      ids.some(id => typeof id !== 'string')) throw Error(changed);
  const rows = db.prepare(`WITH chosen AS (SELECT value AS id FROM json_each(@ids)),
    routes AS (SELECT DISTINCT member.value AS id, w.state FROM workflows w, json_each(w.card_ids_json) member WHERE w.project_id=@projectId)
    SELECT c.id, c.title, c.column_id AS columnId, col.name AS columnName, c.content_revision AS revision, c.updated_at AS updated,
      c.archived_at AS archived, c.completed_at AS completed,
      (SELECT stamp FROM card_references WHERE id=c.id) AS reference,
      (SELECT count(*) FROM sessions WHERE card_id=c.id) + (SELECT count(*) FROM team_member_runs WHERE card_id=c.id) AS runs,
      EXISTS (SELECT 1 FROM local_card_trash WHERE card_id=c.id) AS trashed,
      EXISTS (SELECT 1 FROM ${occupiedSessions} WHERE card_id=c.id)
        OR EXISTS (SELECT 1 FROM team_member_runs WHERE card_id=c.id
          AND (state IN ('dispatching','running') OR state='reserved' AND expires_at>@now))
        OR EXISTS (SELECT 1 FROM team_agent_launches WHERE card_id=c.id AND state IN ('pending','dispatching')) AS running,
      EXISTS (SELECT 1 FROM routes WHERE id=c.id AND state NOT IN ('done','cancelled'))
        OR EXISTS (SELECT 1 FROM team_workflow_bindings WHERE card_id=c.id)
        OR EXISTS (SELECT 1 FROM team_coordination_cards WHERE card_id=c.id)
        OR EXISTS (SELECT 1 FROM team_follow_starts WHERE card_id=c.id AND revoked=0 AND run_id IS NULL AND expires_at>@now) AS planned,
      EXISTS (SELECT 1 FROM routes WHERE id=c.id AND state='done') AS finished,
      EXISTS (SELECT 1 FROM card_qa_reports WHERE card_id=c.id AND status='passed')
        OR EXISTS (SELECT 1 FROM board_reviews WHERE card_id=c.id AND approved IS NOT NULL)
        OR EXISTS (SELECT 1 FROM card_wireframes WHERE card_id=c.id AND approved_revision IS NOT NULL)
        OR EXISTS (SELECT 1 FROM card_dependency_approvals_v2 WHERE prerequisite_card_id=c.id)
        OR EXISTS (SELECT 1 FROM integration_items WHERE card_id=c.id)
        OR EXISTS (SELECT 1 FROM team_member_review_candidates moved JOIN team_member_runs r ON r.id=moved.run_id
          WHERE r.card_id=c.id AND moved.moved_at IS NOT NULL) AS reviewed
    FROM cards c JOIN columns col ON col.id=c.column_id JOIN chosen ON chosen.id=c.id
    WHERE c.project_id=@projectId ORDER BY col.position, c.position, c.created_at, c.id`)
    .all({ ids: JSON.stringify(ids), projectId, now: new Date().toISOString(), ...pendingExits(db) }) as Row[];
  if (rows.length !== ids.length) throw Error(changed);

  const open = db.prepare(`SELECT id, title FROM cards WHERE project_id=? AND archived_at IS NULL AND completed_at IS NULL
    ORDER BY position, created_at, id`).all(projectId) as { id: string; title: string }[];
  const waiting = new Map<string, Set<string>>();
  for (const edge of runDependencyRows(store, open.map(card => card.id), true)) {
    const children = waiting.get(edge.prerequisite_id) ?? new Set();
    waiting.set(edge.prerequisite_id, children.add(edge.child_card_id));
  }
  return rows.map(row => {
    const item = { id: row.id, title: row.title, columnName: row.columnName, reference: row.reference !== null,
      protection: protection(row), runs: row.runs, waiting: open.filter(card => waiting.get(row.id)?.has(card.id)) };
    const { columnId, revision, updated, reference } = row;
    const stamp = createHash('sha256').update(JSON.stringify([projectId, item, columnId, revision, updated, reference])).digest('hex');
    return { ...item, stamp };
  });
}

/** The caller has confirmed these cards and holds the transaction. */
export function markCardReferences({ db }: Pick<StudioStore, 'db'>, ids: string[]) {
  const insert = db.prepare('INSERT INTO card_references(id,stamp,created_at) VALUES(?,?,?)');
  const now = new Date().toISOString();
  for (const id of ids) insert.run(id, randomUUID(), now);
}

function list(store: StudioStore, projectId: string): CardReference[] {
  return store.db.prepare(`SELECT c.id, c.title, col.name AS columnName, r.stamp FROM card_references r
    JOIN cards c ON c.id=r.id JOIN columns col ON col.id=c.column_id
    WHERE c.project_id=? AND c.id NOT IN (SELECT card_id FROM local_card_trash)
    ORDER BY col.position, c.position, c.created_at, c.id`).all(projectId) as CardReference[];
}

/** Only the marker changes. The card itself is never rewritten, so an undo returns exactly the same task.
 * The caller holds the transaction and has checked the access to this project. */
export function changeCardReferences(store: StudioStore, input: ReferenceRequest, refusals: ReferenceRefusals): CardReferences {
  const { projectId } = input;
  const { changed } = refusals;
  if (input.action === 'list') return { projectId, items: list(store, projectId) };
  if (input.action === 'preview')
    return { projectId, items: list(store, projectId), preview: preview(store, projectId, input.cardIds, refusals) };
  const { action, confirmed, cards } = input;
  if (confirmed !== true || !Array.isArray(cards) || cards.some(card => !card || typeof card.stamp !== 'string')) throw Error(changed);
  const current = preview(store, projectId, cards.map(card => card.id), refusals);
  if (action === 'convert') {
    const stamps = new Map(current.map(card => [card.id, card.stamp]));
    if (current.some(card => card.reference) || cards.some(card => stamps.get(card.id) !== card.stamp)) throw Error(changed);
    const held = current.find(card => card.protection);
    if (held) throw Error(refusals.guarded(held.title));
    markCardReferences(store, cards.map(card => card.id));
  } else if (action === 'restore') {
    // The queue would pick the card up at once. Starting it must stay a separate decision.
    if (store.projectQueue(projectId).state === 'running') throw Error(refusals.queue);
    const remove = store.db.prepare('DELETE FROM card_references WHERE id=? AND stamp=?');
    for (const card of cards) if (remove.run(card.id, card.stamp).changes !== 1) throw Error(changed);
  } else throw Error(changed);
  return { projectId, items: list(store, projectId) };
}

export function localCardReferences(store: StudioStore, input: ReferenceRequest): CardReferences {
  const { db } = store;
  return db.transaction((): CardReferences => {
    store.project(input.projectId);
    if (db.prepare('SELECT 1 FROM team_projects WHERE project_id=?').get(input.projectId)) throw Error(localOnly);
    return changeCardReferences(store, input, local);
  }).immediate();
}
