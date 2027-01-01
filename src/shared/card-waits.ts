import type { RunDependency } from './parallel-runs';

/** `confirm`: a person finished the card and has not released the next one yet. */
export type CardWaitState = 'open' | 'confirm' | 'done';

/** One card another card waits for. */
export interface CardWait {
  cardId: string;
  title: string;
  /** Only `manual` can be changed on the card. The others belong to a split card, a whiteboard line or a workflow plan. */
  source: RunDependency['source'] | 'plan';
  state: CardWaitState;
  /** The run is proven. Its separate working copy is still on the current local workflow step. */
  reviewInWorkflow?: true;
  /** A hold on the original blocks this part without adding a prerequisite. */
  holdOnly?: true;
  /** The content the person sees and confirms. */
  revision: number;
  releasedAt?: string;
  /** Who released it for the team. */
  by?: string;
  /** The reason someone gave when approving a QA report instead of a run. */
  approval?: string;
  /** It was released before and changed since. */
  again?: true;
  /** What else holds it back, for example an open question of the team. */
  reason?: string;
}

export interface CardWaitChange { cardId: string; prerequisiteCardId: string; waits: boolean }
export interface CardWaitRelease { prerequisiteCardId: string; revision: number; cardIds: string[]; released: boolean }
/** `free` names the cards that wait for nothing any more. */
export interface CardWaitReleased { projectId: string; free: string[] }
