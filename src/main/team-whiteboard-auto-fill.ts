import type Database from 'better-sqlite3';
import type { TeamBoardAutoFill } from '../shared/team-whiteboard';
import { MAX_FULL_TEAM_BOARD_CARDS, teamWhiteboardCardPreview } from '../shared/whiteboard-board-map';
import type { StudioStore } from './store';
import { teamBoardSnapshot } from './team-board';
import { whiteboardSnapshot } from './whiteboard';
import { placeWhiteboardCards } from './whiteboard-board-map';
import { hiddenWhiteboardCards } from './whiteboard-hidden-cards';

/** Dirty markers commit with the source change, even if the coordinator is offline.
 * Wait until after the whole transaction so a promotion can link its own box first. */
export function installTeamBoardAutoFill(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_whiteboard_auto_fill (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    enabled INTEGER NOT NULL CHECK(enabled IN (0,1)),
    version INTEGER NOT NULL CHECK(version > 0),
    dirty INTEGER NOT NULL CHECK(dirty IN (0,1)),
    blocked TEXT CHECK(blocked IN ('capacity','error'))
  );
  CREATE INDEX IF NOT EXISTS idx_team_whiteboard_dirty ON team_whiteboard_auto_fill(project_id)
    WHERE enabled = 1 AND dirty = 1;
  CREATE TRIGGER IF NOT EXISTS team_fill_card_insert AFTER INSERT ON cards WHEN NEW.archived_at IS NULL BEGIN
    UPDATE team_whiteboard_auto_fill SET dirty = 1 WHERE project_id = NEW.project_id AND enabled = 1;
  END;
  CREATE TRIGGER IF NOT EXISTS team_fill_card_update AFTER UPDATE OF archived_at, column_id, position, project_id ON cards BEGIN
    UPDATE team_whiteboard_auto_fill SET dirty = 1 WHERE project_id IN (NEW.project_id, OLD.project_id) AND enabled = 1;
  END;
  CREATE TRIGGER IF NOT EXISTS team_fill_card_delete AFTER DELETE ON cards BEGIN
    UPDATE team_whiteboard_auto_fill SET dirty = 1 WHERE project_id = OLD.project_id AND enabled = 1;
  END;
  CREATE TRIGGER IF NOT EXISTS team_fill_box_delete AFTER DELETE ON whiteboard_nodes BEGIN
    UPDATE team_whiteboard_auto_fill SET dirty = 1 WHERE project_id = OLD.project_id AND enabled = 1;
  END;
  CREATE TRIGGER IF NOT EXISTS team_fill_link_change AFTER UPDATE OF card_id ON whiteboard_nodes
    WHEN OLD.card_id IS NOT NEW.card_id BEGIN
    UPDATE team_whiteboard_auto_fill SET dirty = 1 WHERE project_id = NEW.project_id AND enabled = 1;
  END;`);
}

export function teamBoardAutoFill(db: Database.Database, projectId: string): TeamBoardAutoFill {
  const row = db.prepare('SELECT enabled, version, blocked FROM team_whiteboard_auto_fill WHERE project_id = ?')
    .get(projectId) as { enabled: number; version: number; blocked: TeamBoardAutoFill['blocked'] | null } | undefined;
  return row ? { enabled: !!row.enabled, version: row.version, ...(row.blocked && { blocked: row.blocked }) }
    : { enabled: false, version: 0 };
}

export function setTeamBoardAutoFill(db: Database.Database, projectId: string, enabled: boolean, version: number) {
  // The caller holds the immediate whiteboard command transaction and checked the project admin.
  if (teamBoardAutoFill(db, projectId).version !== version)
    throw new Error('Whiteboard object changed. Reload before retrying.');
  db.prepare(`INSERT INTO team_whiteboard_auto_fill (project_id, enabled, version, dirty, blocked)
    VALUES (?, ?, ?, ?, NULL) ON CONFLICT(project_id) DO UPDATE SET enabled = excluded.enabled,
    version = excluded.version, dirty = excluded.dirty, blocked = NULL`)
    .run(projectId, Number(enabled), version + 1, Number(enabled));
}

export interface TeamBoardMaintenance {
  writable: (projectId: string) => boolean;
  onChange?: () => void;
}

/** A guarded host must explicitly authorize background changes without an active user session. */
export function reconcileTeamBoardCards(store: StudioStore, policy: TeamBoardMaintenance,
  validateProjection: (projectId: string) => void): void {
  const db = store.db;
  const jobs = db.prepare('SELECT project_id FROM team_whiteboard_auto_fill WHERE enabled = 1 AND dirty = 1 ORDER BY project_id')
    .all() as { project_id: string }[];
  let count = 0;
  for (const { project_id: projectId } of jobs) {
    if (count >= 4) break;
    try {
      const updated = db.transaction(() => {
        if (!db.prepare('SELECT 1 FROM team_whiteboard_auto_fill WHERE project_id = ? AND enabled = 1 AND dirty = 1')
          .get(projectId) || policy.writable(projectId) !== true) return false;
        const prior = teamBoardAutoFill(db, projectId);
        const before = (db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
          .get(projectId) as { revision: number } | undefined)?.revision ?? 0;
        let blocked: TeamBoardAutoFill['blocked'];
        let added = 0;
        try {
          // A savepoint rolls back every placement on a projection or size failure.
          db.transaction(() => {
            const board = whiteboardSnapshot(store, projectId);
            const visible = teamBoardSnapshot(store, projectId, undefined, MAX_FULL_TEAM_BOARD_CARDS);
            const hidden = new Set(hiddenWhiteboardCards(store, projectId));
            const preview = teamWhiteboardCardPreview(projectId, { ...visible, cards: visible.cards.filter(card => !hidden.has(card.id)) }, board.nodes);
            if (preview.cardIds.length > preview.available) { blocked = 'capacity'; return; }
            const result = placeWhiteboardCards(store, projectId, board, preview);
            if (result.added) validateProjection(projectId);
            added = result.added;
          })();
        } catch { blocked = 'error'; }
        db.prepare('UPDATE team_whiteboard_auto_fill SET dirty = 0, blocked = ? WHERE project_id = ?')
          .run(blocked ?? null, projectId);
        if (added || prior.blocked !== blocked) {
          db.prepare(`INSERT INTO team_whiteboard_state (project_id, revision) VALUES (?, ?)
            ON CONFLICT(project_id) DO UPDATE SET revision = excluded.revision`).run(projectId, before + 1);
        }
        return true;
      }).immediate();
      if (updated) { count++; policy.onChange?.(); }
    } catch { /* Leave uncommitted jobs dirty. A denied or busy project must not block other projects. */ }
  }
}
