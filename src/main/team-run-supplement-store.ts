import type Database from 'better-sqlite3';
import { memberRunFreshness } from '../shared/member-run-freshness';
import type { SupplementLink } from '../shared/team-run-supplement';

/** One immutable request per opted-in run. An ended channel can never be re-opened. */
export function installRunSupplements(db: Database.Database) {
  db.exec(`CREATE TABLE IF NOT EXISTS team_run_supplements (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    channel_hash TEXT, request_id TEXT UNIQUE, sender_id TEXT REFERENCES team_members(id),
    assignment_id TEXT, assignment_revision INTEGER, text TEXT, created_at TEXT, released_at TEXT,
    closed_at TEXT, closure TEXT CHECK(closure IN ('withdrawn','declined')), fetched_at TEXT, receipt TEXT,
    outcome TEXT CHECK(outcome IN ('considered','blocked','question')), reply TEXT, answered_at TEXT,
    accepted INTEGER CHECK(accepted IN (0,1)), review_note TEXT, reviewed_by TEXT REFERENCES team_members(id),
    reviewed_at TEXT, evidence TEXT
  );
  CREATE TRIGGER IF NOT EXISTS supplement_end AFTER UPDATE OF state,stop_requested_at ON team_member_runs
    WHEN NEW.state NOT IN ('dispatching','running') OR NEW.stop_requested_at IS NOT NULL
    BEGIN UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL WHERE run_id=NEW.id; END;
  CREATE TRIGGER IF NOT EXISTS supplement_actor AFTER UPDATE OF role_revision,revoked_at,hosted_account_id ON team_members
    WHEN NEW.role_revision IS NOT OLD.role_revision OR NEW.revoked_at IS NOT OLD.revoked_at OR
      NEW.hosted_account_id IS NOT OLD.hosted_account_id
    BEGIN UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL WHERE channel_hash IS NOT NULL AND
      (sender_id=OLD.id OR run_id IN (SELECT id FROM team_member_runs WHERE actor_id=OLD.id)); END;
  CREATE TRIGGER IF NOT EXISTS supplement_account AFTER UPDATE OF disabled_at ON hosted_accounts
    WHEN NEW.disabled_at IS NOT NULL BEGIN
      UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL WHERE channel_hash IS NOT NULL AND
        (sender_id IN (SELECT id FROM team_members WHERE hosted_account_id=OLD.id)
        OR run_id IN (SELECT r.id FROM team_member_runs r JOIN team_members m ON m.id=r.actor_id WHERE m.hosted_account_id=OLD.id)); END;
  CREATE TRIGGER IF NOT EXISTS supplement_start_permission AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability='start_agent' BEGIN
      UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL WHERE run_id IN
        (SELECT id FROM team_member_runs WHERE project_id=OLD.project_id AND actor_id=OLD.member_id); END;
  CREATE TRIGGER IF NOT EXISTS supplement_deputy AFTER UPDATE ON team_manager_deputies
    WHEN NEW.revision<>OLD.revision BEGIN UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL
      WHERE assignment_id=OLD.assignment_id AND assignment_revision=OLD.revision; END;`);
  for (const table of ['team_project_permissions', 'team_project_defaults']) {
    for (const event of ['INSERT','UPDATE','DELETE']) {
      const row = event === 'DELETE' ? 'OLD' : 'NEW';
      db.exec(`CREATE TRIGGER IF NOT EXISTS supplement_${table}_${event} AFTER ${event} ON ${table}
        BEGIN UPDATE team_run_supplements SET channel_hash=NULL, receipt=NULL WHERE channel_hash IS NOT NULL
          AND run_id IN (SELECT r.id FROM team_member_runs r WHERE r.project_id=${row}.project_id AND
            COALESCE((SELECT p.access FROM team_project_permissions p WHERE p.project_id=r.project_id AND p.member_id=r.actor_id),
              (SELECT access FROM team_project_defaults WHERE project_id=r.project_id),'edit')<>'edit'
            AND EXISTS (SELECT 1 FROM team_members m WHERE m.id=r.actor_id AND m.role<>'owner')); END;`);
    }
  }
}

