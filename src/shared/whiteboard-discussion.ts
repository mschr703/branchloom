import type { WhiteboardNodeShape } from './types';

export type WhiteboardDiscussionDraft =
  | { kind: 'node'; title: string; description: string }
  | { kind: 'edge'; sourceId: string; targetId: string; label: string };

export interface WhiteboardDiscussionInput {
  projectId: string;
  nodeIds: string[];
  question: string;
  draft?: WhiteboardDiscussionDraft | null;
  /** Optional recent turns for a follow-up. Untrusted conversation text, never evidence. */
  history?: Array<{ role: 'user' | 'assistant'; text: string }>;
}

export interface WhiteboardDiscussionSource {
  id: string;
  shape: WhiteboardNodeShape;
  title: string;
  description: string;
  reference: string | null;
  cardStatus: string | null;
  ideaSource: { title: string; body: string; updatedAt: string } | null;
  updatedAt: string;
  planState: 'draft' | 'accepted';
}

export interface WhiteboardDiscussionConnection {
  id: string;
  sourceId: string;
  targetId: string;
  label: string;
  updatedAt: string;
  planState: 'draft' | 'accepted';
  runDependency: { childCardId: string; prerequisiteCardId: string } | null;
}

export interface WhiteboardDiscussionReply {
  answer: string;
  citedNodeIds: string[];
  citedProjectSourceIds: string[];
  sources: WhiteboardDiscussionSource[];
  projectSources: Array<{ id: string; title: string; kind: string; snippet: string; updatedAt: string }>;
  indexedAt: string | null;
  connections: WhiteboardDiscussionConnection[];
  suggestedTitle: string;
  suggestedDescription: string;
  /** Selected source node to revise, or empty when the suggestion is a new note. */
  suggestedNodeId: string;
}
