import { answerLanguage } from '../shared/answer-language';
import { jointNoteBody } from '../shared/team-joint-project';
import { mentionsJointFile, safeJointNote } from './team-joint-note';
import { postTeamProjectMessage } from './team-project-discussion';
import { jointCheckStatus } from './team-joint-check-status';
import { createHash } from 'node:crypto';
import { savedCardPlanningContext } from '../shared/card-planning-context';
import type { StudioStore } from './store';
import type { JointOverview, JointPart, JointScope, JointReport } from '../shared/team-joint-result';
import { validManagerId } from '../shared/team-manager-check-validation';
import { busyCards, coordinationForCard } from './team-coordination';
import { managerGroupResult } from './team-manager-results';
import { assertProjectCanStart } from './project-pause';
import { requireTeamProjectCapability, setTeamCapabilityGrant, teamMemberHasProjectCapability,
  teamMemberRunForCard } from './team-workspace';
import { resolveTeamAgentBase } from './team-agent-base';
import { reviewBaseAction } from '../shared/team-review-base';
import { activeReviewBase, reviewBaseRequest } from './team-review-base-request';
import { COMMIT, disjointPaths, JOINT_CHANGED, JOINT_DENIED, JOINT_INVALID, JOINT_MAX_FILES, jointDigest,
  jointFiles, jointHash, jointPath, jointScope, type JointFile } from './team-joint-files';

const WINDOW_MS = 24 * 60 * 60 * 1000;
const STORAGE_BYTES = 64 * 1024 * 1024;
type Request = Record<string, unknown>;

/** This grant permits sending reviewed results only. It never grants start, execution or approval. */
export function grantResultSharing(store: StudioStore, credential: string, projectId: string,
  memberId: string, hosted: boolean, value: Request) {
  const { grant, expectedRoleRevision } = value;
  if (typeof grant !== 'boolean' || !Number.isSafeInteger(expectedRoleRevision) || !validManagerId(memberId))
    throw Error(JOINT_INVALID);
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'manage_members');
    if (actor.role !== 'owner' || actor.id !== value.memberId) throw Error(JOINT_DENIED);
    const target = store.db.prepare(`SELECT role, role_revision, hosted_account_id FROM team_members
      WHERE workspace_id = ? AND id = ? AND revoked_at IS NULL`).get(actor.workspaceId, memberId) as
        { role: string; role_revision: number; hosted_account_id: string | null } | undefined;
    if (!target || !['editor', 'developer'].includes(target.role) || (hosted && !target.hosted_account_id) ||
      !teamMemberHasProjectCapability(store.db, memberId, projectId, 'edit_draft')) throw Error(JOINT_DENIED);
    if (target.role_revision !== expectedRoleRevision ||
      teamMemberHasProjectCapability(store.db, memberId, projectId, 'share_result') === grant) throw Error(JOINT_CHANGED);
    setTeamCapabilityGrant(store.db, credential, projectId, memberId, 'share_result', grant);
    return { memberId, canShareResult: grant };
  }).immediate();
}

function checkFiles(scope: JointScope, base: string, part: JointPart, paths: string[], files: JointFile[],
  check: JointOverview['check'], proof?: string): string {
  if (files.length !== paths.length || files.some(file => !paths.includes(file.path))) throw Error(JOINT_CHANGED);
  if (check) {
    const name = check.mappingCardId === part.cardId ? check.mappingFile : check.recordsFile;
    const file = files.find(item => item.path === name);
    if (!file?.data || !proof || createHash('sha256').update(Buffer.from(file.data, 'base64')).digest('hex') !== proof)
      throw Error(JOINT_CHANGED);
  }
  return jointDigest(scope, base, part.cardId, part.runId, part.actorId, files);
}

/**
 * The public status contains no file data. The owner can collect the selected contributions.
 * A separate bilateral permission is required for delivery to the second original author.
 */