export function needsSupplementReview(db: Database.Database, runId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM team_run_supplements WHERE run_id=? AND released_at IS NOT NULL
    AND closed_at IS NULL AND accepted IS NOT 1`).get(runId);
}

export type SupplementRow = {
  run_id: string; card_id: string; actor_id: string; device_id: string; card_revision: number;
  card_plan_context: string; base_commit: string; base_revision: number; state: string; updated_at: string;
  exit_code: number | null; stop_requested_at: string | null; changed_paths_json: string;
  channel_hash: string | null; request_id: string | null; sender_id: string | null;
  assignment_id: string | null; assignment_revision: number | null; text: string | null; created_at: string | null;
  released_at: string | null; closed_at: string | null; closure: 'withdrawn' | 'declined' | null;
  fetched_at: string | null; receipt: string | null; outcome: import('../shared/team-run-supplement').SupplementOutcome | null;
  reply: string | null; answered_at: string | null; accepted: number | null; review_note: string | null;
  reviewed_by: string | null; reviewed_at: string | null; evidence: string | null;
};

export function supplementState(row: SupplementRow, now: number): SupplementLink['state'] {
  if (row.closure) return row.closure;
  if (row.reviewed_at) return row.accepted ? 'approved' : 'rework';
  if (row.released_at && row.state === 'succeeded') return 'review';
  if (row.channel_hash == null || row.state !== 'running' || row.stop_requested_at ||
    memberRunFreshness('running', row.updated_at, new Date(now).toISOString()) !== 'fresh') return 'expired';
  if (row.answered_at) return 'answered';
  if (row.fetched_at) return 'fetched';
  if (row.released_at) return 'released';
  return row.request_id ? 'offered' : 'available';
}

/** The board carries only a navigation hint. Bodies, responses and worker proofs stay off the board. */
export function supplementLinks(db: Database.Database, projectId: string, readerId: string, manager: boolean,
  cards: string[], now: number): Map<string, SupplementLink> {
  const links = new Map<string, SupplementLink>();
  if (!cards.length) return links;
  const rows = db.prepare(`SELECT r.card_id, r.state, r.updated_at, r.stop_requested_at, s.run_id, s.request_id,
      s.channel_hash IS NOT NULL AS enabled, s.closure, s.reviewed_at, s.accepted, s.released_at, s.fetched_at, s.answered_at
    FROM team_member_runs r JOIN team_run_supplements s ON s.run_id=r.id
      LEFT JOIN team_member_review_candidates moved ON moved.run_id=r.id AND moved.moved_at IS NOT NULL
        AND moved.committed_revision=r.card_revision+1 AND s.accepted=1
      JOIN cards c ON c.id=r.card_id AND (c.content_revision=r.card_revision OR
        (c.content_revision=moved.committed_revision AND c.column_id=moved.target_column_id))
    WHERE r.project_id=? AND r.card_id IN (${cards.map(() => '?').join(',')})
      AND r.id=(SELECT id FROM team_member_runs latest WHERE latest.card_id=r.card_id
        ORDER BY latest.created_at DESC,latest.rowid DESC LIMIT 1)
      AND (? OR r.actor_id=?) AND (s.request_id IS NOT NULL OR (s.channel_hash IS NOT NULL AND r.state='running'))
    ORDER BY r.rowid DESC`).all(projectId, ...cards, Number(manager), readerId) as Array<SupplementRow & { enabled: number }>;
  for (const row of rows) {
    if (links.has(row.card_id)) continue;
    const state = supplementState({ ...row, channel_hash: row.enabled ? 'enabled' : null }, now);
    if (!row.request_id && state !== 'available') continue;
    links.set(row.card_id, { runId: row.run_id, state });
  }
  return links;
}
