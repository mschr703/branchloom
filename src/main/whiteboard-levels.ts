import type Database from 'better-sqlite3';
import { MAX_WHITEBOARD_DEPTH } from '../shared/whiteboard-levels';
import type { StudioStore } from './store';

type Table = 'whiteboard_nodes' | 'whiteboard_sections' | 'whiteboard_free_lines';

/** Where an item lies. Empty means the main board, as for everything saved before there were levels.
 * An app without levels removes a sub-board without looking inside. Its contents then return to the main board.
 * Undo puts rows back in any order, so the link is checked at the end of the transaction. */
export function installWhiteboardLevel(db: Database.Database, table: Table): void {
  const columns = new Set((db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(column => column.name));
  if (!columns.has('board_id')) db.exec(`ALTER TABLE ${table} ADD COLUMN board_id TEXT
    REFERENCES whiteboard_nodes(id) ON DELETE SET NULL DEFERRABLE INITIALLY DEFERRED`);
  // Kept apart from content_kind, which an app without levels writes back with every save.
  if (table === 'whiteboard_nodes' && !columns.has('is_board'))
    db.exec('ALTER TABLE whiteboard_nodes ADD COLUMN is_board INTEGER NOT NULL DEFAULT 0 CHECK (is_board IN (0, 1))');
}

/** The level for a new item. A sub-board must exist in the same project. */
export function checkedBoardId(store: StudioStore, projectId: string, value: unknown): string | null {
  if (value == null) return null;
  const known = typeof value === 'string'
    && store.db.prepare('SELECT 1 FROM whiteboard_nodes WHERE id = ? AND project_id = ? AND is_board = 1').get(value, projectId);
  if (!known) throw new Error('Dieses Whiteboard gibt es in diesem Projekt nicht.');
  return value as string;
}

/** The canvas of a team project is written through the team's own commands, with its rights and revisions. */
export function refuseTeamProject(store: StudioStore, projectId: string): void {
  if (store.db.prepare('SELECT 1 FROM team_projects WHERE project_id = ?').get(projectId))
    throw new Error('Diese Aktion ist nur in lokalen Projekten verfügbar. Bearbeite innere Whiteboards im Team im gemeinsamen Whiteboard.');
}

export function checkSubBoardPlace(store: StudioStore, boardId: string | null): void {
  const { depth } = store.db.prepare(`WITH RECURSIVE above(id, depth) AS (
      SELECT ?, 0 UNION ALL SELECT n.board_id, above.depth + 1 FROM above JOIN whiteboard_nodes n ON n.id = above.id WHERE above.depth <= ${MAX_WHITEBOARD_DEPTH}
    ) SELECT MAX(depth) AS depth FROM above`).get(boardId) as { depth: number };
  if (depth >= MAX_WHITEBOARD_DEPTH) throw new Error(`Whiteboards lassen sich höchstens ${MAX_WHITEBOARD_DEPTH} Ebenen tief anlegen.`);
}

export const acrossLevels = () => new Error('Verbindungen und Bereiche bleiben auf einer Ebene des Whiteboards.');
