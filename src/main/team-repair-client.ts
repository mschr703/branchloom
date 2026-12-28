import type { RepairRequest, RepairStatus } from '../shared/team-repair';
import { validManagerId as uuid, validManagerCheck, MAX_MANAGER_FIELDS } from '../shared/team-manager-check-validation';
import { COMMIT, SHA } from './team-joint-files';

const instant = (x: unknown) => typeof x === 'string' && Number.isFinite(Date.parse(x)) && new Date(x).toISOString() === x;
const hash = (x: unknown) => typeof x === 'string' && SHA.test(x);
const invalid = 'Ungültige Korrekturfreigabe. Bitte lade die Teamkarte erneut.';

export function checkedRepairStatus(value: unknown, scope: RepairRequest): RepairStatus | null {
  if (value === null && scope.action === 'inspect') return null;
  const r = value as RepairStatus;
  if (!r || r.workspaceId !== scope.workspaceId || r.memberId !== scope.memberId || r.projectId !== scope.projectId ||
    r.cardId !== scope.cardId || !uuid(r.groupId) || !Number.isSafeInteger(r.revision) || r.revision < 1 ||
    !r.check || r.check.kind !== 'json-fields' || !validManagerCheck(r.check, [r.check.mappingCardId, r.check.recordsCardId]) ||
    ![r.check.mappingCardId, r.check.recordsCardId].includes(scope.cardId) || typeof r.canManage !== 'boolean'
    || !hash(r.seal) || !Number.isSafeInteger(r.recordsRevision) || r.recordsRevision < 0 ||
    !['off','ready','spent','revoked','expired','stale','running','stopping','stopped','corrected'].includes(r.phase) ||
    !['pending','passed','manual','mismatch'].includes(r.finding) || !instant(r.serverTime) ||
    ![r.permitId, r.localSourceId, r.originalId, r.peerId, r.correctionId].every(v => v === null || uuid(v))
    || (r.phase === 'off' ? r.permitId !== null || r.expiresAt !== null : !r.permitId || !instant(r.expiresAt))
    || (r.localSourceId && (r.phase !== 'ready' || r.cardId !== r.check.recordsCardId))
    || (scope.action !== 'inspect' && (scope.groupId !== r.groupId || scope.revision !== r.revision))
    || (scope.action === 'permit' && (r.phase !== 'ready' || r.seal !== scope.seal || r.permitId === scope.previousId))
    || (scope.action === 'revoke' && (r.phase !== 'revoked' || r.permitId !== scope.previousId))) throw new Error(invalid);
  const e = r.evidence;
  if (e !== null && (!e || !uuid(e.sourceId) || e.sourceId !== r.localSourceId || !uuid(e.peerId) || e.peerId === e.sourceId ||
    typeof e.base !== 'string' || !COMMIT.test(e.base) || !hash(e.digest) || !Array.isArray(e.missing) ||
    !e.missing.length || e.missing.length > MAX_MANAGER_FIELDS || new Set(e.missing).size !== e.missing.length ||
    !e.missing.every(hash))) throw new Error(invalid);
  if ((r.finding === 'mismatch') !== (e !== null)) throw new Error(invalid);
  return r;
}
