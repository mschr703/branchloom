import { createHash } from 'node:crypto';
import { managerDecisionBasis } from './manager-run-decisions';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';
import { basisFingerprint } from './worktree-basis-receipts';

export const fingerprint = (value: unknown) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Preparation, joining and adoption must agree on exactly the same card and project requirements. */
export function cardFingerprint(store: StudioStore, cardId: string): string {
  const revision = store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').get(cardId) as { content_revision: number };
  // A later run must not revive review and test evidence from an older agreement.
  const group = coordinationForCard(store, cardId);
  return fingerprint([revision.content_revision, store.card(cardId), ...(group ? [group.id, group.revision] : []),
    ...basisFingerprint(store, cardId), ...managerDecisionBasis(store, cardId)]);
}
