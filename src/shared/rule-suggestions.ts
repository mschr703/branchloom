import type { DeviceManagerScope } from './device-manager';

/** Where the words of the person stand: a message to an agent, a comment on its changes, the reason for changing a card, or the talk with the manager. */
export type CorrectionSource = 'message' | 'comment' | 'change' | 'manager';

/** A rule somebody could make of a correction. It counts for nobody until a person accepts it. */
export interface RuleSuggestion {
  id: string;
  projectId: string;
  body: string;
  /** What the person wrote, copied. Branchloom has found it in their own text. */
  words: string;
  source: CorrectionSource;
  cardId: string | null;
  cardTitle: string | null;
  createdAt: string;
  /** Team chat: whose words these are, if not those of the reader. */
  author?: string;
  /** Team chat: the command that sent the answer this stands below. */
  answer?: string;
}

/** `body`: the person changed the words first. `talkOnly`: what they said the rule is for. */
export type DecideRuleSuggestion = { projectId: string; id: string } & ({ accept: true; body?: string; talkOnly?: boolean } | { accept: false });

/** The same for a shared project. Only its owner can accept, because then it holds for the agents of everyone. */
export type DecideTeamRuleSuggestion = DeviceManagerScope & { id: string } & ({ accept: true; body?: string } | { accept: false });

export interface FoundRule { rule: string; words: string }
/** For one run or one answer. */
export const RULES_FOUND = 2;
export const RULE_TEXT = 300, RULE_WORDS = 300;
