import type { TeamMember } from './team-workspace';
import type { StudioStore } from './store';
import { busyCards } from './team-coordination';
import { assertNoTeamMemberRun, requireTeamProjectCapability } from './team-workspace';

export interface CardCommand {
  workspaceId: string; projectId: string; expectedMemberId: string; cardId: string; expectedRevision: number; mutationId: string;
}

/**
 * Changes one setting of one team card. A lost reply repeats the receipt, and an outdated view or an active run
 * refuses the change before `apply` is called. The revision moves on, so a start prepared with the earlier setting is refused too.
 */
export function runCardCommand(store: StudioStore, credential: string, change: CardCommand,
  { command, payload, reused, busy }: { command: string; payload: string; reused: string; busy: string },
  apply: (actor: TeamMember, at: string) => void): { revision: number; repeated: boolean } {
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision, mutationId } = change;
  const db = store.db;
  return db.transaction(() => {
    const actor = requireTeamProjectCapability(db, credential, projectId, 'manage_task');
    if (actor.workspaceId !== workspaceId || actor.id !== expectedMemberId) throw Error('Team action is not permitted.');
    const previous = db.prepare(`SELECT actor_id, project_id, card_id, command, payload_json, base_revision, committed_revision
      FROM team_card_commands WHERE workspace_id = ? AND mutation_id = ?`).get(workspaceId, mutationId) as { actor_id: string; project_id: string;
        card_id: string; command: string; payload_json: string; base_revision: number; committed_revision: number } | undefined;
    if (previous) {
      if (previous.actor_id !== actor.id || previous.project_id !== projectId || previous.card_id !== cardId || previous.command !== command
        || previous.payload_json !== payload || previous.base_revision !== expectedRevision) throw Error(reused);
      return { revision: previous.committed_revision, repeated: true };
    }
    const card = store.card(cardId);
    if (card.projectId !== projectId || card.archivedAt) throw Error('Team card is unavailable.');
    assertNoTeamMemberRun(db, cardId);
    if (busyCards(db, new Set([cardId]))) throw Error(busy);
    const revision = db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(cardId) as number;
    if (revision !== expectedRevision) throw Error('Card changed. Reload before applying this team action.');
    const at = new Date().toISOString();
    apply(actor, at);
    db.prepare('UPDATE cards SET content_revision = content_revision + 1, updated_at = ? WHERE id = ?').run(at, cardId);
    db.prepare(`INSERT INTO team_card_commands (workspace_id, mutation_id, actor_id, project_id, card_id,
      command, payload_json, base_revision, committed_revision, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(workspaceId, mutationId, actor.id, projectId, cardId, command, payload, revision, revision + 1, at);
    return { revision: revision + 1, repeated: false };
  }).immediate();
}
