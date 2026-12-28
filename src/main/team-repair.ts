import type Database from 'better-sqlite3';
import { randomUUID } from 'node:crypto';
import type { StudioStore } from './store';
import type { TeamCoordinationGroup } from '../shared/team-coordination';
import { validManagerId as uuid, validManagerProof } from '../shared/team-manager-check-validation';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import { REPAIR_MINUTES, type RepairRequest, type RepairScope, type RepairStatus } from '../shared/team-repair';
import { projectPauseRequested } from './project-pause';
import { coordinationForCard } from './team-coordination';
import { jointHash, JOINT_CHANGED, JOINT_DENIED, JOINT_INVALID, SHA } from './team-joint-files';
import { managerGroupResult } from './team-manager-results';
import { resolveTeamAgentBase } from './team-agent-base';
import { requireTeamProjectCapability, reserveTeamMemberRun, teamMemberHasProjectCapability } from './team-workspace';

export function installTeamRepairs(db: Database.Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS team_manager_repairs (
    id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    owner_id TEXT NOT NULL, owner_account TEXT, group_id TEXT NOT NULL, revision INTEGER NOT NULL,
    seal TEXT NOT NULL, expires_at TEXT NOT NULL, revoked INTEGER NOT NULL DEFAULT 0,
    source_id TEXT UNIQUE, peer_id TEXT, run_id TEXT UNIQUE, expected_keys TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_team_manager_repairs ON team_manager_repairs(project_id, group_id);
  CREATE TRIGGER IF NOT EXISTS stop_repairs_on_pause AFTER INSERT ON project_run_pauses BEGIN
    UPDATE team_manager_repairs SET revoked = 1 WHERE project_id = NEW.project_id AND revoked = 0;
  END;
  CREATE TRIGGER IF NOT EXISTS stop_repairs_on_withdrawal AFTER DELETE ON team_project_capability_grants
    WHEN OLD.capability = 'start_agent' BEGIN
    UPDATE team_manager_repairs SET revoked = 1 WHERE project_id = OLD.project_id AND revoked = 0 AND
      group_id IN (SELECT group_id FROM team_manager_runs b JOIN team_member_runs r ON r.id = b.run_id
        WHERE r.actor_id = OLD.member_id);
  END;
  CREATE TRIGGER IF NOT EXISTS stop_repairs_on_code_access AFTER INSERT ON team_member_code_access BEGIN
    UPDATE team_manager_repairs SET revoked = 1 WHERE revoked = 0 AND
      group_id IN (SELECT group_id FROM team_manager_runs b JOIN team_member_runs r ON r.id = b.run_id
        WHERE r.actor_id = NEW.member_id);
  END;
  CREATE TRIGGER IF NOT EXISTS stop_repairs_on_unlink AFTER DELETE ON team_projects BEGIN
    UPDATE team_manager_repairs SET revoked = 1 WHERE project_id = OLD.project_id AND revoked = 0;
  END;`);
}

type Permit = {
  id: string; project_id: string; owner_id: string; group_id: string; revision: number; owner_account: string | null;
  seal: string; expires_at: string; revoked: number; source_id: string | null; peer_id: string | null;
  run_id: string | null; expected_keys: string | null;
};
type Participant = {
  id: string; actor_id: string; device_id: string; state: string; card_revision: number;
  card_plan_context: string; base_commit: string; base_revision: number;
  changed_paths_json: string; proof_json: string | null; stop_requested_at: string | null;
};

function latest(store: StudioStore, group: TeamCoordinationGroup, cardId: string, projectId: string) {
  return store.db.prepare(`SELECT r.*, b.proof_json FROM team_member_runs r
    LEFT JOIN team_manager_runs b ON b.origin = 'member' AND b.run_id = r.id AND b.card_id = r.card_id
      AND b.group_id = ? AND b.revision = ?
    WHERE r.project_id = ? AND r.card_id = ? ORDER BY r.rowid DESC LIMIT 1`)
    .get(group.id, group.revision, projectId, cardId) as Participant | undefined;
}

function sealFor(store: StudioStore, projectId: string, group: TeamCoordinationGroup, hosted: boolean) {
  const base = resolveTeamAgentBase(store, projectId, hosted);
  const cards = group.cards.map(c => {
    const card = store.card(c.id);
    return [c.id, c.revision, card.columnId, card.updatedAt, savedCardPlanningContext(card),
      store.latestSession(c.id)?.id ?? null];
  });
  const blocked = group.stale || !base.commit || projectPauseRequested(store, projectId)
    || store.projectQueue(projectId).state === 'running'
    || group.cards.some(c => !c.active || store.card(c.id).completedAt || store.latestSession(c.id)?.state === 'running');
  return { base, blocked, seal: jointHash([projectId, group.id, group.revision, group.check, cards, base.commit, base.revision]) };
}

function validPermit(store: StudioStore, permit: Permit, seal: string, now: string) {
  return !permit.revoked && now < permit.expires_at && permit.seal === seal &&
    store.db.prepare(`SELECT 1 FROM team_members WHERE id = ? AND role = 'owner' AND hosted_account_id IS ?`)
      .get(permit.owner_id, permit.owner_account) &&
    teamMemberHasProjectCapability(store.db, permit.owner_id, permit.project_id, 'manage_members');
}

function receipt(store: StudioStore, projectId: string, group: TeamCoordinationGroup, row: Participant | undefined,
  role: 'mapping' | 'records', base: ReturnType<typeof resolveTeamAgentBase>) {
  if (!row?.proof_json || row.state !== 'succeeded' || row.base_commit !== base.commit || row.base_revision !== base.revision
    || !teamMemberHasProjectCapability(store.db, row.actor_id, projectId, 'start_agent')) return null;
  const cardId = role === 'mapping' ? group.check!.mappingCardId : group.check!.recordsCardId;
  if (group.cards.find(c => c.id === cardId)?.revision !== row.card_revision ||
    row.card_plan_context !== savedCardPlanningContext(store.card(cardId))) return null;
  const proof: unknown = JSON.parse(row.proof_json);
  return validManagerProof(proof) && proof.role === role && proof.issue === null ? proof : null;
}

function inspect(store: StudioStore, scope: RepairScope, deviceId: string | null, canManage: boolean, hosted: boolean,
  now: string): RepairStatus | null {
  const { projectId, workspaceId, memberId, cardId } = scope;
  if (store.card(cardId).projectId !== projectId) throw new Error(JOINT_DENIED);
  const group = coordinationForCard(store, cardId);
  if (group?.check?.kind !== 'json-fields') return null;
  const check = group.check;
  const { base, blocked, seal } = sealFor(store, projectId, group, hosted);
  const row = store.db.prepare(`SELECT * FROM team_manager_repairs WHERE project_id = ? AND group_id = ?
    ORDER BY rowid DESC LIMIT 1`).get(projectId, group.id) as Permit | undefined;
  const run = latest(store, group, check.recordsCardId, projectId);
  const peer = latest(store, group, check.mappingCardId, projectId);
  const status: RepairStatus = {
    projectId, workspaceId, memberId, cardId, groupId: group.id, revision: group.revision, check,
    canManage: canManage && !blocked, seal, recordsRevision: group.cards.find(c => c.id === check.recordsCardId)?.revision ?? 0,
    phase: 'off', permitId: row?.id ?? null, expiresAt: row?.expires_at ?? null, serverTime: now,
    originalId: row?.source_id ?? null, peerId: row?.peer_id ?? null, correctionId: row?.run_id ?? null,
    localSourceId: null, evidence: null, finding: 'pending',
  };
  if (row?.run_id && row.run_id === run?.id && row.peer_id === peer?.id && row.revision === group.revision &&
    ['succeeded','failed','expired','cancelled'].includes(run.state)) {
    status.phase = run.state === 'succeeded' ? 'corrected' : 'stopped';
    return status;
  }
  if (!row) return status;
  if (row.revoked) return { ...status, phase: 'revoked' };
  if (now >= row.expires_at) return { ...status, phase: 'expired' };
  if (blocked || !validPermit(store, row, seal, now)) return { ...status, phase: 'stale' };
  if (row.run_id && run?.id === row.run_id && run.stop_requested_at) return { ...status, phase: 'stopping' };
  if (row.run_id) return { ...status, phase: run?.id === row.run_id && peer?.id === row.peer_id
    && ['reserved','dispatching','running'].includes(run.state) ? 'running' : 'spent' };
  status.phase = 'ready';
  if (!run || run.stop_requested_at || cardId !== check.recordsCardId || run.device_id !== deviceId || run.actor_id !== memberId ||
    !['running','succeeded'].includes(run.state) || run.card_revision !== status.recordsRevision ||
    run.base_commit !== base.commit || run.base_revision !== base.revision ||
    !teamMemberHasProjectCapability(store.db, memberId, projectId, 'start_agent') ||
    store.db.prepare('SELECT 1 FROM team_manager_repairs WHERE source_id = ? OR run_id = ?').get(run.id, run.id))
    return status;
  const result = managerGroupResult(store.db, group);
  if (!result.runs.some(r => r.cardId === cardId && r.runId === run.id)) return status;
  status.localSourceId = run.id;
  if (result.state === 'passed') status.finding = 'passed';
  else if (['unchecked','failed'].includes(result.state) || (result.state === 'blocked' &&
    result.runs.every(r => r.state === 'finished'))) status.finding = 'manual';
  if (result.state !== 'failed' || !peer || !result.runs.some(r => r.runId === peer.id && r.cardId === check.mappingCardId)
    || run.changed_paths_json !== JSON.stringify([check.recordsFile])) return status;
  const mapping = receipt(store, projectId, group, peer, 'mapping', base);
  const records = receipt(store, projectId, group, run, 'records', base);
  if (!mapping || !records?.digest) return status;
  const missing = mapping.keys.filter(key => !records.keys.includes(key));
  if (missing.length) status.evidence = {
    sourceId: run.id, peerId: peer.id, digest: records.digest, base: run.base_commit, missing,
  };
  if (status.evidence) status.finding = 'mismatch';
  return status;
}

/** A permit never starts a device. Reserving requires a separate member request on the original device. */
export function teamRepairRequest(store: StudioStore, credential: string, projectId: string,
  request: RepairRequest, hosted = false, now = new Date()) {
  if (!request || ![projectId, request.workspaceId, request.memberId, request.cardId].every(uuid)
    || request.projectId !== projectId || !['inspect', 'revoke', 'permit', 'reserve'].includes(request.action))
    throw new Error(JOINT_INVALID);
  const { db } = store;
  return db.transaction(() => {
    const { action, memberId } = request;
    const ownerAction = action === 'permit' || action === 'revoke';
    const actor = requireTeamProjectCapability(db, credential, projectId,
      ownerAction ? 'manage_members' : action === 'reserve' ? 'start_agent' : 'read');
    if (actor.id !== memberId || actor.workspaceId !== request.workspaceId || (ownerAction && actor.role !== 'owner'))
      throw new Error(JOINT_DENIED);
    const device = 'deviceId' in request ? request.deviceId : null;
    if (!ownerAction && !uuid(device)) throw new Error(JOINT_INVALID);
    const time = now.toISOString();
    const read = () => inspect(store, request, device, actor.role === 'owner', hosted, time);
    const status = read();
    if (request.action === 'inspect') return { status };
    if (!status || request.groupId !== status.groupId || request.revision !== status.revision)
      throw new Error(JOINT_CHANGED);
    if (request.action === 'reserve') {
      const evidence = status.evidence;
      if (!uuid(request.mutationId) || !uuid(request.permitId) || status.phase !== 'ready'
        || request.permitId !== status.permitId || !evidence || evidence.sourceId !== request.sourceId
        || evidence.peerId !== request.peerId || evidence.digest !== request.digest || !SHA.test(request.digest))
        throw new Error(JOINT_CHANGED);
      const reservation = reserveTeamMemberRun(store, { credential, projectId, cardId: request.cardId,
        expectedRevision: status.recordsRevision, deviceId: request.deviceId, mutationId: request.mutationId,
        coordinationVersion: 1 }, now, hosted);
      if (reservation.repeated || reservation.coordination?.id !== status.groupId ||
        reservation.coordination.revision !== status.revision || reservation.run.baseCommit !== evidence.base ||
        db.prepare(`UPDATE team_manager_repairs SET source_id = ?, peer_id = ?, run_id = ?, expected_keys = ?
          WHERE id = ? AND run_id IS NULL AND revoked = 0`)
          .run(evidence.sourceId, evidence.peerId, reservation.run.id, JSON.stringify(evidence.missing), request.permitId).changes !== 1)
        throw new Error(JOINT_CHANGED);
      return { reservation };
    }
    if (request.previousId !== status.permitId || request.seal !== status.seal) throw new Error(JOINT_CHANGED);
    if (request.action === 'revoke') {
      if (!status.permitId || db.prepare(`UPDATE team_manager_repairs SET revoked = 1
        WHERE id = ? AND project_id = ? AND revoked = 0`).run(status.permitId, projectId).changes !== 1)
        throw new Error(JOINT_CHANGED);
    } else {
      if (!status.canManage || status.phase === 'ready' || status.phase === 'running'
        || !REPAIR_MINUTES.some(minutes => minutes === request.minutes)
        || (status.correctionId && db.prepare(`SELECT 1 FROM team_member_runs WHERE id = ?
          AND state IN ('reserved','dispatching','running')`).get(status.correctionId))) throw new Error(JOINT_CHANGED);
      if (status.permitId) db.prepare('UPDATE team_manager_repairs SET revoked = 1 WHERE id = ?').run(status.permitId);
      db.prepare(`INSERT INTO team_manager_repairs (id, project_id, owner_id, owner_account, group_id, revision, seal, expires_at)
        SELECT ?, ?, id, hosted_account_id, ?, ?, ?, ? FROM team_members WHERE id = ?`)
        .run(randomUUID(), projectId, status.groupId, status.revision, status.seal,
          new Date(now.getTime() + request.minutes! * 60_000).toISOString(), memberId);
    }
    return { status: read() };
  }).immediate();
}

/** Check the same peer, rights, base and deadline at claim, heartbeat and terminal report. Failed reports
 * are always allowed so a stopped local worker can release the card. */
export function checkTeamRepair(store: StudioStore, runId: string, now: Date, report?: {
  state: 'running' | 'succeeded' | 'failed'; changedPaths?: string[];
  managerProof?: import('../shared/team-manager-coordination').TeamManagerProof;
}): void {
  if (report?.state === 'failed') return;
  const row = store.db.prepare('SELECT * FROM team_manager_repairs WHERE run_id = ?').get(runId) as Permit | undefined;
  if (!row) return;
  const run = store.db.prepare('SELECT card_id, base_revision, state FROM team_member_runs WHERE id = ?')
    .get(runId) as { card_id: string; base_revision: number; state: string };
  const group = coordinationForCard(store, run.card_id);
  if (group?.check?.kind !== 'json-fields' || group.revision !== row.revision || group.id !== row.group_id || group.check.recordsCardId !== run.card_id)
    throw new Error(JOINT_CHANGED);
  const { seal, blocked, base } = sealFor(store, row.project_id, group, run.base_revision > 0);
  const peer = latest(store, group, group.check.mappingCardId, row.project_id);
  const current = latest(store, group, run.card_id, row.project_id);
  if (blocked || !validPermit(store, row, seal, now.toISOString()) || peer?.id !== row.peer_id || current?.id !== runId
    || !teamMemberHasProjectCapability(store.db, current.actor_id, row.project_id, 'start_agent')
    || !receipt(store, row.project_id, group, peer, 'mapping', base)) throw new Error(JOINT_CHANGED);
  if (report?.state === 'succeeded') {
    const proof = report.managerProof;
    const required: string[] = JSON.parse(row.expected_keys!);
    const mapping = receipt(store, row.project_id, group, peer, 'mapping', base);
    if (run.state !== 'running' || !proof || !mapping || mapping.keys.some(key => !proof.keys.includes(key)) || proof.issue || proof.role !== 'records' || !proof.digest
      || required.some(key => !proof.keys.includes(key)) || report.changedPaths?.length !== 1
      || report.changedPaths[0] !== group.check.recordsFile) throw new Error(JOINT_CHANGED);
  }
}
