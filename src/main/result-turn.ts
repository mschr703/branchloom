import { BATCH_QUEUE_WAIT, type ResultTurn, type ResultTurnReceipt } from '../shared/result-batch';
import { divergentIntegration, joinDivergentIntegration } from './divergent-integration';
import { attestIntegrationReview, integrationEvidence } from './integration-evidence';
import { approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration, withdrawIntegration } from './integration-queue';
import { individualPending } from './result-batch';
import type { StudioStore } from './store';

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u;

/**
 * A project without a test takes a confirmed selection in card by card, with the steps of the single adoption: Git joins both states, the
 * evidence is read again and every card gets its own receipt. So each one can still be taken back by itself.
 * Whatever a person would have to decide at the card stays there, and so do the cards after it.
 */
export function adoptInTurn(store: StudioStore, input: ResultTurn): ResultTurnReceipt {
  if (input?.confirm !== true || input.withoutTest !== true || typeof input.projectId !== 'string' || typeof input.cardId !== 'string'
    || !oid.test(input.sourceHead) || !oid.test(input.targetHead)) throw Error('Bestätige die angezeigten Karten.');
  const { projectId, cardId } = input;
  if (store.card(cardId).projectId !== projectId) throw Error('Wähle aktive Karten aus demselben lokalen Projekt.');
  const before = integrationQueue(store, projectId).find(row => row.cardId === cardId && row.state !== 'integrated');
  if (before?.sourceKind === 'member-transfer' || before?.state === 'integrating') throw Error('Diese Karte wird schon übernommen.');
  // Someone may have started an individual review since the common preview.
  if (before && (before.state === 'blocked' || individualPending(store, projectId, cardId))) throw Error(BATCH_QUEUE_WAIT);
  let row = before ?? enqueueIntegration(store, cardId);
  const { id } = row;
  // The slot and the review must still be ours when we attest or withdraw. A second
  // worker can add a test, replace the review or reserve the write between Git calls.
  const ours = store.db.prepare(`SELECT 1 FROM integration_items i WHERE i.id=@id AND i.source_kind='local-run'
    AND i.source_head=@source AND i.target_head=@target AND i.card_fingerprint=@fingerprint AND i.preview_token IS @token
    AND i.state IN ('queued','ready','blocked') AND (i.state=@state OR (i.state='blocked' AND @reviewedAt IS NOT NULL))
    AND (@joining OR NOT EXISTS (SELECT 1 FROM divergent_integration_attempts WHERE item_id=i.id))
    AND NOT EXISTS (SELECT 1 FROM integration_test_runs WHERE item_id=i.id)
    AND (SELECT reviewed_at FROM integration_reviews WHERE item_id=i.id) IS @reviewedAt`);
  let reviewedAt: string | null = null;
  let done = false, decide = false, joining = false;
  const checkTurn = () => {
    if (!ours.get({ id, source: row.sourceHead, target: row.targetHead, fingerprint: row.cardFingerprint,
      token: row.previewToken, state: row.state, reviewedAt, joining: Number(joining) })) throw Error(BATCH_QUEUE_WAIT);
  };
  try {
    row = prepareIntegration(store, cardId, checkTurn);
    if (row.state !== 'ready' && /^Branches sind auseinander[^.]*\.$/u.test(row.reason ?? '')) {
      checkTurn();
      joining = true;
      decide = !!joinDivergentIntegration(store, cardId)?.conflicts.length;
      row = prepareIntegration(store, cardId, checkTurn);
    }
    const joined = divergentIntegration(store, cardId);
    decide ||= !!joined?.conflicts.length;
    if (decide) throw Error('Diese Karte und das Projekt ändern dieselben Stellen. Entscheide bei der Karte, was gilt.');
    if (row.state !== 'ready') throw Error(row.reason ?? 'Prüfe diese Karte einzeln.');
    // Only what was on screen goes in: this work of the card, on top of exactly this project.
    if ((joined?.originalSourceHead ?? row.sourceHead) !== input.sourceHead || row.targetHead !== input.targetHead)
      throw Error('Der Stand hat sich geändert. Prüfe die gemeinsame Vorschau erneut.');
    const { configuredScript, untested, lastRun, agentReview, requirements } = integrationEvidence(store, cardId);
    if (configuredScript || untested?.script) throw Error('Ab hier hat das Projekt einen Test. Prüfe diese Karte einzeln.');
    if (agentReview?.verdict === 'refused') throw Error('Der Prüfer hat diese Karte nicht freigegeben. Sieh sie dir einzeln an.');
    if (lastRun || requirements?.changed.length) throw Error('Seit dem letzten Lauf hat sich bei dieser Karte etwas geändert. Sieh sie dir einzeln an.');
    reviewedAt = store.db.transaction(() => {
      checkTurn();
      const { review } = attestIntegrationReview(store, { cardId, confirm: true });
      if (!review?.current) throw Error(BATCH_QUEUE_WAIT);
      return review.reviewedAt;
    }).immediate();
    const result = approveIntegration(store, { cardId, confirm: true, withoutTest: true }, checkTurn);
    if (result.state !== 'integrated' || !result.integratedHead) throw Error(result.reason ?? 'Die Übernahme läuft noch.');
    done = true;
    return { projectId, cardId, integratedHead: result.integratedHead };
  } finally {
    // A plain reservation had no individual evidence. Only this turn's temporary
    // review and automatic merge may leave with it. Unresolved writes keep the slot.
    if (!done && !decide) {
      try {
        store.db.transaction(() => {
          checkTurn();
          withdrawIntegration(store, cardId, 'turn');
        }).immediate();
      } catch { /* Keep the reservation if its withdrawal cannot be verified. */ }
    }
  }
}
