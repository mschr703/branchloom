/** Local advice about a prepared commit range. Never a test, review or approval receipt. */
export type CardDisclosureCategory = 'credential' | 'sensitive-path' | 'metadata' | 'unreadable';

export interface CardDisclosureSummary {
  state: 'clear' | 'warning' | 'incomplete';
  scannedBlobs: number;
  /** Counts of findings by category, not matched text, file names or individual secrets. */
  findings: Array<{ category: CardDisclosureCategory; count: number }>;
}

export interface CardDisclosureSource {
  cardId: string;
  fingerprint: string;
}

export type CardDisclosureCheck =
  | { state: 'unavailable' | 'busy' | 'stale' | 'failed' | 'cancelled' }
  | (CardDisclosureSummary & CardDisclosureSource & {
      sourceHead: string;
      targetHead: string;
      checkedAt: string;
    });

/** Project preference plus the local review for the requested card and prepared revision. */
export interface CardDisclosureMonitor {
  enabled: boolean;
  pending: boolean;
  result?: CardDisclosureCheck;
}

export interface DisclosureNotice {
  projectId: string;
  cardId: string;
  reviewId: string;
}
