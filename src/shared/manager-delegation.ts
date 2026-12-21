import type { TeamSpecialistRole } from './team-manager-specialists';

/** Project-local permission for read-only advice. It cannot authorize an edit or a launch on a card. */
export interface ManagerDelegation {
  roles: TeamSpecialistRole[];
  actions: ('question' | 'handoff')[];
  /** Count actual specialist starts. A monetary cap is unsupported and must never be treated as a call cap. */
  calls: number;
  seconds: number;
  /** Additional reviews per card and discipline over the rolling day. */
  repeats: number;
}

export interface DelegationState {
  revision: number;
  policy: ManagerDelegation | null;
  used: number;
  recent: Array<{ role: TeamSpecialistRole; action: ManagerDelegation['actions'][number];
    at: number; status: 'started' | 'answered' | 'stopped' | 'failed' | 'unknown' }>;
}

export function remainingDelegations(state: DelegationState | undefined) {
  if (!state?.policy || state.recent.some(entry => entry.status === 'started' || entry.status === 'unknown')) return 0;
  return Math.max(0, state.policy.calls - state.used);
}

export function validDelegation(value: ManagerDelegation) {
  const choices = (list: unknown, allowed: string[]) => Array.isArray(list) && list.length > 0 &&
    list.length <= allowed.length && new Set(list).size === list.length && Array.from(list).every(item => allowed.includes(item));
  return value && Object.keys(value).length === 5 && choices(value.actions, ['question', 'handoff']) &&
    choices(value.roles, ['design', 'disclosure']) && Number.isInteger(value.calls) && value.calls >= 1 && value.calls <= 5 &&
    [15, 30, 60, 90, 180].includes(value.seconds) && [0, 1, 2].includes(value.repeats);
}