export function jointResultRequest(store: StudioStore, credential: string, projectId: string,
  hosted: boolean, input: Request, now = Date.now(),
  // Internal snapshot from the same transaction. Never read this from a network request.
  managerRead?: { group: NonNullable<ReturnType<typeof coordinationForCard>>; status: ReturnType<typeof managerGroupResult>;
    base: () => ReturnType<typeof resolveTeamAgentBase> }) {
  const scope = jointScope({ ...input, projectId } as JointScope);
  const { action } = input;
  if (managerRead && action !== 'status') throw Error(JOINT_INVALID);
  const review = reviewBaseAction(action);
  const checks = action === 'share-checks' || action === 'withdraw-checks';
  const note = action === 'card-note';
  const ownerAction = note || action === 'collect' || action === 'verify' || action === 'publish';
  if (!review && !checks && !ownerAction && action !== 'status' && action !== 'share'
    && action !== 'withdraw' && action !== 'branch-consent')
    throw Error(JOINT_INVALID);
  const db = store.db;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'read_code');
    if (actor.workspaceId !== scope.workspaceId || actor.id !== scope.memberId ||
      ((checks || ownerAction) && actor.role !== 'owner')) throw Error(JOINT_DENIED);
    if (action === 'review-base-active') return activeReviewBase(store, credential, hosted, scope, input);
    if (action === 'share-checks' || action === 'share' || ownerAction) assertProjectCanStart(store, projectId);
    const link = db.prepare(`SELECT c.card_id FROM team_coordination_groups g
      JOIN team_coordination_cards c ON c.group_id = g.id
      WHERE g.id = ? AND g.workspace_id = ? AND g.project_id = ? AND g.revision = ? LIMIT 1`)
      .get(scope.groupId, actor.workspaceId, projectId, scope.revision) as { card_id: string } | undefined;
    const group = link && (managerRead?.group ?? coordinationForCard(store, link.card_id));
    if (!group || group.id !== scope.groupId || group.revision !== scope.revision || group.stale ||
      busyCards(db, new Set(group.cards.map(c => c.id))))
      throw Error(JOINT_CHANGED);
    const status = managerRead?.status ?? managerGroupResult(db, group);
    if (status.state !== (group.check ? 'passed' : 'unchecked') ||
      status.runs.some(run => run.state !== 'finished' || !run.runId)) throw Error(JOINT_CHANGED);
    const base = managerRead?.base() ?? resolveTeamAgentBase(store, projectId, hosted);
    if (!base.commit) throw Error(JOINT_CHANGED);
    const baseCommit = base.commit;
    const source = db.prepare('SELECT base_revision, card_plan_context FROM team_member_runs WHERE id = ?');
    const runs = status.runs.map((item, index) => {
      const run = teamMemberRunForCard(db, credential, projectId, item.cardId, managerRead ? 'observe' : undefined);
      if (!run || run.id !== item.runId || run.workspaceId !== actor.workspaceId ||
        run.state !== 'succeeded' || run.exitCode !== 0 || run.stopRequestedAt || run.baseCommit !== baseCommit ||
        !teamMemberHasProjectCapability(db, run.actorId, projectId, 'read_code'))
        throw Error(JOINT_CHANGED);
      if (!run.changedPaths.length || run.changedPaths.length > JOINT_MAX_FILES || !run.changedPaths.every(jointPath))
        throw Error('Unsupported joint result paths.');
      const reserved = source.get(run.id) as { base_revision: number; card_plan_context: string };
      if (reserved.base_revision !== base.revision || savedCardPlanningContext(store.card(run.cardId)) !== reserved.card_plan_context ||
        (run.reviewMove?.committedRevision ?? run.cardRevision) !== group.cards[index]?.revision)
        throw Error(JOINT_CHANGED);
      return run;
    });
    if (!disjointPaths(runs.flatMap(run => run.changedPaths))) throw Error('Overlapping joint result paths.');
    const selection = jointHash([actor.workspaceId, projectId, scope.groupId, group.revision, baseCommit,
      base.revision, group.cards.map(c => [c.id, c.revision]), runs.map(r => [r.id, r.actorId])]);
    if (action !== 'status' && action !== 'verify' && selection !== input.selection) throw Error(JOINT_CHANGED);
    const cutoff = now - WINDOW_MS;
    if (!managerRead) db.prepare('DELETE FROM team_joint_contributions WHERE shared_at <= ?').run(cutoff);
    const currentGeneration = (id: string) => (db.prepare('SELECT generation FROM team_joint_versions WHERE run_id = ?')
      .get(id) as { generation: number } | undefined)?.generation ?? 0;
    const parts: JointPart[] = runs.map(run => ({ runId: run.id, actorId: run.actorId, cardId: run.cardId,
      fileCount: run.changedPaths.length, generation: currentGeneration(run.id), digest: null, sharedAt: null,
      canShare: teamMemberHasProjectCapability(db, run.actorId, projectId, 'share_result') }));
    if (action === 'share' || action === 'withdraw') {
      const index = runs.findIndex(run => run.id === input.runId && run.cardId === input.cardId);
      const run = runs[index], part = parts[index];
      if (!run || !part || run.actorId !== actor.id || (action === 'share' && run.deviceId !== input.deviceId) ||
        input.confirmed !== true) throw Error(JOINT_DENIED);
      if (input.generation !== part.generation || typeof input.digest !== 'string') throw Error(JOINT_CHANGED);
      if (action === 'withdraw') {
        db.prepare('DELETE FROM team_joint_contributions WHERE run_id = ? AND selection = ? AND digest = ? AND actor_id = ?')
          .run(run.id, selection, input.digest, actor.id);
        part.generation = currentGeneration(run.id);
      } else {
        requireTeamProjectCapability(db, credential, projectId, 'share_result');
        const files = jointFiles(input.files);
        const digest = checkFiles(scope, baseCommit, part, run.changedPaths, files, group.check, status.runs[index]?.digest);
        if (input.digest !== digest) throw Error(JOINT_CHANGED);
        const existing = db.prepare('SELECT digest FROM team_joint_contributions WHERE run_id = ? AND selection = ?')
          .get(run.id, selection) as { digest: string } | undefined;
        if (existing && existing.digest !== digest) throw Error(JOINT_CHANGED);
        if (!existing) {
          const content = JSON.stringify(files);
          const { size } = db.prepare(`SELECT COALESCE(SUM(length(files_json)), 0) AS size
            FROM team_joint_contributions`).get() as { size: number };
          if (size + Buffer.byteLength(content) > STORAGE_BYTES) throw Error('Joint result storage full.');
          db.prepare(`INSERT OR REPLACE INTO team_joint_contributions
            (run_id, project_id, group_id, actor_id, selection, digest, files_json, shared_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(run.id, projectId, group.id, actor.id, selection, digest, content, now);
        }
      }
    }
    const lookup = db.prepare(`SELECT digest, shared_at FROM team_joint_contributions WHERE run_id = ? AND actor_id = ?
      AND group_id = ? AND project_id = ? AND selection = ? AND shared_at > ?`);
    for (const part of parts) {
      if (!part.canShare) continue;
      const row = lookup.get(part.runId, part.actorId, group.id, projectId, selection, cutoff) as
        { digest: string; shared_at: number } | undefined;
      if (row) { part.digest = row.digest; part.sharedAt = new Date(row.shared_at).toISOString(); }
    }
    const fingerprint = parts.every(p => p.digest) ? jointHash([selection, parts.map(p => [p.generation, p.digest])]) : null;
    const overview: JointOverview = { ...scope, selection, baseCommit, owner: actor.role === 'owner', parts,
      ...(actor.role === 'owner' ? { noteVersion: 1 as const } : {}),
      fingerprint, ...(group.check ? { check: group.check } : {}) };
    if (action === 'publish') {
      const { commit, checkedAt, outcome } = input;
      if (!fingerprint || input.fingerprint !== fingerprint || input.confirmed !== true) throw Error(JOINT_CHANGED);
      if (typeof commit !== 'string' || !COMMIT.test(commit) || commit.length !== baseCommit.length ||
        commit === baseCommit || typeof checkedAt !== 'string' || !Number.isFinite(Date.parse(checkedAt)) ||
        new Date(checkedAt).toISOString() !== checkedAt || Date.parse(checkedAt) > now + 5 * 60_000 ||
        (group.check ? outcome !== 'fields-passed' && outcome !== 'fields-failed' : outcome !== 'assembled'))
        throw Error(JOINT_INVALID);
      // A retry is idempotent. Do not silently overwrite an earlier report for these exact inputs.
      const prior = db.prepare('SELECT fingerprint, result_commit, outcome, checked_at FROM team_joint_reports WHERE group_id = ?')
        .get(group.id) as { fingerprint: string; result_commit: string; outcome: string; checked_at: string } | undefined;
      if (prior?.fingerprint === fingerprint) {
        if (prior.result_commit !== commit || prior.checked_at !== checkedAt || prior.outcome !== outcome)
          throw Error(JOINT_CHANGED);
      } else {
        db.prepare(`INSERT OR REPLACE INTO team_joint_reports
          (group_id,owner_id,fingerprint,result_commit,checked_at,shared_at,outcome) VALUES (?,?,?,?,?,?,?)`)
          .run(group.id, actor.id, fingerprint, commit, checkedAt, new Date(now).toISOString(), outcome);
        if (input.reproducible === true) db.prepare(`INSERT OR REPLACE INTO team_joint_branch_reports
          (group_id,result_commit,fingerprint) VALUES (?,?,?)`).run(group.id, commit, fingerprint);
      }
    }
    if (fingerprint) {
      const report = db.prepare(`SELECT r.result_commit AS 'commit', r.outcome, r.checked_at AS checkedAt, r.shared_at AS sharedAt
        FROM team_joint_reports r JOIN team_members m ON m.id = r.owner_id WHERE r.group_id = ? AND r.fingerprint = ?
        AND m.workspace_id = ? AND m.role = 'owner' AND m.revoked_at IS NULL`).get(group.id, fingerprint, scope.workspaceId) as
        JointReport | undefined;
      if (report) overview.report = report;
    }
    jointCheckStatus(db, overview, input, now);
    if (managerRead) return overview;
    if (overview.report && overview.report.outcome !== 'fields-failed' && fingerprint && db.prepare(
      'SELECT 1 FROM team_joint_branch_reports WHERE group_id = ? AND result_commit = ? AND fingerprint = ?')
      .get(group.id, overview.report.commit, fingerprint)) {
      for (const part of parts) {
        const consent = db.prepare(`SELECT revision, granted FROM team_joint_branch_consents
          WHERE run_id = ? AND fingerprint = ? AND result_commit = ?`)
          .get(part.runId, fingerprint, overview.report.commit) as { revision: number; granted: number } | undefined;
        part.branchConsent = { granted: !!consent?.granted, revision: consent?.revision ?? 0 };
      }
    }
    if (action === 'branch-consent') {
      const index = parts.findIndex(p => p.cardId === input.cardId && p.runId === input.runId);
      const part = parts[index];
      if (!part || part.actorId !== actor.id || input.confirmed !== true || typeof input.grant !== 'boolean'
        || (input.grant && runs[index]?.deviceId !== input.deviceId)) throw Error(JOINT_DENIED);
      if (!part.branchConsent || !overview.report || !fingerprint || fingerprint !== input.fingerprint
        || overview.report.commit !== input.commit || part.branchConsent.revision !== input.expectedRevision
        || input.grant === part.branchConsent.granted) throw Error(JOINT_CHANGED);
      if (input.grant) {
        assertProjectCanStart(store, projectId);
        requireTeamProjectCapability(db, credential, projectId, 'share_result');
      }
      const revision = part.branchConsent.revision + 1;
      db.prepare(`INSERT OR REPLACE INTO team_joint_branch_consents
        (run_id, fingerprint, result_commit, revision, granted) VALUES (?, ?, ?, ?, ?)`)
        .run(part.runId, fingerprint, overview.report.commit, revision, Number(input.grant));
      part.branchConsent = { revision, granted: input.grant };
    }
    if (note) {
      // The service only attests the selected inputs. Without a published report the
      // commit identifies the owner's local test, not an accepted team result.
      const { cardId, runId, mutationId, text, commit } = input;
      const language = answerLanguage(input.language);
      if (!validManagerId(mutationId) || !validManagerId(cardId) || !validManagerId(runId) ||
        typeof commit !== 'string' || !COMMIT.test(commit) || commit.length !== baseCommit.length ||
        commit === baseCommit || !safeJointNote(text) || language !== input.language ||
        mentionsJointFile(text, runs.flatMap(run => run.changedPaths))) throw Error(JOINT_INVALID);
      if (!fingerprint || fingerprint !== input.fingerprint || input.confirmed !== true ||
        (overview.report && overview.report.commit !== commit) ||
        !parts.some(part => part.cardId === cardId && part.runId === runId) ||
        !db.prepare('SELECT 1 FROM cards WHERE id = ? AND project_id = ? AND archived_at IS NULL')
          .get(cardId, projectId)) throw Error(JOINT_CHANGED);
      // The rights check and insert share the transaction with the live contribution checks.
      const { message } = postTeamProjectMessage(store, { credential, projectId, topicCardId: cardId, mutationId,
        protectedBody: jointNoteBody({ language, commit, text }) });
      return { cardId: message.topicCardId, mutationId: message.mutationId, authorId: message.authorId,
        projectId: message.projectId, fingerprint, commit, runId, protected: true };
    }
    if (!review && action !== 'collect') return overview;
    if (!fingerprint || fingerprint !== input.fingerprint || input.confirmed !== true) throw Error(JOINT_CHANGED);
    const contributions = () => parts.map((part, i) => {
      const row = db.prepare('SELECT files_json FROM team_joint_contributions WHERE run_id = ?')
        .get(part.runId) as { files_json: string };
      const files = jointFiles(JSON.parse(row.files_json));
      if (checkFiles(scope, baseCommit, part, runs[i]!.changedPaths, files, group.check,
        status.runs[i]?.digest) !== part.digest) throw Error(JOINT_CHANGED);
      return { runId: part.runId, files };
    });
    if (review) return reviewBaseRequest(store, credential, hosted, input, overview, base, runs, now, WINDOW_MS, contributions);
    return { overview, contributions: contributions() };
  }).immediate();
}
