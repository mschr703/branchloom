import type { CardDevEnvironment } from '../shared/dev-environment';
import type { StudioAPI } from '../shared/types';

export type CardPreviewBrowser = Pick<StudioAPI, 'verifyCardDevEnvironment' | 'openCardPreview'>;

/** Re-reads the run first. The main process then checks it once more and opens it in the session of this card. */
export async function openCurrentCardPreview(api: CardPreviewBrowser, cardId: string,
  displayed: CardDevEnvironment): Promise<CardDevEnvironment> {
  const current = await api.verifyCardDevEnvironment({ cardId, expectedRunId: displayed.id });
  if (!current || current.id !== displayed.id || current.cardId !== cardId || current.state !== 'ready' || !current.managed) {
    throw new Error('Die Karten-Vorschau ist nicht mehr bereit. Prüfe ihren aktuellen Status.');
  }
  return api.openCardPreview({ cardId, expectedRunId: current.id });
}
