export type IntegrationTestState = 'running' | 'passed' | 'failed' | 'interrupted' | 'stale';

export interface IntegrationTestEvidence {
  id: number;
  cardId: string;
  sourceHead: string;
  targetHead: string;
  cardFingerprint: string;
  scriptName: string;
  scriptHash: string;
  state: IntegrationTestState;
  exitCode: number | null;
  outputTail: string;
  startedAt: string;
  endedAt: string | null;
  current: boolean;
  /** After adoption only. The project still contains this exact checkout, including the tested files. */
  adoptedCurrent?: boolean | null;
  queueActivationId: string | null;
}

export interface IntegrationReviewEvidence {
  cardId: string;
  sourceHead: string;
  targetHead: string;
  cardFingerprint: string;
  reviewedAt: string;
  current: boolean;
  /** A review of the adopted version. Null when the current project could not be verified. */
  adoptedCurrent?: boolean | null;
}

/** A result out of two joined states in a project without a chosen test. */
export interface UntestedResult {
  /** The test that is there all the same. It has to pass first. */
  script: string | null;
  /** There are other npm scripts, so one of them may be a test. */
  others: boolean;
}

/** Why the last run of a card does not say that the work in its folder is finished: it was stopped there, or it worked in the project folder instead. */
export type LastRunDoubt = 'stopped' | 'elsewhere';

export interface IntegrationEvidence {
  configuredScript: string | null;
  test: IntegrationTestEvidence | null;
  review: IntegrationReviewEvidence | null;
  untested?: UntestedResult;
  lastRun?: LastRunDoubt;
  /** There are open files in the project folder. They stay as they are, and the test does not see them. */
  openFiles?: true;
}
