import type { DraftTurn } from './task-draft';

export type IdeaCategory = 'idea' | 'backlog' | 'roadmap';

export interface Idea {
  id: string;
  projectId: string;
  title: string;
  body: string;
  category: IdeaCategory;
  turns: DraftTurn[];
  cardId: string | null;
  acceptedPlanNodeId: string | null;
  mergedIntoIdeaId: string | null;
  createdAt: string;
  updatedAt: string;
  synthesisSources?: Array<{ id: string; title: string; reviewedUpdatedAt: string }>;
}

export interface IdeaReply {
  reply: string;
  suggestedTitle: string;
  suggestedBody: string;
  suggestedCategory: IdeaCategory | null;
  suggestedPlacement?: { columnId: string; afterCardId: string; reviewedOrder?: string[] } | null;
}

export interface IdeaSelectionPreview {
  projectId: string;
  ideas: Array<Pick<Idea, 'id' | 'title' | 'body' | 'category' | 'updatedAt'>>;
  previewToken: string;
}

export interface IdeaSynthesisPreview {
  projectId: string;
  sourceIdeas: Array<{ id: string; title: string; reviewedUpdatedAt: string }>;
  title: string;
  body: string;
  category: IdeaCategory;
  previewToken: string;
}
