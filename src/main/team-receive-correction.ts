import type { TeamAgentBase, TeamAgentScope, TeamAgentSetup } from '../shared/team-agent-setup';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { reviewBaseMessages } from '../shared/team-review-base';
import { fetchCheckout } from './git-fetch';
import { sameInspection } from './team-correction-local';
import { correctionObjectTarget, hasLocalReviewCommit, receiveCorrectionObjects } from './team-joint-checkout';
import { jointHash } from './team-joint-files';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamResults } from './team-results';

const { changed, denied, missing } = reviewBaseMessages;
type Remote = Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'teamAgentBase'>
  & Partial<Pick<TeamRemoteClient, 'currentOwnerCopy'>>;

export interface AutomaticPacket {
  packetTarget: string;
  grantId: string;
  git: boolean;
  current(): boolean;
}

/** Never put a local path in an IPC preference or reuse a choice for a new repository at the same path. */
function boundDirectory({ workspaceId, projectId }: TeamAgentScope, actor: string, deviceId: string, folder: string) {
  return jointHash([workspaceId, projectId, actor, deviceId, folder]);
}

export async function packetDirectory(scope: TeamAgentScope, actor: string, deviceId: string, path: string, head: string) {
  return boundDirectory(scope, actor, deviceId, await correctionObjectTarget(path, head));
}

/** Only an individually released, already accepted correction may supply new objects.
 * No merge, branch change, update to the index or replacement of the user's working files. */
export async function receivePersonalCorrection({
  remote, actor, scope, checkout, base, deviceId, guard, current, grantId, target, git, importApproved, status,
}: {
  remote: Remote; actor: Awaited<ReturnType<Remote['checkoutSession']>>;
  scope: Required<TeamAgentScope>; deviceId: string; checkout: string; base: TeamAgentBase;
  guard(): void; current?: () => boolean; grantId?: string; target?: string; git?: boolean;
  importApproved: TeamResults['importApproved']; status(base: TeamAgentBase): Promise<TeamAgentSetup>;
}): Promise<TeamAgentSetup> {
  const { workspaceId, projectId, expectedMemberId } = scope;
  if (!uuid(grantId) || !uuid(expectedMemberId) || !remote.currentOwnerCopy || expectedMemberId !== actor.memberId ||
    typeof target !== 'string' || !/^[a-f0-9]{64}$/.test(target) ||
    base.kind !== 'commit' || !base.corrected || !base.commit || base.canManage || base.repositoryRequired)
    throw Error(denied);
  const active = () => {
    guard();
    if (current?.() === false) throw Error(changed);
    return true;
  };
  active();
  const before = await status(base);
  if (!before.localCommit || before.checkoutPath !== checkout || before.packetTarget !== target ||
      (!before.ready && before.incomingCorrection?.grantId !== grantId)) throw Error(changed);
  const head = before.localCommit;
  const inspect = async () => {
    active();
    const workspace = await remote.workspace(workspaceId, actor);
    const project = workspace.projects.find(item => item.id === projectId);
    if (!workspace.ownerCorrectionPickup || !(workspace.memberCorrections || project?.memberCorrections) ||
        workspace.member.id !== expectedMemberId || workspace.member.role === 'owner' || workspace.member.revokedAt ||
        !project?.canReadCode || !project.canStartAgent || project.archived) throw Error(denied);
    const copy = await remote.currentOwnerCopy!(scope);
    if (!copy || copy.grantId !== grantId || copy.correction.headCommit !== base.commit ||
        copy.correction.expectedRevision + 1 !== base.revision) throw Error(denied);
    await remote.checkoutSession(workspaceId, actor);
    active();
    return copy;
  };
  const accepted = await inspect();
  const { baseCommit, cardId, transferId } = accepted.receipt.manifest;
  const revalidate = async () => {
    if (!sameInspection(accepted, await inspect())) throw Error(changed);
  };
  if (!before.ready) {
    // A Git fetch is a separate choice. Never request a missing base from a
    // remote on the strength of the user's consent to personal packets alone.
    if (!await hasLocalReviewCommit(checkout, baseCommit)) {
      if (!git || !current || !before.canFetch) throw Error(missing);
      active();
      if (await fetchCheckout(checkout, true) || !await hasLocalReviewCommit(checkout, baseCommit)) throw Error(missing);
      await revalidate();
    }
    active();
    const review = await importApproved({ ...scope, transferId, cardId }, accepted, checkout, { head, current: active });
    await receiveCorrectionObjects({ checkout, selectedHead: head, review, base: baseCommit, commit: base.commit,
      revalidate, current: active, accepts: folder => boundDirectory(scope, actor.memberId, deviceId, folder) === target });
  }
  const fresh = await status(await remote.teamAgentBase(scope, expectedMemberId));
  if (!fresh.corrected || fresh.revision !== base.revision || fresh.commit !== base.commit || !fresh.ready ||
    fresh.packetTarget !== target || fresh.checkoutPath !== checkout || fresh.localCommit !== head) throw Error(changed);
  await revalidate();
  return fresh;
}
