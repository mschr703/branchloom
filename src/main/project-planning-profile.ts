import { createHash } from 'node:crypto';
import type { PlanningProfile, PlanningProfileGap, PlanningScope } from '../shared/project-planning';
import { deviceManagerEfforts } from '../shared/device-manager';
import type { AgentPreset, ColumnEffort } from '../shared/types';
import { conversationProfile } from './conversation-agent';
import type { DeviceManagerService } from './device-manager';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { isTextAdvisor } from './text-advisor';

type Preferred = { profile?: PlanningProfile; profileUnavailable?: boolean; profileGap?: PlanningProfileGap };
type Choice = {
  agentId: string | null; model?: string | null; effort?: ColumnEffort | null; revision?: number;
};
const unavailable: Preferred = { profileUnavailable: true };
const missing = (profileGap: PlanningProfileGap): Preferred => ({ profileUnavailable: true, profileGap });
const identity = ({ projectId, team }: PlanningScope) => [projectId, team?.workspaceId, team?.expectedMemberId];
const settingKey = (scope: PlanningScope) => 'planning-profile/' + JSON.stringify(identity(scope));

/** Board and ideas share this opt-in fallback on this device. It never changes team or workflow settings. */
export function rememberPlanningProfile(store: StudioStore, scope: PlanningScope, agentId: string) {
  store.db.prepare('INSERT INTO settings(key,value_json) VALUES (?,?) ON CONFLICT(key) DO UPDATE SET value_json=excluded.value_json')
    .run(settingKey(scope), JSON.stringify(agentId));
}

/** Call only after a scoped inventory read. Never resolve a remote host's agent ID against local profiles. */
export async function planningProfile(store: StudioStore, scope: PlanningScope,
  remote: Partial<Pick<TeamRemoteClient, 'checkoutSession'>>, manager?: Pick<DeviceManagerService, 'settings'>): Promise<Preferred> {
  const { projectId, team } = scope;
  function resolve(origin: PlanningProfile['origin'], choice: Choice, expected?: Pick<AgentPreset, 'name' | 'model'>,
    assignment?: [string, number | undefined]): Preferred {
    const agent = store.agents().find(item => item.id === choice.agentId);
    if (!agent || !isTextAdvisor(agent)) return choice.agentId ? missing({ origin, agentId: choice.agentId }) : unavailable;
    if (expected && (expected.model !== agent.model || expected.name !== agent.name)) return unavailable;
    const model = choice.model ?? agent.model;
    const effort = choice.effort ?? (origin === 'saved' || origin === 'ideas' ? 'low' : null);
    if (!isTextAdvisor({ ...agent, model })) return unavailable;
    if (effort === 'max' || effort === 'ultra' || (effort !== null && !deviceManagerEfforts.includes(effort)) || (effort === 'xhigh' && !model && agent.kind === 'codex'))
      return missing({ origin, agentId: agent.id, level: effort });
    const key = createHash('sha256').update(JSON.stringify([identity(scope), origin, agent, model, effort, choice.revision, assignment])).digest('hex');
    return { profile: { origin, agentId: agent.id, model, effort, key } };
  }
  function withFallback(managerChoice: Preferred): Preferred {
    if (managerChoice.profile) return managerChoice;
    const saved = store.db.prepare('SELECT value_json FROM settings WHERE key=?').pluck().get(settingKey(scope));
    if (typeof saved === 'string') {
      const own = resolve('saved', { agentId: JSON.parse(saved) });
      // The manager was chosen first. A remembered profile that is missing as well does not hide why.
      return own.profile || !managerChoice.profileUnavailable ? { ...managerChoice, ...own } : managerChoice;
    }
    if (!managerChoice.profileUnavailable && scope.source === 'ideas') {
      // Only a deliberate ideas override is scoped to this project and membership.
      const { overrideId } = conversationProfile(store, { projectId, team, role: 'ideas' });
      if (overrideId) return resolve('ideas', { agentId: overrideId });
    }
    return managerChoice;
  }
  if (!team) {
    const workflow = store.workflowAgentSettings();
    if (workflow.agentId) return withFallback(resolve('workflow', workflow));
  } else {
    const { workspaceId, expectedMemberId: memberId } = team;
    const local = store.db.prepare('SELECT 1 FROM team_projects WHERE project_id=? AND workspace_id=?')
      .get(projectId, workspaceId);
    if (local) {
      const session = await remote.checkoutSession?.(workspaceId, undefined, true);
      if (session?.memberId !== memberId) return unavailable;
      const host = store.db.prepare("SELECT 1 FROM team_members WHERE workspace_id=? AND id=? AND role IN ('owner','admin') AND revoked_at IS NULL")
        .get(workspaceId, memberId);
      if (!host) return unavailable;
      const choice = store.db.prepare('SELECT agent_id AS agentId, model, effort, revision FROM team_manager_settings WHERE workspace_id=?')
        .get(workspaceId) as Choice | undefined;
      if (choice?.agentId) return withFallback(resolve('team', choice));
    } else {
      // Only a verified owner or an active deputy has a device manager. Other project
      // admins may still have a planning profile they explicitly saved themselves.
      const settings = await manager?.settings({ projectId, workspaceId, memberId }).catch(() => undefined);
      if (settings) {
        if (settings.workspaceId !== workspaceId || settings.memberId !== memberId || settings.projectId !== projectId ||
            (settings.deputy && (!settings.deputy.active || settings.deputy.deputyId !== memberId ||
              settings.deputy.expiresAt <= Date.now()))) return unavailable;
        if (settings.agentId) {
          const profile = settings.profiles.find(item => item.id === settings.agentId);
          if (!profile) return withFallback(missing({ origin: 'device', agentId: settings.agentId }));
          if (settings.effort && !profile.efforts?.includes(settings.effort))
            return withFallback(missing({ origin: 'device', agentId: profile.id, level: settings.effort }));
          return withFallback(resolve('device', settings, profile,
            settings.deputy ? [settings.deputy.id, settings.assignmentRevision] : undefined));
        }
      }
    }
  }
  return withFallback({});
}
