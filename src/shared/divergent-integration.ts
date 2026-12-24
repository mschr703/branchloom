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
}

/** What a joined result brings into the project. */
export interface JoinedChange {
  files: number;
  diff: string;
  /** Files whose change is too large to show. Nothing in `diff` is cut off. */
  hidden: string[];
}
