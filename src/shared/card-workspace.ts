import type { GitBranch } from './git-defaults';
import type { Workflow, WorkflowStep } from './types';

/** Where runs of one card work, on this device. Null follows the Git defaults of the repository. */
export interface CardWorkspaceChoice {
  folder: 'own' | 'project' | null;
  /** Full branch name such as refs/heads/main. */
  baseRef: string | null;
}

/** What the next run of a card would do. Reading it creates nothing. */
export interface CardWorkspaceView {
  cardId: string;
  /** False when the project folder is not part of a Git repository. */
  repository: boolean;
  choice: CardWorkspaceChoice;
  own: boolean;
  /** What applies without a choice of the card. */
  standardOwn: boolean;
  /** The card already ran, so without a choice it keeps the kind of folder it used last. */
  ranBefore: boolean;
  standardBase: string | null;
  /** Start of a new own folder, or what an existing one is compared with. */
  base: { name: string; commit: string } | null;
  baseMissing: string | null;
  checkedOut: string | null;
  /** The card has an own folder. Its base stays. */
  existing: boolean;
  branches: GitBranch[];
}

/** A step that asks for an own folder gets one. Otherwise the card decides, but never inside a confirmed plan. */
export function stepUsesOwnFolder(step: WorkflowStep, plan: Workflow['plan'] | boolean | null | undefined, folder: CardWorkspaceChoice['folder'] | undefined): boolean {
  return step.useWorktree === true || Boolean(step.agentId && !plan && folder === 'own');
}
