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

/** Something that holds for a card and is different from what its last run started with. Only what a person saved or approved. */
export interface ChangedRequirement {
  /** `unknown` when nothing says any more what it was. */
  kind: 'decision' | 'rule' | 'design' | 'style' | 'source' | 'project' | 'unknown';
  /** `moved`: it reads as before and concerns this card in another way or no longer. `again`: it did not hold when the agent last looked. */
  change: 'new' | 'gone' | 'changed' | 'moved' | 'again';
  /** The words of the decision or rule. Missing when they are no longer saved. */
  text?: string;
  /** How a decision came to this card. */
  via?: 'direct' | 'prerequisite' | 'possible';
  /** The other cards a decision names. */
  cards?: string[];
  /** What a decision and the card both name when nobody connected them. */
  words?: string[];
  /** A rule that is only about how the agent writes to the person. */
  talkOnly?: true;
}

export interface RequirementChanges {
  /** Holds the result back until a new run. */
  changed: ChangedRequirement[];
  /** Shares only a single word with the card, or is a rule only about the talk. A person sees it before the result goes into the project. */
  nearby: ChangedRequirement[];
}

/** What an independent review said about exactly the commit of the card that goes in. `joined`: the project moved on, and nobody reviewed both together. */
export interface AgentReviewAnswer { by: string; verdict: 'released' | 'refused'; joined?: true }

export interface IntegrationEvidence {
  configuredScript: string | null;
  test: IntegrationTestEvidence | null;
  review: IntegrationReviewEvidence | null;
  untested?: UntestedResult;
  lastRun?: LastRunDoubt;
  /** There are open files in the project folder. They stay as they are, and the test does not see them. */
  openFiles?: true;
  /** Missing when everything is as it was at the start of the last run. */
  requirements?: RequirementChanges;
  agentReview?: AgentReviewAnswer;
}
