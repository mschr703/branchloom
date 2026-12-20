import type Database from 'better-sqlite3';
import { validJointCheckSummary, type JointCheckStatus } from '../shared/team-joint-check-status';
import type { JointOverview } from '../shared/team-joint-result';
import { JOINT_CHANGED, JOINT_DENIED, JOINT_INVALID } from './team-joint-files';

/** Called inside jointResultRequest after validating the account, all runs and current file permissions. */
export function jointCheckStatus(db: Database.Database, view: JointOverview, input: Record<string, unknown>, now: number) {
  const { groupId, report, fingerprint } = view;
  const sharing = input.action === 'share-checks';
  const modifying = sharing || input.action === 'withdraw-checks';
  if (!report || !fingerprint) {
    if (modifying) throw Error(JOINT_CHANGED);
    return;
  }
  const row = db.prepare(`SELECT revision, shared_at, summary_json FROM team_joint_check_status
    WHERE group_id=? AND fingerprint=? AND result_commit=?`).get(groupId, fingerprint, report.commit) as
    { revision: number; shared_at: string | null; summary_json: string | null } | undefined;
  const previous: JointCheckStatus = { revision: row?.revision ?? 0, sharedAt: row?.shared_at ?? null,
    summary: row?.summary_json ? JSON.parse(row.summary_json) : null };
  view.checkStatus = previous;
  if (!modifying) return;
  if (!view.owner || input.confirmed !== true) throw Error(JOINT_DENIED);
  if (input.fingerprint !== fingerprint || input.commit !== report.commit) throw Error(JOINT_CHANGED);
  const fields = ['workspaceId', 'projectId', 'memberId', 'groupId', 'revision', 'selection', 'action',
    'expectedRevision', 'confirmed', 'fingerprint', 'commit', ...(sharing ? ['summary'] : [])];
  if (Object.keys(input).some(k => !fields.includes(k)) || typeof input.expectedRevision !== 'number'
    || input.expectedRevision < 0 || !Number.isSafeInteger(input.expectedRevision)) throw Error(JOINT_INVALID);
  const summary = sharing ? input.summary : null;
  if (sharing && !validJointCheckSummary(summary, now)) throw Error(JOINT_INVALID);
  const encoded = sharing ? JSON.stringify(summary) : null;
  // A repeated acknowledgement is safe only while this exact change is still the last one.
  if (input.expectedRevision + 1 === previous.revision && encoded === row?.summary_json) return;
  if (previous.revision !== input.expectedRevision || encoded === (row?.summary_json ?? null)) throw Error(JOINT_CHANGED);
  const revision = previous.revision + 1;
  const sharedAt = sharing ? new Date(now).toISOString() : null;
  db.prepare(`INSERT INTO team_joint_check_status (group_id, fingerprint, result_commit, revision, shared_at, summary_json)
    VALUES (?,?,?,?,?,?) ON CONFLICT(group_id) DO UPDATE SET revision=excluded.revision,
    shared_at=excluded.shared_at, summary_json=excluded.summary_json, fingerprint=excluded.fingerprint,
    result_commit=excluded.result_commit`).run(groupId, fingerprint, report.commit, revision, sharedAt, encoded);
  view.checkStatus = { revision, sharedAt, summary: encoded ? JSON.parse(encoded) : null };
}
