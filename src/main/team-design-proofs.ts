import type Database from 'better-sqlite3';
import { proofId, PROOF_MAX, PROOF_TTL, PROOF_UNAVAILABLE, validProofPixels, type ProofCommand,
  type ProofImage, type ProofList, type SharedProof } from '../shared/team-design-proofs';
import { designGuide } from './design-guide';
import { projectPauseRequested } from './project-pause';
import { sharedTeamTitle } from './sensitive-content';
import type { StudioStore } from './store';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

const denied = 'Team member is not permitted for this project action.';
export function installTeamDesignProofs(db: Database.Database): void {
  // A deleted image leaves only a run-bound tombstone until expiry to stop a lost response from restoring it.
  db.exec(`CREATE TABLE IF NOT EXISTS shared_design_proofs (
    run_id TEXT PRIMARY KEY REFERENCES team_member_runs(id) ON DELETE CASCADE,
    project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
    member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE,
    shared_at INTEGER NOT NULL, expires_at INTEGER NOT NULL, rgb BLOB CHECK(rgb IS NULL OR length(rgb) = 432000)
  );
  CREATE INDEX IF NOT EXISTS shared_design_expiry ON shared_design_proofs(expires_at);
  CREATE INDEX IF NOT EXISTS shared_design_project ON shared_design_proofs(project_id) WHERE rgb IS NOT NULL;
  CREATE TRIGGER IF NOT EXISTS shared_design_rule AFTER UPDATE OF approved_json ON project_design_guides
    WHEN OLD.approved_json IS NOT NEW.approved_json BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = NEW.project_id AND rgb IS NOT NULL;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_member AFTER UPDATE OF revoked_at, role ON team_members
    WHEN NEW.revoked_at IS NOT NULL OR OLD.role IS NOT NEW.role BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE member_id = NEW.id AND rgb IS NOT NULL;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_code_access AFTER INSERT ON team_member_code_access BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE member_id = NEW.member_id AND rgb IS NOT NULL;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_grant AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability = 'share_result' BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = OLD.project_id AND member_id = OLD.member_id;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_access_insert AFTER INSERT ON team_project_permissions
    WHEN NEW.access <> 'edit' BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = NEW.project_id AND member_id = NEW.member_id;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_access_update AFTER UPDATE OF access ON team_project_permissions
    WHEN NEW.access <> 'edit' BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = NEW.project_id AND member_id = NEW.member_id;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_access_delete AFTER DELETE ON team_project_permissions BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = OLD.project_id AND member_id = OLD.member_id;
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_default_insert AFTER INSERT ON team_project_defaults
    WHEN NEW.access <> 'edit' BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = NEW.project_id AND member_id NOT IN
      (SELECT member_id FROM team_project_permissions WHERE project_id = NEW.project_id AND access = 'edit');
  END;
  CREATE TRIGGER IF NOT EXISTS shared_design_default_update AFTER UPDATE OF access ON team_project_defaults
    WHEN NEW.access <> 'edit' BEGIN
    UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = NEW.project_id AND member_id NOT IN
      (SELECT member_id FROM team_project_permissions WHERE project_id = NEW.project_id AND access = 'edit');
  END;`);
}

export function pruneDesignProofs(db: Database.Database, now: number) {
  db.prepare('DELETE FROM shared_design_proofs WHERE expires_at <= ?').run(now);
}

function approvedRevision(store: StudioStore, projectId: string, workspaceId: string) {
  const guide = designGuide(store, projectId);
  const approved = guide.approved;
  return approved?.workspaceId === workspaceId && approved.requestScreenshot && approved.allowOwnerReview
    ? approved.revision : null;
}

function visible(store: StudioStore, credential: string, projectId: string, now: number): ProofList {
  const db = store.db;
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read_code');
  const owner = actor.role === 'owner';
  const revision = approvedRevision(store, projectId, actor.workspaceId);
  const rows = db.prepare(`SELECT p.run_id AS runId, r.card_id AS cardId, p.member_id AS memberId, m.display_name AS memberName,
    d.revision, r.card_title AS cardTitle, p.shared_at AS sharedAt, p.expires_at AS expiresAt
    FROM shared_design_proofs p JOIN team_member_runs r ON r.id = p.run_id
    JOIN member_design_revisions d ON d.run_id = r.id JOIN team_members m ON m.id = p.member_id
    JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id
    WHERE p.project_id = ? AND r.project_id = p.project_id AND r.workspace_id = ? AND r.actor_id = p.member_id
      AND p.rgb IS NOT NULL AND p.expires_at > ? AND d.revision = ? AND m.revoked_at IS NULL AND m.role <> 'viewer'
      AND r.state = 'succeeded' AND r.exit_code = 0 AND r.stop_requested_at IS NULL
      AND c.archived_at IS NULL AND c.content_revision = r.card_revision
      AND (? OR p.member_id = ?) ORDER BY p.shared_at DESC LIMIT ?`)
    .all(projectId, actor.workspaceId, now, revision, owner ? 1 : 0, actor.id, PROOF_MAX) as SharedProof[];
  const items = rows.filter(row => teamMemberHasProjectCapability(db, row.memberId, projectId, 'share_result'))
    .map(row => ({ ...row, cardTitle: sharedTeamTitle(row.cardTitle), memberName: sharedTeamTitle(row.memberName) }));
  return { workspaceId: actor.workspaceId, projectId, expectedMemberId: actor.id, owner,
    canShare: actor.role !== 'viewer' && !projectPauseRequested(store, projectId)
      && teamMemberHasProjectCapability(db, actor.id, projectId, 'share_result'),
    approvedRevision: revision, items };
}

