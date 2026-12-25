import type { WhiteboardEdge, WhiteboardNode } from './types';

export const MAX_WHITEBOARD_CHANGES = 100;
/** One set as it travels to a team host. Long texts reach this before the number of edits does. */
export const MAX_WHITEBOARD_CHANGES_BYTES = 60_000;
export const WHITEBOARD_CHANGES_CONFLICT = 'The Whiteboard changed since these edits were prepared. Nothing was saved.';
export const WHITEBOARD_CHANGES_UNSUPPORTED = 'One of these edits is not possible on the Whiteboard. Nothing was saved.';

export type WhiteboardNodeValues = Pick<WhiteboardNode, 'title' | 'description' | 'x' | 'y' | 'width' | 'height' | 'shape'>;
export type WhiteboardEdgeValues = Pick<WhiteboardEdge, 'label' | 'lineStyle' | 'endMarker'>;

/** One edit within a set that is saved as a whole. `base` holds the values the edit was prepared against. */
export type WhiteboardChange =
  /** A new column. Its boxes follow in the same set, and it takes its height from them. */
  | { kind: 'create-section'; id: string; title: string; x: number; y: number; layout: 'column'; boardId?: string | null }
  | ({ kind: 'create-node'; id: string; sectionId?: string | null; boardId?: string | null; /** The box shows this card and has no text of its own. */ cardId?: string;
    /** The box is a whiteboard of its own. Boxes of the same set may already lie in it. */ subBoard?: true } & Pick<WhiteboardNodeValues, 'title' | 'x' | 'y'> & Partial<WhiteboardNodeValues>)
  | ({ kind: 'update-node'; id: string; base: Partial<WhiteboardNodeValues> } & Partial<WhiteboardNodeValues>)
  | { kind: 'delete-node'; id: string; expectedUpdatedAt: string; /** Needed for the box of a card. The card itself stays. */ cardId?: string }
  | ({ kind: 'create-edge'; id: string; sourceId: string; targetId: string } & Partial<WhiteboardEdgeValues>)
  | ({ kind: 'update-edge'; id: string; base: Partial<WhiteboardEdgeValues> } & Partial<WhiteboardEdgeValues>)
  | { kind: 'delete-edge'; id: string; expectedUpdatedAt: string };

/** New columns and new whiteboards. In a team only the host can take them back together with what lies in them. */
export const bringsPlace = (changes: readonly WhiteboardChange[]) =>
  changes.some(change => change.kind === 'create-section' || (change.kind === 'create-node' && !!change.subBoard));
