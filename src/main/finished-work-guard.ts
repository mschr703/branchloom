import type { MissingWork } from '../shared/design-check';
import { cardSessionOccupied } from './local-session-occupancy';
import { assertProjectCanStart, projectPauseRequested } from './project-pause';
import type { StudioStore } from './store';

export const missingWork: Record<MissingWork, string> = {
  'no-run': 'Auf dieser Karte hat noch kein Agent gearbeitet.',
  running: 'Auf dieser Karte arbeitet gerade ein Agent.',
  unreadable: 'Die Änderung dieser Karte lässt sich nicht aus Git lesen.',
};

/** A test or a review looks at work that has come to rest. */
export function assertAtRest(store: StudioStore, projectId: string, cardId: string): void {
  assertProjectCanStart(store, projectId);
  if (store.card(cardId).archivedAt) throw new Error('Archivierte Karte zuerst wiederherstellen.');
  if (cardSessionOccupied(store.db, cardId)) throw new Error(missingWork.running);
}

/** Why a test or a review of this card has to end: somebody stopped it all, or an agent went on with the work. */
export function endsLook(store: StudioStore, projectId: string, cardId: string): 'stopped' | 'changed' | null {
  if (!store.db.open) return 'stopped';
  const card = store.db.prepare('SELECT archived_at FROM cards WHERE id = ?').get(cardId) as { archived_at: string | null } | undefined;
  if (!card || card.archived_at || projectPauseRequested(store, projectId)) return 'stopped';
  return cardSessionOccupied(store.db, cardId) ? 'changed' : null;
}
