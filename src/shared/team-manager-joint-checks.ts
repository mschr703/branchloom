import { validJointCheckStatus, type JointCheckSummary } from './team-joint-check-status';
import type { JointReport } from './team-joint-result';

// Legacy clients reject unknown manager fields. Opt in on this read only.
export const MANAGER_CHECKS_ACCEPT = 'application/json; branchloom-manager-checks=1';

export interface ManagerJointChecks {
  commit: string;
  outcome: JointReport['outcome'];
  reportSharedAt: string;
  status: { revision: number; sharedAt: string; summary: JointCheckSummary };
}

export function validManagerJointChecks(value: unknown, fields: boolean): value is ManagerJointChecks {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).length !== 4 ||
    !['commit', 'outcome', 'reportSharedAt', 'status'].every(key => Object.hasOwn(value, key))) return false;
  const { commit, outcome, reportSharedAt, status } = value as Record<string, unknown>;
  return typeof commit === 'string' && /^(?:[a-f0-9]{40}|[a-f0-9]{64})$/.test(commit) && !/^0+$/.test(commit)
    && (fields ? outcome === 'fields-passed' || outcome === 'fields-failed' : outcome === 'assembled')
    && typeof reportSharedAt === 'string' && reportSharedAt.length === 24 && Number.isFinite(Date.parse(reportSharedAt))
    && new Date(reportSharedAt).toISOString() === reportSharedAt && validJointCheckStatus(status)
    && !!status.summary && !!status.sharedAt && reportSharedAt <= status.sharedAt;
}
