export const MAX_DEVICE_RUNS = 16;

export type SlotWaitReason = 'device' | 'project';

export interface DeviceRunning {
  /** The local session, or the shared card for a team run of this device. */
  id: string;
  kind: 'session' | 'member';
  projectId: string;
  workspaceId?: string;
  projectName: string | null;
  cardId: string;
  title: string | null;
  agentName: string | null;
  startedAt: string;
  /** A stop was requested. The slot stays taken until the process has ended. */
  stopping: boolean;
  lastOutputAt: string | null;
  /** Set only while exactly this run can still receive the answer. */
  question: { id: string; askedAt: string } | null;
}

/** 'step': earlier cards of a serial step. 'queue': the queue works on one card at a time. */
export type DeviceWaitReason = SlotWaitReason | 'step' | 'queue' | 'prerequisite' | 'retry' | 'integration';

export interface DeviceWaiting {
  id: string;
  kind: 'workflow' | 'queue';
  projectId: string;
  projectName: string;
  workflowId: string | null;
  cardId: string;
  title: string;
  reason: DeviceWaitReason;
  /** Recorded text for reasons that need more than their name. */
  detail: string | null;
  /** Place among the work that waits for a slot of this device, starting at 1. */
  position: number | null;
  since: string | null;
  /** Further cards behind this one in the same route or queue. */
  behind: number;
}

export interface DevicePaused {
  id: string;
  kind: 'workflow' | 'queue' | 'session' | 'project';
  projectId: string;
  projectName: string;
  /** Workflow or session, otherwise the project. */
  sourceId: string;
  title: string;
  reason: 'approval' | 'manual' | 'review' | 'wireframe' | 'haltpoint' | 'user' | 'interrupted' | 'queue' | 'project';
  detail: string | null;
  since: string;
}

export interface DeviceProjectLimit {
  projectId: string;
  projectName: string;
  running: number;
  capacity: number;
  /** The smallest limit that takes effect here and where it comes from. */
  effective: { value: number; source: 'device' | 'project' | 'queue' };
}

export interface DeviceRunOverview {
  observedAt: string;
  limit: number | null;
  occupied: number;
  running: DeviceRunning[];
  waiting: DeviceWaiting[];
  paused: DevicePaused[];
  /** Older paused entries beyond the shown ones. */
  morePaused: number;
  projects: DeviceProjectLimit[];
}
