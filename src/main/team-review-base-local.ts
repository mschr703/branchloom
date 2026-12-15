import type Database from 'better-sqlite3';
import type { JointOverview, JointProject, JointScope } from '../shared/team-joint-result';
import type { ReviewBaseSharing } from '../shared/team-review-base';
import { reviewBaseMessages } from '../shared/team-review-base';
import { jointMessage } from '../shared/team-joint-messages';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { COMMIT, SHA, jointHash, jointScope } from './team-joint-files';
import type { ReviewCheckout } from './team-joint-checkout';

const changed = jointMessage.changed;
const digest = (v: unknown): v is string => typeof v === 'string' && SHA.test(v);
const validRevision = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

/** A legacy overview must not be interpreted as permission for a new action. */
export function reviewPacket(raw: unknown, overview: JointOverview) {
  if (record(raw) && Array.isArray(raw.parts) && raw.proof === undefined) throw Error(reviewBaseMessages.legacy);
  if (!record(raw) || !overview.report || !overview.fingerprint || raw.selection !== overview.selection
    || raw.fingerprint !== overview.fingerprint || raw.baseCommit !== overview.baseCommit
    || !validRevision(raw.baseRevision) || raw.baseRevision < 1 || raw.baseRevision === Number.MAX_SAFE_INTEGER
    || raw.commit !== overview.report.commit || !digest(raw.proof)) throw Error(changed);
  const { baseRevision, proof, sharing } = raw;
  if (sharing === null) return { baseRevision, proof, sharing };
  if (!record(sharing) || overview.parts.length !== 2 || sharing.commit !== raw.commit
    || sharing.baseCommit !== raw.baseCommit || sharing.baseRevision !== baseRevision || !uuid(sharing.peerId)
    || sharing.peerId === overview.memberId || !overview.parts.some(part => part.actorId === sharing.peerId)
    || !overview.parts.some(part => part.actorId === overview.memberId)
    || !validRevision(sharing.revision) || !digest(sharing.seal) || typeof sharing.staged !== 'boolean'
    || typeof sharing.mine !== 'boolean' || typeof sharing.peer !== 'boolean' || (sharing.mine && !sharing.revision)
    || (sharing.staged && !(sharing.mine && sharing.peer)) || typeof sharing.expiresAt !== 'string'
    || !Number.isFinite(Date.parse(sharing.expiresAt)) || new Date(sharing.expiresAt).toISOString() !== sharing.expiresAt)
    throw Error(changed);
  const result: ReviewBaseSharing = { baseRevision, commit: overview.report.commit, baseCommit: overview.baseCommit,
    peerId: sharing.peerId, mine: sharing.mine, peer: sharing.peer, seal: sharing.seal, revision: sharing.revision,
    staged: sharing.staged, expiresAt: sharing.expiresAt };
  return { baseRevision, proof, sharing: result };
}

export interface StagedBase {
  scope: JointScope;
  checkout: ReviewCheckout;
  stageId: string;
  seal: string;
  original: string;
}

/** A local receipt is private to the original device, account, target revision and previous checkout.
 * The encrypted session secret and the file bytes never enter this table. */
export function stageKey(scope: JointProject, deviceId: string, fingerprint: string, commit: string, revision: number) {
  return jointHash([scope.workspaceId, scope.projectId, scope.memberId, deviceId, fingerprint, commit, revision]);
}

export function installLocalReviewBase(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS local_review_base_stages (id TEXT PRIMARY KEY, receipt TEXT NOT NULL)');
}

export function rememberStage(db: Database.Database, key: string, stage: StagedBase): void {
  db.prepare('INSERT OR REPLACE INTO local_review_base_stages (id, receipt) VALUES (?, ?)').run(key, JSON.stringify(stage));
}

export function savedStage(db: Database.Database, id: string, project: JointProject, commit: string): StagedBase | null {
  const row = db.prepare('SELECT receipt FROM local_review_base_stages WHERE id = ?').get(id) as { receipt: string } | undefined;
  if (!row) return null;
  const local = JSON.parse(row.receipt) as StagedBase;
  const scope = jointScope(local.scope);
  if (scope.workspaceId !== project.workspaceId || scope.projectId !== project.projectId || scope.memberId !== project.memberId
    || !digest(local.seal) || !uuid(local.stageId) || !COMMIT.test(commit) || local.checkout?.commit !== commit ||
    !digest(local.checkout.hash) || !digest(local.original)) throw Error(changed);
  return { scope, checkout: local.checkout, seal: local.seal, stageId: local.stageId, original: local.original };
}
