/** What the independent review said about the version of a card it did not release. */
export interface ReviewRefusal {
  cardId: string;
  sessionId: string;
  text: string;
  at: string;
  /** Another agent worked on the card since then, so the words may be about an older version. */
  later?: true;
}

export interface RefusedReview {
  cards: ReviewRefusal[];
  /** The step whose agent can correct it. Null: no agent before the review may change files. */
  step: number | null;
}
