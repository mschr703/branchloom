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

/** A short-lived preview of the exact staged merge tree, never an integration approval. */
export interface ConflictFreeMergePreview {
  cardId: string;
  sourceHead: string;
  targetHead: string;
  indexTree: string;
  previewToken: string;
  diff: string;
}
