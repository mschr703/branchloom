import type { DiffPreview } from './diff-review';

/** A result that a colleague handed over, or a finished run on this device. */
export type TeamResultSource = { transferId: string; runId?: undefined } | { runId: string; transferId?: undefined };
export type TeamResultTarget = { workspaceId: string; projectId: string; cardId: string; expectedMemberId?: string } & TeamResultSource;

/** The blocker in a project without a test, as long as its owner did not allow the work of colleagues without one. */
export const RESULT_NEEDS_TEST = 'Results of colleagues need a test in this project.';

export interface TeamResultTest {
  script: string;
  /** What the script runs when the result itself changed that. Nobody has seen it yet. */
  changed: string | null;
  state: 'open' | 'running' | 'passed' | 'failed';
  output: string;
}

/**
 * The way of a result into the folder of the owner. The comparison shows what changes in the project: its present state on the
 * left and the state after the adoption on the right. With conflicts, or once it is adopted, it shows the result alone.
 */
export interface TeamResultLook extends DiffPreview {
  /** Names exactly this result on exactly this state of the project. Only that is tested and adopted. */
  token: string;
  adopted: boolean;
  branch: string | null;
  /** The project went on since the run began, so both states are joined. */
  joined: boolean;
  /** Both changed the same places in these files. */
  conflicts: string[];
  /** What has to be solved in the project folder first. */
  blocker: { reason: string; files: string[] } | null;
  /** Without one nothing says whether the project still works afterwards. */
  test: TeamResultTest | null;
}

export interface AdoptTeamResult { token: string; confirm: true; /** Somebody read that no test looked at it. */ untested?: boolean }
export interface AdoptedTeamResult { branch: string; commit: string; /** Whether the colleague hears about it already. The next look says it again. */ told: boolean;
  /** Where the card stands now. Absent when it stayed where it was and is not finished there. */
  column?: string }
