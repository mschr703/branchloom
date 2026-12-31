import type { MissingPredecessorCode } from '../shared/start-package';
import { branchesInside, commitOf, git, unlessSlow } from './git-defaults';
import { reviewCardWorktree } from './git-worktree';
import { integrationEvidence } from './integration-evidence';
import { integrationPolicy, integrationQueue, queueUnreviewedIntegrationAuthorized } from './integration-queue';
import { cardRunGate } from './parallel-runs';
import { missingPredecessorCode, predecessorCode, predecessors } from './predecessor-code';
import { queueAutoQaCurrent } from './queue-auto-qa';
import { queueUsesOwnFolder } from './queue-width';
import type { StudioStore } from './store';
import { coordinationForCard } from './team-coordination';

export const WAITING_GIT_INTEGRATION = 'Wartet auf automatische Git-Integration des Vorgängers.';

export type QueueMissingCode = Omit<MissingPredecessorCode, 'accepted'>;

/** A finished predecessor's worktree is not the code a new card checks out from project HEAD. */
function unintegratedPredecessors(store: StudioStore, cardId: string, known: ReadonlySet<string>): QueueMissingCode[] {
  const found: QueueMissingCode[] = [];
  for (const dependency of cardRunGate(store, cardId).dependencies) {
    if (dependency.status === 'blocked' || known.has(dependency.prerequisiteCardId) || !store.cardWorktree(dependency.prerequisiteCardId)) continue;
    const predecessor = { cardId: dependency.prerequisiteCardId, title: dependency.prerequisiteTitle };
    try {
      const review = reviewCardWorktree(store, dependency.prerequisiteCardId);
      if (review && (review.ahead > 0 || review.sourceStatus.length > 0)) found.push({ ...predecessor, reason: 'apart' });
    } catch { found.push({ ...predecessor, reason: 'unknown' }); }
  }
  return found;
}

/** Finished cards whose whole branch the project already has and whose folder has nothing open. Another look at them would only say the same again. */
function arrived(store: StudioStore, cardId: string, code: ReturnType<typeof predecessorCode>): string[] {
  const project = store.project(store.card(cardId).projectId).path, head = commitOf(project, 'HEAD'), inside = head ? branchesInside(project, head) : null;
  return [...code].flatMap(([id, { reason }]) => !reason && inside?.has(`refs/heads/${store.cardWorktree(id)?.branch}`) ? [id] : []);
}

/** Where the project and all its branches stand. Every way in which missing code arrives moves one of them. Null when Git cannot tell. */
export function branchHeads(path: string): string | null {
  try { return git(path, 'rev-parse', 'HEAD', '--branches'); } catch (error) { return unlessSlow(error, null); }
}

/** The finished predecessors whose code this card would not find where the queue starts it. */
export function queueMissingCode(store: StudioStore, cardId: string, routeId: string | null): QueueMissingCode[] {
  // A team agreement decides about the order of its cards itself.
  if (coordinationForCard(store, cardId)) return unintegratedPredecessors(store, cardId, new Set());
  const ownFolder = queueUsesOwnFolder(store, cardId, routeId), cards = predecessors(store, cardId), code = predecessorCode(store, cardId, ownFolder, cards);
  const missing = missingPredecessorCode(store, cardId, ownFolder, cards, code);
  // The person already started this card without the accepted code. That holds until the card before changes.
  return [...missing.filter(item => !item.accepted).map(({ accepted: _accepted, ...item }) => item),
    ...unintegratedPredecessors(store, cardId, new Set([...missing.map(item => item.cardId), ...arrived(store, cardId, code)]))];
}

export const queueMissingCodeText = ({ title, reason }: QueueMissingCode): string =>
  reason === 'project' ? `Die Änderungen von Vorgänger „${title}“ liegen ohne Commit im Projektordner. Vor dem Start dieser Queue-Karte committen.`
    : reason === 'behind' ? `Der Arbeitsordner dieser Karte ist älter als das Ergebnis von Vorgänger „${title}“. Vor dem Start dieser Queue-Karte aktualisieren.`
      : reason === 'unknown' ? `Der Worktree von Vorgänger „${title}“ lässt sich nicht verifizieren. Vor dem Start dieser Queue-Karte den Git-Stand prüfen.`
        : `Vorgänger „${title}“ hat Worktree-Änderungen, die noch nicht im Projektbranch liegen. Vor dem Start dieser Queue-Karte prüfen und integrieren.`;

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
    if (item.reason && (!Number.isFinite(proofAt) || Date.parse(item.updatedAt) > proofAt)) return false;
  }
  return pending > 0;
}
