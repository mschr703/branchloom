import type { ReviewKind } from './design-review';
import type { LimitWait } from './usage-limit';

export const MAX_DEVICE_RUNS = 16;

export const ANSWER_PAUSE_MINUTES = { min: 1, max: 240 };

/** Why a run stays active although it waits longer than chosen: there is no proven way to continue it later. */
export type KeptRunningReason = 'agent' | 'one-shot' | 'route' | 'team' | 'changed' | 'draft' | 'conversation' | 'stop';

export interface AnswerWait {
  /** The later of the question and the last output. */
  silentSince: string;
  /** Null when no pause is planned for this run. */
  pauseAt: string | null;
  kept: KeptRunningReason | null;
}

/** 'review': a card before this one is still being tested or reviewed. 'studio': Roblox Studio is taken or its game is not open. */
export type SlotWaitReason = 'device' | 'project' | 'review' | 'studio';

export interface DeviceRunning {
  /** The local session, the check of a finished card, or the shared card for a team run of this device. */
  id: string;
  kind: 'session' | 'member' | 'review';
  /** What a check of a finished card looks at: the npm test runs, somebody reads its result, or somebody reads the design. */
  look?: 'npm' | ReviewKind;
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
  /** Set together with the question. */
  wait: AnswerWait | null;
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
  /** Only for a run: the card where it can be checked and continued. */
  cardId?: string;
  title: string;
  reason: 'approval' | 'manual' | 'review' | 'wireframe' | 'haltpoint' | 'user' | 'interrupted' | 'queue' | 'project' | 'answer' | 'limit';
  detail: string | null;
  since: string;
  /** Only for 'answer': the open question, the silence before the pause and the chosen minutes. */
  wait?: { questionId: string; askedAt: string; silentSince: string; minutes: number };
  /** Only for 'limit'. */
  limit?: LimitWait;
}

export interface DeviceProjectLimit {
  projectId: string;
  projectName: string;
  running: number;
  capacity: number;
  /** The smallest limit that takes effect here and where it comes from. */
  effective: { value: number; source: 'device' | 'project' | 'queue' };
}

/** Processes that are still there although this app no longer runs them. */
export interface DeviceLeftover {
  sessionId: string;
  projectId: string;
  projectName: string;
  cardId: string;
  title: string;
  /** The process of the run itself, proven by ID, start time and program. Otherwise only a hint. */
  certain: boolean;
  processes: Array<{ pid: number; program: string; startedAt: string }>;
}

export interface DeviceRunOverview {
  observedAt: string;
  limit: number | null;
  /** Pause after this many silent minutes with an open question. Null: never. */
  answerPauseMinutes: number | null;
  /** Continue by itself after a usage limit. */
  limitContinue: boolean;
  /** Keep this computer from falling asleep by itself while an agent works. */
  keepAwake: boolean;
  occupied: number;
  running: DeviceRunning[];
  waiting: DeviceWaiting[];
  paused: DevicePaused[];
  leftovers: DeviceLeftover[];
  /** Older paused entries beyond the shown ones. */
  morePaused: number;
  /** When a test of a card last started or ended. Views read their results again once this changes. */
  testedAt: string | null;
  projects: DeviceProjectLimit[];
}
