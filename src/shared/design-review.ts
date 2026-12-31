import type { DeviceManagerEffort } from './device-manager';

export type ReviewVerdict = 'fits' | 'improve' | 'unclear';
export const MAX_REVIEW_POINTS = 5;
/** `place` is a file or picture the reviewer really got. */
export interface ReviewPoint { place: string | null; text: string }
export interface ReviewAnswer { verdict: ReviewVerdict; reason: string; points: ReviewPoint[] }

/** 'design' looks at the surface. 'test' looks at the test of the project and at what it covers. */
export type ReviewKind = 'design' | 'test';
/** Why somebody looks at the tests: one failed, much new code came without any, or a person asked. */
export type TestCause = 'failed' | 'missing' | 'asked';
/** What the agent that built a card gets to correct. `command` runs the test. */
export interface ReworkPoints extends Pick<ReviewAnswer, 'reason' | 'points'> { about: 'design' | 'manager' | 'review' | TestCause; command: string | null }

/** How much of a changed design file went to the reviewer. A withheld file looks like it holds a key or a private path. */
export interface ReviewedFile { path: string; seen: 'whole' | 'part' | 'name' | 'withheld' }
/** `report` is the saved page call the picture belongs to. */
export interface ReviewedImage { name: string; from: 'page' | 'agent'; width: number; height: number; takenAt: string; report?: string }

/** Why the page of a card was not called in every size: its preview was changed since the approval, it has no folder of its own, or the preview did not start or answer. */
export type PageProblem = 'approval' | 'folder' | 'preview';
/** Whether the preview of a project may be started for pictures. 'changed' means that the approval was for another command. */
export interface PreviewApproval { state: 'none' | 'off' | 'on' | 'changed'; preview: { command: string; fingerprint: string } | null }

/** Why a review has no answer. `lingering` means that the reviewer or its files could not be cleaned up for sure, `nothing` that there was neither a file nor a picture to judge. */
export type ReviewProblem = 'failed' | 'timeout' | 'stopped' | 'answer' | 'lingering' | 'interrupted' | 'changed' | 'nothing';

/** Model and level null follow the profile. */
export interface ReviewerLevel { model: string | null; effort: DeviceManagerEffort | null }
export interface DesignReviewer extends ReviewerLevel { id: string; name: string; kind: string }

/** What somebody who looked at the tests had in front of them. */
export interface ReviewedTest {
  cause: TestCause;
  /** Null when no test had run on this work. */
  script: string | null;
  state: 'passed' | 'failed' | null;
  /** New lines of code without any test. */
  lines: number | null;
  output: 'whole' | 'withheld' | null;
}

export interface DesignReview {
  /** Confirmed guidance sent with a local design review. Older reviews did not record its version. */
  guidance?: { rules: number | null; style: number | null; current: boolean };
  id: string;
  kind: ReviewKind;
  /** Only when somebody looked at the tests. */
  test: ReviewedTest | null;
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
  /** Why pictures of the page are missing although they were wanted. */
  page: PageProblem | null;
  answer: ReviewAnswer | null;
  problem: ReviewProblem | null;
  /** False once a reviewed design file looks different, or for the tests any file of the card. Null when that cannot be read. */
  current: boolean | null;
}
/** Enough for a mark on the board. Reviews of work that has gone on since are left out. */
export interface DesignReviewMark { cardId: string; kind: ReviewKind; state: DesignReview['state']; verdict: ReviewVerdict | null; points: number;
  /** Why somebody looked at the tests. */
  cause?: TestCause;
  /** The page is being called, the reviewer has not begun yet. */
  pages?: true;
  /** The test of the project has failed on the latest work, whoever read it. Without a verdict nobody has. */
  testFailed?: true;
  /** From the device of a member of the team. Nobody has to have planned such a review. */
  member?: true }
