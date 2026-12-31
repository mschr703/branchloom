import type { Session } from './types';

/** What an independent review in its own run said about the work before it. `open`: it ended without an answer. */
export interface SessionReview { verdict: 'released' | 'refused' | 'open'; /** The commit it read. */ head: string }

type Run = Pick<Session, 'cardId' | 'startedAt' | 'review'>;

/** The review of the work that a card holds now. A run after it changed that work, so its answer no longer counts. */
export function latestReview<T extends Run>(sessions: readonly T[] | undefined, cardId: string): (T & { review: SessionReview }) | undefined {
  let latest: T | undefined;
  for (const session of sessions ?? []) if (session.cardId === cardId && (!latest || session.startedAt > latest.startedAt)) latest = session;
  return latest?.review ? latest as T & { review: SessionReview } : undefined;
}
