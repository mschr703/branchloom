import { spawnSync } from 'node:child_process';
import type { TeamFinishedCard } from '../shared/team-finished-card';
import type { PredecessorCode } from './predecessor-code';
import { includes } from './run-handoff';
import type { TeamRemoteClient } from './team-remote-client';
import type { TeamMemberRunSummary } from './team-workspace';

export type SeenCode = Pick<PredecessorCode, 'commit' | 'reason'>;

/** How far back a result is looked for. */
const COMMITS = 2_000;

/** Many agents stop with open files. Branchloom makes one commit of them before they go anywhere: under the title of the card,
 * on the state the run left and never before its end. Nobody has to say more to find it again, on every device. */
function savedCommit(folder: string, run: TeamMemberRunSummary, left: string | undefined, target: string): string | null {
  const { status, stdout } = spawnSync('git', ['log', `--max-count=${COMMITS}`, '--format=%H%x00%P%x00%ct%x00%s', `${run.baseCommit}..${target}`, '--'],
    { cwd: folder, encoding: 'utf8', timeout: 5_000, maxBuffer: 4 * 1024 * 1024, windowsHide: true, env: { ...process.env, GIT_TERMINAL_PROMPT: '0', GIT_OPTIONAL_LOCKS: '0' } });
  if (status !== 0) return null;
  const title = run.cardTitle.replace(/[\p{Cc}\s]+/gu, ' ').trim(), end = Math.floor(Date.parse(run.updatedAt) / 1000);
  for (const line of stdout.split('\n')) {
    const [commit, parent, at, subject] = line.split('\0');
    if (subject === title && (parent === run.baseCommit || parent === left) && Number(at) >= end) return commit!;
  }
  return null;
}

/**
 * What this device can see about finished cards whose code the team server does not find in the state the next run starts from.
 * A hosted team server has no Git, and it never hears what the owner made of an own run. `held`: the result is in the project folder
 * of this device, only not in that state yet. Whatever stays open is missing here, and the word of the team server counts.
 */
export async function seenPredecessorCode(remote: Partial<Pick<TeamRemoteClient, 'memberRunForCard'>>, { workspaceId, projectId }: { workspaceId: string; projectId: string },
  cards: readonly TeamFinishedCard[] | undefined, folder: { path: string; at?: string }): Promise<Map<string, SeenCode>> {
  const seen = new Map<string, SeenCode>(), { path, at = 'HEAD' } = folder;
  await Promise.all((cards ?? []).map(async ({ cardId, code, git }) => {
    if (!code?.reason) return;
    let run: TeamMemberRunSummary | null | undefined;
    try { run = await remote.memberRunForCard?.({ workspaceId, projectId, cardId }); } catch { /* Then only the commit of the agent itself can tell. */ }
    const into = (target: string) => git?.committed && !git.dirty && includes(path, git.head, target) === true ? git.head
      : run ? savedCommit(path, run, git?.head, target) : null;
    // A state that is not on this device yet may hold it just as well.
    const here = into(at), project = here || includes(path, at, at) !== true ? null : into('HEAD');
    if (here) seen.set(cardId, { commit: here, reason: null });
    else if (project) seen.set(cardId, { commit: project, reason: 'held' });
  }));
  return seen;
}
