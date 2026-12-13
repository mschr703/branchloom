import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../shared/team-manager-coordination';
import type { StudioStore } from './store';
import { busyCards, coordinationForCard } from './team-coordination';
import { detectManagerRelations } from './team-manager-relations';
import { managerGroupResult } from './team-manager-results';
import { readTeamManagerSettings } from './team-manager-settings';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

/** Pure read path. No profile invocation, automatic plan changes or access to another person's checkout. */
export function teamManagerCoordination(store: StudioStore, credential: string, projectId: string,
  modelAvailable: boolean): TeamManagerCoordinationOverview {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
    const { workspaceId } = actor;
    const canManage = (actor.role === 'owner' || actor.role === 'admin')
      && teamMemberHasProjectCapability(store.db, actor.id, projectId, 'accept_plan');
    const manager = canManage && actor.role === 'owner' && modelAvailable ? readTeamManagerSettings(store, credential) : null;
    const canAnalyze = manager?.agentKind === 'codex' && manager.agentEnabled === true;
    const rows = store.db.prepare(`SELECT g.id, MIN(c.id) AS cardId FROM team_coordination_groups g
      JOIN team_coordination_cards link ON link.group_id = g.id JOIN cards c ON c.id = link.card_id AND c.project_id = g.project_id
      WHERE g.project_id = ? AND g.workspace_id = ? GROUP BY g.id ORDER BY g.updated_at DESC, g.id LIMIT 41`)
      .all(projectId, workspaceId) as { id: string; cardId: string }[];
    const groups: TeamManagerGroupStatus[] = [];
    for (const row of rows.slice(0, 40)) {
      const group = coordinationForCard(store, row.cardId);
      if (!group || group.id !== row.id) continue;
      const cardIds = group.cards.map((card) => card.id);
      const expectedCards = Object.fromEntries(group.cards.flatMap((card) =>
        card.revision === undefined ? [] : [[card.id, card.revision]]));
      groups.push({ groupId: group.id, revision: group.revision, agreement: group.agreement, cardIds,
        expectedCards, expectedMessages: group.messages.length, stale: group.stale,
        locked: busyCards(store.db, new Set(cardIds)), ...(group.check ? { check: group.check } : {}),
        ...managerGroupResult(store.db, group) });
    }
    return { workspaceId, projectId, canManage, canAnalyze, truncated: rows.length > 40,
      proposals: detectManagerRelations(store, projectId), groups };
  })();
}
