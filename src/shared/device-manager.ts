import type { DeviceManagerCard } from './device-manager-cli';
import type { TeamManagerProposal, TeamManagerScope } from './team-manager-coordination';

/** Expected identity is a precondition. Main authenticates it independently for every request. */
export interface DeviceManagerScope extends TeamManagerScope {
  memberId: string;
}

export interface DeviceManagerSettings extends DeviceManagerScope {
  agentId: string | null;
  revision: number;
  profiles: Array<{ id: string; name: string; model: string | null }>;
  attempts: number;
  limit: number;
}

export interface SaveDeviceManager extends DeviceManagerScope {
  agentId: string | null;
  expectedRevision: number;
}

export interface DeviceManagerRequest extends DeviceManagerScope {
  question: string;
}

export interface DeviceManagerPreview extends DeviceManagerSettings {
  question: string;
  cards: DeviceManagerCard[];
  truncated: boolean;
  bytes: number;
  approval: string;
}

export interface StartDeviceManager extends DeviceManagerRequest {
  approval: string;
  confirmed: true;
}

/** All references are real card IDs resolved by Main from the confirmed numbered projection. */
export interface DeviceManagerAnswer extends DeviceManagerScope {
  answer: string;
  references: string[];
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
