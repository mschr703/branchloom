import type { DeviceManagerScope } from './device-manager';
import type { TeamSpecialistRole, TeamSpecialistTask } from './team-manager-specialists';
import type { CodexTokenUsage } from './usage';

export const followupMinutes = 15;
export const automaticDailyLimit = 2;
export type FollowupRole = TeamSpecialistRole;
export type FollowupFocus = NonNullable<TeamSpecialistTask['focus']>;
export type FollowupScope = DeviceManagerScope & { viewId: string };
export type FollowupAction =
  | { action: 'inspect' | 'stop' | 'suspend' }
  | { action: 'arm'; approval: string; confirmed: true; role: FollowupRole; minutes: 15; attempts: 1 | 2; taskId?: string }
  | { action: 'poll'; permit: string }
  | { action: 'ask'; approval: string; confirmed: true };
export type FollowupRequest = FollowupScope & FollowupAction;

export interface FollowupSource {
  role: FollowupRole;
  focus: FollowupFocus;
  trigger: 'title' | 'label';
  cardId: string;
  title: string;
  revision: number;
  sequence: number;
  runId: string;
  occurredAt: string;
  grouped: boolean;
}
export interface FollowupOpinion extends FollowupSource {
  /** Local attribution, not an acceptance decision or evidence that the underlying issue is fixed. */
  recheckOf?: string;
  automatic: boolean;
  observation: string;
  question: string;
  finishedAt: string;
  tokens?: CodexTokenUsage;
}
export interface FollowupView extends FollowupScope {
  managerId: string;
  managerRevision: number;
  assignmentId?: string;
  assignmentRevision?: number;
  attempts: number;
  limit: number;
  automaticAttempts: number;
  delegation?: import('./manager-delegation').DelegationState;
  profiles: { role: FollowupRole; name: string; kind: import('./types').AgentPreset['kind']; model: string | null; criteria: string[]; guidance?: string }[];
  offers: (FollowupSource & { approval: string })[];
  opinions: FollowupOpinion[];
  approval?: string;
  recheck?: { taskId: string; title: string; role: FollowupRole; sourceRunId: string; expiresAt: number; approval: string };
  window?: { permit: string; role: FollowupRole; remaining: number; expiresAt: number; taskId?: string };
}
