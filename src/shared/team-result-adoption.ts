import type { DiffPreview } from './diff-review';

/** The coordinator may already have saved the confirmation. Inspect the same transfer before retrying. */
export const CORRECTION_UNKNOWN = 'CORRECTION_UNKNOWN';

/** A result that a colleague handed over, or a finished run on this device. */
export type TeamResultSource = { transferId: string; runId?: undefined } | { runId: string; transferId?: undefined };
export type TeamResultTarget = { workspaceId: string; projectId: string; cardId: string; expectedMemberId?: string } & TeamResultSource;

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
export interface CorrectionImpact { token: string; count: number; titles: string[]; running?: number }
export interface CorrectionAmendment { token: string; added: number; removed: number }
/** Only previously approved contributions touching a file in this exact package. */
export interface CorrectionContinuation extends CorrectionImpact { paths: string[] }

export interface TeamCorrection {
  baseCommit: string; headCommit: string; expectedRevision: number;
  impact?: CorrectionImpact; amendment?: CorrectionAmendment; continuation?: CorrectionContinuation;
}

export function validCorrectionAmendment(value: unknown): value is CorrectionAmendment {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const { token, added, removed } = value as Partial<CorrectionAmendment>;
  return typeof token === 'string' && /^[a-f0-9]{64}$/.test(token) &&
    typeof added === 'number' && Number.isSafeInteger(added) && added >= 0 && added <= 100 &&
    typeof removed === 'number' && Number.isSafeInteger(removed) && removed >= 0 && removed <= 100 &&
    added + removed > 0;
}

export interface TeamResultLook extends DiffPreview {
  /** A shared correction leaves the current checkout intact. Publishing and switching are separate decisions. */
  correction?: TeamCorrection;
  /** Derived locally from both Git trees. Names from the transfer alone do not prove an edit. */
  canContinue?: boolean;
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
  /** The project has no test, but other scripts, and one of them could be it. */
  others?: true;
  /** There are open files in the project folder. They stay as they are, and the test does not see them. */
  openFiles?: true;
}

export interface AdoptTeamResult {
  correction?: TeamCorrection;
  continuationDecision?: 'continue' | 'replace';
  prepareOnly?: true;
  token: string;
  confirm: true;
  /** Somebody read that no test looked at it. */
  untested?: boolean;
}
export interface AdoptedTeamResult { revision?: number; branch: string; commit: string; /** Whether the colleague hears about it already. The next look says it again. */ told: boolean;
  /** Where the card stands now. Absent when it stayed where it was and is not finished there. */
  column?: string }
