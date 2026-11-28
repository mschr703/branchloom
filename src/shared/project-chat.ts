import type { DraftTurn } from './task-draft';
import type { ProjectMemoryHit, ProjectMemoryIndexStatus } from './project-memory-index';

export interface ProjectChatInput { projectId: string; turns: DraftTurn[] }
export interface ProjectChatSuggestion {
  kind: 'task' | 'canvas';
  title: string;
  body: string;
  steps: string[];
}
export interface ProjectChatReply {
  answer: string;
  sources: ProjectMemoryHit[];
  index: ProjectMemoryIndexStatus;
  suggestion: ProjectChatSuggestion | null;
}

/** Local-only conversation history. Source excerpts are snapshots, never live citations. */
export interface ProjectChatTurn extends DraftTurn {
  sources?: ProjectMemoryHit[];
  indexedAt?: string | null;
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
