export interface ResultBatchSelection {
  projectId: string;
  cardIds: string[];
}

/** Older workers report this condition without identifying a card. */
export const BATCH_QUEUE_WAIT = 'Prüfe zuerst den wartenden Eintrag der Integrationswarteschlange für diesen Zielbranch.';

export interface ResultBatchCard {
  cardId: string;
  title: string;
  sourceHead: string;
  openToken?: string;
  /** A local single-card review is already in progress. Only supplied by the chooser. */
  individualPending?: true;
  /** What is different since the run of this card. Supplied by the chooser and the preview, never stored. A changed one keeps it out. */
  requirements?: import('./integration-evidence').RequirementChanges;
}

export interface ResultBatchComparison extends ResultBatchSelection {
  /** One token per selected unsaved result, in card order. Not personal approval of the patch. */
  saveOpenCards?: string[];
}

export interface ResultBatchPreview extends ResultBatchSelection {
  previewToken: string;
  targetBranch: string;
  targetHead: string;
  resultHead: string;
  cards: ResultBatchCard[];
  diff: string;
  /** Null where the project has no test. Its cards then go in one after another, see `ResultTurn`. */
  script: { name: string; body: string; pre: string | null; post: string | null } | null;
  /** There are open files in the project folder. They stay as they are, and the test does not see them. */
  openFiles?: true;
}

export interface ResultBatchApproval extends ResultBatchSelection {
  previewToken: string;
  confirm: boolean;
}

/** The next card of a confirmed selection, for a project without a test. Both commits are the ones the person saw. */
export interface ResultTurn {
  projectId: string;
  cardId: string;
  sourceHead: string;
  targetHead: string;
  confirm: true;
  withoutTest: true;
}

export interface ResultTurnReceipt {
  projectId: string;
  cardId: string;
  integratedHead: string;
}

export interface ResultBatchReceipt extends ResultBatchSelection {
  targetBranch: string;
  targetHead: string;
  integratedHead: string;
  scriptName: string;
  testedAt: string;
  integratedAt: string;
}

export interface ResultTrialApproval extends ResultBatchSelection {
  previewToken: string;
  testOnly: true;
}

/** Successful local test. Never a review, reservation or approval for integration. */
export interface ResultTrial extends Pick<ResultBatchPreview, 'projectId' | 'targetBranch' | 'targetHead' | 'resultHead' | 'cards' | 'openFiles'> {
  id: string;
  testedAt: string;
  scriptName: string;
  changes: { path: string; kind: 'added' | 'modified' | 'deleted' }[];
  pages: string[];
  /** Binds each tested contribution to its session and card contents. Missing on older reports. */
  feedbackSources?: Record<string, string>;
  /** Issued in the main process for this report only. Never part of the stored trial. */
  reportFeedbackId?: string;
}

export interface ResultTrialPage {
  projectId: string;
  id: string;
  page: string;
  viewport: 'desktop' | 'mobile';
}

export interface ResultTrialView extends ResultTrialPage {
  frame: import('./team-joint-project').JointProjectFrame;
  feedbackId?: string;
}

/** Provenance of an optional round comment. The normal receipt still identifies
 * the current target. Its id is independent of the round's saved copy. */
export interface TrialFeedbackRound {
  runId: string; activationId: string; id: string; resultHead: string; testedAt: string;
  kind: 'current' | 'historical';
}

export type RoundFeedbackTarget = Pick<ResultTrial, 'projectId' | 'id' | 'resultHead' | 'testedAt'> & {
  round: TrialFeedbackRound;
  cards: (ResultBatchCard & { roundHead: string })[];
};

type ViewedTrial = ResultTrialPage & { source?: never; withPicture: boolean };
type ReportTrial = {
  source: 'report'; projectId: string; id: string; withPicture: false; page?: never; viewport?: never;
};

export type TrialFeedbackInput = (ViewedTrial | (ReportTrial & { round?: TrialFeedbackRound })) & {
  feedbackId: string; cardId: string; text: string; confirm: true;
  language: import('./answer-language').AnswerLanguage;
};

/** Older receipts describe a viewed page even when no picture was saved. */
export type TrialFeedbackReceipt = ((ViewedTrial & { viewedAt: string })
  | (ReportTrial & { recordedAt: string; viewedAt?: never; round?: TrialFeedbackRound & { sourceHead: string } })) & {
  cardId: string; resultHead: string; sourceHead: string; testedAt: string; revision: number;
};
