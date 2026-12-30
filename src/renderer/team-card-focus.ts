/** String links identify a run or delivery. A planning request has its own ID
 * and must never filter the files the owner or the author may see. */
export type TeamCardRequest = string | { proposalId: string };
export type TeamReviewFocus = { cardId: string; requestId: string; token?: number; proposal?: boolean };

export type LinkedTeamReview = TeamReviewFocus & { token: number };

export function linkedTeamReview(cardId: string, request: TeamCardRequest | undefined, token: number): LinkedTeamReview | null {
  if (!request) return null;
  if (typeof request === 'string') return { cardId, requestId: request, token, proposal: false };
  return { cardId, requestId: request.proposalId, token, proposal: true };
}
