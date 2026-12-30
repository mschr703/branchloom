import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { StudioStore } from './store';
import { validProfileName } from '../shared/team-profile';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { jointHash } from './team-joint-files';
import { mayOfferCopy } from './team-owner-copy-schema';
import { inspectMemberCorrection } from './team-member-correction';
import { RESULT_DENIED } from './team-member-results';
import { newestHandovers, type TeamMemberTransferStore } from './team-member-transfer-store';
import { readTeamAgentBase, requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';
import { runSourceLost } from './run-source-access';

type Member = { id: string; display_name: string; role_revision: number; hosted_account_id: string;
  grant_id: string | null; epoch: string | null; access_epoch: string | null };
const changed = 'Team coordination changed. Reload before retrying.';

function eligible(db: Database.Database, projectId: string, id: string) {
  return teamMemberHasProjectCapability(db, id, projectId, 'read_code') &&
    teamMemberHasProjectCapability(db, id, projectId, 'start_agent');
}

/** The owner sees only existing programmers in this project. A grant can
 * never confer project access or let someone inspect a pending submission. */
export function manageOwnerCopy(store: StudioStore, transfers: TeamMemberTransferStore,
  credential: string, projectId: string, transferId: string, request: Record<string, unknown>,
  instance: string, projectRevision?: string) {
  const { action, expectedRevision, commit, memberId, confirmed, token } = request;
  if (!Number.isSafeInteger(expectedRevision) || typeof commit !== 'string' ||
      (action === 'list' ? Object.keys(request).length !== 3 : (action !== 'allow' && action !== 'revoke') ||
        Object.keys(request).length !== 6 || !uuid(memberId) || confirmed !== true ||
        typeof token !== 'string' || !/^[0-9a-f]{64}$/.test(token))) throw Error('Invalid request body');
  const { db } = store;
  return db.transaction(() => {
    const owner = requireTeamProjectCapability(db, credential, projectId, 'manage_members');
    if (owner.role !== 'owner') throw Error(RESULT_DENIED);
    const result = inspectMemberCorrection(store, transfers, credential, projectId, transferId);
    const { manifest } = result.receipt;
    if (result.decision !== 'adopted' || !mayOfferCopy(db, owner.id, manifest) ||
        runSourceLost(db, manifest.runId, true) ||
        !db.prepare('SELECT 1 FROM team_member_result_decisions WHERE transfer_id=? AND decided_by=?')
          .get(transferId, owner.id)) throw Error(RESULT_DENIED);
    if (result.revision + 1 !== expectedRevision || manifest.headCommit !== commit) throw Error(changed);
    const members = () => (db.prepare(`SELECT m.id,m.display_name,m.role_revision,m.hosted_account_id,g.grant_id,v.epoch,x.epoch AS access_epoch
        FROM team_members m JOIN hosted_accounts h ON h.id=m.hosted_account_id AND h.disabled_at IS NULL
        LEFT JOIN team_owner_copy_grants g ON g.transfer_id=? AND g.member_id=m.id AND g.project_id=?
        LEFT JOIN team_copy_access_changes x ON x.member_id=m.id
        LEFT JOIN team_copy_choice_versions v ON v.transfer_id=? AND v.member_id=m.id
        WHERE m.workspace_id=? AND m.id<>? AND m.id<>? AND m.role IN ('editor','developer','admin')
          AND m.revoked_at IS NULL ORDER BY m.display_name,m.id`)
      .all(transferId, projectId, transferId, owner.workspaceId, owner.id, manifest.memberId) as Member[])
      .filter(m => eligible(db, projectId, m.id)).map(m => ({
        memberId: m.id, name: validProfileName(m.display_name) ? m.display_name : 'Mitglied ' + m.id.slice(0, 8),
        // A selection from before a restart, restore or archive is never fresh consent.
        grantId: m.grant_id, token: jointHash([instance, projectRevision ?? null, projectId, transferId, owner.id, manifest.bundleSha256,
          expectedRevision, commit, m.id, m.display_name, m.role_revision, m.hosted_account_id, m.grant_id, m.epoch, m.access_epoch]),
      }));
    const rows = members();
    if (action === 'list') return { members: rows };
    const selected = rows.find(row => row.memberId === memberId);
    if (!selected || selected.token !== token || (action === 'allow') !== (selected.grantId === null)) throw Error(changed);
    if (action === 'allow') {
      db.prepare(`INSERT OR IGNORE INTO team_copy_choice_versions(transfer_id,member_id,epoch)
        VALUES(?,?,hex(randomblob(16)))`).run(transferId, memberId);
      db.prepare(`INSERT INTO team_owner_copy_grants (transfer_id,project_id,member_id,owner_id,member_role_revision,grant_id)
        SELECT ?,?,id,?,role_revision,? FROM team_members WHERE id=?`)
        .run(transferId, projectId, owner.id, randomUUID(), memberId);
    } else {
      db.prepare('DELETE FROM team_owner_copy_grants WHERE transfer_id=? AND member_id=? AND grant_id=?')
        .run(transferId, memberId, selected.grantId);
    }
    return { members: members() };
  }).immediate();
}

/** Recipient-only read. An old link, even at the same commit, never opens
 * a grant for another project, revision, transfer, account or membership. */
export function currentOwnerCopy(store: StudioStore, transfers: TeamMemberTransferStore,
  credential: string, projectId: string) {
  const { db } = store;
  const actor = requireTeamProjectCapability(db, credential, projectId, 'read');
  if (actor.role === 'viewer' || actor.role === 'owner' || !eligible(db, projectId, actor.id)) throw Error(RESULT_DENIED);
  const base = readTeamAgentBase(store, credential, projectId, true);
  if (base.repositoryRequired || base.kind !== 'commit' || !base.commit) return null;
  const row = db.prepare(`SELECT g.grant_id,g.transfer_id,g.owner_id, c.previous_commit, c.adopted_at,
      r.id AS run_id,r.actor_id,r.card_id,r.device_id
    FROM team_owner_copy_grants g
    JOIN team_members m ON m.id=g.member_id AND m.role_revision=g.member_role_revision
    JOIN team_members o ON o.id=g.owner_id AND o.role='owner' AND o.revoked_at IS NULL AND o.workspace_id=m.workspace_id
    JOIN team_correction_grants s ON s.transfer_id=g.transfer_id AND s.project_id=g.project_id
    JOIN team_member_corrections c ON c.transfer_id=g.transfer_id AND c.project_id=g.project_id
    JOIN team_member_runs r ON r.id=c.run_id AND r.actor_id=s.member_id AND r.project_id=g.project_id
      AND r.base_commit=c.previous_commit AND r.base_revision=c.previous_revision
      AND r.state='succeeded' AND r.exit_code=0 AND r.stop_requested_at IS NULL
    JOIN team_member_result_decisions d ON d.transfer_id=g.transfer_id AND d.decision='adopted'
      AND d.decided_by=o.id AND d.decided_at=c.adopted_at
    WHERE g.member_id=? AND m.workspace_id=? AND g.project_id=? AND c.base_revision=? AND c.base_commit=?`)
    .get(actor.id, actor.workspaceId, projectId, base.revision, base.commit) as Record<string, string> | undefined;
  if (!row || !teamMemberHasProjectCapability(db, row.owner_id!, projectId, 'manage_members') ||
      !eligible(db, projectId, row.actor_id!) || !teamMemberHasProjectCapability(db, row.actor_id!, projectId, 'share_result') ||
      runSourceLost(db, row.run_id!, true)) return null;
  const receipt = transfers.listed(row.transfer_id!), { manifest } = receipt;
  if (receipt.missing || manifest.projectId !== projectId || manifest.workspaceId !== actor.workspaceId ||
    manifest.runId !== row.run_id || manifest.cardId !== row.card_id || manifest.memberId !== row.actor_id ||
    manifest.deviceId !== row.device_id || manifest.baseCommit !== row.previous_commit ||
    manifest.headCommit !== base.commit || manifest.transferId !== row.transfer_id ||
    !mayOfferCopy(db, row.owner_id!, manifest) ||
    newestHandovers(db, projectId, manifest.cardId).get(manifest.runId)?.transferId !== manifest.transferId) return null;
  return { grantId: row.grant_id!, revision: base.revision, receipt, decidedAt: row.adopted_at! };
}
