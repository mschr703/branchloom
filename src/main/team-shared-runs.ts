import type { RunHandoff } from '../shared/run-handoff';
import type { TeamEarlierRun } from '../shared/team-earlier-run';
import { everyRun } from './predecessor-results';
import { previousRun } from './run-handoff';
import type { StudioStore } from './store';
import { sensitivePath } from './team-member-content-scan';
import { safeNotes } from './team-run-notes';

/** What a run may tell the members who start agents: the report its agent wrote for others, and facts from Git.
 * Files that had changed before the run may have nothing to do with it. */
function shared(run: RunHandoff): RunHandoff {
  const files = !run.git || run.git.preexisting ? [] : run.git.files.filter((file) => file.length <= 300 && !sensitivePath(file));
  return { ...run, notes: run.bare ? null : safeNotes(run.notes), git: !run.git || run.git.preexisting && !run.git.committed ? null
    : { ...run.git, files, fileCount: run.git.preexisting ? 0 : Math.min(100, run.git.fileCount - run.git.files.length + files.length) } };
}

export const sharedRuns = (store: StudioStore, cardId: string, limit: number, also?: string | null): RunHandoff[] => everyRun(store, cardId, limit, also).map(shared);

export const sharedGit = (git: RunHandoff['git']): TeamEarlierRun['git'] =>
  git && { head: git.head, committed: git.committed, dirty: git.dirty, files: git.files, fileCount: git.fileCount };

/** For the next run of the card, wherever it starts. */
export function earlierTeamRun(store: StudioStore, cardId: string): TeamEarlierRun | null {
  const last = previousRun(store, cardId);
  if (!last) return null;
  const { sessionId, startedAt, endedAt, finished, notes, editedAt, git } = shared(last);
  return { runId: sessionId, ...(last.moved ? { moved: true as const } : !last.elsewhere && { onHost: true as const }), startedAt, endedAt: endedAt ?? startedAt, finished, notes, edited: Boolean(editedAt), git: sharedGit(git) };
}
