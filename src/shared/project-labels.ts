import { cardLabels } from './card-metadata';

/** Stored by key. The name always stands next to the color, so a label never depends on it. */
export const LABEL_COLORS = ['default', 'red', 'orange', 'yellow', 'green', 'blue', 'lilac', 'pink'] as const;
export type LabelColor = typeof LABEL_COLORS[number];
export const PROJECT_LABEL_LIMIT = 200;
export const LABEL_NAME_LIMIT = 32;

export interface ProjectLabel {
  id: string; name: string; color: LabelColor;
  /** Raised with every change, so an outdated view cannot overwrite a newer one. */
  revision: number;
  /** All cards with this label, and how many of them are archived or in the trash. */
  cards: number; stored: number;
  /** Whether everyone in the team project sees this label. Off until somebody shares it. */
  shared: boolean;
}
/** Without an ID the label is new and has no revision yet. Without `shared` that stays as it is. */
export interface ProjectLabelChange { projectId: string; id: string | null; name: string; color: LabelColor; revision: number | null; shared?: boolean }
/** `cards` is the number that was confirmed. */
export interface ProjectLabelRemoval { projectId: string; id: string; revision: number; cards: number }

export const PROJECT_LABEL_REFUSED = { changed: 'PROJECT_LABEL_CHANGED', taken: 'PROJECT_LABEL_TAKEN', full: 'PROJECT_LABEL_CARD_FULL',
  limit: 'PROJECT_LABEL_LIMIT', invalid: 'PROJECT_LABEL_INVALID', unsafe: 'PROJECT_LABEL_UNSAFE', unavailable: 'PROJECT_LABEL_UNAVAILABLE' } as const;

export const labelKey = (name: string) => name.trim().toLocaleLowerCase('de-DE');
export const validLabelColor = (value: unknown): value is LabelColor => LABEL_COLORS.some(color => color === value);
/** The same rules as for a label written on a card. */
export const labelName = (value: unknown): string => cardLabels([value])[0]!;
