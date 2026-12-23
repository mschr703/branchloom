import type { DeviceManagerEffort } from './device-manager';

export type ReviewVerdict = 'fits' | 'improve' | 'unclear';
export const MAX_REVIEW_POINTS = 5;
/** `place` is a file or picture the reviewer really got. */
export interface ReviewPoint { place: string | null; text: string }
export interface ReviewAnswer { verdict: ReviewVerdict; reason: string; points: ReviewPoint[] }

/** How much of a changed design file went to the reviewer. A withheld file looks like it holds a key or a private path. */
export interface ReviewedFile { path: string; seen: 'whole' | 'part' | 'name' | 'withheld' }
export interface ReviewedImage { name: string; from: 'page' | 'agent'; width: number; height: number; takenAt: string }

/** Why a review has no answer. `lingering` means that the reviewer or its files could not be cleaned up for sure. */
export type ReviewProblem = 'failed' | 'timeout' | 'stopped' | 'answer' | 'lingering' | 'interrupted' | 'changed';

/** Model and level null follow the profile. */
export interface ReviewerLevel { model: string | null; effort: DeviceManagerEffort | null }
export interface DesignReviewer extends ReviewerLevel { id: string; name: string; kind: string }

export interface DesignReview {
  id: string;
  /** 'auto' followed finished work without a click. */
  origin: 'person' | 'auto';
  /** Only looked whether the points of an earlier review are settled. */
  follows: boolean;
  /** The run that got the points of this review. */
  rework: 'running' | 'done' | 'failed' | null;
  state: 'running' | 'done' | 'failed';
  startedAt: string;
  finishedAt: string | null;
  reviewer: DesignReviewer;
  files: ReviewedFile[];
  images: ReviewedImage[];
  answer: ReviewAnswer | null;
  problem: ReviewProblem | null;
  /** False once a reviewed design file looks different. Null when that cannot be read. */
  current: boolean | null;
}
/** Enough for a mark on the board. Reviews of work that has gone on since are left out. */
export interface DesignReviewMark { cardId: string; state: DesignReview['state']; verdict: ReviewVerdict | null; points: number }
