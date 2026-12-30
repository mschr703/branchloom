import type Database from 'better-sqlite3';
import type { ReviewBaseHistory } from '../shared/team-review-base';
import { TEAM_CARD_LIMIT } from '../shared/team-coordination';
import { validManagerId } from '../shared/team-manager-check-validation';
import type { StudioStore } from './store';
import { requireTeamProjectCapability } from './team-workspace';
import { TeamAdoptions } from './team-adoption-chain';
import { COMMIT, JOINT_INVALID } from './team-joint-files';

/** No file data or paths. Withdrawing any contribution deletes its grant. Changing a branch
 * consent changes the selection key, so restoring that consent cannot revive an earlier grant. */
export function installTeamReviewBase(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_review_base_consents (
    run_id TEXT PRIMARY KEY REFERENCES team_joint_contributions(run_id) ON DELETE CASCADE,
    scope TEXT NOT NULL, revision INTEGER NOT NULL, granted INTEGER NOT NULL CHECK(granted IN (0,1)),
    staged_seal TEXT, stage_id TEXT
  );
  CREATE TABLE IF NOT EXISTS team_review_base_activations (
    project_id TEXT PRIMARY KEY REFERENCES team_projects(project_id) ON DELETE CASCADE,
    group_id TEXT NOT NULL, group_revision INTEGER NOT NULL, base_revision INTEGER NOT NULL, base_commit TEXT NOT NULL,
    member_id TEXT NOT NULL, device_id TEXT NOT NULL, role_revision INTEGER NOT NULL, seal TEXT NOT NULL, stage_id TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS team_review_base_sources (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    base_revision INTEGER NOT NULL, base_commit TEXT NOT NULL,
    previous_revision INTEGER NOT NULL, previous_commit TEXT NOT NULL,
    run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    group_id TEXT NOT NULL, group_revision INTEGER NOT NULL,
    PRIMARY KEY (project_id, base_revision, run_id),
    CHECK (base_revision = previous_revision + 1 AND previous_revision > 0 AND base_commit <> previous_commit)
  );
  CREATE INDEX IF NOT EXISTS idx_review_base_source_run ON team_review_base_sources(run_id);
  -- A correction becomes an input only after its adoption, even if delivery is later withdrawn.
  CREATE TABLE IF NOT EXISTS team_correction_offers (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE
  );
  CREATE TABLE IF NOT EXISTS team_member_corrections (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    base_revision INTEGER NOT NULL, base_commit TEXT NOT NULL,
    previous_revision INTEGER NOT NULL, previous_commit TEXT NOT NULL,
    run_id TEXT NOT NULL UNIQUE REFERENCES team_member_runs(id) ON DELETE CASCADE,
    transfer_id TEXT NOT NULL UNIQUE, adopted_at TEXT NOT NULL,
    PRIMARY KEY (project_id, base_revision),
    CHECK (base_revision = previous_revision + 1 AND previous_revision > 0 AND base_commit <> previous_commit)
  );
  -- An owner may confirm that an exact edit of the same regular file continues
  -- an earlier result. Never infer this from two matching filenames alone.
  CREATE TABLE IF NOT EXISTS team_correction_continuations (
    transfer_id TEXT NOT NULL REFERENCES team_member_corrections(transfer_id) ON DELETE CASCADE,
    source_run_id TEXT NOT NULL REFERENCES team_member_runs(id) ON DELETE CASCADE,
    source_proof TEXT NOT NULL, decision_token TEXT NOT NULL, continued INTEGER NOT NULL CHECK(continued IN (0,1)),
    PRIMARY KEY (transfer_id, source_run_id)
  );
  -- Every adoption chain starts with one exact source receipt.
  -- A single run has no group and never counts as a joint approval.
  CREATE VIEW IF NOT EXISTS team_run_adoptions AS
    SELECT project_id, base_revision, base_commit, previous_revision, previous_commit, run_id, group_id, group_revision
      FROM team_review_base_sources
    UNION ALL
    SELECT project_id, base_revision, base_commit, previous_revision, previous_commit, run_id, NULL, NULL
      FROM team_member_corrections;
  -- Protect the starting revision even if the worker finished after a
  -- deliberate switch back to an ordinary Git base. The old run must never
  -- be collected as a normal result just because its grant expired.
  CREATE VIEW IF NOT EXISTS team_protected_result_runs AS
    SELECT run_id FROM team_correction_offers
    UNION ALL SELECT r.id AS run_id FROM team_member_runs r WHERE r.base_revision>0 AND EXISTS (
      SELECT 1 FROM team_run_adoptions a WHERE a.project_id=r.project_id
        AND a.base_revision=r.base_revision AND a.base_commit=r.base_commit);
  CREATE TABLE IF NOT EXISTS team_review_base_history (
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    base_revision INTEGER NOT NULL CHECK(base_revision > 1), base_commit TEXT NOT NULL,
    adopted_at TEXT NOT NULL, source_count INTEGER NOT NULL CHECK(source_count BETWEEN 2 AND ${TEAM_CARD_LIMIT}),
    PRIMARY KEY (project_id, base_revision)
  );
  CREATE INDEX IF NOT EXISTS idx_review_base_pair ON team_review_base_consents(scope);
  CREATE TRIGGER IF NOT EXISTS revoke_review_base_grant AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability IN ('start_agent','share_result') BEGIN
    UPDATE team_review_base_consents SET granted = 0, revision = revision + 1, staged_seal = NULL, stage_id = NULL
      WHERE scope IN (SELECT c.scope FROM team_review_base_consents c JOIN team_joint_contributions j USING(run_id)
        WHERE j.project_id = OLD.project_id AND j.actor_id = OLD.member_id);
    DELETE FROM team_review_base_activations WHERE project_id = OLD.project_id AND member_id = OLD.member_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_review_base_member AFTER UPDATE OF role, revoked_at ON team_members BEGIN
    DELETE FROM team_review_base_activations WHERE member_id = OLD.id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_review_base_change AFTER UPDATE ON team_project_agent_bases
    WHEN NEW.revision <> OLD.revision OR NEW.base_commit <> OLD.base_commit OR NEW.kind <> OLD.kind BEGIN
    DELETE FROM team_review_base_activations WHERE project_id = OLD.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_review_base_delete AFTER DELETE ON team_project_agent_bases BEGIN
    DELETE FROM team_review_base_activations WHERE project_id = OLD.project_id;
  END;
  CREATE TRIGGER IF NOT EXISTS clear_review_base_inherited AFTER DELETE ON team_project_permissions
    WHEN EXISTS (SELECT 1 FROM team_project_defaults WHERE project_id = OLD.project_id AND access <> 'edit') BEGIN
    DELETE FROM team_review_base_activations WHERE project_id = OLD.project_id AND member_id = OLD.member_id;
  END;`);
  // A later restoration of access cannot re-enable use of a previously staged private copy.
  for (const change of ['INSERT', 'UPDATE']) db.exec(`
    CREATE TRIGGER IF NOT EXISTS clear_review_base_permission_${change} AFTER ${change} ON team_project_permissions
      WHEN NEW.access <> 'edit' BEGIN
      DELETE FROM team_review_base_activations WHERE project_id = NEW.project_id AND member_id = NEW.member_id;
    END;
    CREATE TRIGGER IF NOT EXISTS clear_review_base_default_${change} AFTER ${change} ON team_project_defaults
      WHEN NEW.access <> 'edit' BEGIN
      DELETE FROM team_review_base_activations WHERE project_id = NEW.project_id AND member_id NOT IN
        (SELECT member_id FROM team_project_permissions WHERE project_id = NEW.project_id AND access = 'edit');
    END;`);
}

/** Match the original base or a proven adoption of this run. A later manual change to the
 * same commit has a new revision and cannot revive either receipt. */
export function currentRunBase(db: Database.Database, projectId: string,
  current: { commit: string | null; revision: number },
  source: { id: string; base_commit: string; base_revision: number; group_id: string | null; group_revision: number | null }
): boolean {
  return new TeamAdoptions(db).match(projectId, current, source).reason === null;
}

/** Retain only the fact of an adoption. Historic timestamps are never inferred from uploads or
 * runs. Missing source receipts exclude the whole entry instead of attributing a partial result. */
export function reviewBaseHistory(store: StudioStore, credential: string, projectId: string): ReviewBaseHistory {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read_code');
    const rows = store.db.prepare(`SELECT h.base_revision AS revision, h.base_commit AS 'commit',
        h.adopted_at AS adoptedAt, MIN(s.group_id) AS groupId, MIN(s.group_revision) AS groupRevision,
        json_group_array(json_array(r.card_id, r.id)) AS sources
      FROM team_review_base_history h
      JOIN team_review_base_sources s ON s.project_id = h.project_id AND s.base_revision = h.base_revision
        AND s.base_commit = h.base_commit
      JOIN team_member_runs r ON r.id = s.run_id AND r.project_id = h.project_id AND r.workspace_id = ?
        AND r.base_commit = s.previous_commit AND r.base_revision = s.previous_revision
        AND r.state = 'succeeded' AND r.exit_code = 0 AND r.stop_requested_at IS NULL
      JOIN team_member_start_scopes p ON p.run_id = r.id AND p.group_id = s.group_id AND p.group_revision = s.group_revision
      JOIN cards c ON c.id = r.card_id AND c.project_id = h.project_id
      WHERE h.project_id = ?
      GROUP BY h.project_id, h.base_revision
      HAVING COUNT(*) = h.source_count AND COUNT(DISTINCT lower(r.card_id)) = h.source_count
        AND COUNT(DISTINCT lower(r.id)) = h.source_count
        AND COUNT(DISTINCT s.group_id) = 1 AND COUNT(DISTINCT s.group_revision) = 1
        AND COUNT(DISTINCT s.previous_commit) = 1
      ORDER BY h.base_revision DESC LIMIT 21`).all(actor.workspaceId, projectId) as
        { revision: number; commit: string; adoptedAt: string; groupId: string; groupRevision: number; sources: string }[];
    const entries = rows.slice(0, 20).map(({ revision, commit, adoptedAt, groupId, groupRevision, sources }) => {
      const pairs: [string, string][] = JSON.parse(sources);
      if (!Number.isSafeInteger(revision) || revision < 2 || !COMMIT.test(commit) || !validManagerId(groupId)
        || !Number.isSafeInteger(groupRevision) || groupRevision < 1
        || !pairs.every(([cardId, runId]) => validManagerId(cardId) && validManagerId(runId))
        || !Number.isFinite(Date.parse(adoptedAt)) || new Date(adoptedAt).toISOString() !== adoptedAt) throw Error(JOINT_INVALID);
      pairs.sort(([a], [b]) => a < b ? -1 : a > b ? 1 : 0);
      return { revision, commit, adoptedAt, groupId, groupRevision,
        sources: pairs.map(([cardId, runId]) => ({ cardId, runId })) };
    });
    return { projectId, entries, truncated: rows.length > 20 };
  })();
}
