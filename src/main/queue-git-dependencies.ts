import { reviewCardWorktree } from './git-worktree';
import { integrationEvidence } from './integration-evidence';
import { integrationPolicy, integrationQueue, queueUnreviewedIntegrationAuthorized } from './integration-queue';
import { cardRunGate } from './parallel-runs';
import { queueAutoQaCurrent } from './queue-auto-qa';
import type { StudioStore } from './store';

export const WAITING_GIT_INTEGRATION = 'Wartet auf automatische Git-Integration des Vorgängers.';

/** A finished predecessor's worktree is not the code a new card checks out from project HEAD. */
export function queueUnintegratedDependencies(store: StudioStore, cardId: string): string[] {
  const blockers: string[] = [];
  for (const dependency of cardRunGate(store, cardId).dependencies) {
    if (dependency.status === 'blocked' || !store.cardWorktree(dependency.prerequisiteCardId)) continue;
    try {
      const review = reviewCardWorktree(store, dependency.prerequisiteCardId);
      if (review && (review.ahead > 0 || review.sourceStatus.length > 0))
        blockers.push(`Vorgänger „${dependency.prerequisiteTitle}“ hat Worktree-Änderungen, die noch nicht im Projektbranch liegen. Vor dem Start dieser Queue-Karte prüfen und integrieren.`);
    } catch {
      blockers.push(`Der Worktree von Vorgänger „${dependency.prerequisiteTitle}“ lässt sich nicht verifizieren. Vor dem Start dieser Queue-Karte den Git-Stand prüfen.`);
    }
  }
  return blockers;
}

/** Wait only when every unintegrated predecessor has current evidence for an already approved automatic merge. */
export function queueCanWaitForAutomaticIntegration(store: StudioStore, projectId: string, cardId: string): boolean {
  if (integrationPolicy(store, projectId).mode !== 'automatic') return false;
  const items = integrationQueue(store, projectId);
  const queue = store.projectQueue(projectId);
  let pending = 0;
  for (const dependency of cardRunGate(store, cardId).dependencies) {
    if (dependency.status === 'blocked' || !store.cardWorktree(dependency.prerequisiteCardId)) continue;
    let review;
    try { review = reviewCardWorktree(store, dependency.prerequisiteCardId); }
    catch { return false; }
    if (!review || (review.ahead === 0 && review.sourceStatus.length === 0)) continue;
    pending += 1;
    const item = items.find((entry) => entry.cardId === dependency.prerequisiteCardId);
    const evidence = integrationEvidence(store, dependency.prerequisiteCardId);
    if (review.sourceStatus.length || item?.state !== 'ready'
      || (!evidence.review?.current && !queueUnreviewedIntegrationAuthorized(store, dependency.prerequisiteCardId))
      || evidence.test?.state !== 'passed' || !evidence.test.current) return false;
    const proofTimes = [evidence.test.endedAt, evidence.review?.current ? evidence.review.reviewedAt : null]
      .filter((value): value is string => Boolean(value)).map((value) => Date.parse(value)).filter(Number.isFinite);
    if (queue.autoQa) {
      const claimed = store.db.prepare('SELECT workflow_id AS workflowId FROM queue_runs WHERE project_id = ? AND card_id = ?')
        .get(projectId, dependency.prerequisiteCardId) as { workflowId: string } | undefined;
      if (!claimed || !queueAutoQaCurrent(store, projectId, claimed.workflowId, dependency.prerequisiteCardId)) return false;
      const qa = store.db.prepare(`SELECT checked_at AS checkedAt FROM queue_auto_qa_receipts
        WHERE project_id = ? AND workflow_id = ? AND card_id = ? ORDER BY rowid DESC LIMIT 1`)
        .get(projectId, claimed.workflowId, dependency.prerequisiteCardId) as { checkedAt: string } | undefined;
      if (qa?.checkedAt && Number.isFinite(Date.parse(qa.checkedAt))) proofTimes.push(Date.parse(qa.checkedAt));
    }
    const proofAt = Math.max(...proofTimes);
    if (item.reason && (!Number.isFinite(proofAt) || Date.parse(item.updatedAt) >= proofAt)) return false;
  }
  return pending > 0;
}
