import type { DiffPreview, ExpandCardDiff } from './diff-review';
import type { HandoffNotes } from './run-handoff';
import type { UsageSession } from './usage';

/** One request covers what the result page shows at once. */
export const RUN_RESULTS_LIMIT = 200;
export const RUN_COMMITS_LIMIT = 12;

export interface RunCommit { commit: string; subject: string; at: string }

/** What this device recorded about one run, and what Git says today about the revision at its end. */
export interface RunResult {
  run: UsageSession;
  /** Commits between the start and the end of the run without merges, newest first. Null when Git no longer finds them.
   * It does not say who made them. */
  commits: RunCommit[] | null;
  /** All of them, also those beyond the limit. */
  commitCount: number;
  /** The end of the run is part of the project's current revision. Null when the run made no commit or nobody can tell. */
  inProject: boolean | null;
  /** The report the agent left at the end. `bare` is its whole last message, which it did not write for others. */
  handoff?: { notes: HandoffNotes; bare?: true };
  /** A test of the project was started after this run. Whether it still belongs to the same work, only Git can say. */
  tested?: true;
  /** It changed no file, but the game that is open in Roblox Studio. */
  inGame?: true;
  /** It changed nothing and left the work of this earlier run of its card as it was, for example to answer a review.
   * The changes and the commits are then the ones of that work, as long as the project does not have it. */
  earlier?: string;
}

export interface RunDiffRequest { projectId: string; sessionId: string; ignoreWhitespace: boolean }

/** Only committed work, from the revision at the start to the one at the end of a run. */
export interface RunDiffPreview extends DiffPreview {
  sessionId: string;
  /** The recorded end also had changes without a commit. They are not part of this comparison. */
  open: boolean;
  /** Earlier open changes, a merge or another run in the same folder are part of the comparison. */
  mixed: boolean;
}

export type ExpandRunDiff = RunDiffRequest & Pick<ExpandCardDiff, 'fingerprint' | 'paths'>;
