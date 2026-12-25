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
  queueActivationId: string | null;
}

export interface IntegrationReviewEvidence {
  cardId: string;
  sourceHead: string;
  targetHead: string;
  cardFingerprint: string;
  reviewedAt: string;
  current: boolean;
}

/** A result out of two joined states in a project without a chosen test. */
export interface UntestedResult {
  /** The test that is there all the same. It has to pass first. */
  script: string | null;
  /** There are other npm scripts, so one of them may be a test. */
  others: boolean;
}

export interface IntegrationEvidence {
  configuredScript: string | null;
  test: IntegrationTestEvidence | null;
  review: IntegrationReviewEvidence | null;
  untested?: UntestedResult;
}
