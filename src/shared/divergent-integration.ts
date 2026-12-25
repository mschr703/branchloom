export interface DivergentIntegration {
  cardId: string;
  path: string;
  branch: string;
  originalSourceHead: string;
  targetHead: string;
  resultHead: string | null;
  conflicts: string[];
  state: 'merging' | 'ready' | 'integrated' | 'stale' | 'missing';
  reason: string | null;
  /** Open files in the project folder that the joined result would overwrite. */
  overlap?: string[];
}

/** What a joined result brings into the project. */
export interface JoinedChange {
  files: number;
  diff: string;
  /** Files whose change is too large to show. Nothing in `diff` is cut off. */
  hidden: string[];
}

/** A folder from joining a card that nobody needs any more but that did not go by itself. */
export interface LeftIntegration {
  name: string;
  /** Files that Git ignores. They are the only thing in it that cannot be made again. */
  files: string[];
  /** Somebody worked in it, so the app only shows it. */
  ownWork: boolean;
  /** Stands for exactly these files. */
  seen: string;
}
