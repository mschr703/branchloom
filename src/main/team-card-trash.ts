import { ARCHIVE_CHANGED, ARCHIVE_PAGE } from '../shared/team-card-archive';
import { checkedTrashCommand, checkedTrashEffects, checkedTrashPage, protectedLinks, TRASH_PROTECTED, type TeamTrashEffects,
  type TeamTrashPage, type TeamTrashReceipt, type TrashedTeamCard } from '../shared/team-card-trash';
import { cardLinks } from './card-links';
import { putInTrash, takeFromTrash } from './card-trash';
import type { StudioStore } from './store';
import { readArchiveRequests, reviewArchiveRequest, safeArchiveTitle } from './team-archive-requests';
import { commitCardCommand, guardSharedArchive, requireArchiveManager, sharedArchiveLocked } from './team-card-archive';
import { requireTeamProjectCapability } from './team-workspace';

export function readTeamCardTrash(store: StudioStore, credential: string, projectId: string, before?: string): TeamTrashPage {
  const { db } = store;
  return db.transaction(() => {
    const actor = requireArchiveManager(db, credential, projectId);
    const scope = { projectId, workspaceId: actor.workspaceId, expectedMemberId: actor.id };
    const cursor = before ? db.prepare(`SELECT t.deleted_at FROM local_card_trash t JOIN cards c ON c.id=t.card_id
      WHERE c.project_id=? AND c.id=?`).pluck().get(projectId, before) : null;
    if (before && !cursor) throw Error(ARCHIVE_CHANGED);
    const rows = db.prepare(`SELECT c.id,c.title,col.name AS columnName,t.deleted_at AS deletedAt,t.prior_archive IS NOT NULL AS archived,
        c.content_revision AS revision,s.stamp AS archiveStamp,c.planned_due_date AS plannedDueDate,c.completed_at AS completedAt
      FROM local_card_trash t JOIN cards c ON c.id=t.card_id JOIN columns col ON col.project_id=c.project_id AND col.id=c.column_id
      JOIN team_card_archive_states s ON s.card_id=c.id
      WHERE c.project_id=? AND (? IS NULL OR (t.deleted_at,c.id)<(?,?))
      ORDER BY t.deleted_at DESC,c.id DESC LIMIT ?`)
      .all(projectId, cursor, cursor, before ?? null, ARCHIVE_PAGE + 1) as (Omit<TrashedTeamCard, 'archived'> & { archived: number })[];
    const cards = rows.slice(0, ARCHIVE_PAGE).map(row => ({ ...row, archived: row.archived === 1,
      title: safeArchiveTitle(row.title), columnName: safeArchiveTitle(row.columnName) }));
    return checkedTrashPage({ ...scope, cards, requests: before ? [] : readArchiveRequests(db, projectId, 'trash'),
      next: rows.length > cards.length ? cards.at(-1)!.id : null }, before ? { ...scope, before } : scope);
  })();
}

/** What hangs on a card. Whoever may propose can check an open card. Archived and trashed ones stay with the managers. */
export function readTeamTrashEffects(store: StudioStore, credential: string, projectId: string, cardId: string): TeamTrashEffects {
  const { db } = store;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'propose_plan');
    const card = db.prepare(`SELECT c.content_revision AS revision,c.archived_at AS archivedAt,s.stamp AS archiveStamp,t.deleted_at AS deletedAt
      FROM cards c JOIN team_card_archive_states s ON s.card_id=c.id LEFT JOIN local_card_trash t ON t.card_id=c.id
      WHERE c.project_id=? AND c.id=?`).get(projectId, cardId) as
      Pick<TeamTrashEffects, 'revision' | 'archivedAt' | 'archiveStamp' | 'deletedAt'> | undefined;
    if (!card || card.archivedAt) requireArchiveManager(db, credential, projectId);
    if (!card) throw Error(ARCHIVE_CHANGED);
    const scope = { projectId, workspaceId: actor.workspaceId, expectedMemberId: actor.id, cardId };
    return checkedTrashEffects({ ...scope, ...card, locked: sharedArchiveLocked(db, projectId, cardId, true),
      ...cardLinks(db, projectId, cardId) }, scope);
  })();
}

/** Moving and restoring keep the row. Only an unlinked card can be removed for good, and only from the trash. */
export function changeTeamCardTrash(store: StudioStore, credential: string, input: unknown): TeamTrashReceipt {
  const command = checkedTrashCommand(input);
  const { projectId, cardId, action } = command;
  const { db } = store;
  return commitCardCommand(store, credential, command, 'card_trash', now => {
    const trashed = 'expectedDeletedAt' in command;
    const archivedAt = action === 'trash' ? command.expectedArchivedAt : null;
    if (!db.prepare(`SELECT 1 FROM cards c JOIN team_card_archive_states s ON s.card_id=c.id LEFT JOIN local_card_trash t ON t.card_id=c.id
        WHERE c.id=? AND c.project_id=? AND c.content_revision=? AND s.stamp=? AND t.deleted_at IS ? AND (? OR c.archived_at IS ?)`)
      .get(cardId, projectId, command.expectedRevision, command.expectedArchiveStamp, trashed ? command.expectedDeletedAt : null,
        Number(trashed), archivedAt)) throw Error(ARCHIVE_CHANGED);
    if (action === 'propose' || action === 'accept' || action === 'reject') reviewArchiveRequest(db, command, now, 'trash');
    if (action === 'propose' || action === 'reject') return;
    guardSharedArchive(db, projectId, cardId, action !== 'restore');
    if (action === 'restore') return takeFromTrash(store, projectId, cardId, now);
    if (action !== 'purge') return putInTrash(store, store.card(cardId), now);
    // The consequences may have changed since they were shown. Any protected link keeps the card.
    if (protectedLinks(cardLinks(db, projectId, cardId))) throw Error(TRASH_PROTECTED);
    db.prepare('DELETE FROM local_card_trash WHERE card_id=?').run(cardId);
    db.prepare("UPDATE team_card_creations SET title='',details_hash='' WHERE card_id=?").run(cardId);
    db.prepare('DELETE FROM cards WHERE id=?').run(cardId);
  });
}
