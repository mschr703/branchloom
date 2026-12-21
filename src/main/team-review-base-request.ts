import { randomUUID } from 'node:crypto';
import type { JointOverview, JointScope } from '../shared/team-joint-result';
import type { ReviewBaseSharing } from '../shared/team-review-base';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { requireMemberResultReviews } from './board-reviews';
import { assertProjectCanStart } from './project-pause';
import type { StudioStore } from './store';
import { resolveTeamAgentBase } from './team-agent-base';
import { currentMemberEvidence } from './team-run-gate';
import { changeTeamAgentBase, requireTeamProjectCapability, teamMemberHasProjectCapability,
  type TeamMemberRunSummary } from './team-workspace';
import { JOINT_CHANGED, JOINT_DENIED, JOINT_INVALID, jointHash, type JointContribution } from './team-joint-files';

type Request = Record<string, unknown>;

type ConsentRow = {
  run_id: string; scope: string; revision: number; granted: number; staged_seal: string | null; stage_id: string | null;
};

function pairState(store: StudioStore, view: JointOverview, runs: TeamMemberRunSummary[], device: string,
  scopeKey: string, baseRevision: number, windowMs: number) {
  const members = new Set(runs.map(run => run.actorId));
  if (runs.length !== 2 || members.size !== 2 || !members.has(view.memberId)) return null;
  const identities = store.db.prepare(`SELECT id, role, role_revision FROM team_members WHERE workspace_id = ?
    AND revoked_at IS NULL AND id IN (?,?)`).all(view.workspaceId, ...members) as {
      id: string; role: string; role_revision: number }[];
  const owners = identities.filter(m => m.role === 'owner');
  if (identities.length !== 2 || owners.length !== 1) return null;
  const partner = identities.find(m => m.role !== 'owner')!;
  const recipient = runs.find(r => r.actorId === partner.id)!;
  const mine = runs.find(r => r.actorId === view.memberId)!;
  const peer = runs.find(r => r.actorId !== view.memberId)!;
  if (mine.deviceId !== device || !teamMemberHasProjectCapability(store.db, partner.id, view.projectId, 'start_agent'))
    return null;
  const read = store.db.prepare('SELECT * FROM team_review_base_consents WHERE run_id = ?');
  const grants = runs.map(run => {
    const row = read.get(run.id) as ConsentRow | undefined;
    return { runId: run.id, revision: row?.revision ?? 0, grant: row?.scope === scopeKey && row.granted === 1,
      ready: row?.staged_seal, id: row?.stage_id };
  });
  const self = grants.find(g => g.runId === mine.id)!;
  const other = grants.find(g => g.runId === peer.id)!;
  const consentSeal = (priorPeer: boolean) => jointHash([scopeKey, grants.map(g =>
    priorPeer && g === other ? [g.runId, g.revision - 1, false] : [g.runId, g.revision, g.grant])]);
  const seal = consentSeal(false);
  // Both authors may have explicitly clicked on the same initial view. Accept only the single
  // intervening false -> true transition of the other author, never a withdrawal or a changed scope.
  const simultaneousGrant = !self.grant && other.grant && other.revision > 0 ? consentSeal(true) : null;
  const delivery = grants.find(g => g.runId === recipient.id)!;
  const stageId = self.grant && other.grant && delivery.ready === seal && uuid(delivery.id) ? delivery.id : null;
  const sharing: ReviewBaseSharing = { baseCommit: view.baseCommit, commit: view.report!.commit, baseRevision,
    peerId: peer.actorId, mine: self.grant, peer: other.grant, revision: self.revision, seal, staged: !!stageId,
    expiresAt: new Date(Math.min(...view.parts.map(part => Date.parse(part.sharedAt!))) + windowMs).toISOString() };
  return { sharing, stageId, runId: mine.id, recipient, roleRevision: partner.role_revision, simultaneousGrant };
}

/** Called only inside jointResultRequest's immediate transaction, after the original selection,
 * review report, all per-run sharing permissions and current contribution fingerprints were resolved. */
