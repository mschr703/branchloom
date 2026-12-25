export interface ResultBatchSelection {
  projectId: string;
  cardIds: string[];
}

export interface ResultBatchCard {
  cardId: string;
  title: string;
  sourceHead: string;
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
