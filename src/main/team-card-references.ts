import { randomUUID } from 'node:crypto';
import type { CardReferences, ReferenceRequest } from '../shared/card-reference';
import { TEAM_ORDER_CHANGED, TEAM_ORDER_DENIED, TEAM_ORDER_LOCKED } from '../shared/team-run-order';
import { changeCardReferences } from './card-reference';
import type { StudioStore } from './store';
import { safeArchiveTitle } from './team-archive-requests';
import { requireTeamProjectCapability } from './team-workspace';

const refusals = { changed: TEAM_ORDER_CHANGED, queue: TEAM_ORDER_LOCKED, guarded: () => TEAM_ORDER_LOCKED };

/** Everyone who can read the project sees which cards are kept for context. Only an owner or admin decides that. */
export function teamCardReferences(store: StudioStore, credential: string, request: ReferenceRequest): CardReferences {
  const { db } = store;
  const { projectId, action } = request;
  const deciding = action === 'convert' || action === 'restore';
  const run = db.transaction((): CardReferences => {
    const actor = requireTeamProjectCapability(db, credential, projectId, action === 'list' ? 'read' : 'manage_task');
    if (action !== 'list') {
      if (actor.role !== 'owner' && actor.role !== 'admin') throw Error(TEAM_ORDER_DENIED);
      requireTeamProjectCapability(db, credential, projectId, 'accept_plan');
    }
    const result = changeCardReferences(store, request, refusals);
    if (deciding) {
      // The marker is not part of the card, so its content revision stays as it is.
      const log = db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
        command, payload_json, base_revision, committed_revision, created_at)
        SELECT ?, ?, ?, project_id, id, 'card_reference', ?, content_revision, content_revision, ? FROM cards WHERE id=?`);
      const now = new Date().toISOString();
      for (const card of request.cards) log.run(actor.workspaceId, randomUUID(), actor.id, JSON.stringify({ action }), now, card.id);
    }
    const shown = <T extends { title: string; columnName: string }>(card: T): T =>
      ({ ...card, title: safeArchiveTitle(card.title), columnName: safeArchiveTitle(card.columnName) });
    return { projectId, items: result.items.map(shown), ...(result.preview && { preview: result.preview.map(card => ({ ...shown(card),
      waiting: card.waiting.map(child => ({ id: child.id, title: safeArchiveTitle(child.title) })) })) }) };
  });
  return deciding ? run.immediate() : run();
}
