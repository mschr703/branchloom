import type { AnswerLanguage } from './answer-language';
import type { CardQuestion } from './card-questions';
import type { Card } from './types';

/** Cards that one question can carry. */
export const MAX_PROPOSAL_CARDS = 20;
/** Without a choice it is about the cards that come next. */
export const NEXT_PROPOSAL_CARDS = 10;
export const MAX_PROPOSED_CRITERIA = 6;

/** What the agent suggests for one card. It stays a draft, and no agent receives it before a person takes it. */
export interface CriteriaProposal {
  cardId: string; title: string; points: string[];
  /** What the card would have to say first. Empty when there are points. */
  missing: string;
  /** The same question at the card, where it can be answered with a click. */
  question?: CardQuestion;
  /** Title or description were changed after the agent read them. */
  outdated: boolean;
  createdAt: string;
}

export interface CriteriaOverview {
  /** Cards that have no criteria yet, with or without a proposal. */
  open: Array<Pick<Card, 'id' | 'title'>>;
  proposals: CriteriaProposal[];
  /** The agent is reading cards of this project right now. */
  asking: boolean;
}

/** Without `cardIds` it is about the next free cards in To Do. */
export interface CriteriaRequest { projectId: string; cardIds?: string[] }
export interface CriteriaQuestion extends CriteriaRequest { recipientKey?: string; language?: AnswerLanguage }
/** `withheld`: the text looks like it contains a secret, so the agent did not receive it. */
export interface CriteriaAnswer extends CriteriaOverview { withheld: CriteriaOverview['open'] }
export interface CriteriaAcceptance { projectId: string; cards: Array<{ cardId: string; points: string[] }> }
