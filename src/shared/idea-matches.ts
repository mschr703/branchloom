import type { Idea } from './ideas';

export type IdeaMatchKind = 'idea' | 'card';

/** Where an entry comes from. The wording belongs to the view, which knows the language. */
export interface IdeaMatchOrigin {
  fromTrello: boolean;
  /** Only for ideas: a board card already exists for it. */
  hasCard: boolean;
}

export interface IdeaMatchCandidate extends IdeaMatchOrigin {
  kind: IdeaMatchKind;
  id: string;
  title: string;
  body: string;
  archived: boolean;
  /** Title words in common, or null when both titles are the same. */
  sharedWords: number | null;
  signature: string;
}

export interface IdeaMatchLink extends IdeaMatchOrigin {
  kind: IdeaMatchKind;
  id: string;
  /** Null when the source no longer exists. */
  title: string | null;
  linkedAt: string;
  available: boolean;
}

export interface IdeaMatchPreview {
  idea: Idea;
  candidates: IdeaMatchCandidate[];
  links: IdeaMatchLink[];
  limited: boolean;
}
