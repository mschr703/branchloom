import type { StudioStore } from '../../src/main/store';
import { convertIdeaToCard, previewIdeaCardConversion } from '../../src/main/ideas';

/** Use the same explicit preview/confirmation contract as the renderer. */
export function convertReviewedIdeaToCard(store: StudioStore, input: { projectId: string; ideaId: string; columnId: string }) {
  const preview = previewIdeaCardConversion(store, input);
  return convertIdeaToCard(store, { ...input, previewToken: preview.previewToken });
}
