/** What an independent review in its own run said about the work before it. `open`: it ended without an answer. */
export interface SessionReview { verdict: 'released' | 'refused' | 'open'; /** The commit it read. */ head: string }
