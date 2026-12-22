export const REFERENCE_LIMIT = 500;

export type ReferenceChoice = { id: string; stamp: string };
export type ReferenceRequest = { projectId: string } & (
  | { action: 'list' }
  | { action: 'preview'; cardIds: string[] }
  | { action: 'convert' | 'restore'; confirmed: true; cards: ReferenceChoice[] }
);

/** A card kept for context. It has the same ID, content and links as before, but no agent can start it. */
export interface CardReference extends ReferenceChoice { title: string; columnName: string }

/** Work that must not lose its meaning. Undo or finish it on the card first. */
export type ReferenceProtection = 'archived' | 'running' | 'planned' | 'done' | 'reviewed';

export interface ReferencePreview extends CardReference {
  reference: boolean;
  protection: ReferenceProtection | null;
  /** Open cards that stay blocked, because a reference never delivers a result. */
  waiting: { id: string; title: string }[];
  /** Earlier runs. They stay in the history. */
  runs: number;
}

export interface CardReferences { projectId: string; items: CardReference[]; preview?: ReferencePreview[] }
