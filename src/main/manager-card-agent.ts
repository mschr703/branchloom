import { phaseAgent } from './card-agent-choice';
import type { StudioStore } from './store';

/** Who works on a card that the manager created: what is set for the card or its column, otherwise whoever worked where the manager noticed this, or last in the project. */
export function managerCardAgent(store: StudioStore, cardId: string): string | null {
  const card = store.card(cardId), fixed = phaseAgent(store, cardId, store.column(card.columnId));
  return fixed ?? store.db.prepare(`SELECT s.agent_id FROM sessions s JOIN agents a ON a.id = s.agent_id AND a.enabled = 1 WHERE s.project_id = ?
    ORDER BY s.card_id = (SELECT because_card_id FROM manager_cards WHERE card_id = ?) DESC, s.started_at DESC, s.rowid DESC LIMIT 1`).pluck().get(card.projectId, cardId) as string | undefined ?? null;
}

/** For the view. The chosen agent may be gone, and then the start says so. */
export function shownManagerCardAgent(store: StudioStore, cardId: string): string | null {
  try { return managerCardAgent(store, cardId); } catch { return null; }
}
