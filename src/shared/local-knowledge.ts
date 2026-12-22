import type { ProjectMemoryHit } from './project-memory-index';

export type KnowledgeModel = { name: string; digest: string };
export type KnowledgeSource = Pick<ProjectMemoryHit, 'sourceId' | 'title' | 'snippet' | 'updatedAt' | 'archived'> &
  { kind: 'task' | 'conversation' };
export type KnowledgeTarget = { projectId: string; requestId: string };
export type KnowledgeRequest = KnowledgeTarget & {
  confirmed: true;
  model: KnowledgeModel;
  query: string;
  question: string;
  sources: KnowledgeSource[];
};
export type KnowledgeAnswer = { answer: string; citations: number[] };
export const MAX_KNOWLEDGE_SOURCES = 5;
export const MAX_KNOWLEDGE_QUESTION = 600;
