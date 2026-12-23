import { CARD_PRIORITIES } from './card-metadata';
import { DESCRIPTION_MAX } from './team-card-description';
import { validManagerId } from './team-manager-check-validation';
import type { CardPriority } from './types';

/** What a new team card starts with besides its title and column. */
export interface TeamCardDetails { description: string; priority: CardPriority;
  /** Labels shared with the project. */
  labelIds?: string[] }

/** Room for the longest description in any script, with its line breaks escaped. */
export const TEAM_CARD_CREATE_BYTES = 96 * 1024;
export const CARD_DETAILS_INVALID = 'Invalid team card details.';
/** Said on this device, before anything is stored or sent. */
export const CARD_DETAILS_PROTECTED = 'The new card description contains protected content.';
export const CARD_DETAILS_TOO_LARGE = 'The team server does not accept a description of this size yet.';

/** An unknown field is refused, not dropped: a card must never be created with less than its author entered. */
export function checkedCardDetails(value: unknown): TeamCardDetails {
  const { description, priority, labelIds, ...rest } = (value && typeof value === 'object' && !Array.isArray(value) ? value : {}) as Partial<TeamCardDetails>;
  if (typeof description !== 'string' || description.length > DESCRIPTION_MAX ||
      !CARD_PRIORITIES.some(item => item.value === priority) || Object.keys(rest).length ||
      labelIds !== undefined && (!Array.isArray(labelIds) || labelIds.length > 12 || new Set(labelIds).size !== labelIds.length || !labelIds.every(validManagerId))) throw Error(CARD_DETAILS_INVALID);
  return { description, priority: priority!, ...(labelIds?.length ? { labelIds } : {}) };
}

export const emptyCardDetails = ({ description, priority, labelIds }: TeamCardDetails) => !description && priority === 'none' && !labelIds?.length;

/** A file chosen for a card that does not exist yet. Its path never reaches the window. */
export interface CardFileDraft { id: string; name: string; size: number; canOpen: boolean }
export const CARD_FILE_LIMIT = 20;
export const CARD_IMAGE_BYTES = 10 * 1024 * 1024;
/** Followed by the file name where one is known. */
export const CARD_FILE = {
  kind: 'Card file is not a readable file.', image: 'Pasted content is not a supported image.', size: 'Pasted image is too large.',
  many: 'Too many card files.', unknown: 'Card file is not chosen any more.', gone: 'Card file is missing: ',
} as const;
