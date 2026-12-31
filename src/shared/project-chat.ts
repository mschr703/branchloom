import type { AdviceProgram } from './advice';
import type { CardChange } from './card-change';
import type { CardSplitDraftItem } from './card-split';
import type { DraftQuestion } from './card-questions';
import type { ChatSketch } from './chat-sketch';
import type { DecisionDraft } from './decisions';
import type { GoalProposal } from './project-goal';
import type { DraftTurn } from './task-draft';
import type { ProjectMemoryHit, ProjectMemoryIndexStatus } from './project-memory-index';
import type { RuleSuggestion } from './rule-suggestions';

/** What an answer can point to. An idea belongs to the person's own collection, a decision to their notes. Both are no part of the project index. */
export type ChatSource = Omit<ProjectMemoryHit, 'kind'> & { kind: ProjectMemoryHit['kind'] | 'idea' | 'decision' };
export interface ProjectChatRun { cardId: string; sessionId: string }
export interface ProjectChatRecipient {
  key: string; name: string; kind: AdviceProgram; model: string | null; effort: string | null;
  /** The agent profile decides because no model was chosen for conversations. */
  modelFrom?: 'profile';
}
export const recipientChanged = 'PROJECT_CHAT_RECIPIENT_CHANGED';
/** What an answer rests on. `talk` is ordinary conversation, `missing` says in the agent's own words what the project does not tell. */
export const projectChatBases = ['project', 'general', 'talk', 'missing'] as const;
export type ProjectChatBasis = typeof projectChatBases[number];
/** The original is never rewritten. The editor sends this draft back for corrections. */
export interface ChatCardSplitDraft {
  cardId: string;
  updatedAt: string;
  items: CardSplitDraftItem[];
}
export interface ProjectChatInput {
  projectId: string; turns: (DraftTurn & { basis?: ProjectChatBasis })[]; run?: ProjectChatRun;
  recipientKey?: string;
  language?: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru';
  /** The drawing that is still a draft in this conversation. */
  sketch?: ChatSketch & { title: string };
  /** The change to a card that the person has not saved yet. */
  change?: CardChange & { body: string };
  /** Card from which the person opened the manager, or just created here. */
  focusCardId?: string;
  split?: ChatCardSplitDraft;
  taskDraft?: Pick<ProjectChatSuggestion, 'title' | 'body' | 'steps' | 'questions'>;
  /** The goal whose draft is open in this conversation, or the one the question is about. */
  goalId?: string;
}
export interface ProjectChatSuggestion {
  kind: 'task' | 'canvas' | 'change' | 'goal' | 'split';
  title: string;
  body: string;
  steps: string[];
  /** For kind `task`: what the manager would like to know before an agent begins. The answers are the person's. */
  questions?: DraftQuestion[];
  /** For kind `change`. `title` names the card that was most likely meant and `body` is the new text. */
  change?: CardChange;
  split?: ChatCardSplitDraft;
  /** Several connected boxes. `steps` names them again for a place that takes only one note. */
  sketch?: ChatSketch;
  /** For kind `goal`. `steps` names its cards. */
  goal?: { /** Missing for a new goal. */ goalId?: string; proposal: GoalProposal };
}
/** The answer rests on a whole list instead of single cards. */
export const chatOverviews = ['board', 'ideas', 'agents', 'history', 'calendar'] as const;
export type ChatOverview = typeof chatOverviews[number];
/** Kept with an answer, so a reopened conversation shows the same. */
export interface ProjectChatFinding {
  basis?: ProjectChatBasis;
  /** The question was about the project, but no source supports this answer. */
  unproven?: true;
  overview?: ChatOverview[];
  /** The person asked to order existing cards. Goal for a proposal that they still start and approve. */
  organize?: string;
  /** Only with `organize`: the ideas are meant and not the cards. */
  organizeFrom?: 'ideas';
  /** Certain ideas. Absent if the whole collection is meant. */
  organizeIds?: string[];
}
/** Named only when an answer could not cover every open card. `total` is absent if the team server does not say it. */
export interface EvaluatedCards { cards: number; total?: number }
export const ORGANIZE_GOAL_LIMIT = 600;
export const ORGANIZE_IDEAS_LIMIT = 300;
/** Links under one answer. An answer about many cards may name more than a few. */
export const MAX_CHAT_SOURCES = 20;
export interface ProjectChatReply extends ProjectChatFinding {
  answer: string;
  sources: ChatSource[];
  /** This turn only. History persists cited references without the excerpts. */
  supplied?: { messages: number; totalCards?: number; items: (ChatSource & { column: string | null })[] };
  index: ProjectMemoryIndexStatus;
  suggestion: ProjectChatSuggestion | null;
  /** Rules read out of a correction in the last message. Drafts until the person decides. */
  rules?: RuleSuggestion[];
  /** What the last message settled. Drafts as well. */
  decisions?: DecisionDraft[];
}

/** Local-only conversation history. Source excerpts are snapshots, never live citations. */
export interface ProjectChatTurn extends DraftTurn, ProjectChatFinding {
  recipientKey?: string;
  sources?: ChatSource[];
  indexedAt?: string | null;
  /** Which rules this answer suggested. What became of them is kept with the rules. */
  rules?: string[];
  /** The same for decisions. */
  decisions?: string[];
}
export interface ProjectChatThreadSummary {
  id: string;
  projectId: string;
  title: string;
  createdAt: string;
  updatedAt: string;
  turnCount: number;
}
export interface ProjectChatThread extends ProjectChatThreadSummary {
  turns: ProjectChatTurn[];
}
export interface SaveProjectChatThreadInput { projectId: string; id: string | null; turns: ProjectChatTurn[] }
export interface ProjectChatThreadInput { projectId: string; id: string }
