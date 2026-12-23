import type { CardDevEnvironment } from './dev-environment';

/** Where the address next to a card comes from: what the card showed last, its running preview, the start page of the project, or nowhere yet. */
export type CardPageSource = 'card' | 'preview' | 'project' | 'none';
export interface CardPageState {
  next: { source: CardPageSource; url: string | null };
  run: CardDevEnvironment | null;
  /** The project has a profile, so the preview of this card can be started with one click. */
  canStart: boolean;
  home: string | null;
}
