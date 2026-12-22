import type Database from 'better-sqlite3';
import { requireTeamProjectCapability } from './team-workspace';

type RunRow = { id: string; workspace_id: string; project_id: string; card_id: string;
  base_commit: string; state: string; changed_paths_json: string; resolved: number };

export interface TeamMemberCollisionAssessment {
  runId: string;
  source: 'member-reported-paths';
  state: 'pending' | 'reported';
  comparedRuns: number;
  incomplete: boolean;
  /** An unresolved run from another card uses a different Git base and cannot be path-compared here. */
  differentBasePending?: boolean;
  matches: Array<{ runId: string; cardId: string; paths: string[] }>;
}

function reportedPaths(row: RunRow): string[] | null {
  if (!['succeeded', 'failed'].includes(row.state) || row.resolved) return null;
  try {
    const parsed: unknown = JSON.parse(row.changed_paths_json);
    if (!Array.isArray(parsed) || parsed.length > 100 || parsed.some((path) =>
      typeof path !== 'string' || !path || path.length > 300)) return null;
    return parsed;
  } catch { return null; }
}

// Branchloom currently runs on Windows, where differently cased path reports
// may still address the same file. Preserve the reported spelling in the UI.
function collisionKey(path: string): string { return path.toLowerCase(); }

/**
 * A warning based only on bounded member reports. An empty match list is not a
 * conflict-free merge verdict; unreported and uncertain runs are not comparable.
 */
export function assessTeamMemberRunCollisions(db: Database.Database, input: {
  credential: string; projectId: string; runId: string;
}): TeamMemberCollisionAssessment {
  const actor = requireTeamProjectCapability(db, input.credential, input.projectId, 'read_code');
  const target = db.prepare(`SELECT run.*, EXISTS(
    SELECT 1 FROM team_member_run_resolutions resolution WHERE resolution.run_id = run.id
  ) AS resolved FROM team_member_runs run WHERE run.id = ? AND run.project_id = ? AND run.workspace_id = ?`)
    .get(input.runId, input.projectId, actor.workspaceId) as RunRow | undefined;
  if (!target) throw new Error('Team member run is unavailable.');
  const differentBasePending = Boolean(db.prepare(`SELECT 1 FROM team_member_runs run
    WHERE run.workspace_id = ? AND run.project_id = ? AND run.card_id <> ?
      AND run.base_commit <> ? AND run.state IN ('reserved', 'dispatching', 'running', 'succeeded', 'failed')
      AND NOT EXISTS (SELECT 1 FROM team_member_run_resolutions resolution WHERE resolution.run_id = run.id)
    LIMIT 1`).get(actor.workspaceId, input.projectId, target.card_id, target.base_commit));
  const paths = reportedPaths(target);
  if (!paths) return { runId: target.id, source: 'member-reported-paths', state: 'pending',
    comparedRuns: 0, incomplete: true, differentBasePending, matches: [] };
  const rows = db.prepare(`SELECT run.*, EXISTS(
    SELECT 1 FROM team_member_run_resolutions resolution WHERE resolution.run_id = run.id
  ) AS resolved FROM team_member_runs run
    WHERE run.workspace_id = ? AND run.project_id = ? AND run.card_id <> ?
      AND run.base_commit = ? AND run.state IN ('reserved', 'dispatching', 'running', 'succeeded', 'failed')
      AND NOT EXISTS (SELECT 1 FROM team_member_run_resolutions resolution WHERE resolution.run_id = run.id)
    ORDER BY run.created_at DESC, run.id DESC LIMIT 501`)
    .all(actor.workspaceId, input.projectId, target.card_id, target.base_commit) as RunRow[];
  const own = new Set(paths.map(collisionKey));
  // The worker stops collecting at 100 paths without a separate truncation flag.
  // A full report may therefore omit additional paths, even when no overlap is found.
  let incomplete = rows.length > 500 || differentBasePending || paths.length >= 100;
  let comparedRuns = 0;
  const matches: TeamMemberCollisionAssessment['matches'] = [];
  for (const row of rows.slice(0, 500)) {
    const other = reportedPaths(row);
    if (!other) { incomplete = true; continue; }
    if (other.length >= 100) incomplete = true;
    comparedRuns += 1;
    const overlap = other.filter((path) => own.has(collisionKey(path)));
    if (overlap.length) {
      if (matches.length >= 30) { incomplete = true; continue; }
      const unique = [...new Set(overlap)].sort();
      if (unique.length > 20) incomplete = true;
      matches.push({ runId: row.id, cardId: row.card_id, paths: unique.slice(0, 20) });
    }
  }
  return { runId: target.id, source: 'member-reported-paths', state: 'reported',
    comparedRuns, incomplete, differentBasePending, matches };
}
