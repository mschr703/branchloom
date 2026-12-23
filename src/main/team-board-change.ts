import { checkedBoardChange, BOARD_CHANGE_BUSY, BOARD_CHANGE_STALE, type TeamBoardReceipt } from '../shared/team-board-change';
import type { StudioStore } from './store';
import { busyCards } from './team-coordination';
import { inTeamWords } from './team-phase-rules';
import { requireTeamProjectCapability } from './team-workspace';

/** One transaction and one receipt for the entire selection. No dispatch or agent launch path. */
export function applyTeamBoardChange(store: StudioStore, credential: string, input: unknown): TeamBoardReceipt {
  const change = checkedBoardChange(input);
  const { workspaceId, projectId, expectedMemberId, mutationId, action, columnId, cards } = change;
  const { db } = store;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error('Team action is not permitted.');
    const payload = JSON.stringify(change);
    const receipt = { mutationId, columnId, cards: cards.map(c => ({ cardId: c.cardId, revision: c.revision + (action === 'move' ? 1 : 0) })) };
    const previous = db.prepare(`SELECT actor_id, project_id, command, payload_json FROM team_card_commands
      WHERE workspace_id = ? AND mutation_id = ?`).get(workspaceId, mutationId) as {
        actor_id: string; project_id: string; command: string; payload_json: string;
      } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== projectId ||
          previous.command !== 'board_positions' || previous.payload_json !== payload) throw Error(BOARD_CHANGE_STALE);
      return { ...receipt, repeated: true };
    }

    const target = db.prepare('SELECT auto_start FROM columns WHERE project_id = ? AND id = ?')
      .get(projectId, columnId) as { auto_start: number } | undefined;
    if (!target || (action === 'move' && target.auto_start !== 0)) throw Error(BOARD_CHANGE_STALE);
    const current = db.prepare(`SELECT 1 FROM cards WHERE project_id = ? AND id = ? AND column_id = ?
      AND content_revision = ? AND archived_at IS NULL`);
    if (cards.some(c => !current.get(projectId, c.cardId, c.from, c.revision))) throw Error(BOARD_CHANGE_STALE);
    const ids = cards.map(c => c.cardId);
    if (store.projectQueue(projectId).state === 'running' || busyCards(db, new Set(ids)) ||
        db.prepare(`SELECT 1 FROM workflows w, json_each(w.card_ids_json) c WHERE w.project_id = ?
          AND w.state IN ('running','paused') AND c.value IN (${ids.map(() => '?').join(',')}) LIMIT 1`)
          .get(projectId, ...ids)) throw Error(BOARD_CHANGE_BUSY);

    const first = cards[0]!;
    if (action === 'move') {
      // Reuse the local bulk path: append in the preview order, record each real column
      // transition, increment each affected revision once and never start an agent.
      inTeamWords(() => store.bulkUpdateCards({ projectId, action: 'move', columnId, cardIds: ids,
        expectedRevisions: Object.fromEntries(cards.map(c => [c.cardId, c.revision])) }));
    } else {
      const order = db.prepare(`SELECT id FROM cards WHERE project_id = ? AND column_id = ? AND archived_at IS NULL
        ORDER BY position, created_at, id`).all(projectId, columnId) as Array<{ id: string }>;
      const index = order.findIndex(row => row.id === first.cardId);
      if (index < 0 || order[index + (action === 'up' ? -1 : 1)]?.id !== cards[1]!.cardId)
        throw Error(BOARD_CHANGE_STALE);
      // Local and remote reorders change only position. A content revision change
      // would invalidate the team's saved evidence even though the work is unchanged.
      store.reorderCard({ id: first.cardId, direction: action });
    }
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, 'board_positions', ?, ?, ?, ?)`)
      .run(workspaceId, mutationId, actor.id, projectId, first.cardId, payload, first.revision, receipt.cards[0]!.revision, now);
    return { ...receipt, repeated: false };
  }).immediate();
}
