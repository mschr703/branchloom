export type AgentQuestionDelivery = 'open' | 'prepared' | 'delivered' | 'stale' | 'failed';

export interface AgentQuestion {
  id: string;
  projectId: string;
  cardId: string;
  cardTitle: string;
  sessionId: string;
  agentName: string;
  cardRevision: number;
  currentRevision: number;
  /** Most recent change to the work itself. Sorting a card does not advance this. */
  workRevision?: number;
  /** The card asks for something else since. Sorting it does not count. */
  cardChanged?: boolean;
  cardArchived: boolean;
  sessionState: string;
  question: string;
  askedAt: string;
  answerId: string | null;
  answer: string | null;
  answerSource: 'user' | null;
  answeredAt: string | null;
  delivery: AgentQuestionDelivery;
  deliveredAt: string | null;
  deliveryNote: string | null;
  /** A later task carried this exact answer, not the original session. */
  receivedLater?: boolean;
  replaced?: boolean;
  canRevise?: boolean;
  blocked?: 'size' | 'sensitive' | 'resume' | 'unverified';
  standalone?: boolean;
  /** Current server-side delivery eligibility, including the exact active card session. */
  receivable: boolean;
  /** The run was paused while it waited. It has to continue before the answer can reach it. */
  paused?: boolean;
  /** The run works off its task and takes no input. An answer goes into the next one. */
  oneShot?: boolean;
  /** The run ended with this question. The answer goes into the next one, which begins at once. */
  ended?: boolean;
  /** Its card belongs to a work round. A person confirms the next one, so the answer alone starts nothing. */
  inRound?: boolean;
  /** The same question stays open in the run that continued this conversation. */
  continued?: boolean;
}

export const answerable = (question: Pick<AgentQuestion, 'receivable' | 'ended'>): boolean => question.receivable || Boolean(question.ended);

export interface AgentQuestionSuggestion {
  questionIds: string[];
  commonTerms: string[];
}

export interface AnswerAgentQuestions {
  projectId: string;
  questionIds: string[];
  /** Save a correction to one waiting answer without starting or contacting an agent. */
  expectedAnswerId?: string;
  standalone?: boolean;
  expectedRevisions: Record<string, number>;
  answer: string;
}
