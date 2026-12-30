import type Database from 'better-sqlite3';
import type { TeamCorrection, TeamResultTarget } from '../shared/team-result-adoption';
import type { MemberResult } from './team-member-results';
import type { TeamRemoteClient } from './team-remote-client';
import { reviewBaseMessages } from '../shared/team-review-base';
import { validManagerId as uuid } from '../shared/team-manager-check-validation';
import { COMMIT, SHA, jointHash } from './team-joint-files';
import { makeReviewCheckout, reviewCheckoutPath, discardReviewCandidate, type ReviewCheckout } from './team-joint-checkout';
import { stageKey } from './team-review-base-local';

export type CorrectionStage = {
  runId: string; cardId: string; transferId: string;
  original: string; baseCommit: string; checkout: ReviewCheckout;
};
const changed = reviewBaseMessages.changed;

type Remote = Pick<TeamRemoteClient, 'checkResultAdoption'> & Partial<Pick<TeamRemoteClient,
  'inspectMemberCorrection' | 'teamAgentBase' | 'shareMemberCorrection'>>;

export interface InspectedCorrection {
  receipt: MemberResult;
  correction: TeamCorrection;
  grantId?: string;
}

/** Never infer publication from a local commit. The team must confirm the same transfer AND revision. */
export async function inspectCorrection(remote: Remote, input: TeamResultTarget, memberId: string): Promise<InspectedCorrection> {
  const { workspaceId, projectId, cardId, transferId } = input;
  if (!transferId || !remote.inspectMemberCorrection || !remote.teamAgentBase || !remote.shareMemberCorrection)
    throw Error(reviewBaseMessages.legacy);
  const scope = { workspaceId, projectId, expectedMemberId: memberId };
  const { receipt, revision, impact, amendment, continuation } = await remote.inspectMemberCorrection({ ...scope, transferId, cardId });
  if (receipt.outdated) throw Error(changed);
  const { manifest: { baseCommit, headCommit } } = receipt;
  const base = await remote.teamAgentBase(scope, memberId);
  const accepted = receipt.decision === 'adopted';
  if (!base.canManage || base.repositoryRequired || (base.kind !== 'empty' && base.kind !== 'commit')
    || base.revision !== revision + Number(accepted) || base.commit !== (accepted ? headCommit : baseCommit)
    || (accepted && !base.corrected)) throw Error(changed);
  return { receipt, correction: { baseCommit, headCommit, expectedRevision: revision, ...(impact && { impact }), ...(amendment && { amendment }),
    ...(continuation && { continuation }) } };
}

export function sameCorrection(expected: TeamCorrection, actual: TeamCorrection | undefined) {
  return actual && expected.baseCommit === actual.baseCommit && expected.headCommit === actual.headCommit
    && expected.expectedRevision === actual.expectedRevision && expected.impact?.token === actual.impact?.token
    && expected.amendment?.token === actual.amendment?.token && expected.amendment?.added === actual.amendment?.added
    && expected.amendment?.removed === actual.amendment?.removed && expected.impact?.count === actual.impact?.count
    && expected.impact?.running === actual.impact?.running
    && JSON.stringify(expected.impact?.titles) === JSON.stringify(actual.impact?.titles)
    && expected.continuation?.token === actual.continuation?.token && expected.continuation?.count === actual.continuation?.count
    && JSON.stringify(expected.continuation?.titles) === JSON.stringify(actual.continuation?.titles)
    && JSON.stringify(expected.continuation?.paths) === JSON.stringify(actual.continuation?.paths);
}

export function sameInspection(before: InspectedCorrection, now: InspectedCorrection) {
  return before.grantId === now.grantId && sameCorrection(before.correction, now.correction)
    && before.receipt.decision === now.receipt.decision && before.receipt.decidedAt === now.receipt.decidedAt
    && before.receipt.manifest.transferId === now.receipt.manifest.transferId
    && before.receipt.manifest.cardId === now.receipt.manifest.cardId
    && before.receipt.manifest.runId === now.receipt.manifest.runId
    && before.receipt.manifest.bundleSha256 === now.receipt.manifest.bundleSha256;
}

export function installCorrectionStages(db: Database.Database): void {
  db.exec('CREATE TABLE IF NOT EXISTS local_correction_stages (id TEXT PRIMARY KEY, receipt TEXT NOT NULL)');
}

export function correctionStage(db: Database.Database, key: string, commit: string): CorrectionStage | null {
  const row = db.prepare('SELECT receipt FROM local_correction_stages WHERE id = ?').get(key) as { receipt: string } | undefined;
  if (!row) return null;
  let stage: CorrectionStage;
  try { stage = JSON.parse(row.receipt); } catch { throw Error(changed); }
  if (!stage || ![stage.runId, stage.cardId, stage.transferId].every(uuid)
    || typeof stage.original !== 'string' || !SHA.test(stage.original)
    || typeof stage.baseCommit !== 'string' || !COMMIT.test(stage.baseCommit) || stage.baseCommit === commit
    || !stage.checkout || stage.checkout.commit !== commit || !COMMIT.test(commit)
    || typeof stage.checkout.hash !== 'string' || !SHA.test(stage.checkout.hash)
    || typeof stage.checkout.directory !== 'string' || !/^base-[A-Za-z0-9]{6}$/.test(stage.checkout.directory))
    throw Error(changed);
  return stage;
}

type StageInput = TeamCorrection & {
  workspaceId: string; projectId: string; memberId: string; deviceId: string; fingerprint: string;
  transferId: string; runId: string; cardId: string; path: string; head: string; reviewPath: string | (() => Promise<string>);
};

/** Keep the exact copy through a lost response. No path is supplied by the renderer.
 * Rebuilding a missing or edited candidate never deletes or repurposes the original folder. */
export async function prepareCorrectionStage(db: Database.Database, appData: string, input: StageInput) {
  const { deviceId, fingerprint, headCommit, expectedRevision, baseCommit, cardId, runId, transferId } = input;
  const key = stageKey(input, deviceId, fingerprint, headCommit, expectedRevision + 1);
  const original = jointHash([input.path, input.head]);
  const prior = correctionStage(db, key, headCommit);
  if (prior && prior.original === original && prior.runId === runId && prior.transferId === transferId
    && prior.cardId === cardId && prior.baseCommit === baseCommit
    && await reviewCheckoutPath(appData, prior.checkout).catch(() => null)) return { key, stage: prior };
  const source = typeof input.reviewPath === 'function' ? await input.reviewPath() : input.reviewPath;
  const checkout = await makeReviewCheckout(appData, source, headCommit);
  const stage = { cardId, runId, transferId, baseCommit, original, checkout };
  try {
    db.transaction(() => {
      // A parallel window may already have prepared or linked its candidate.
      if (JSON.stringify(correctionStage(db, key, headCommit)) !== JSON.stringify(prior)) throw Error(changed);
      db.prepare('INSERT OR REPLACE INTO local_correction_stages (id, receipt) VALUES (?, ?)')
        .run(key, JSON.stringify(stage));
    }).immediate();
  } catch (error) {
    await discardReviewCandidate(appData, checkout);
    throw error;
  }
  return { key, stage };
}
