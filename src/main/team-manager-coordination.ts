import { conflictBlocks, readConflict } from './team-conflict';
import { rulesFor } from './team-decision-topics';
import type { TeamManagerCoordinationOverview, TeamManagerGroupStatus } from '../shared/team-manager-coordination';
import type { TeamAgentBase } from '../shared/team-agent-setup';
import { isAdviceProgram } from '../shared/advice';
import { validManagerJointChecks } from '../shared/team-manager-joint-checks';
import { jointResultRequest } from './team-joint-results';
import { readWorkAreas } from './team-work-areas';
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
  modelAvailable: boolean, hosted = false, includeChecks = false, now = Date.now(), includeAreas = false, includePoints = true, includePairs = true): TeamManagerCoordinationOverview {
  return store.db.transaction(() => {
    const actor = requireTeamProjectCapability(store.db, credential, projectId, 'read');
    const { workspaceId } = actor;
    const canManage = (actor.role === 'owner' || actor.role === 'admin')
      && teamMemberHasProjectCapability(store.db, actor.id, projectId, 'accept_plan');
    const manager = canManage && actor.role === 'owner' && modelAvailable ? readTeamManagerSettings(store, credential) : null;
    const readsCode = teamMemberHasProjectCapability(store.db, actor.id, projectId, 'read_code');
    const canAnalyze = isAdviceProgram(manager?.agentKind) && manager?.agentEnabled === true;
    const rows = store.db.prepare(`SELECT g.id, MIN(c.id) AS cardId,
      EXISTS (SELECT 1 FROM team_joint_check_status s WHERE s.group_id = g.id AND s.summary_json IS NOT NULL) AS shared
      FROM team_coordination_groups g
      JOIN team_coordination_cards link ON link.group_id = g.id JOIN cards c ON c.id = link.card_id AND c.project_id = g.project_id
      WHERE g.project_id = ? AND g.workspace_id = ? GROUP BY g.id ORDER BY g.updated_at DESC, g.id LIMIT 41`)
      .all(projectId, workspaceId) as { id: string; cardId: string; shared: number }[];
    const groups: TeamManagerGroupStatus[] = [];
    let base: TeamAgentBase | undefined;
    let rules: ReturnType<typeof rulesFor> | undefined;
    const currentBase = () => base ??= overviewBase(store, projectId, hosted);
    for (const row of rows.slice(0, 40)) {
      const group = coordinationForCard(store, row.cardId);
      if (!group || group.id !== row.id) continue;
      const cardIds = group.cards.map((card) => card.id);
      const expectedCards = Object.fromEntries(group.cards.flatMap((card) =>
        card.revision === undefined ? [] : [[card.id, card.revision]]));
      const status = managerGroupResult(store.db, group, currentBase, readsCode);
      const item: TeamManagerGroupStatus = { groupId: group.id, revision: group.revision, agreement: group.agreement, cardIds,
        expectedCards, expectedMessages: group.messages.length, stale: group.stale,
        locked: busyCards(store.db, new Set(cardIds)), ...(group.check && readsCode ? { check: group.check } : {}), ...status };
      if (item.check?.kind === 'join-point' && !includePoints) {
        // Old clients can still read the other pairs without mistaking this one for a JSON field check.
        const { check: _check, combinedTest: _test, ...safe } = item;
        groups.push({ ...safe, locked: true, state: 'blocked', detail: 'Aktualisiere Branchloom für diese Anschlussprüfung.',
          runs: item.runs.map(({ digest: _digest, ...run }) => run) });
        continue;
      }
      if (includeChecks && readsCode && row.shared && !item.locked && !item.stale && !status.combinedTest &&
        status.state === (group.check ? 'passed' : 'unchecked')) {
        try {
          // Recheck the live contributions, their permissions and the exact fingerprint once per group.
          const view = jointResultRequest(store, credential, projectId, hosted, { workspaceId, memberId: actor.id,
            action: 'status', groupId: group.id, revision: group.revision }, now, { group, status, base: currentBase });
          if ('report' in view && view.report && view.checkStatus?.summary) {
            const checks = { commit: view.report.commit, reportSharedAt: view.report.sharedAt,
              outcome: view.report.outcome, status: view.checkStatus };
            if (validManagerJointChecks(checks, !!group.check)) item.sharedChecks = checks;
          }
        } catch { /* Missing, outdated or inaccessible reports never carry over from an earlier read. */ }
      }
      if (includePairs && includePoints && readsCode && !item.stale && group.messages.some(message => message.kind === 'answer' && message.text.startsWith('COUNTER '))) {
        const current = readConflict(store.db, projectId, group.id, rules ??= rulesFor(store.db, projectId));
        if (current) item.conflict = current.conflict;
        else if (conflictBlocks(store.db, row.cardId)) {
          item.stale = true;
          item.state = 'blocked';
          item.detail = 'Die Karten haben sich geändert. Prüft die Absprache vor dem nächsten Lauf.';
          delete item.combinedTest;
          delete item.sharedChecks;
        }
      }
      groups.push(item);
    }
    return { workspaceId, projectId, canManage, canAnalyze, truncated: rows.length > 40,
      ...(includeAreas ? { workAreas: readWorkAreas(store, actor, projectId, now) } : {}),
      proposals: detectManagerRelations(store, projectId), groups };
  })();
}
