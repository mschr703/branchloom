import { REPLAY_CHANGED, REPLAY_FOLDER, type MemberStartRequest, type MemberReplayPreview } from '../shared/start-package';
import type { TeamRemoteClient } from './team-remote-client';
import type { MemberResultTarget } from './team-member-result-sharing';
import { correctionObjectTarget, hasLocalReviewCommit } from './team-joint-checkout';
import { readTeamCheckoutHead, stillAtTeamCheckout } from './team-agent-checkout';
import { previewOwnTeamMemberResult } from './team-member-result-preview';
import { localMemberWorktreePath } from './team-member-device';
import { compareCorrectionReplay, type CorrectionReplay } from './team-correction-replay';
import { withFolderTree } from './folder-tree';
import { COMMIT, jointHash } from './team-joint-files';
import { gitIn } from './project-git';
import { memberGitEnvironment } from './team-member-content-scan';
import type { DiffGit } from './diff-review';

type Remote = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'teamAgentBase' | 'memberRunForCard' | 'memberResults' | 'memberResultReceipt'>;
export type CheckedReplay = Extract<CorrectionReplay, { status: 'ready' }> & {
  local?: { runId: string; revision: number }; check: () => Promise<void>;
};
export type ReadReplay = (folder: string, commit: string) => Promise<CheckedReplay | Exclude<CorrectionReplay, { status: 'ready' }>>;
export { REPLAY_CHANGED, REPLAY_FOLDER } from '../shared/start-package';

export function replayPreview(replay: Awaited<ReturnType<ReadReplay>>): MemberReplayPreview {
  if (replay.status !== 'ready') return replay;
  return { status: replay.status, files: replay.files.map(({ path, before, after, combined }) => ({ path, before, after, combined })) };
}

function reader(folder: string): DiffGit {
  const git = gitIn(folder, memberGitEnvironment());
  return (args, max) => git(args, { max }).output;
}

/** Nothing from the renderer is used as a path, base or set of proposed bytes. The old
 * result remains in its own folder, even when the member has switched to another clone. */
export function readOwnReplay(input: MemberStartRequest, remote: Remote, worktreeBase: string, deviceId: string,
  pending: (target: MemberResultTarget) => Promise<unknown>): ReadReplay | undefined {
  if (input.replayOnly !== undefined && (input.replayOnly !== true || !input.replayRunId)) throw Error(REPLAY_CHANGED);
  if (input.replayRunId === undefined) return;
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, replayRunId: runId } = input;
  if (!runId || input.workflowStep || input.readOnly || input.allowSupplements || input.expectedStudioKey) throw Error(REPLAY_CHANGED);
  const scope = { workspaceId, projectId }, target = { ...scope, cardId, runId };
  return async (folder, commit) => {
    if (!COMMIT.test(commit)) throw Error(REPLAY_CHANGED);
    const session = await remote.checkoutSession(workspaceId);
    if (session.memberId !== expectedMemberId) throw Error(REPLAY_CHANGED);
    // A transfer can add B to the private object store without checking it out.
    // Bind both the actual checkout and the confirmed object. Never switch HEAD.
    const head = await readTeamCheckoutHead(folder);
    const identity = await correctionObjectTarget(folder, head);
    const confirm = async () => {
      const current = await remote.workspace(workspaceId);
      const project = current.projects.find(item => item.id === projectId);
      if (current.member.id !== expectedMemberId || current.member.workspaceId !== workspaceId || current.member.revokedAt ||
          !project?.canStartAgent || !project.canReadCode || !project.canShareResult || project.archived || !current.resultPickup ||
          !(project.memberCorrections || current.memberCorrections) || current.noResultPickup || await pending(target)) throw Error(REPLAY_CHANGED);
      const state = await remote.teamAgentBase(scope, expectedMemberId);
      await remote.checkoutSession(workspaceId, session);
      if (state.repositoryRequired || state.commit !== commit || !state.corrected || !Number.isSafeInteger(state.revision) ||
          state.revision < 1 || !stillAtTeamCheckout(folder, head) || !await hasLocalReviewCommit(folder, commit) ||
          await correctionObjectTarget(folder, head) !== identity) throw Error(REPLAY_FOLDER);
      return state.revision;
    };
    const revision = await confirm();
    let sent: string | undefined, retry: string | undefined;
    const preview = await previewOwnTeamMemberResult({ ...target, deviceId, worktreeBase, memberId: expectedMemberId,
      readRun: async key => {
        const run = await remote.memberRunForCard(key, session);
        if (!run || run.codeHidden || run.baseBranch || run.readOnly ||
            run.actorId !== expectedMemberId || run.deviceId !== deviceId) throw Error(REPLAY_CHANGED);
        if (run.replaySource?.runId === runId && ['failed', 'cancelled', 'expired'].includes(run.state)) {
          // A failed attempt is not a successful delivery. Only use the distinct, server-confirmed
          // earlier source for this local comparison, never as the current result.
          const { baseCommit, changedPaths, state, exitCode } = run.replaySource;
          retry = run.id;
          return { ...key, id: runId, deviceId, actorId: expectedMemberId, baseCommit, changedPaths, state, exitCode };
        }
        if (run.id !== runId || run.stopRequestedAt != null) throw Error(REPLAY_CHANGED);
        // The server intentionally withholds the unsent marker once there is a visible delivery.
        // Confirm that exact displaced package with the sender's live source rights as well.
        if (!run.earlierCorrection && run.ownerCorrection !== 'stale') {
          const deliveries = (await remote.memberResults({ ...scope, expectedMemberId })).filter(row =>
            row.correction && row.outdated && row.decision === null && !row.removed && !row.missing &&
            row.manifest.runId === runId && row.manifest.memberId === expectedMemberId && row.manifest.deviceId === deviceId &&
            row.manifest.cardId === cardId && row.manifest.baseCommit === run.baseCommit);
          if (deliveries.length !== 1) throw Error(REPLAY_CHANGED);
          sent = deliveries[0]!.manifest.transferId;
          const receipt = await remote.memberResultReceipt({ ...scope, transferId: sent });
          if (receipt?.manifest.runId !== runId || receipt.manifest.headCommit !== deliveries[0]!.manifest.headCommit)
            throw Error(REPLAY_CHANGED);
        }
        return run;
      } });
    const earlierFolder = localMemberWorktreePath(worktreeBase, projectId, runId);
    if (!earlierFolder || !preview.eligibleForContentReview || preview.fileReview || preview.pathsTruncated) throw Error(REPLAY_CHANGED);
    const compare = (changedTree: string, earlier: DiffGit) => {
      if (preview.open && changedTree !== preview.open.seen) throw Error(REPLAY_CHANGED);
      return compareCorrectionReplay({ baseCommit: preview.baseCommit, currentCommit: commit, changedTree,
        changedPaths: preview.changedPaths, earlier, current: reader(folder) });
    };
    const compared = await (preview.open ? withFolderTree(earlierFolder, compare) :
      compare(preview.headCommit, reader(earlierFolder)));
    const check = async () => {
      if (await confirm() !== revision) throw Error(REPLAY_CHANGED);
    };
    await check();
    if (compared.status !== 'ready') return compared;
    const token = jointHash([target, expectedMemberId, session.fingerprint, deviceId, expectedRevision, revision,
      identity, head, sent, retry, preview.headCommit, input.replayOnly, compared.token]);
    return { ...compared, token, check, ...(input.replayOnly && { local: { runId, revision } }) };
  };
}