export function listSharedProofs(store: StudioStore, credential: string, projectId: string, now: number): ProofList {
  return store.db.transaction(() => visible(store, credential, projectId, now))();
}

export function readSharedProof(store: StudioStore, credential: string, projectId: string, runId: string, now: number,
  expectedRevision?: number): ProofImage {
  return store.db.transaction(() => {
    const list = visible(store, credential, projectId, now);
    if (!list.owner) throw new Error(denied);
    const item = list.items.find(proof => proof.runId === runId);
    if (!item || expectedRevision !== undefined && expectedRevision !== item.revision) throw new Error(PROOF_UNAVAILABLE);
    const row = store.db.prepare('SELECT rgb FROM shared_design_proofs WHERE run_id = ? AND project_id = ?')
      .get(runId, projectId) as { rgb: Buffer };
    const picture = row.rgb.toString('base64');
    if (!validProofPixels(picture)) throw new Error(PROOF_UNAVAILABLE);
    return { runId, picture, expiresAt: item.expiresAt };
  })();
}

export function changeSharedProof(store: StudioStore, credential: string, projectId: string,
  input: ProofCommand, now: number): ProofList {
  const db = store.db;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
    if (input.projectId !== projectId || input.workspaceId !== actor.workspaceId || input.expectedMemberId !== actor.id)
      throw new Error(denied);
    if (!proofId(input.runId)) throw new Error('Invalid request body');
    if (input.action === 'remove') {
      if (Object.keys(input).length !== 5) throw new Error('Invalid request body');
      db.prepare(`UPDATE shared_design_proofs SET rgb = NULL WHERE project_id = ? AND run_id = ? AND (member_id = ? OR ?)`)
        .run(projectId, input.runId, actor.id, actor.role === 'owner' ? 1 : 0);
      return visible(store, credential, projectId, now);
    }
    requireTeamProjectCapability(db, credential, projectId, 'share_result');
    if (projectPauseRequested(store, projectId)) throw new Error(denied);
    if (input.action !== 'share' || Object.keys(input).length !== 9 || !proofId(input.deviceId)
      || !proofId(input.cardId) || !Number.isSafeInteger(input.revision) || !validProofPixels(input.picture))
      throw new Error('Invalid request body');
    const revision = approvedRevision(store, projectId, actor.workspaceId);
    if (revision !== input.revision) throw new Error(PROOF_UNAVAILABLE);
    const run = db.prepare(`SELECT r.updated_at FROM team_member_runs r JOIN member_design_revisions d ON d.run_id = r.id
      JOIN cards c ON c.id = r.card_id AND c.project_id = r.project_id
      WHERE r.id = ? AND r.project_id = ? AND r.workspace_id = ? AND r.actor_id = ? AND r.device_id = ?
        AND r.card_id = ? AND d.revision = ? AND r.state = 'succeeded' AND r.exit_code = 0
        AND r.stop_requested_at IS NULL AND c.archived_at IS NULL AND r.card_revision = c.content_revision`)
      .get(input.runId, projectId, actor.workspaceId, actor.id, input.deviceId, input.cardId, revision) as { updated_at: string } | undefined;
    const finished = run ? Date.parse(run.updated_at) : NaN;
    if (!Number.isFinite(finished) || finished > now || now >= finished + PROOF_TTL) throw new Error(PROOF_UNAVAILABLE);
    const bytes = Buffer.from(input.picture, 'base64');
    const previous = db.prepare('SELECT rgb FROM shared_design_proofs WHERE run_id = ?').get(input.runId) as { rgb: Buffer | null } | undefined;
    if (previous && !previous.rgb?.equals(bytes)) throw new Error(PROOF_UNAVAILABLE);
    if (!previous) {
      pruneDesignProofs(db, now);
      db.prepare('INSERT INTO shared_design_proofs VALUES (?, ?, ?, ?, ?, ?)')
        .run(input.runId, projectId, actor.id, now, finished + PROOF_TTL, bytes);
      db.prepare(`UPDATE shared_design_proofs SET rgb = NULL WHERE rowid IN
        (SELECT rowid FROM shared_design_proofs WHERE project_id = ? AND rgb IS NOT NULL ORDER BY shared_at DESC, rowid DESC LIMIT -1 OFFSET ?)`)
        .run(projectId, PROOF_MAX);
    }
    return visible(store, credential, projectId, now);
  }).immediate();
}
