import { occupiedSessions, pendingExits } from './local-session-occupancy';
import { createHash } from 'node:crypto';
import type Database from 'better-sqlite3';
import { ARCHIVE_CHANGED, ARCHIVE_LOCKED, ARCHIVE_PAGE, archiveResultRevision, checkedArchiveChange, checkedArchivePage,
  checkedArchiveReview, type ArchiveCommandBase, type ArchivedTeamCard, type TeamArchiveCommand, type TeamArchivePage,
  type TeamArchiveReceipt } from '../shared/team-card-archive';
import type { StudioStore } from './store';
import { safeArchiveTitle, readArchiveRequests, reviewArchiveRequest } from './team-archive-requests';
import { requireTeamProjectCapability } from './team-workspace';

export const ARCHIVE_DENIED = 'Team card archive is not permitted.';
export function requireArchiveManager(db: Database.Database, credential: string, projectId: string) {
  const member = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
  if (member.role !== 'owner' && member.role !== 'admin') throw Error(ARCHIVE_DENIED);
  requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
  return member;
}

/** Recheck direct neighbors inside SQLite. No graph, session or launch data crosses the boundary. */
export function sharedArchiveLocked(db: Database.Database, projectId: string, cardId: string, archive: boolean): boolean {
  return !!db.prepare(`WITH edges(child,parent) AS (
      SELECT child_card_id,depends_on_card_id FROM card_splits WHERE depends_on_card_id IS NOT NULL
      UNION ALL SELECT child_card_id,prerequisite_card_id FROM card_run_dependencies
      UNION ALL SELECT child_card_id,prerequisite_card_id FROM whiteboard_edge_dependencies
      UNION ALL SELECT child.card_id,parent.card_id FROM workflow_plan_members child
        JOIN workflows w ON w.id=child.workflow_id JOIN json_each(child.after_json) edge
        JOIN workflow_plan_members parent ON parent.workflow_id=edge.value AND parent.run_id=child.run_id
        WHERE w.project_id=@projectId AND w.state NOT IN ('done','cancelled')
    ), related(id) AS (
      SELECT @cardId UNION SELECT child FROM edges WHERE parent=@cardId UNION SELECT parent FROM edges WHERE child=@cardId
      UNION SELECT card_id FROM team_coordination_cards
        WHERE group_id IN (SELECT group_id FROM team_coordination_cards WHERE card_id=@cardId)
    )
    SELECT 1 FROM project_queues WHERE project_id=@projectId AND state='running'
    UNION ALL SELECT 1 FROM ${occupiedSessions} WHERE card_id IN related
    UNION ALL SELECT 1 FROM team_member_runs WHERE card_id IN related
      AND (state IN ('running','dispatching') OR (state='reserved' AND expires_at>@now))
    UNION ALL SELECT 1 FROM team_agent_launches WHERE card_id IN related AND state IN ('pending','dispatching')
    UNION ALL SELECT 1 FROM workflows w,json_each(w.card_ids_json) c WHERE w.project_id=@projectId
      AND w.state IN ('running','paused') AND c.value IN related
    UNION ALL SELECT 1 FROM workflow_rounds w JOIN workflow_plan_members m ON m.run_id=w.run_id
      WHERE w.project_id=@projectId AND w.ended_at IS NULL AND m.card_id IN related
    UNION ALL SELECT 1 FROM team_workflow_bindings WHERE card_id=@cardId AND @archive=1
    LIMIT 1`).get({ projectId, cardId, now: new Date().toISOString(), archive: Number(archive), ...pendingExits(db) });
}

export function guardSharedArchive(db: Database.Database, projectId: string, cardId: string, archive: boolean) {
  if (sharedArchiveLocked(db, projectId, cardId, archive)) throw Error(ARCHIVE_LOCKED);
  // A later restore must not revive consent for a pending automatic follow-up.
  db.prepare('UPDATE team_follow_starts SET revoked=1 WHERE project_id=? AND revoked=0 AND run_id IS NULL AND (card_id=? OR source_card=?)')
    .run(projectId, cardId, cardId);
  db.prepare(`UPDATE team_manager_repairs SET revoked=1 WHERE project_id=? AND revoked=0 AND run_id IS NULL AND
    group_id IN (SELECT group_id FROM team_coordination_cards WHERE card_id=?)`).run(projectId, cardId);
}

