export type DiffSide = 'old' | 'new';
export type DiffLineKind = 'meta' | 'hunk' | 'context' | 'added' | 'removed';

export interface DiffLine {
  kind: DiffLineKind;
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface DiffFile {
  path: string;
  lines: DiffLine[];
}

/** Everything since the card left the base branch, only uncommitted work, or only the last commit. */
export type DiffScope = 'base' | 'working' | 'commit';

export interface CardDiffView {
  scope: DiffScope;
  ignoreWhitespace: boolean;
}

/** The complete comparison. Integration and earlier comments refer to this one. */
export const FULL_CARD_DIFF: CardDiffView = { scope: 'base', ignoreWhitespace: false };

export interface CardDiffFile extends DiffFile {
  /** `mode` changes file permissions only, `conflict` still has unmerged versions. */
  status: 'added' | 'modified' | 'deleted' | 'mode' | 'conflict';
  /** Changed lines of the file, including those left out as white space. */
  added: number;
  removed: number;
  binary: boolean;
  /** Changed lines this view does not show because only white space differs. */
  hidden: number;
  /** Bytes before and after, for files whose lines are not on screen. Only between two states that Git has stored. */
  size?: { before: number | null; after: number | null };
  /** The whole comparison would be too long, so the lines of this file come on request. The counts are complete. */
  left?: true;
}

/** What a comparison needs to be shown, whether it belongs to a card or to a result from the team. */
export interface DiffPreview extends CardDiffView {
  /** Commit on the left side, null for the very first commit. */
  from: string | null;
  /** Last commit of the compared work. */
  head: { commit: string; subject: string; at: string };
  fingerprint: string;
  files: CardDiffFile[];
}

/** The project is being merged into the card, and both changed the same places. */
export interface CardMerge {
  /** Branch of the project that comes into the card. */
  branch: string;
  /** Files that still contain the marks of a conflict. */
  open: string[];
  /** Files that cannot be joined line by line, such as pictures or deleted ones. One side was taken as a whole. */
  whole: { path: string; from: 'card' | 'project' }[];
  /** Somebody already worked on it, so stopping would cost something. */
  worked: boolean;
  /** Somebody committed it with open places in it, so there is nothing left to stop. */
  committed?: true;
}

export interface CardDiffPreview extends DiffPreview {
  cardId: string;
  sourceHead: string;
  targetHead: string;
  targetBranch: string | null;
  /** Common ancestor of card and base branch. Equal to `sourceHead` without a commit of its own. */
  baseHead: string;
  /** The folder holds work that nobody has committed yet. */
  open: boolean;
  /** New files that cannot be compared, such as a repository of its own or far too many. The others are part of `files`. */
  untracked: { count: number; paths: string[] };
  merge?: CardMerge;
}

export interface ExpandCardDiff extends CardDiffView {
  cardId: string;
  fingerprint: string;
  paths: string[];
}

export interface ExpandedCardDiff {
  /** The same changes with every unchanged line around them. */
  files: DiffFile[];
  tooLarge: string[];
}

/** What the app can show as a picture. SVG is text and has lines. */
export const isPicture = (path: string) => /\.(?:png|jpe?g|gif|webp|bmp)$/i.test(path);

export interface PictureFile { type: string; bytes: Uint8Array<ArrayBuffer> }
/** One side is missing when the file is new, deleted, too large or no picture after all. */
export interface DiffPicture { path: string; before: PictureFile | null; after: PictureFile | null }

export interface ReviewComment {
  id: string;
  cardId: string;
  fingerprint: string;
  filePath: string;
  side: DiffSide;
  line: number;
  body: string;
  createdAt: string;
}

export interface CreateReviewComment {
  cardId: string;
  fingerprint: string;
  filePath: string;
  side: DiffSide;
  line: number;
  body: string;
  /** The comparison on screen. Without it, the complete comparison is meant. */
  view?: CardDiffView;
}
