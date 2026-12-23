import type { CardMemorySelection } from './card-memory';

/** Everything a card can hand to an agent at the start, in the order of the text. */
export const startPartIds = ['title', 'area', 'description', 'conversation', 'own-task', 'criteria', 'stage', 'next-step', 'split',
  'previous', 'change', 'handoff', 'findings', 'answers', 'references', 'rules', 'role', 'design', 'wireframe', 'api-contract', 'components',
  'whiteboard', 'memory', 'team', 'review', 'tools'] as const;
export type StartPartId = typeof startPartIds[number];

/** Parts a person may leave out for one start. Everything else belongs to the task itself. */
export const optionalStartParts = ['area', 'split', 'previous', 'findings', 'answers', 'references', 'rules', 'whiteboard'] as const satisfies readonly StartPartId[];
export type OptionalStartPart = typeof optionalStartParts[number];
/** The saved description only steps back when the person wrote a task of their own. */
export type StartPartChoice = OptionalStartPart | 'description';

/** Quotation marks count twice here, as Windows does when it starts a program. */
export const START_TEXT_LIMIT = 30_000;

export interface StartPartInfo {
  id: StartPartId;
  characters: number;
  /** Entries of a list, such as criteria or files. */
  count?: number;
}

export interface StartPartLeft {
  id: StartPartId;
  /** `size` for want of room, `sensitive` for what looks like credentials, `chosen` by the person. */
  reason: 'size' | 'sensitive' | 'chosen';
  /** Entries that are missing while the rest of the part went along. */
  count?: number;
}

/** What went along with a run. Never the text itself. */
export interface StartPackageReceipt {
  characters: number;
  parts: StartPartInfo[];
  left: StartPartLeft[];
}

export interface StartPackagePreview extends StartPackageReceipt {
  text: string;
  /** Characters above the limit, counted the same way. The start is refused until they are gone. */
  surplus: number;
  /** Files attached to the card. They lie outside the project and never go along. */
  attachments: number;
}

export interface CardStartRequest {
  cardId: string;
  agentId?: string;
  prompt?: string;
  mode?: 'interactive' | 'one-shot';
  useWorktree?: boolean;
  previewApproval?: string;
  memory?: CardMemorySelection;
  leaveOut?: StartPartChoice[];
}
