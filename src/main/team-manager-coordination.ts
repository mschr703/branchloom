import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../shared/team-manager-coordination';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import type { StudioStore } from './store';
import { resolveTeamAgentBase } from './team-agent-base';
import { readTeamResultFile } from './team-result-file';
import { busyCards, coordinationForCard } from './team-coordination';
import { detectManagerRelations } from './team-manager-relations';
import { managerGroupResult } from './team-manager-results';
import { readTeamManagerSettings } from './team-manager-settings';
import { requireTeamProjectCapability, teamMemberHasProjectCapability } from './team-workspace';

// Display only. Never reuse this for a start, a move or a file transfer. Keep the last Git-verified
// host commit only while HEAD still names the same object. Packed refs and gitfiles go back to Git.
const verified = new WeakMap<StudioStore, { projectId: string; root: string; base: TeamAgentBase; until: number }>();
function unchanged(root: string, commit: string | null) {
  try {
    const head = readTeamResultFile(root, '.git/HEAD');
    if (!Buffer.isBuffer(head)) return false;
    const value = head.toString('utf8').trimEnd();
    if (value === commit) return true;
    const ref = /^ref: (refs\/heads\/[a-zA-Z0-9._/-]{1,512})$/.exec(value)?.[1];
    if (!ref) return false;
    const bytes = readTeamResultFile(root, '.git/' + ref);
    return Buffer.isBuffer(bytes) && bytes.toString('utf8').trimEnd() === commit;
  } catch { return false; }
}

function overviewBase(store: StudioStore, projectId: string, hosted: boolean) {
  const root = store.project(projectId).path;
  const last = verified.get(store);
  if (last?.projectId === projectId && last.root === root && last.until > Date.now() && unchanged(root, last.base.commit)) return last.base;
  const base = resolveTeamAgentBase(store, projectId, hosted);
  if (base.kind === 'host') verified.set(store, { projectId, root, base, until: Date.now() + 60_000 });
  else verified.delete(store);
  return base;
}

/** Pure read path. No profile invocation, automatic plan changes or access to another person's checkout. */
export function teamManagerCoordination(store: StudioStore, credential: string, projectId: string,
  modelAvailable: boolean, hosted = false): TeamManagerCoordinationOverview {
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
    let base: TeamAgentBase | undefined;
    const currentBase = () => base ??= overviewBase(store, projectId, hosted);
    for (const row of rows.slice(0, 40)) {
      const group = coordinationForCard(store, row.cardId);
      if (!group || group.id !== row.id) continue;
      const cardIds = group.cards.map((card) => card.id);
      const expectedCards = Object.fromEntries(group.cards.flatMap((card) =>
        card.revision === undefined ? [] : [[card.id, card.revision]]));
      groups.push({ groupId: group.id, revision: group.revision, agreement: group.agreement, cardIds,
        expectedCards, expectedMessages: group.messages.length, stale: group.stale,
        locked: busyCards(store.db, new Set(cardIds)), ...(group.check ? { check: group.check } : {}),
        ...managerGroupResult(store.db, group, currentBase) });
    }
    return { workspaceId, projectId, canManage, canAnalyze, truncated: rows.length > 40,
      proposals: detectManagerRelations(store, projectId), groups };
  })();
}
