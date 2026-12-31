import { createHash } from 'node:crypto';
import { deviceManagerErrors, deviceManagerFailure, type DeviceManagerScope } from '../shared/device-manager';
import { isTeamSilence, teamOutage } from '../shared/team-outage';
import { whiteboardManagerChanged, type TeamWhiteboardManager, type WhiteboardManagerMissing, type WhiteboardManagerState } from '../shared/team-whiteboard-ai';
import type { AgentPreset } from '../shared/types';
import type { DeviceManagerService } from './device-manager';
import type { StudioStore } from './store';
import type { TeamRemoteClient } from './team-remote-client';
import { planningProfile } from './project-planning-profile';
import { projectPauseRequested } from './project-pause';
import { advisorLabel, isTextAdvisor } from './text-advisor';

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
type Binding = { agent: AgentPreset; display: TeamWhiteboardManager; missing?: undefined };
type Missing = { missing: WhiteboardManagerMissing };
export type WhiteboardManagerSource = {
  store: StudioStore;
  remote: Pick<TeamRemoteClient, 'workspace' | 'checkoutSession' | 'board'>;
  manager: Pick<DeviceManagerService, 'settings'>;
};

/** Host bindings are loopback-only. Cloud settings are verified on the current device by the manager service. */
async function resolve(source: WhiteboardManagerSource, input: DeviceManagerScope): Promise<Binding | Missing> {
  const {store, remote, manager} = source;
  const {projectId, workspaceId, memberId} = input;
  if (![projectId,workspaceId,memberId].every(id => typeof id === 'string' && uuid.test(id))) throw new Error('Invalid manager scope.');
  const session = await remote.checkoutSession(workspaceId);
  if (session.memberId !== memberId || !session.fingerprint) return { missing: 'rights' };
  const {member, projects} = await remote.workspace(workspaceId, session);
  const matches = projects.filter(project => project.id === projectId);
  const project = matches[0];
  if (member.id !== memberId || member.workspaceId !== workspaceId || member.revokedAt !== null ||
      (member.role !== 'owner' && member.role !== 'admin') || matches.length !== 1 || !project || project.archived ||
      !project.canAcceptPlan || !project.canManageTask || !project.canStartAgent) return { missing: 'rights' };
  if (projectPauseRequested(store, projectId)) return { missing: 'paused' };
  const scope = { projectId, team: { workspaceId, expectedMemberId: memberId } };
  let failure: unknown;
  const {profile, profileUnavailable} = await planningProfile(store, scope, remote, {
    settings: target => manager.settings(target).catch(reason => { failure = reason; throw reason; }),
  });
  // Never reuse a saved planning override, the ideas agent or the local workflow.
  if (!profile || (profile.origin !== 'team' && profile.origin !== 'device')) {
    if (!failure) return { missing: profileUnavailable ? 'unusable' : 'none' };
    if (deviceManagerFailure(failure).message !== deviceManagerErrors.denied) throw new Error(teamOutage(''));
    // The manager service refuses a paused project with the same code as missing rights.
    const board = await remote.board({ workspaceId, projectId });
    return { missing: board.projectPauseState === 'active' ? 'rights' : 'paused' };
  }
  const agent = { ...store.agent(profile.agentId), model: profile.model };
  if (!isTextAdvisor(agent)) return { missing: 'unusable' };
  const current = await remote.checkoutSession(workspaceId, session);
  if (current.memberId !== memberId || current.fingerprint !== session.fingerprint) return { missing: 'unreachable' };
  if (projectPauseRequested(store,projectId)) return { missing: 'paused' };
  const key = createHash('sha256').update(JSON.stringify([session.fingerprint,profile.key])).digest('hex');
  return { agent, display: { name:agent.name, kind:agent.kind, model:agent.model, effort:profile.effort, key } };
}

export async function whiteboardManager(source: WhiteboardManagerSource, input: DeviceManagerScope): Promise<WhiteboardManagerState> {
  try {
    const result = await resolve(source, input);
    return result.missing ? { manager: null, missing: result.missing } : { manager: result.display };
  } catch (reason) {
    return { manager: null, missing: deviceManagerFailure(reason).message === deviceManagerErrors.denied ? 'rights' : 'unreachable' };
  }
}

export async function requireWhiteboardManager(source: WhiteboardManagerSource | undefined,
  input: DeviceManagerScope, key: string) {
  // Without an answer nobody knows of another manager, so nothing claims one.
  const result = source && await resolve(source, input).catch(reason => { if (isTeamSilence(reason)) throw reason; return null; });
  if (!result || result.missing || result.display.key !== key) throw new Error(whiteboardManagerChanged);
  return { agent:result.agent, effort:result.display.effort, model:advisorLabel(result.agent) };
}
