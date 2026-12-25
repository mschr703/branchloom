import { createHash } from 'node:crypto';
import { FULL_CARD_DIFF, type CardDiffView, type DiffPreview, type ExpandCardDiff, type ExpandedCardDiff } from '../shared/diff-review';
import { checkedDiffPaths, checkedDiffView, expandChanges, readCommit, readFittingChanges, withSizes, type DiffGit } from './diff-review';
import { withFolderTree } from './folder-tree';
import { localMemberWorktreePath } from './team-member-device';
import { previewConnectedTeamResult } from './team-member-result-preview';
import type { TeamRemoteClient } from './team-remote-client';

/** Everything the folder of an own run holds, compared with the state it started from. */
export interface OwnResultDiff extends DiffPreview {
  runId: string;
  cardId: string;
  baseCommit: string;
  headCommit: string;
  /** The tree of the folder while it holds work that no commit has yet. */
  open: string | null;
}

export interface OwnResultTarget { workspaceId: string; projectId: string; cardId: string; runId: string; expectedMemberId?: string }
type Remote = Pick<TeamRemoteClient, 'checkoutSession' | 'memberRunForCard'>;

async function read<T>(remote: Remote, deviceId: string, worktreeBase: string, input: OwnResultTarget, view: CardDiffView,
  work: (diff: OwnResultDiff, git: DiffGit, range: string[]) => T): Promise<T> {
  const { runId, cardId, baseCommit, headCommit, blockers } = await previewConnectedTeamResult(remote, deviceId, worktreeBase, input);
  const noBase = blockers.find(blocker => blocker === 'The reserved Git base is unavailable.');
  if (noBase) throw new Error(noBase);
  const path = localMemberWorktreePath(worktreeBase, input.projectId, runId);
  if (!path) throw new Error('The member run worktree is unavailable on this device.');
  return withFolderTree(path, (tree, git) => {
    const range = [baseCommit, tree], { raw, files } = readFittingChanges(git, range, view.ignoreWhitespace);
    const open = git(['rev-parse', '--verify', `${headCommit}^{tree}`], 1_000).trim() === tree ? null : tree;
    const fingerprint = createHash('sha256').update(JSON.stringify([runId, baseCommit, headCommit, tree, raw])).digest('hex');
    return work({ ...view, runId, cardId, baseCommit, headCommit, open, from: baseCommit, head: readCommit(git, headCommit).head, fingerprint, files: withSizes(git, range, files) }, git, range);
  });
}

/** Only the member of the run reads it, and only on the device where the folder is. */
export function previewOwnResultDiff(remote: Remote, deviceId: string, worktreeBase: string, input: OwnResultTarget & { view?: CardDiffView }): Promise<OwnResultDiff> {
  return read(remote, deviceId, worktreeBase, input, checkedDiffView(input?.view ?? FULL_CARD_DIFF, ['base']), diff => diff);
}

export function expandOwnResultDiff(remote: Remote, deviceId: string, worktreeBase: string, input: OwnResultTarget & Omit<ExpandCardDiff, 'cardId'>): Promise<ExpandedCardDiff> {
  checkedDiffPaths(input?.paths);
  return read(remote, deviceId, worktreeBase, input, checkedDiffView(input, ['base']), (diff, git, range) => expandChanges(git, range, diff, input));
}
