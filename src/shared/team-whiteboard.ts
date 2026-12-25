import type { WhiteboardChange } from './whiteboard-changes';
import type { WhiteboardMoveItems } from './whiteboard-move';
import type { WhiteboardEdge, WhiteboardEndMarker, WhiteboardFreeLine, WhiteboardLineStyle, WhiteboardNode, WhiteboardNodeShape, WhiteboardSection } from './types';

export type TeamWhiteboardNode = WhiteboardNode & { revision: number; planState: 'draft' | 'accepted'; localAttachment?: true };
export type TeamWhiteboardEdge = WhiteboardEdge & { revision: number; planState: 'draft' | 'accepted' };
export interface TeamBoardAutoFill {
  enabled: boolean;
  version: number;
  blocked?: 'capacity' | 'error';
}

/** Card ids, the newest first. */
export interface TeamCardInbox { /** They have no box yet. */ waiting: string[]; /** The team has set them aside. */ hidden: string[] }

export interface TeamWhiteboardSnapshot {
  projectId: string;
  revision: number;
  nodes: TeamWhiteboardNode[];
  edges: TeamWhiteboardEdge[];
  /** Older v1 coordinators may omit geometry or only support read-only sections. */
  columnsEnabled?: true;
  boardMapEnabled?: true;
  changeSetsEnabled?: true;
  /** A set can place a card that exists and take its box off again. */
  cardBoxesEnabled?: true;
  /** A set can bring new columns for its boxes, and 'take-back' undoes such a set. */
  columnSetsEnabled?: true;
  /** A set can also bring new sub-boards. 'take-back' undoes such a set as well. */
  boardSetsEnabled?: true;
  /** Sub-boards. Only for an app that asks for them. Without it, everything in the answer lies on the main board. */
  levelsEnabled?: true;
  /** Cards beside the Whiteboard. Omitted by coordinators that do not know this list. */
  cardInbox?: TeamCardInbox;
  /** Omitted by coordinators that do not manage automatic card placement. */
  boardAutoFill?: TeamBoardAutoFill;
  sections?: WhiteboardSection[];
  lines?: WhiteboardFreeLine[];
}

export type TeamWhiteboardOperation =
  | { kind: 'set-board-auto-fill'; enabled: boolean; expectedVersion: number }
  | { kind: 'sync-board-cards'; cardIds: string[] }
  /** For everybody in the project. Nothing about the cards themselves changes. */
  | { kind: 'hide-cards'; cardIds: string[]; hidden: boolean }
  | { kind: 'create-column'; title: string; x: number; y: number; boardId?: string | null }
  | { kind: 'update-column'; id: string; expectedUpdatedAt: string; title?: string; x?: number; y?: number }
  | { kind: 'delete-column'; id: string; expectedUpdatedAt: string }
  | { kind: 'place-node'; id: string; expectedRevision: number; expectedBoardRevision: number;
      sectionId: string | null; x: number; y: number }
  | { kind: 'create-node'; title: string; description?: string; x: number; y: number;
      width?: number | null; height?: number | null; shape?: WhiteboardNodeShape; sectionId?: string;
      boardId?: string | null; subBoard?: true }
  | { kind: 'update-node'; id: string; expectedRevision: number; title?: string; description?: string;
      x?: number; y?: number; width?: number | null; height?: number | null; shape?: WhiteboardNodeShape;
      base?: Partial<Pick<WhiteboardNode, 'title' | 'description' | 'x' | 'y' | 'width' | 'height' | 'shape'>> }
  | { kind: 'delete-node'; id: string; expectedRevision: number }
  /** A sub-board with everything in it. `contents` is the number the person was shown. */
  | { kind: 'delete-board'; id: string; expectedRevision: number; contents: number }
  /** `expected` is what the person saw, from whiteboardMoveKey. */
  | ({ kind: 'move-items'; expected: string } & WhiteboardMoveItems)
  /** Undoes an own 'move-items', 'delete-board', 'take-back' or a set with new columns or sub-boards as a whole. `id` is its mutation ID. */
  | { kind: 'take-back'; id: string }
  | { kind: 'create-edge'; sourceId: string; targetId: string; label?: string;
      lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker }
  | { kind: 'update-edge'; id: string; expectedRevision: number; label?: string;
      lineStyle?: WhiteboardLineStyle; endMarker?: WhiteboardEndMarker }
  | { kind: 'delete-edge'; id: string; expectedRevision: number }
  | { kind: 'change-set'; changes: WhiteboardChange[] };

export interface TeamWhiteboardMutationResult {
  projectId: string;
  revision: number;
  repeated: boolean;
  node?: TeamWhiteboardNode;
  section?: WhiteboardSection;
  edge?: TeamWhiteboardEdge;
  deletedId?: string;
  added?: number;
  changed?: number;
}

export interface TeamWhiteboardPromotionPreview {
  projectId: string;
  nodeId: string;
  sourceRevision: number;
  targetColumnId: string;
  mode: 'create' | 'link';
  cardId: string | null;
  cardTitle: string;
  columnName: string;
  archived: boolean;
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
  existingCardId?: string | null;
  previewToken?: string;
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

export type TeamPlanBundleDependency = 'none' | 'source-before-target' | 'target-before-source';

/** The line is visual until this explicit dependency choice is accepted. */
export interface TeamPlanBundleInput {
  sourceNodeId: string;
  targetNodeId: string;
  edgeId: string;
  sourceColumnId: string;
  targetColumnId: string;
  sourceExistingCardId?: string | null;
  targetExistingCardId?: string | null;
  dependency: TeamPlanBundleDependency;
}

export interface TeamPlanBundlePreview extends TeamPlanBundleInput {
  projectId: string;
  source: { nodeId: string; revision: number; title: string; description: string; targetColumnId: string;
    cardId?: string; cardTitle?: string; columnName?: string };
  target: { nodeId: string; revision: number; title: string; description: string; targetColumnId: string;
    cardId?: string; cardTitle?: string; columnName?: string };
  edge: { id: string; revision: number; sourceId: string; targetId: string; label: string };
  previewToken: string;
}

export interface TeamPlanBundleRequest {
  id: string;
  requestMutationId: string;
  projectId: string;
  preview: TeamPlanBundlePreview;
  requesterId: string;
  requesterName: string;
  status: 'pending' | 'approved' | 'rejected';
  createdAt: string;
  decidedById: string | null;
  decidedByName: string | null;
  decidedAt: string | null;
  reason: string | null;
  sourceCardId: string | null;
  targetCardId: string | null;
}

export interface TeamPlanBundleResult { request: TeamPlanBundleRequest; repeated: boolean }

export interface TeamWhiteboardSelectionMember {
  memberId: string;
  clientId: string;
  displayName: string;
  nodeIds: string[];
}

/** Who put a box where it lies now. A host before this version leaves it out. */
export interface TeamWhiteboardMove {
  nodeId: string;
  memberId: string;
  displayName: string;
  x: number;
  y: number;
}

export type TeamWhiteboardStreamEvent =
  | { type: 'revision'; revision: number; moved?: TeamWhiteboardMove }
  | { type: 'selection'; members: TeamWhiteboardSelectionMember[] };

export type TeamWhiteboardWindowEvent =
  | { watchId: string; type: 'connected' }
  | { watchId: string; type: 'error'; message: string }
  | { watchId: string; event: TeamWhiteboardStreamEvent };
