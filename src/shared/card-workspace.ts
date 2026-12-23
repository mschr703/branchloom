import type { GitBranch } from './git-defaults';
import type { TeamCardBase } from './team-card-base';
import type { Workflow, WorkflowStep } from './types';

/** Where runs of one card work, on this device. Null follows the Git defaults of the repository. */
export interface CardWorkspaceChoice {
  folder: 'own' | 'project' | null;
  /** Full branch name such as refs/heads/main. */
  baseRef: string | null;
  /** The base that the team fixed for this card. It replaces a branch chosen here and needs an own folder. */
  team?: TeamCardBase & { byName: string | null };
}

/** A new base of a team card, chosen on the owner's device. `seenAt` names the shared choice that was on the screen. */
export interface SharedBaseChoice { ref: string | null; seenAt: string | null }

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
  /** A base then belongs to the card for everybody. The folder stays a choice of this device. */
  inTeam: boolean;
  /** Connected repositories decide where team runs start. A card can only give up an own base there. */
  repositoryBases: boolean;
  /** A branch chosen here before the project was shared. The team has not seen it. */
  earlierBase: string | null;
  /** The branch of the fixed base now stands on another commit. */
  moved: GitBranch | null;
}

/** A step that asks for an own folder gets one. Otherwise the card decides, but never inside a confirmed plan. */
export function stepUsesOwnFolder(step: WorkflowStep, plan: Workflow['plan'] | boolean | null | undefined, folder: CardWorkspaceChoice['folder'] | undefined): boolean {
  return step.useWorktree === true || Boolean(step.agentId && !plan && folder === 'own');
}
