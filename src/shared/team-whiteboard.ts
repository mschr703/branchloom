import type { WhiteboardEdge, WhiteboardEndMarker, WhiteboardLineStyle, WhiteboardNode, WhiteboardNodeShape } from './types';

export type TeamWhiteboardNode = WhiteboardNode & { revision: number; planState: 'draft' | 'accepted' };
export type TeamWhiteboardEdge = WhiteboardEdge & { revision: number; planState: 'draft' | 'accepted' };
export interface TeamWhiteboardSnapshot {
  projectId: string;
  revision: number;
  nodes: TeamWhiteboardNode[];
  edges: TeamWhiteboardEdge[];
}

export type TeamWhiteboardOperation =
  | { kind: 'create-node'; title: string; description?: string; x: number; y: number;
      width?: number | null; height?: number | null; shape?: WhiteboardNodeShape }
  | { kind: 'update-node'; id: string; expectedRevision: number; title?: string; description?: string;
      x?: number; y?: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape }
  | { kind: 'delete-node'; id: string; expectedRevision: number }
  | { kind: 'create-edge'; sourceId: string; targetId: string; label?: string;
      lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker }
  | { kind: 'update-edge'; id: string; expectedRevision: number; label?: string;
      lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker }
  | { kind: 'delete-edge'; id: string; expectedRevision: number };

export interface TeamWhiteboardMutationResult {
  projectId: string;
  revision: number;
  repeated: boolean;
  node?: TeamWhiteboardNode;
  edge?: TeamWhiteboardEdge;
  deletedId?: string;
}

export interface TeamWhiteboardPromotionPreview {
  projectId: string;
  nodeId: string;
  sourceRevision: number;
  targetColumnId: string;
  title: string;
  description: string;
  previewToken: string;
}

export interface TeamWhiteboardPromotionResult {
  projectId: string;
  nodeId: string;
  cardId: string;
  revision: number;
  repeated: boolean;
}

export interface TeamPlanRequest {
  id: string;
  requestMutationId: string;
  projectId: string;
  nodeId: string;
  sourceRevision: number;
  targetColumnId: string;
  title: string;
  description: string;
  requesterId: string;
  requesterName: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  reason: string | null;
  cardId: string | null;
}

export interface TeamPlanRequestResult { request: TeamPlanRequest; repeated: boolean }

export interface TeamWhiteboardSelectionMember {
  memberId: string;
  clientId: string;
  displayName: string;
  nodeIds: string[];
}

export type TeamWhiteboardStreamEvent =
  | { type: 'revision'; revision: number }
  | { type: 'selection'; members: TeamWhiteboardSelectionMember[] };

export type TeamWhiteboardWindowEvent =
  | { watchId: string; type: 'connected' }
  | { watchId: string; type: 'error'; message: string }
  | { watchId: string; event: TeamWhiteboardStreamEvent };
