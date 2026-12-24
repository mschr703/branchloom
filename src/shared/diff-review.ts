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