export function readTeamCardArchive(store: StudioStore, credential: string, projectId: string,
  before?: string): TeamArchivePage {
  const { db } = store;
  return db.transaction(() => {
    const actor = requireArchiveManager(db, credential, projectId);
    const scope = { projectId, workspaceId: actor.workspaceId, expectedMemberId: actor.id };
    const cursor = before ? db.prepare('SELECT archived_at FROM cards WHERE project_id=? AND id=? AND archived_at IS NOT NULL')
      .pluck().get(projectId, before) : null;
    if (before && !cursor) throw Error(ARCHIVE_CHANGED);
    const rows = db.prepare(`SELECT c.id,c.title,col.name AS columnName,c.archived_at AS archivedAt,c.content_revision AS revision,
        s.stamp AS archiveStamp,c.planned_due_date AS plannedDueDate,c.completed_at AS completedAt
      FROM cards c JOIN columns col ON col.project_id=c.project_id AND col.id=c.column_id
      JOIN team_card_archive_states s ON s.card_id=c.id
      WHERE c.project_id=? AND c.archived_at IS NOT NULL AND c.id NOT IN (SELECT card_id FROM local_card_trash)
        AND (? IS NULL OR (c.archived_at,c.id)<(?,?))
      ORDER BY c.archived_at DESC,c.id DESC LIMIT ?`)
      .all(projectId, cursor, cursor, before ?? null, ARCHIVE_PAGE + 1) as ArchivedTeamCard[];
    const cards = rows.slice(0, ARCHIVE_PAGE).map(row => ({
      ...row, title: safeArchiveTitle(row.title), columnName: safeArchiveTitle(row.columnName),
    }));
    const requests = before ? [] : readArchiveRequests(db, projectId);
    return checkedArchivePage({ ...scope, cards, requests, next: rows.length > cards.length ? cards.at(-1)!.id : null },
      before ? { ...scope, before } : scope);
  })();
}

export function changeTeamCardArchive(store: StudioStore, credential: string, input: unknown): TeamArchiveReceipt {
  return commitArchiveCommand(store, credential, checkedArchiveChange(input));
}

export function reviewTeamCardArchive(store: StudioStore, credential: string, input: unknown): TeamArchiveReceipt {
  return commitArchiveCommand(store, credential, checkedArchiveReview(input));
}

function commitArchiveCommand(store: StudioStore, credential: string, command: TeamArchiveCommand): TeamArchiveReceipt {
  const { projectId, cardId, action, expectedRevision } = command;
  const direct = 'expectedArchivedAt' in command;
  const { db } = store;
  return commitCardCommand(store, credential, command, 'card_archive', now => {
    if (!db.prepare(`SELECT 1 FROM cards c JOIN team_card_archive_states s ON s.card_id=c.id
        WHERE c.id=? AND c.project_id=? AND c.content_revision=? AND c.archived_at IS ? AND s.stamp=?
          AND c.id NOT IN (SELECT card_id FROM local_card_trash)`)
      .get(cardId, projectId, expectedRevision, direct ? command.expectedArchivedAt : null, command.expectedArchiveStamp))
      throw Error(ARCHIVE_CHANGED);
    if (!direct) reviewArchiveRequest(db, command, now);
    if (direct || action === 'accept') store.setCardArchived({ id: cardId, archived: action !== 'restore' });
  });
}

/** The receipt and the local store transition commit together. Read rights alone never expose the archive or the trash. */
export function commitCardCommand<A extends string>(store: StudioStore, credential: string,
  command: ArchiveCommandBase & { action: A; reason?: string }, name: 'card_archive' | 'card_trash', apply: (now: string) => void) {
  const { workspaceId, projectId, expectedMemberId, cardId, action, mutationId, expectedRevision } = command;
  const { db } = store;
  return db.transaction(() => {
    const actor = action === 'propose' ? requireTeamProjectCapability(db, credential, projectId, 'propose_plan') :
      requireArchiveManager(db, credential, projectId);
    if (actor.id !== expectedMemberId || actor.workspaceId !== workspaceId ||
        (action === 'propose' && (actor.role === 'owner' || actor.role === 'admin'))) throw Error(ARCHIVE_DENIED);
    // Keep reasons in the pending inbox only. Receipts bind a retry without retaining the text.
    const payload = JSON.stringify(command.reason === undefined ? command :
      { ...command, reason: createHash('sha256').update(command.reason).digest('hex') });
    const receipt = { cardId, mutationId, action, revision: archiveResultRevision(command) };
    const prior = db.prepare(`SELECT actor_id,project_id,command,payload_json FROM team_card_commands
      WHERE workspace_id=@workspaceId AND mutation_id=@mutationId
      UNION ALL SELECT actor_id,project_id,'card_trash',payload_json FROM team_card_purges
      WHERE workspace_id=@workspaceId AND mutation_id=@mutationId`).get({ workspaceId, mutationId }) as
      { actor_id: string; project_id: string; command: string; payload_json: string } | undefined;
    if (prior) {
      if (prior.actor_id !== actor.id || prior.project_id !== projectId || prior.command !== name ||
          prior.payload_json !== payload) throw Error(ARCHIVE_CHANGED);
      return { ...receipt, repeated: true };
    }
    const now = new Date().toISOString();
    apply(now);
    if (action === 'purge') db.prepare(`INSERT INTO team_card_purges (workspace_id,mutation_id,actor_id,project_id,payload_json,created_at)
      VALUES(?,?,?,?,?,?)`).run(workspaceId, mutationId, actor.id, projectId, payload, now);
    else db.prepare(`INSERT INTO team_card_commands
      (workspace_id,mutation_id,actor_id,project_id,card_id,command,payload_json,base_revision,committed_revision,created_at)
      VALUES(?,?,?,?,?,?,?,?,?,?)`).run(workspaceId, mutationId, actor.id, projectId, cardId, name,
        payload, expectedRevision, receipt.revision, now);
    return { ...receipt, repeated: false };
  }).immediate();
}
