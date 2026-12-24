import type { AnswerLanguage } from './answer-language';
import type { ReviewerChoice } from './design-check';
import type { DesignReview, DesignReviewer, ReviewKind, ReviewVerdict } from './design-review';
import type { SurfaceSize } from './design-surface';
import type { TeamCardReview } from './team-card-review';

export interface TeamCheckScope { projectId: string; team: { workspaceId: string; expectedMemberId: string }; cardId: string }
export type TeamCheckRequest = TeamCheckScope & (
  | { action: 'card' }
  /** `revision` is the one of the card that was shown. An agent named here also becomes the reviewer of this project on this device. */
  | { action: 'review'; kind: ReviewKind; revision: number; language: AnswerLanguage; agentId?: string }
  | { action: 'stop' });

/** Why this device cannot look at the last work on a card: no agent of a member has worked, one still does, the last start was called off,
 * the work was done on another device, or its folder is gone or cannot be read. */
export type MissingTeamWork = 'no-run' | 'running' | 'cancelled' | 'elsewhere' | 'gone' | 'unreadable';
export const MISSING_TEAM_WORK = {
  'no-run': 'Auf dieser Karte hat noch kein Agent gearbeitet.',
  running: 'Auf dieser Karte arbeitet gerade ein Agent.',
  cancelled: 'Der letzte Start auf dieser Karte wurde abgebrochen. Prüfen lässt sich erst der nächste fertige Lauf.',
  elsewhere: 'Prüfen kann nur das Gerät, dessen Agent zuletzt an dieser Karte gearbeitet hat.',
  gone: 'Der Arbeitsordner dieses Laufs ist nicht mehr auf diesem Gerät.',
  unreadable: 'Die Änderung dieser Karte lässt sich nicht aus Git lesen.',
} as const satisfies Record<MissingTeamWork, string>;

/** The last review of one kind, with what only the device knows that made it. */
export interface TeamShownReview extends DesignReview {
  /** Null when it was made on this device. */
  memberName: string | null;
  verdict: ReviewVerdict | null;
  points: number;
  /** How much the reviewer had in front of it. The names are only known on the device that made the review. */
  seen: { files: number; images: number };
  /** The team server does not know the end yet. */
  unsent: boolean;
}

/** A review from another device, as it is shown next to the own ones. */
export function shownReview({ runId, memberId, memberName, reviewer, files, images, cause, ...review }: TeamCardReview): TeamShownReview {
  return { ...review, memberName, rework: null, page: null, reviewer: { id: '', name: '', kind: reviewer.kind, model: reviewer.model, effort: null },
    test: cause && { cause, script: null, state: null, lines: null, output: null }, files: [], images: [], seen: { files, images }, unsent: false };
}

export interface TeamCardCheck {
  projectId: string; cardId: string;
  missing: MissingTeamWork | null;
  /** What the work of this device changed on the surface. Names at most eight files. */
  surface: SurfaceSize | null;
  /** Changed files with code, and how many new lines came without any test. That is null when they are few or when the project has no tests. */
  code: { files: number; untested: number | null } | null;
  mixed: boolean;
  reviews: TeamShownReview[];
  reviewer: DesignReviewer | null;
  testReviewer: DesignReviewer | null;
  reviewers: ReviewerChoice[];
}
