import { installInputReviewEvents } from './team-input-renewal';
import type Database from 'better-sqlite3';
import { createHash } from 'node:crypto';
import type { StudioStore } from './store';
import type { TeamMemberRunSummary } from './team-workspace';
import { requireMemberResultReviews } from './board-reviews';
import { runDependencyRows } from './parallel-runs';
import { conflictBlocks } from './team-conflict';
import { sharedTeamTitle } from './sensitive-content';
import { validTeamAgentBase } from './team-agent-base';
import { decideMemberResult, memberResultPackage, otherCorrectionWork, outstandingCorrection, RESULT_DENIED, RESULT_GONE } from './team-member-results';
import { newestHandovers, type MemberTransferManifest, type TeamMemberTransferStore } from './team-member-transfer-store';
import { currentMemberEvidence } from './team-run-gate';
import { runSourceLost } from './run-source-access';
import { memberRunFreshness } from '../shared/member-run-freshness';
import { installOwnerCopies, mayOfferCopy } from './team-owner-copy-schema';
import { continuationFor, sameContinuation, saveContinuation } from './team-correction-continuation';
import { changeTeamAgentBase, readTeamAgentBase, requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { checkedFinishedCorrection } from '../shared/team-finished-card';
import { validManagerId } from '../shared/team-manager-check-validation';

const changed = 'Team coordination changed. Reload before retrying.';
const moved = 'Team agent base changed. Reload before saving.';

// Only an outstanding signature is invalidated. Historical decisions remain part of the project record.
function withdraw(where: (actor: string) => string) {
  return `UPDATE board_reviews SET content_token=hex(randomblob(16))
    WHERE approved IS NOT NULL AND signed_by IS NOT NULL AND ${where('signed_by')}
      AND EXISTS (SELECT 1 FROM team_correction_grants g
        JOIN team_member_result_transfers t ON t.transfer_id=g.transfer_id
        WHERE g.project_id=board_reviews.project_id AND json_extract(t.manifest_json,'$.cardId')=board_reviews.card_id
          AND NOT EXISTS (SELECT 1 FROM team_member_result_decisions d WHERE d.transfer_id=g.transfer_id));
    DELETE FROM team_correction_grants WHERE ${where('member_id')};`;
}

/** Only the currently published revision determines the protocol. A manual
 * re-publication, even of the same commit, must not inherit a past approval. */
const correctionBasis = `b.kind='commit' AND (
  EXISTS (SELECT 1 FROM team_review_base_sources s
    WHERE s.project_id=b.project_id AND s.base_revision=b.revision AND s.base_commit=b.base_commit)
  OR EXISTS (SELECT 1 FROM team_member_corrections c
    WHERE c.project_id=b.project_id AND c.base_revision=b.revision AND c.base_commit=b.base_commit))`;

export function correctionProject(db: Database.Database, projectId: string): boolean {
  return !!db.prepare(`SELECT 1 FROM team_project_agent_bases b WHERE b.project_id=? AND ${correctionBasis}`).get(projectId);
}

/** Grant a specific new handover, never a package received before this protocol existed.
 * Removing and restoring permissions requires a fresh, deliberate handover. */
export function installCorrectionGrants(db: Database.Database, mode: 'project' | 'corrections' = 'corrections'): void {
  db.transaction(() => {
    installGrantTriggers(db, mode === 'project');
    installInputReviewEvents(db);
    installOwnerCopies(db);
    // A previous release could record a successful member run, with or without a package,
    // before this connection installed its trigger. Carry over the wait, never the consent.
    // Recheck on reopening: an older service can have used a previously empty store.
    // Claims re-read the gate. The snapshots of runs already dispatched stay intact.
    db.exec(`INSERT OR IGNORE INTO team_correction_offers(run_id)
      SELECT r.id FROM team_project_agent_bases b
      JOIN cards c ON c.project_id=b.project_id AND c.archived_at IS NULL
      JOIN team_member_runs r ON r.id=(
        SELECT id FROM team_member_runs WHERE project_id=b.project_id AND card_id=c.id
          ORDER BY created_at DESC,rowid DESC LIMIT 1)
      JOIN team_member_start_scopes s ON s.run_id=r.id AND s.group_id IS NULL AND s.group_revision IS NULL
      JOIN team_members m ON m.id=r.actor_id AND m.workspace_id=r.workspace_id AND m.role_revision=s.role_revision
      LEFT JOIN team_member_review_candidates move ON move.run_id=r.id AND move.moved_at IS NOT NULL
        AND move.committed_revision=r.card_revision+1 AND move.target_column_id=c.column_id
      WHERE r.base_commit=b.base_commit AND r.base_revision=b.revision
        ${mode === 'project' ? 'AND ' + correctionBasis : ''}
        AND r.card_title=c.title AND r.card_brief=c.description
        AND c.content_revision=coalesce(move.committed_revision,r.card_revision)
        AND m.revoked_at IS NULL AND r.base_branch IS NULL AND r.read_only=0
        AND r.state='succeeded' AND r.exit_code=0 AND r.stop_requested_at IS NULL
        AND NOT EXISTS (SELECT 1 FROM team_correction_offers WHERE run_id=r.id)
        AND CASE WHEN json_valid(r.changed_paths_json) THEN json_array_length(r.changed_paths_json)>0 ELSE 0 END
        AND NOT EXISTS (SELECT 1 FROM team_member_run_resolutions WHERE run_id=r.id)
        AND EXISTS (SELECT 1 FROM team_member_run_events a JOIN team_member_run_events z
          ON z.run_id=a.run_id AND z.sequence>a.sequence AND z.kind='succeeded'
          WHERE a.run_id=r.id AND a.kind='running'
            AND a.actor_id=r.actor_id AND a.project_id=r.project_id AND a.card_id=r.card_id
            AND z.actor_id=r.actor_id AND z.project_id=r.project_id AND z.card_id=r.card_id)`);
  }).immediate();
}

function installGrantTriggers(db: Database.Database, byProject: boolean): void {
  // A dependent task must not start on the old commit in the gap between a successful run
  // and a deliberate upload. The trigger belongs to this hosted connection, not to an exported DB.
  // A new coordinator can reuse the connection with a different pickup mode.
  db.exec(`DROP TRIGGER IF EXISTS temp.await_member_result;
    CREATE TEMP TRIGGER await_member_result AFTER UPDATE OF state ON main.team_member_runs
    WHEN NEW.state='succeeded' AND NEW.exit_code=0 AND NEW.read_only=0 AND NEW.base_branch IS NULL
      AND NEW.base_revision>0 AND json_array_length(NEW.changed_paths_json)>0
      ${byProject ? `AND EXISTS (SELECT 1 FROM team_project_agent_bases b
        WHERE b.project_id=NEW.project_id AND b.revision=NEW.base_revision
          AND b.base_commit=NEW.base_commit AND ${correctionBasis})` : ''}
      AND EXISTS (SELECT 1 FROM team_member_start_scopes s WHERE s.run_id=NEW.id
        AND s.group_id IS NULL AND s.group_revision IS NULL)
    BEGIN INSERT OR IGNORE INTO team_correction_offers(run_id) VALUES (NEW.id); END;`);
  db.exec(`CREATE TABLE IF NOT EXISTS team_correction_grants (
      transfer_id TEXT PRIMARY KEY REFERENCES team_member_result_transfers(transfer_id) ON DELETE CASCADE,
      project_id TEXT NOT NULL REFERENCES team_projects(project_id) ON DELETE CASCADE,
      member_id TEXT NOT NULL REFERENCES team_members(id) ON DELETE CASCADE
    );
    CREATE INDEX IF NOT EXISTS idx_correction_grant ON team_correction_grants(project_id, member_id);
    CREATE TRIGGER IF NOT EXISTS withdraw_correction_grant AFTER DELETE ON team_project_capability_grants
      WHEN OLD.capability IN ('start_agent', 'share_result') BEGIN
      DELETE FROM team_correction_grants WHERE project_id=OLD.project_id AND member_id=OLD.member_id;
    END;
    CREATE TRIGGER IF NOT EXISTS withdraw_member_corrections AFTER UPDATE OF role,role_revision,revoked_at,hosted_account_id ON team_members
      WHEN NEW.role IS NOT OLD.role OR NEW.role_revision IS NOT OLD.role_revision OR
        NEW.revoked_at IS NOT OLD.revoked_at OR NEW.hosted_account_id IS NOT OLD.hosted_account_id
      BEGIN ${withdraw(id => id + '=OLD.id')} END;
    CREATE TRIGGER IF NOT EXISTS withdraw_account_corrections AFTER UPDATE OF disabled_at ON hosted_accounts
      WHEN NEW.disabled_at IS NOT NULL
      BEGIN ${withdraw(id => id + ' IN (SELECT id FROM team_members WHERE hosted_account_id=OLD.id)')} END;
    CREATE TRIGGER IF NOT EXISTS withdraw_code_corrections AFTER INSERT ON team_member_code_access
      BEGIN ${withdraw(id => id + '=NEW.member_id')} END;`);
  for (const change of ['INSERT', 'UPDATE', 'DELETE']) {
    const row = change === 'DELETE' ? 'OLD' : 'NEW';
    for (const table of ['team_project_permissions', 'team_project_defaults']) db.exec(`
      CREATE TRIGGER IF NOT EXISTS withdraw_corrections_${table}_${change} AFTER ${change} ON ${table} BEGIN
        ${withdraw(id => `project_id=${row}.project_id AND ${id} IN (
          SELECT m.id FROM team_members m
          LEFT JOIN team_project_permissions p ON p.member_id=m.id AND p.project_id=${row}.project_id
          LEFT JOIN team_project_defaults d ON d.project_id=${row}.project_id
          WHERE m.role<>'owner' AND coalesce(p.access,d.access,'edit')<>'edit')`)}
      END;`);
  }
}

/** An owner must be able to contribute from a detached copy, too. The version
 * is part of the proof even if the team has moved back to an old commit. */
export function ownerCorrectionState(store: StudioStore, credential: string,
  run: TeamMemberRunSummary): TeamMemberRunSummary['ownerCorrection'] | 'earlier' {
  if (run.codeHidden || run.state !== 'succeeded' || run.exitCode !== 0 || run.readOnly || run.baseBranch ||
    !run.changedPaths.length) return;
  const { db } = store, actor = requireTeamProjectCapability(db, credential, run.projectId, 'read');
  if (actor.id !== run.actorId || actor.workspaceId !== run.workspaceId) return;
  const row = db.prepare(`SELECT r.base_revision, s.group_id, s.group_revision, o.run_id AS offered
    FROM team_member_runs r LEFT JOIN team_member_start_scopes s ON s.run_id=r.id
    LEFT JOIN team_correction_offers o ON o.run_id=r.id
    WHERE r.id=? AND r.actor_id=? AND r.project_id=? AND r.card_id=? AND r.base_revision>0`)
    .get(run.id, actor.id, run.projectId, run.cardId) as { base_revision: number; group_id: string | null;
      group_revision: number | null; offered: string | null } | undefined;
  if (!row) return;
  if (row.group_id !== null || row.group_revision !== null) return actor.role === 'owner' ? 'group' : undefined;
  const base = readTeamAgentBase(store, credential, run.projectId, true);
  if (actor.role !== 'owner') {
    // A previous upload may predate the first joint publication. Only a
    // decision or a still visible delivery can guide its author at this point.
    if (!base.repositoryRequired && base.commit && row.base_revision < base.revision && !runSourceLost(db, run.id, true)) {
      const delivery = newestHandovers(db, run.projectId, run.cardId).get(run.id);
      if (!delivery || (!db.prepare('SELECT 1 FROM team_member_result_decisions WHERE transfer_id=?').get(delivery.transferId) &&
        !outstandingCorrection(db, run.projectId, delivery.transferId))) return 'earlier';
    }
    return;
  }
  if (!base.canManage || base.repositoryRequired || !base.commit) return 'unavailable';
  if (row.base_revision !== base.revision || base.commit !== run.baseCommit) return 'stale';
  return row.offered && currentMemberEvidence(store, run.projectId, [{ id: run.id, cardId: run.cardId }], true)
    ? 'ready' : 'unavailable';
}

export function receiveCorrection(store: StudioStore, transfers: TeamMemberTransferStore,
  credential: string, manifest: MemberTransferManifest, bytes: Buffer, allowOwnerShare = false) {
  return store.db.transaction(() => {
    requireCorrectionRun(store, credential, manifest, 'send');
    const { transferId, projectId, memberId } = manifest;
    const known = store.db.prepare('SELECT 1 FROM team_member_result_transfers WHERE transfer_id=?').get(transferId);
    const receipt = transfers.receive(manifest, bytes);
    store.db.prepare('INSERT OR IGNORE INTO team_correction_offers(run_id) VALUES (?)').run(manifest.runId);
    if (!known) {
      // Only one version per run may be pending. Use the same order as the review signature.
      const current = newestHandovers(store.db, projectId, manifest.cardId).get(manifest.runId);
      if (current?.transferId !== transferId) throw Error(changed);
      store.db.prepare(`DELETE FROM team_correction_grants WHERE project_id=? AND member_id=? AND transfer_id IN
        (SELECT transfer_id FROM team_member_result_transfers WHERE json_extract(manifest_json,'$.runId')=?)`)
        .run(projectId, memberId, manifest.runId);
      store.db.prepare('INSERT INTO team_correction_grants(transfer_id,project_id,member_id) VALUES (?,?,?)')
        .run(transferId, projectId, memberId);
      if (allowOwnerShare) store.db.prepare('INSERT INTO team_copy_consents(transfer_id,project_id,member_id) VALUES (?,?,?)')
        .run(transferId, projectId, memberId);
      // A review signed against the run report or an older package cannot authorize
      // new content. Invalidate legacy time-based approvals even on a clock skew.
      store.db.prepare('UPDATE board_reviews SET content_token=hex(randomblob(16)) WHERE project_id=? AND card_id=?')
        .run(projectId, manifest.cardId);
    }
    return receipt;
  }).immediate();
}

/** A single correction has to start on the published team commit. A group, a named repository
 * or a read-only reviewer cannot replace the project with just its part of the work. */
export function requireCorrectionRun(store: StudioStore, credential: string, manifest: MemberTransferManifest,
  purpose: 'send' | 'read' | 'approve' | 'receipt' | 'inspect' | 'decline') {
  const { db } = store;
  const { projectId, workspaceId, memberId, deviceId, cardId, runId, transferId, baseCommit, headCommit, changedPaths } = manifest;
  const fromMember = purpose === 'send' || purpose === 'receipt';
  const actor = requireTeamProjectCapability(db, credential, projectId, fromMember ? 'share_result' : 'read_code');
  if (actor.workspaceId !== workspaceId || runSourceLost(db, runId, true) || (fromMember ? actor.id !== memberId : actor.role !== 'owner')
    || !teamMemberHasProjectCapability(db, memberId, projectId, 'share_result')
    || !teamMemberHasProjectCapability(db, memberId, projectId, 'start_agent')) throw Error(RESULT_DENIED);
  if ((purpose !== 'send' || db.prepare('SELECT 1 FROM team_member_result_transfers WHERE transfer_id=?').get(transferId))
    && !db.prepare('SELECT 1 FROM team_correction_grants WHERE transfer_id=? AND project_id=? AND member_id=?')
      .get(transferId, projectId, memberId)) throw Error(RESULT_DENIED);
  const base = readTeamAgentBase(store, credential, projectId, true);
  if (!base.commit || base.repositoryRequired || !['empty', 'commit'].includes(base.kind) ||
    !validTeamAgentBase(projectId, 'commit', headCommit)) throw Error(moved);
  const run = db.prepare(`SELECT r.base_revision AS revision, r.changed_paths_json AS paths
    FROM team_member_runs r JOIN team_member_start_scopes s ON s.run_id=r.id
    WHERE r.id=? AND r.workspace_id=? AND r.project_id=? AND r.card_id=? AND r.actor_id=? AND r.device_id=?
      AND r.base_commit=? AND r.base_revision>0 AND r.read_only=0 AND r.base_branch IS NULL
      AND s.group_id IS NULL AND s.group_revision IS NULL`)
    .get(runId, workspaceId, projectId, cardId, memberId, deviceId, baseCommit) as { revision: number; paths: string } | undefined;
  // A no-file outcome may have already released work as an explicitly unchanged step.
  // Never turn it into a delivery. For real work the owner's Git import verifies the final
  // files. The original report stays immutable even if a member cleans up before sending.
  if (!run || !changedPaths.length) throw Error(changed);
  const reported: unknown = JSON.parse(run.paths);
  if (!Array.isArray(reported) || !reported.length || reported.some(path => typeof path !== 'string')) throw Error(changed);
  if (purpose !== 'send' && newestHandovers(db, projectId, cardId).get(runId)?.transferId !== transferId) throw Error(changed);
  const accepted = base.commit === headCommit && base.revision === run.revision + 1 &&
    !!db.prepare(`SELECT 1 FROM team_member_corrections c WHERE project_id=? AND run_id=? AND transfer_id=?
        AND EXISTS (SELECT 1 FROM team_member_result_decisions d WHERE d.transfer_id=c.transfer_id
          AND d.decision='adopted' AND d.decided_at=c.adopted_at)
        AND previous_commit=? AND previous_revision=? AND base_commit=? AND base_revision=?`)
      .get(projectId, runId, transferId, baseCommit, run.revision, headCommit, base.revision);
  // A published file list must also be usable by the next worker. Keep older
  // pending offers inspectable so that the owner can still decline them.
  if (purpose === 'send' || purpose === 'approve' || accepted) {
    try {
      checkedFinishedCorrection({ runId, transferId, revision: run.revision + 1, commit: headCommit, paths: changedPaths }, headCommit);
    } catch { throw Error(changed); }
  }
  // This is recovery of the current immutable publication, not a second decision on an old task.
  // Keep the access, grant and transfer checks above even after the task has been archived or reopened.
  if (accepted) return { accepted, revision: run.revision };
  // Older work stays visible as a delivery. It is not proof that this commit can be applied.
  if ((purpose === 'receipt' || purpose === 'inspect' || purpose === 'decline') && base.revision > run.revision &&
    outstandingCorrection(db, projectId, transferId)) return { accepted: false, outdated: true, revision: run.revision };
  if (base.commit !== baseCommit || base.revision !== run.revision) throw Error(moved);
  if (!currentMemberEvidence(store, projectId, [{ id: runId, cardId }], true)) throw Error(changed);
  // A package must remain inspectable before the owner can sign the review and confirm the last step.
  if (purpose === 'approve') {
    requireMemberResultReviews(db, projectId, cardId, runId, transferId);
    if (db.prepare('SELECT 1 FROM team_member_result_decisions WHERE transfer_id=?').get(transferId)) throw Error(changed);
    const step = db.prepare('SELECT plan_id, step, step_revision FROM team_workflow_worker_steps WHERE run_id=?')
      .get(runId) as { plan_id: string; step: number; step_revision: number } | undefined;
    if (step) {
      // The saved assignment survives archiving. A fresh manual plan cannot sign an earlier step.
      if (!db.prepare(`SELECT 1 FROM team_workflow_confirmations
        WHERE card_id=? AND plan_id=? AND step=? AND step=total AND revision=? AND member_id=?`)
        .get(cardId, step.plan_id, step.step, step.step_revision + 1, runId)) throw Error(changed);
    } else if (db.prepare('SELECT 1 FROM team_workflow_bindings WHERE card_id=?').get(cardId)) throw Error(changed);
  }
  return { accepted, revision: run.revision, reported: reported as string[] };
}

/** A running, independent member edits only their own pinned Git copy. They
 * finish on that revision. Never exempt a reservation, an in-flight start,
 * a coordinated group or an agent sharing the owner's project directory. */
function runningCopies(store: StudioStore, manifest: MemberTransferManifest, revision: number, at: string) {
  const { db } = store;
  const rows = db.prepare(`SELECT r.id AS runId,c.title,c.id AS cardId,r.updated_at AS lastReport,r.actor_id AS actor,r.base_revision AS revision,r.base_commit AS 'commit'
    FROM team_member_runs r JOIN team_member_start_scopes s ON s.run_id=r.id
    JOIN cards c ON c.id=r.card_id AND c.project_id=r.project_id AND c.archived_at IS NULL
    JOIN team_members m ON m.id=r.actor_id AND m.revoked_at IS NULL AND m.role_revision=s.role_revision
    WHERE r.project_id=? AND r.workspace_id=? AND r.card_id<>? AND r.state='running' AND r.stop_requested_at IS NULL
      AND s.group_id IS NULL AND s.group_revision IS NULL AND r.base_branch IS NULL AND r.read_only=0
      AND r.base_revision=? AND r.base_commit=? AND c.content_revision=r.card_revision
      AND c.title=r.card_title AND c.description=r.card_brief
      AND NOT EXISTS (SELECT 1 FROM team_follow_starts f WHERE f.run_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM team_manager_repairs a WHERE a.run_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM team_member_prerequisites p WHERE p.run_id=r.id AND p.card_id=?)
      AND NOT EXISTS (SELECT 1 FROM team_workflow_handoffs h WHERE h.run_id=r.id AND h.card_id=?)
      AND NOT EXISTS (SELECT 1 FROM team_workflow_worker_steps w WHERE w.run_id=r.id)
      AND NOT EXISTS (SELECT 1 FROM team_coordination_cards x WHERE x.card_id=r.card_id)
      AND EXISTS (SELECT 1 FROM team_member_run_events e WHERE e.run_id=r.id AND e.kind='running')
    ORDER BY r.id`).all(manifest.projectId, manifest.workspaceId, manifest.cardId, revision,
        manifest.baseCommit, manifest.cardId, manifest.cardId) as
      { runId: string; title: string; cardId: string; actor: string; revision: number; commit: string; lastReport: string }[];
  if (!rows.length) return [];
  const linked = new Set<string>();
  for (const edge of runDependencyRows(store, [manifest.cardId, ...rows.map(row => row.cardId)], true)) {
    if (edge.child_card_id === manifest.cardId) linked.add(edge.prerequisite_id);
    if (edge.prerequisite_id === manifest.cardId) linked.add(edge.child_card_id);
  }
  // A new heartbeat for the same running copy should not invalidate the preview.
  // Expired or uncertain workers remain under the ordinary project lock.
  return rows.flatMap(({ lastReport, ...row }) =>
    memberRunFreshness('running', lastReport, at) === 'fresh' && !linked.has(row.cardId) && !conflictBlocks(db, row.cardId) &&
      teamMemberHasProjectCapability(db, row.actor, manifest.projectId, 'start_agent') && !runSourceLost(db, row.runId, true) ? [row] : []);
}

/** Bind the owner's choice to all the other handovers on this exact revision,
 * including arrivals between preview and publication. Only the owner sees the titles. */
function correctionImpact(store: StudioStore, manifest: MemberTransferManifest, revision: number,
  active: ReturnType<typeof runningCopies>) {
  const others = [...active, ...otherCorrectionWork(store.db, manifest, revision)];
  if (!others.length) return undefined;
  const token = createHash('sha256').update(JSON.stringify([manifest.projectId, manifest.transferId,
    manifest.headCommit, revision, others])).digest('hex');
  const titles = others.slice(0, 5).map(({ title }) => {
    const clean = sharedTeamTitle(title);
    return clean.length <= 120 ? clean : clean.slice(0, 119).replace(/[\uD800-\uDBFF]$/, '') + '…';
  });
  return { token, count: others.length, titles, ...(active.length && { running: active.length }) };
}

/** Bind the owner's renewed approval to the actual file set and, for workflow
 * work, to the exact final step confirmation. The original run is not rewritten. */
function correctionAmendment(db: Database.Database, manifest: MemberTransferManifest, reported: string[] | undefined) {
  if (!reported) return undefined;
  const original = new Set(reported), current = new Set(manifest.changedPaths);
  const added = manifest.changedPaths.filter(path => !original.has(path)).length;
  const removed = reported.filter(path => !current.has(path)).length;
  if (!added && !removed) return undefined;
  const step = db.prepare(`SELECT plan_id,step,revision,confirmation FROM team_workflow_confirmations
    WHERE card_id=? AND member_id=? AND step=total`).get(manifest.cardId, manifest.runId);
  const token = createHash('sha256').update(JSON.stringify([manifest.projectId, manifest.runId, manifest.transferId,
    manifest.headCommit, manifest.bundleSha256, reported, manifest.changedPaths, step ?? null])).digest('hex');
  return { token, added, removed };
}

/** A link to the current accepted correction, independent of the order or size of the inbox.
 * Discovery is for the owner only. A link never substitutes for the live checks on each operation. */
export function recoverySource(store: StudioStore, transfers: TeamMemberTransferStore,
  credential: string, projectId: string, transferId: string) {
  try {
    const { receipt: { manifest }, decision } = inspectMemberCorrection(store, transfers, credential, projectId, transferId);
    if (decision !== 'adopted') return;
    const { cardId, runId, baseCommit } = manifest;
    const owner = requireTeamProjectCapability(store.db, credential, projectId, 'manage_members');
    return { transferId, cardId, runId, baseCommit,
      ...(mayOfferCopy(store.db, owner.id, manifest) && { canOffer: true as const }) };
  } catch (reason) {
    // Missing or damaged quarantine metadata only removes this optional link.
    // Direct inspection and approval still require a valid, matching receipt.
    if (reason instanceof SyntaxError || reason instanceof Error && [RESULT_GONE, RESULT_DENIED, changed, moved,
      'Invalid member transfer id.', 'Invalid member transfer manifest.', 'Quarantined member result receipt is invalid.']
      .includes(reason.message)) return;
    throw reason;
  }
}

/** Inspect one current package by id. Do not rely on the order or the size of the inbox. */
export function inspectMemberCorrection(store: StudioStore, transfers: TeamMemberTransferStore,
  credential: string, projectId: string, transferId: string, at = new Date().toISOString()) {
  const { db } = store;
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read_code');
  if (actor.role !== 'owner' || !db.prepare(
    'SELECT 1 FROM team_correction_grants WHERE project_id=? AND transfer_id=?').get(projectId, transferId))
    throw Error(RESULT_DENIED);
  const receipt = transfers.listed(transferId);
  if (receipt.manifest.transferId !== transferId || receipt.manifest.projectId !== projectId)
    throw Error(RESULT_GONE);
  const proof = requireCorrectionRun(store, credential, receipt.manifest, 'inspect');
  if (receipt.missing && !proof.outdated) throw Error(RESULT_GONE);
  const decision = db.prepare('SELECT decision,decided_at AS decidedAt FROM team_member_result_decisions WHERE transfer_id=?')
    .get(transferId) as { decision: string; decidedAt: string } | undefined;
  if (proof.accepted !== (decision?.decision === 'adopted')) throw Error(changed);
  const impact = !proof.outdated && !decision && correctionImpact(store, receipt.manifest, proof.revision,
    runningCopies(store, receipt.manifest, proof.revision, at));
  const amendment = !proof.outdated && !decision && correctionAmendment(db, receipt.manifest, proof.reported);
  const continuation = !proof.outdated && !decision && continuationFor(db, receipt.manifest, proof.revision)?.notice;
  return { receipt, decision: decision?.decision ?? null, decidedAt: decision?.decidedAt ?? null, revision: proof.revision,
    ...(proof.outdated && { outdated: true }), ...(impact && { impact }), ...(amendment && { amendment }), ...(continuation && { continuation }) };
}

/** Keep publication, the owner's decision and the one-step dependency receipt in one transaction.
 * The server has no checkout and never runs the submitted package. */
export function shareMemberCorrection(store: StudioStore, transfers: TeamMemberTransferStore,
  credential: string, projectId: string, transferId: string, input: Record<string, unknown>, at: string) {
  const { runId, cardId, expectedRevision, baseCommit, headCommit, confirmed, expectedImpact, expectedAmendment,
    expectedContinuation, expectedReplacement, expectedRunning } = input;
  const checks = [expectedImpact, expectedAmendment, expectedContinuation, expectedReplacement].filter(token => token !== undefined);
  if (Object.keys(input).length !== 6 + checks.length + Number(expectedRunning !== undefined) ||
    (expectedRunning !== undefined && (!expectedImpact || typeof expectedRunning !== 'number' ||
      !Number.isSafeInteger(expectedRunning) || expectedRunning < 1)) || (expectedContinuation !== undefined && expectedReplacement !== undefined) ||
    checks.some(token => typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token)) || confirmed !== true || !validManagerId(runId) || !validManagerId(cardId)
    || typeof expectedRevision !== 'number' || !Number.isSafeInteger(expectedRevision) || expectedRevision < 1
    || !validTeamAgentBase(projectId, 'commit', baseCommit) || !validTeamAgentBase(projectId, 'commit', headCommit)) {
    throw Error('Invalid request body');
  }
  return store.db.transaction(() => {
    const owner = requireTeamProjectCapability(store.db, credential, projectId, 'manage_members');
    if (owner.role !== 'owner') throw Error(RESULT_DENIED);
    const { receipt: { manifest } } = memberResultPackage(store.db, transfers, credential, projectId, transferId);
    if (manifest.cardId !== cardId || manifest.runId !== runId || manifest.baseCommit !== baseCommit
      || manifest.headCommit !== headCommit || manifest.transferId !== transferId || manifest.projectId !== projectId) throw Error(changed);
    const proof = requireCorrectionRun(store, credential, manifest, 'approve');
    if (proof.revision !== expectedRevision) throw Error(moved);
    const revision = expectedRevision + 1;
    const decisionToken = expectedContinuation ?? expectedReplacement, continued = expectedContinuation !== undefined;
    if (proof.accepted) {
      if (!sameContinuation(store.db, transferId, decisionToken, continued)) throw Error(changed);
    } else {
      // Publishing changes only the starting revision. A project pause still
      // prevents every new run and this operation never clears it.
      const active = runningCopies(store, manifest, expectedRevision, at);
      if (active.length && expectedRunning === undefined) throw Error('Team agent base is locked while a run is active.');
      if ((expectedRunning ?? 0) !== active.length) throw Error(changed);
      const choices = continuationFor(store.db, manifest, expectedRevision);
      if (choices?.notice.token !== decisionToken) throw Error(changed);
      if (correctionImpact(store, manifest, expectedRevision, active)?.token !== expectedImpact ||
        correctionAmendment(store.db, manifest, proof.reported)?.token !== expectedAmendment) throw Error(changed);
      decideMemberResult(store.db, credential, projectId, transferId, 'adopted', at);
      changeTeamAgentBase(store, credential, projectId, true, { kind: 'commit', commit: headCommit, expectedRevision },
        active.map(item => item.runId));
      store.db.prepare(`INSERT INTO team_member_corrections
        (project_id, base_revision, base_commit, previous_revision, previous_commit, run_id, transfer_id, adopted_at)
        VALUES (?,?,?,?,?,?,?,?)`).run(projectId, revision, headCommit, expectedRevision, baseCommit, runId, transferId, at);
      if (choices) saveContinuation(store.db, transferId, choices, continued);
    }
    return { projectId, transferId, runId, cardId, commit: headCommit, revision };
  }).immediate();
}
