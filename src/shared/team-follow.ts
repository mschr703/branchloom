import type { AgentPreset } from './types';
import type { FollowScope, FollowStatus } from './team-follow-start';

export type FollowProject = Omit<FollowScope, 'cardId'>;
export type FollowActivity = FollowScope & {
  permitId: string; runId?: string; expiresAt: string;
  phase: 'waiting' | 'dispatching' | 'running' | 'reporting' | 'stopping' | 'stopped' | 'failed' | 'succeeded' | 'unconfirmed';
};
export type FollowView = { status: FollowStatus | null; local: FollowActivity | null };
export type FollowConsent = FollowScope & {
  seal: string; sourceId: string; profile: AgentPreset; model?: string; minutes: number; confirmed: true;
};
export type FollowStop = FollowScope & { permitId: string };
export type { FollowScope };
