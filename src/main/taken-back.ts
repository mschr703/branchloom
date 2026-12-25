import type Database from 'better-sqlite3';
import { withoutHooks } from './divergent-integration';
import { verifiedCardWorktreePath } from './git-worktree';
import { cardSessionOccupied } from './local-session-occupancy';
import { openFiles } from './open-project-files';
import { contains, gitBusy, gitIn, line, names, namedBy, treeOf, type Git } from './project-git';
import type { StudioStore } from './store';

/**
 * One change that left the project. `undone_*` is the way the project went with it, `left_*` the way without it.
 * `leaving` and `returning` are only there while Git works, or after the app was closed in that moment.
 */
export interface TakeBackRow {
  id: number; project_id: string; card_id: string; item_id: number; repository_key: string; target_branch: string;
  undone_before: string; undone_after: string; left_before: string; left_after: string; next_before: string; next_after: string;
  item_json: string; state: 'leaving' | 'back' | 'returning' | 'again'; owner_pid: number | null; at: string;
}

export function installTakeBacks(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS take_backs (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
    item_id INTEGER NOT NULL, repository_key TEXT NOT NULL, target_branch TEXT NOT NULL,
    undone_before TEXT NOT NULL, undone_after TEXT NOT NULL, left_before TEXT NOT NULL, left_after TEXT NOT NULL,
    next_before TEXT NOT NULL, next_after TEXT NOT NULL, item_json TEXT NOT NULL,
    state TEXT NOT NULL CHECK (state IN ('leaving','back','returning','again')), owner_pid INTEGER, at TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS idx_take_backs_card ON take_backs(card_id, id);`);
}

/** The title of the card on one line, as Git expects it. */
export const subject = (title: string) => title.replace(/[\p{Cc}\s]+/gu, ' ').trim().slice(0, 200) || 'Card changes';

/** Puts a state of the project under the work of a card, where nobody is at work and nothing is open. `joined` names the files that come out of it, or nothing. */
function catchUp(store: StudioStore, row: TakeBackRow, state: string, joined: (git: Git, head: string) => string | null): boolean {
  if (cardSessionOccupied(store.db, row.card_id)) return false;
  try {
    const path = verifiedCardWorktreePath(store, { projectId: row.project_id, cardId: row.card_id });
    if (!path) return false;
    const git = gitIn(path), head = line(git, 'rev-parse', '--verify', 'HEAD^{commit}');
    if (contains(git, state, head) || gitBusy(git) || openFiles(path).length) return false;
    const tree = joined(git, head);
    if (!tree) return false;
    const commit = line(git, ...namedBy(git), 'commit-tree', tree, '-p', head, '-p', state, '-m', `Merge ${row.target_branch} into ${subject(store.card(row.card_id).title)}`);
    withoutHooks(options => git([...options, 'merge', '--quiet', '--ff-only', '--no-overwrite-ignore', '--no-stat', commit]));
    return true;
  } catch { return false; }
}
function join(git: Git, ...states: [string, string]): string | null {
  const { status, output } = git(['merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', ...states], { answers: [0, 1] });
  return status ? null : names(output)[0]!;
}

/**
 * Git counts what was taken back as known, so a card that goes on would come back without its first part. This puts the present project
 * under the work of the card, together with that part. The files in the folder stay as they are, apart from what the project had in addition.
 */
export function rejoinCard(store: StudioStore, cardId: string): boolean {
  const row = store.db.prepare("SELECT * FROM take_backs WHERE card_id = ? AND state = 'back' ORDER BY id DESC LIMIT 1").get(cardId) as TakeBackRow | undefined;
  return !!row && catchUp(store, row, row.left_after, (git, head) => contains(git, head, row.left_before) ? treeOf(git, row.left_before) : join(git, row.left_before, head));
}
/** The project has the result once more, so the folder of the card must not offer it as new. Only a folder that went without it knows the difference. */
export const settleCard = (store: StudioStore, row: TakeBackRow): boolean =>
  catchUp(store, row, row.next_after, (git, head) => contains(git, row.left_after, head) ? join(git, head, row.next_after) : null);

/** Changes that are in the history of the project but not in its files, as pairs of the state before and after. A card that was adopted once more has them again. */
export const takenBackSpans = (db: Database.Database, projectId: string): (readonly [before: string, after: string])[] =>
  (db.prepare(`SELECT undone_before, undone_after FROM take_backs t WHERE project_id = ? AND state = 'back'
    AND NOT EXISTS (SELECT 1 FROM integration_items i WHERE i.card_id = t.card_id AND i.state = 'integrated' AND i.updated_at >= t.at)`).all(projectId) as TakeBackRow[]).map(row => [row.undone_before, row.undone_after]);
