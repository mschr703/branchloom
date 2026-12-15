import type { TeamManagerCheck } from './team-manager-coordination';

export type RepairScope = { workspaceId: string; memberId: string; projectId: string; cardId: string };
export type RepairStop = RepairScope & { permitId: string };
export type RepairTarget = RepairScope & { groupId: string; revision: number };
export type RepairWindow = RepairTarget & {
  action: 'permit' | 'revoke'; previousId: string | null; minutes?: number; seal: string;
};
export type RepairAuthorization = RepairTarget & {
  permitId: string; sourceId: string; agentId: string | null; minutes: number;
  profile?: Pick<import('./types').AgentPreset, 'id' | 'name' | 'model' | 'args' | 'command'>;
};
export type RepairReservation = RepairTarget & {
  action: 'reserve'; permitId: string; sourceId: string; peerId: string; deviceId: string;
  mutationId: string; digest: string;
};
export type RepairRequest = RepairWindow | RepairReservation | (RepairScope & { action: 'inspect'; deviceId: string });

export type RepairEvidence = {
  sourceId: string; peerId: string; digest: string; base: string; missing: string[];
};
export type RepairStatus = RepairTarget & {
  check: TeamManagerCheck; canManage: boolean; seal: string; recordsRevision: number;
  phase: 'off' | 'ready' | 'spent' | 'revoked' | 'expired' | 'stale' | 'running' | 'stopping' | 'stopped' | 'corrected';
  permitId: string | null; expiresAt: string | null; serverTime: string;
  /** Only the device that delivered the latest records may receive the hashed field diff. */
  finding: 'pending' | 'passed' | 'manual' | 'mismatch';
  localSourceId: string | null; evidence: RepairEvidence | null;
  correctionId: string | null; originalId: string | null; peerId: string | null;
};
export type RepairActivity = RepairScope & {
  phase: 'waiting' | 'running' | 'reporting' | 'stopping' | 'corrected' | 'stopped' | 'review' | 'unconfirmed' | 'verified';
  agentId: string | null; sourceId: string; permitId: string; expiresAt: string;
  changedValues?: number; runId?: string;
};
export type RepairView = { status: Omit<RepairStatus, 'evidence'> | null; activity: RepairActivity | null };
export const REPAIR_MINUTES = [5, 15, 30] as const;
