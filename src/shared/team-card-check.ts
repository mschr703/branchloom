import type { AnswerLanguage } from './answer-language';
import type { ReviewerChoice } from './design-check';
import type { DesignReview, DesignReviewer, ReviewKind, ReviewVerdict } from './design-review';
import type { DesignMode, SurfaceSize } from './design-surface';
import type { TeamCardReview } from './team-card-review';

export interface TeamCheckScope { projectId: string; team: { workspaceId: string; expectedMemberId: string }; cardId: string }
export type TeamCheckRequest = TeamCheckScope & (
  | { action: 'card' }
  /** `revision` is the one of the card that was shown. An agent named here also becomes the reviewer of this project on this device. */
  | { action: 'review'; kind: ReviewKind; revision: number; language: AnswerLanguage; agentId?: string }
  | { action: 'stop' }
  /** Hands the open points of the latest reviews to the agent that did the work. */
  | { action: 'rework' });

/** What follows finished work without a click. Every member decides that for the own agents, on each device and for each team project. */
export interface TeamReviewSettings {
  /** Null follows the reviewer: larger work once one is chosen on this device, before that nothing. */
  mode: DesignMode | null;
  /** Whether somebody also looks when much new code came without any test. */
  testReview: 'any' | 'off';
  /** What follows by itself when such a review finds something. Never more than one round. */
  rework: 'once' | 'ask';
  /** So many reviews a day start by themselves. A click always works. */
  perDay: number;
}
export type TeamSettingsRequest = Omit<TeamCheckScope, 'cardId'> & ({ action: 'settings' } | { action: 'save'; settings: Partial<TeamReviewSettings> });
export interface TeamReviewSettingsView {
  /** Device-only choices. Never included in a team report. */
  reviewers?: ReviewerChoice[];
  ownTestReviewer?: boolean;
  settings: TeamReviewSettings;
  /** What applies right now. */
  mode: DesignMode;
  reviewer: DesignReviewer | null;
  testReviewer: DesignReviewer | null;
}
export type TeamCheckAnswer<T extends TeamCheckRequest | TeamSettingsRequest> = T extends { action: 'settings' | 'save' } ? TeamReviewSettingsView : TeamCardCheck;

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

/** Why corrections cannot go on with the earlier work. The points stay on the card. */
export const TEAM_REWORK_MESSAGES = {
  moved: 'Das Projekt ist seit diesem Lauf weiter, oder seine Arbeit ist nicht mehr da. Starte den Agenten direkt auf der Karte.',
  elsewhere: 'Die Karte ist abgeschlossen, jemand anderem zugeteilt oder Teil einer Absprache oder eines Ablaufs. Starte den Agenten direkt auf der Karte.',
  gone: 'Die Karte ist nicht mehr auf dem Board.',
} as const;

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
  /** A review or its corrections follow by themselves. 'limit': a review would, but the number for today is used up. */
  next: 'test-review' | 'review' | 'rework' | 'limit' | null;
  /** The latest reviews of this device whose points can go to the agent that did the work. */
  correctable: ReviewKind[];
  reviewer: DesignReviewer | null;
  testReviewer: DesignReviewer | null;
  ownTestReviewer?: boolean;
  reviewers: ReviewerChoice[];
}
