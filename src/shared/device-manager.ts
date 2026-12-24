import { claudeCause } from './claude-failures';
import type { DeviceManagerCard, DeviceManagerDescription } from './device-manager-cli';
import type { DelegationState } from './manager-delegation';
import type { TeamManagerProposal, TeamManagerScope } from './team-manager-coordination';

/** What both isolated programs accept. A model of Codex may advertise fewer levels. */
export const deviceManagerEfforts = ['low', 'medium', 'high', 'xhigh'] as const;
export type DeviceManagerEffort = typeof deviceManagerEfforts[number];
/** Somebody who chooses Extra High expects a longer wait, not an error after the usual time. */
export const answerTime = (effort?: DeviceManagerEffort | null) => effort === 'xhigh' ? 240_000 : 90_000;

/** Expected identity is a precondition. Main authenticates it independently for every request. */
export interface DeviceManagerScope extends TeamManagerScope {
  memberId: string;
}

export interface DeviceManagerSettings extends DeviceManagerScope {
  delegation?: DelegationState;
  agentId: string | null;
  effort?: DeviceManagerEffort;
  deputy?: import('./team-manager-deputy').DeputyAssignment;
  /** Acceptance changes when a deputy moves the same assignment between devices. */
  assignmentRevision?: number;
  revision: number;
  profiles: Array<{ id: string; name: string; kind: import('./types').AgentPreset['kind']; model: string | null; efforts?: DeviceManagerEffort[]; role?: import('./types').AgentRole }>;
  attempts: number;
  limit: number;
}

export interface SaveDeviceManager extends DeviceManagerScope {
  delegation?: Pick<DelegationState, 'revision' | 'policy'> & { confirmed: true };
  agentId: string | null;
  /** Omit to keep the current profile's setting. Null explicitly restores the CLI default. */
  effort?: DeviceManagerEffort | null;
  effortModel?: string;
  expectedRevision: number;
  assignmentId?: string;
  assignmentRevision?: number;
}

export interface ManagerFocus { cardId: string; revision: number }

export interface DeviceManagerRequest extends DeviceManagerScope {
  focus?: ManagerFocus;
  /** Private reference to the selected team event stream. Never part of the model question. */
  runId?: string;
  agentQuestion?: import('./manager-agent-question').AgentQuestionAdvice;
  question: string;
  /** Read the approved descriptions of the cards that fit. The answer then stays with this person. */
  descriptions?: true;
}

export interface DeviceManagerPreview extends DeviceManagerSettings {
  memory?: import('./manager-memory').ManagerFact[];
  delegationBlocked?: boolean;
  focus?: ManagerFocus;
  runId?: string;
  agentQuestion?: import('./manager-agent-question').AgentQuestionAdvice;
  agentQuestionText?: string;
  /** Device-side binding for a focused preview. Never sent to a specialist or a model. */
  focusSources?: ManagerFocus[];
  question: string;
  cards: DeviceManagerCard[];
  /** Every text that goes along. */
  descriptions?: DeviceManagerDescription[];
  /** Asked for, but this team service does not hand them over. */
  descriptionsUnavailable?: true;
  truncated: boolean;
  bytes: number;
  specialists?: import('./team-manager-specialists').TeamSpecialistOffer[];
  specialistDecision?: string;
  approval: string;
}

export interface StartDeviceManager extends DeviceManagerRequest {
  approval: string;
  confirmed: true;
  specialistApprovals?: string[];
  specialistDecision?: string;
}

/** All references are real card IDs resolved by Main from the confirmed numbered projection. */
export interface DeviceManagerAnswer extends DeviceManagerScope {
  delegation?: DelegationState;
  runId?: string;
  answer: string;
  /** Not everyone in the project may open the texts behind it. It must not be passed on. */
  usesDescriptions?: true;
  draft?: { kind: 'before' | 'supplement'; text: string } & (ManagerFocus | { cardId?: never; revision?: never });
  /** A partial or ambiguous source set needs a user choice, even if the model picked a number. */
  targetChoices?: ManagerFocus[];
  /** Private usage of the final call only. Absent when the CLI supplied no valid receipt. */
  managerTokens?: import('./usage').CodexTokenUsage;
  references: string[];
  specialists?: import('./team-manager-specialists').TeamSpecialistReply[];
  proposals: TeamManagerProposal[];
  attempts: number;
  limit: number;
}

export const deviceManagerErrors = {
  denied: 'DEVICE_MANAGER_DENIED',
  changed: 'DEVICE_MANAGER_CHANGED',
  input: 'DEVICE_MANAGER_INPUT',
  limit: 'DEVICE_MANAGER_LIMIT',
  cancelled: 'DEVICE_MANAGER_CANCELLED',
  timeout: 'DEVICE_MANAGER_TIMEOUT',
  busy: 'DEVICE_MANAGER_BUSY',
  empty: 'DEVICE_MANAGER_EMPTY',
  profile: 'DEVICE_MANAGER_PROFILE',
  unavailable: 'DEVICE_MANAGER_UNAVAILABLE',
  invalidAnswer: 'DEVICE_MANAGER_INVALID_ANSWER',
  stop: 'DEVICE_MANAGER_STOP',
  cleanup: 'DEVICE_MANAGER_CLEANUP',
} as const;

/** Keep only a known code. Anything else may carry submitted text or server details. */
export function deviceManagerFailure(reason: unknown): Error {
  if (reason instanceof Error) {
    const code = Object.values(deviceManagerErrors).find(value => reason.message === value);
    if (code) return new Error(code);
    // One of a few fixed sentences. Nothing that Claude Code wrote itself.
    if (claudeCause(reason.message)) return new Error(reason.message);
    if (reason.name === 'TeamRemoteAccessDeniedError' || reason.message === 'Team access was revoked or is unavailable.')
      return new Error(deviceManagerErrors.denied);
  }
  return new Error(deviceManagerErrors.unavailable);
}