export function reviewBaseRequest(store: StudioStore, credential: string, hosted: boolean, input: Request,
  view: JointOverview, base: TeamAgentBase, runs: TeamMemberRunSummary[], now: number, windowMs: number,
  validatedFiles: () => JointContribution[]) {
  const { action, deviceId } = input;
  const { workspaceId, projectId, memberId, groupId, revision, report, fingerprint, parts } = view;
  if (!hosted || !['empty', 'commit'].includes(base.kind) || !base.commit || base.revision < 1 ||
    !uuid(deviceId) || input.confirmed !== true || !report || report.outcome === 'fields-failed'
    || input.commit !== report.commit || !fingerprint || input.fingerprint !== fingerprint
    || !parts.every(part => part.branchConsent?.granted && part.digest && part.canShare)) throw Error(JOINT_CHANGED);
  if (action !== 'review-base-consent' || input.grant !== false) {
    if (action !== 'review-base') assertProjectCanStart(store, projectId);
    if (!currentMemberEvidence(store, projectId, runs, hosted)) throw Error(JOINT_CHANGED);
  }
  const scopeKey = jointHash([workspaceId, projectId, groupId, revision, view.selection, fingerprint, report,
    base.commit, base.revision, parts.map(p => [p.runId, p.actorId, p.branchConsent!.revision])]);
  const pair = () => pairState(store, view, runs, deviceId, scopeKey, base.revision, windowMs);
  const state = pair();
  const packetFor = (current: ReturnType<typeof pair>) => ({
    selection: view.selection, fingerprint, baseCommit: base.commit, baseRevision: base.revision,
    commit: report.commit, proof: jointHash([scopeKey, current?.sharing.seal, current?.stageId]), sharing: current?.sharing ?? null,
  });
  const packet = packetFor(state);
  const { proof } = packet;
  if (action === 'review-base') return packet;

  if (action === 'promote-base') {
    if (!view.owner || input.proof !== proof || input.expectedRevision !== base.revision) throw Error(JOINT_CHANGED);
    // A changed device or permission can hide the pair. Independently detect outstanding
    // consents so a pending transfer can never silently become an owner-only promotion.
    if (!state?.stageId && store.db.prepare('SELECT 1 FROM team_review_base_consents WHERE scope = ? AND granted = 1')
      .get(scopeKey)) throw Error(JOINT_CHANGED);
    for (const run of runs) requireMemberResultReviews(store.db, projectId, run.cardId, run.id);
    // Re-decode and validate each still-authorized byte inside the same transaction. The old
    // contributions and consents are invalidated by the existing base-change trigger.
    validatedFiles();
    const saved = changeTeamAgentBase(store, credential, projectId, hosted,
      { kind: 'commit', expectedRevision: base.revision, commit: report.commit });
    const record = store.db.prepare(`INSERT INTO team_review_base_sources
      (project_id, base_revision, base_commit, previous_revision, previous_commit, run_id, group_id, group_revision)
      VALUES (?,?,?,?,?,?,?,?)`);
    for (const run of runs)
      record.run(projectId, saved.revision, report.commit, base.revision, base.commit, run.id, groupId, revision);
    store.db.prepare(`INSERT INTO team_review_base_history
      (project_id, base_revision, base_commit, adopted_at, source_count) VALUES (?,?,?,?,?)`)
      .run(projectId, saved.revision, report.commit, new Date(now).toISOString(), runs.length);
    store.db.prepare('DELETE FROM team_review_base_activations WHERE project_id = ?').run(projectId);
    if (state?.stageId) store.db.prepare(`INSERT INTO team_review_base_activations
      (project_id, group_id, group_revision, base_revision, base_commit, member_id, device_id, role_revision, seal, stage_id)
      VALUES (?,?,?,?,?,?,?,?,?,?)`).run(projectId, groupId, revision, saved.revision, report.commit, state.recipient.actorId,
        state.recipient.deviceId, state.roleRevision, state.sharing.seal, state.stageId);
    return { ...saved, proof, memberId, projectId, workspaceId };
  }
  if (!state) throw Error(JOINT_DENIED);
  if (input.seal !== state.sharing.seal && !(action === 'review-base-consent' && input.grant === true
    && state.simultaneousGrant && input.seal === state.simultaneousGrant)) throw Error(JOINT_CHANGED);
  if (action === 'review-base-consent') {
    if (typeof input.grant !== 'boolean' || input.expectedRevision !== state.sharing.revision ||
      input.grant === state.sharing.mine || state.sharing.revision >= Number.MAX_SAFE_INTEGER) throw Error(JOINT_CHANGED);
    requireTeamProjectCapability(store.db, credential, projectId, 'share_result');
    store.db.prepare('UPDATE team_review_base_consents SET staged_seal = NULL, stage_id = NULL WHERE scope = ?')
      .run(scopeKey);
    store.db.prepare(`INSERT OR REPLACE INTO team_review_base_consents (run_id, scope, revision, granted)
      VALUES (?,?,?,?)`).run(state.runId, scopeKey, state.sharing.revision + 1, Number(input.grant));
    return packetFor(pair());
  }
  if (!state.sharing.mine || !state.sharing.peer || state.sharing.staged || state.recipient.actorId !== memberId || view.owner)
    throw Error(JOINT_DENIED);
  requireTeamProjectCapability(store.db, credential, projectId, 'start_agent');
  if (action === 'stage-review-base') {
    // Only the response that actually carries the validated contributions contains this receipt.
    // Replacing a request or changing either consent invalidates a delayed acknowledgement.
    const stageId = randomUUID();
    const contributions = validatedFiles();
    if (store.db.prepare(`UPDATE team_review_base_consents SET staged_seal = NULL, stage_id = ?
      WHERE run_id = ? AND scope = ? AND granted = 1`).run(stageId, state.runId, scopeKey).changes !== 1)
      throw Error(JOINT_CHANGED);
    return { ...packet, stageId, overview: view, contributions };
  }
  if (action !== 'review-base-ready' || !uuid(input.stageId)) throw Error(JOINT_INVALID);
  if (store.db.prepare(`UPDATE team_review_base_consents SET staged_seal = ?
    WHERE stage_id = ? AND run_id = ? AND scope = ? AND granted = 1 AND staged_seal IS NULL`)
    .run(input.seal, input.stageId, state.runId, scopeKey).changes !== 1)
    throw Error(JOINT_CHANGED);
  return { ...packetFor(pair()), stageId: input.stageId };
}

