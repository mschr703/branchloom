import type Database from 'better-sqlite3';

/** What a finished card still goes through by itself before others build on it. */
export type PendingReview = 'test' | 'test-review' | 'review' | 'rework';
export const PENDING_REVIEW_TEXT: Record<PendingReview, string> = {
  test: 'Der Test dieser Karte steht noch aus.',
  'test-review': 'Die Tests werden noch geprüft.',
  review: 'Das Design wird noch geprüft.',
  rework: 'Nach der Prüfung wird noch nachgebessert.',
};

// Lives with the process, like the reviews themselves. After a restart nothing is pending.
const readers = new WeakMap<Database.Database, (cardId: string) => PendingReview | null>();

export function watchPendingReviews(db: Database.Database, read: (cardId: string) => PendingReview | null): void { readers.set(db, read); }
export function pendingReview(db: Database.Database, cardId: string): PendingReview | null { return readers.get(db)?.(cardId) ?? null; }
