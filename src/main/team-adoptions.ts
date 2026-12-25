import type Database from 'better-sqlite3';
import type { TeamResultTarget } from '../shared/team-result-adoption';
import { contains, gitIn, type Git } from './project-git';
import type { Span } from './without-change';

/**
 * One result that this device brought into the folder of a cloud project. `adopted_*` is the way the project went with it and `left_*` the
 * way without it. `leaving` and `returning` with `next_*` are only there while Git works, or after the app was closed in that moment.
 */
export interface TeamAdoption {
  id: number; workspace_id: string; project_id: string; card_id: string; result_head: string; root: string; branch: string; state: 'in' | 'leaving' | 'out' | 'returning';
  adopted_before: string; adopted_after: string; left_before: string | null; left_after: string | null; next_before: string | null; next_after: string | null;
  from_column_id: string | null; to_column_id: string | null; owner_pid: number | null;
}
type Scope = Pick<TeamResultTarget, 'workspaceId' | 'projectId'>;
type Moved = (root: string, before: string, after: string) => void;
const alive = (pid: number | null) => { if (!pid) return false; try { process.kill(pid, 0); return true; } catch (error) { return (error as NodeJS.ErrnoException).code === 'EPERM'; } };

/** What Git alone does not say: a result that was taken out again stays in the history of the project. */
export class TeamAdoptions {
  constructor(private readonly db: Database.Database, private readonly moved?: Moved) {
    db.exec(`CREATE TABLE IF NOT EXISTS team_adoptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT, workspace_id TEXT NOT NULL, project_id TEXT NOT NULL, card_id TEXT NOT NULL, result_head TEXT NOT NULL,
      root TEXT NOT NULL, branch TEXT NOT NULL, state TEXT NOT NULL CHECK (state IN ('in','leaving','out','returning')),
      adopted_before TEXT NOT NULL, adopted_after TEXT NOT NULL, left_before TEXT, left_after TEXT, next_before TEXT, next_after TEXT,
      from_column_id TEXT, to_column_id TEXT, owner_pid INTEGER,
      UNIQUE (workspace_id, project_id, card_id, result_head))`);
  }

  /** The rows of one project. An interrupted step is settled first. */
  of({ workspaceId, projectId }: Scope): TeamAdoption[] {
    const rows = () => this.db.prepare('SELECT * FROM team_adoptions WHERE workspace_id = ? AND project_id = ? ORDER BY id').all(workspaceId, projectId) as TeamAdoption[];
    this.settle(rows());
    return rows();
  }
  /** Results that are in the history of this state, but not in its files. */
  out(scope: Scope, git: Git, target: string): TeamAdoption[] {
    return this.of(scope).filter(row => row.state === 'out' && contains(git, row.left_after!, target));
  }

  entered({ workspaceId, projectId, cardId }: TeamResultTarget, head: string, root: string, branch: string, [before, after]: Span): void {
    this.db.prepare(`INSERT INTO team_adoptions (workspace_id, project_id, card_id, result_head, root, branch, state, adopted_before, adopted_after) VALUES (?, ?, ?, ?, ?, ?, 'in', ?, ?)
      ON CONFLICT DO UPDATE SET state = 'in', root = excluded.root, branch = excluded.branch, adopted_before = excluded.adopted_before, adopted_after = excluded.adopted_after`)
      .run(workspaceId, projectId, cardId, head, root, branch, before, after);
  }
  /** The columns of the card before and after it was finished with this result. */
  finished({ workspaceId, projectId, cardId }: TeamResultTarget, head: string, from: string, to: string): void {
    this.db.prepare('UPDATE team_adoptions SET from_column_id = ?, to_column_id = ? WHERE workspace_id = ? AND project_id = ? AND card_id = ? AND result_head = ?').run(from, to, workspaceId, projectId, cardId, head);
  }

  /** Written before Git moves the branch. What it returns says afterwards whether it did. */
  begin(rows: readonly TeamAdoption[], root: string, [before, after]: Span): () => boolean {
    for (const row of rows) this.db.prepare('UPDATE team_adoptions SET state = ?, root = ?, next_before = ?, next_after = ?, owner_pid = ? WHERE id = ?')
      .run(row.state === 'in' ? 'leaving' : 'returning', root, before, after, process.pid, row.id);
    return () => { this.settle(this.byId(rows.map(row => row.id))); return contains(gitIn(root), after, 'HEAD'); };
  }
  private byId(ids: number[]) { return this.db.prepare('SELECT * FROM team_adoptions WHERE id IN (SELECT value FROM json_each(?))').all(JSON.stringify(ids)) as TeamAdoption[]; }

  /** After a start: finishes what Git had done already when the app closed, and forgets the rest. */
  recover(): void { this.settle(this.db.prepare("SELECT * FROM team_adoptions WHERE state IN ('leaving','returning') ORDER BY id").all() as TeamAdoption[]); }
  private settle(rows: TeamAdoption[]): void {
    const steps = new Map<string, [root: string, before: string, after: string]>();
    for (const row of rows) {
      const leaving = row.state === 'leaving';
      if ((!leaving && row.state !== 'returning') || (row.owner_pid !== process.pid && alive(row.owner_pid))) continue;
      const { root, next_before: before, next_after: after } = row;
      let there: boolean;
      try { there = contains(gitIn(root), after!, `refs/heads/${row.branch}`); } catch { continue; }
      const state = there === leaving ? 'out' : 'in';
      if (there) this.db.prepare(`UPDATE team_adoptions SET ${leaving ? 'left_before = ?, left_after' : 'adopted_before = ?, adopted_after'} = ? WHERE id = ?`).run(before, after, row.id);
      this.db.prepare('UPDATE team_adoptions SET state = ?, next_before = NULL, next_after = NULL, owner_pid = NULL WHERE id = ?').run(state, row.id);
      if (there) steps.set(after!, [root, before!, after!]);
    }
    for (const step of steps.values()) try { this.moved?.(...step); } catch { /* The next adoption takes it along. */ }
  }
}