/** A matching commit alone is not consent to use prepared bytes. Only this device and this
 * revision of the owner's explicit promotion can activate the staged checkout. */
export function activeReviewBase(store: StudioStore, credential: string, hosted: boolean, scope: JointScope, input: Request) {
  const { workspaceId, projectId, memberId, groupId, revision } = scope;
  const actor = requireTeamProjectCapability(store.db, credential, projectId, 'start_agent');
  if (!hosted || actor.id !== memberId || actor.workspaceId !== workspaceId || input.confirmed !== true
    || !teamMemberHasProjectCapability(store.db, memberId, projectId, 'share_result')
    || !uuid(input.deviceId) || !uuid(input.stageId) || typeof input.seal !== 'string') throw Error(JOINT_DENIED);
  assertProjectCanStart(store, projectId);
  const current = resolveTeamAgentBase(store, projectId, hosted);
  if (current.kind !== 'commit' || current.commit !== input.commit || current.revision !== input.expectedRevision
    || !store.db.prepare(`SELECT 1 FROM team_review_base_activations a
      JOIN team_members m ON m.id = a.member_id AND m.role_revision = a.role_revision
      JOIN team_review_base_sources s ON s.project_id = a.project_id AND s.base_revision = a.base_revision
        AND s.base_commit = a.base_commit AND s.group_id = a.group_id AND s.group_revision = a.group_revision
      JOIN team_member_runs r ON r.id = s.run_id AND r.actor_id = m.id AND r.device_id = a.device_id
        AND r.project_id = a.project_id AND r.base_commit = s.previous_commit AND r.base_revision = s.previous_revision
      WHERE a.project_id = ? AND a.member_id = ? AND a.group_id = ? AND a.group_revision = ?
        AND a.base_revision = ? AND a.base_commit = ? AND a.device_id = ? AND a.seal = ? AND a.stage_id = ?`)
      .get(projectId, memberId, groupId, revision, current.revision, current.commit, input.deviceId, input.seal, input.stageId))
    throw Error(JOINT_CHANGED);
  return { ...scope, stageId: input.stageId, seal: input.seal, commit: current.commit, baseRevision: current.revision };
}
