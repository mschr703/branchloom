import type { TeamCardInbox, TeamWhiteboardOperation } from '../shared/team-whiteboard';
import type { Card, WhiteboardNode } from '../shared/types';
import { whiteboardInbox } from '../shared/whiteboard-inbox';
import { referenceIds } from './card-reference-lock';
import type { StudioStore } from './store';
import { hiddenWhiteboardCards, markHiddenWhiteboardCards } from './whiteboard-hidden-cards';

type Visible = { cards: readonly { id: string }[] };

/** The host decides which cards wait, because only it knows their age, their names and what is kept for information alone. */
export function teamCardInbox(store: StudioStore, projectId: string, visible: Visible, nodes: readonly Pick<WhiteboardNode, 'reference'>[]): TeamCardInbox {
  const shared = new Set(visible.cards.map(card => card.id));
  const columns = store.db.prepare('SELECT id, project_id AS projectId, name, position FROM columns WHERE project_id = ?').all(projectId) as Parameters<typeof whiteboardInbox>[1];
  const cards = store.db.prepare(`SELECT id, project_id AS projectId, column_id AS columnId, title, position, created_at AS createdAt, archived_at AS archivedAt,
    completed_at AS completedAt FROM cards WHERE project_id = ? AND archived_at IS NULL`).all(projectId) as Array<Pick<Card, 'id' | 'projectId' | 'columnId' | 'title' | 'position' | 'createdAt' | 'archivedAt' | 'completedAt'>>;
  const { waiting, hidden } = whiteboardInbox(projectId, columns, cards.filter(card => shared.has(card.id)), nodes,
    hiddenWhiteboardCards(store, projectId), referenceIds(store.db, projectId));
  return { waiting: waiting.map(card => card.id), hidden: hidden.map(card => card.id) };
}

/** The caller holds the transaction and has checked the member. */
export function hideTeamCards(store: StudioStore, projectId: string, { cardIds, hidden }: Extract<TeamWhiteboardOperation, { kind: 'hide-cards' }>, visible: Visible, changed: string): void {
  const shared = new Set(visible.cards.map(card => card.id));
  if (!cardIds.every(id => shared.has(id))) throw new Error(changed);
  markHiddenWhiteboardCards(store, cardIds, hidden);
  // The automatic placement passed these cards over and has to look at them again.
  if (!hidden) store.db.prepare('UPDATE team_whiteboard_auto_fill SET dirty = 1 WHERE project_id = ? AND enabled = 1').run(projectId);
}
