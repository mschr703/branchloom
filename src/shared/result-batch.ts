export interface ResultBatchSelection {
  projectId: string;
  cardIds: string[];
}

export interface ResultBatchCard {
  cardId: string;
  title: string;
  sourceHead: string;
  openToken?: string;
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
  script: { name: string; body: string; pre: string | null; post: string | null };
  /** There are open files in the project folder. They stay as they are, and the test does not see them. */
  openFiles?: true;
}

export interface ResultBatchApproval extends ResultBatchSelection {
  previewToken: string;
  confirm: boolean;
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

export interface TrialFeedbackInput extends ResultTrialPage {
  feedbackId: string; cardId: string; text: string; withPicture: boolean; confirm: true;
  language: import('./answer-language').AnswerLanguage;
}

/** A receipt remains readable on the revision after the next local trial replaces the preview. */
export interface TrialFeedbackReceipt extends ResultTrialPage {
  cardId: string; resultHead: string; sourceHead: string; testedAt: string; viewedAt: string;
  revision: number; withPicture: boolean;
}
