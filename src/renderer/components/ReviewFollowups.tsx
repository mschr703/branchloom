import { createContext, useState, type ReactNode } from 'react';
import type { ReviewFollowup } from '../team-review-followup';

export interface ReviewFeed {
  reviews: ReviewFollowup[];
  open: (review: ReviewFollowup, to: 'calendar' | 'discussion', valid?: () => boolean) => Promise<boolean>;
  dismiss: (review: ReviewFollowup) => void;
}

// The bell owns the authorized refresh, snooze and dismissal. The manager only reads its current projection.
export const ReviewFollowups = createContext<ReviewFeed | null>(null);
export const PublishReviewFollowups = createContext<((value: ReviewFeed | null) => void) | null>(null);

export function ReviewFollowupProvider({ children }: { children: ReactNode }) {
  const [feed, publish] = useState<ReviewFeed | null>(null);
  return <PublishReviewFollowups.Provider value={publish}>
    <ReviewFollowups.Provider value={feed}>{children}</ReviewFollowups.Provider>
  </PublishReviewFollowups.Provider>;
}
