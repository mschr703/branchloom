import type { AnswerLanguage } from './answer-language';
import type { CardTest, TestApproval, TestCommand } from './card-test';
import type { DesignReview, DesignReviewer, DesignReviewMark, PageProblem, PreviewApproval, ReviewedImage, ReviewerLevel } from './design-review';
import type { DesignDecision, DesignMode, SurfaceLimits, SurfaceRules, SurfaceSize } from './design-surface';

export interface DesignCheckSettings {
  /** Null follows the reviewer: larger work once one is chosen on this device, before that only suggestions. */
  mode: DesignMode | null;
  rules: SurfaceRules;
  limits: SurfaceLimits;
  /** What follows by itself when a review that started by itself finds something. Never more than one round. */
  rework: 'once' | 'ask';
  /** So many cards a day get a review by itself. A click always works. */
  perDay: number;
  /** Fingerprint of the preview that may be started to call the page in three sizes. Null calls no page. */
  pages: string | null;
  /** Fingerprint of the test command that may run by itself after code changes. Null means that nobody decided, then the approval of the queue counts. */
  tests: string | null;
}
export const MAX_SURFACE_FILES = 100;
export const MAX_SURFACE_LINES = 100_000;
export const MAX_REVIEWS_PER_DAY = 50;
export const DEFAULT_REVIEW_RULES = { rework: 'once', perDay: 10, pages: null, tests: null } as const satisfies Partial<DesignCheckSettings>;

/** Profiles that can be limited to reading. */
export type ReviewerChoice = { id: string; name: string; kind: string; model: string | null };
export interface DesignCheckSettingsView {
  projectId: string;
  revision: number;
  settings: DesignCheckSettings;
  /** What applies right now. */
  mode: DesignMode;
  pages: PreviewApproval;
  tests: TestApproval;
  reviewer: DesignReviewer | null;
  reviewers: ReviewerChoice[];
}

export type MissingWork = 'no-run' | 'running' | 'unreadable';
/** What a finished card changed on the surface, and what follows from it. */
export interface CardDesignCheck {
  cardId: string;
  projectId: string;
  decision: DesignDecision;
  /** Names at most eight files. */
  surface: SurfaceSize | null;
  missing: MissingWork | null;
  /** Work of others is in the same folder and cannot be told apart. */
  mixed: boolean;
  /** Earlier runs of this card are not part of what was read. */
  earlier: boolean;
  declined: boolean;
  fingerprint: string | null;
  /** The latest review of this card. */
  review: DesignReview | null;
  /** The latest test of this card outside the queue. */
  test: CardTest | null;
  /** What a click would run. Null without finished work or a chosen script. */
  testable: TestCommand | null;
  /** A test, a review or its corrections follow by themselves. 'limit': a review would, but the number for today is used up. */
  next: 'test' | 'review' | 'rework' | 'limit' | null;
  /** The page is being called in three sizes right now, or why the last call without a review brought too few pictures. */
  pages: 'running' | PageProblem | null;
  /** How the page looks since the latest work. */
  images: ReviewedImage[];
  /** The points of the latest review can go to the agent that built the card. */
  canRework: boolean;
  reviewer: DesignReviewer | null;
  reviewers: ReviewerChoice[];
}

export type DesignCheckRequest = { projectId: string } & (
  { action: 'settings' }
  /** Without a reviewer the choice stays as it is. Null removes it. */
  | { action: 'save'; revision: number; settings: DesignCheckSettings; reviewer?: { agentId: string } & ReviewerLevel | null }
  | { action: 'reviews' }
  /** An agent named here also becomes the reviewer of the project. */
  | { action: 'review'; cardId: string; language: AnswerLanguage; agentId?: string }
  | { action: 'stop'; cardId: string }
  /** Runs the test once. The fingerprint is the one of the command that was shown. */
  | { action: 'test'; cardId: string; fingerprint: string }
  | { action: 'stop-test'; cardId: string }
  /** Hands the points of the latest review to the agent that built the card. */
  | { action: 'rework'; cardId: string }
  | { action: 'card'; cardId: string }
  | { action: 'decline'; cardId: string; declined: boolean }
);
export type DesignCheckAnswer<T extends DesignCheckRequest> = T extends { action: 'settings' | 'save' } ? DesignCheckSettingsView
  : T extends { action: 'reviews' } ? DesignReviewMark[] : CardDesignCheck;
