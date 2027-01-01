import type { ResultTurn, ResultTurnReceipt } from '../shared/result-batch';
import { divergentIntegration, joinDivergentIntegration } from './divergent-integration';
import { attestIntegrationReview, integrationEvidence } from './integration-evidence';
import { approveIntegration, enqueueIntegration, integrationQueue, prepareIntegration, releaseIntegration, withdrawIntegration } from './integration-queue';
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
  const before = integrationQueue(store, projectId).find(row => row.cardId === cardId), waited = !!before && before.state !== 'integrated';
  if (waited) {
    if (before.sourceKind === 'member-transfer' || before.state === 'integrating') throw Error('Diese Karte wird schon übernommen.');
  } else enqueueIntegration(store, cardId);
  let done = false, decide = false;
  try {
    let row = prepareIntegration(store, cardId);
    if (row.state !== 'ready' && /^Branches sind auseinander[^.]*\.$/u.test(row.reason ?? '')) {
      joinDivergentIntegration(store, cardId);
      row = prepareIntegration(store, cardId);
    }
    const joined = divergentIntegration(store, cardId);
    decide = !!joined?.conflicts.length;
    if (decide) throw Error('Diese Karte und das Projekt ändern dieselben Stellen. Entscheide bei der Karte, was gilt.');
    if (row.state !== 'ready') throw Error(row.reason ?? 'Prüfe diese Karte einzeln.');
    // Only what was on screen goes in: this work of the card, on top of exactly this project.
    if ((joined?.originalSourceHead ?? row.sourceHead) !== input.sourceHead || row.targetHead !== input.targetHead)
      throw Error('Der Stand hat sich geändert. Prüfe die gemeinsame Vorschau erneut.');
    const { configuredScript, untested, lastRun, agentReview, requirements } = integrationEvidence(store, cardId);
    if (configuredScript || untested?.script) throw Error('Ab hier hat das Projekt einen Test. Prüfe diese Karte einzeln.');
    if (agentReview?.verdict === 'refused') throw Error('Der Prüfer hat diese Karte nicht freigegeben. Sieh sie dir einzeln an.');
    if (lastRun || requirements?.changed.length) throw Error('Seit dem letzten Lauf hat sich bei dieser Karte etwas geändert. Sieh sie dir einzeln an.');
    attestIntegrationReview(store, { cardId, confirm: true });
    row = approveIntegration(store, { cardId, confirm: true, withoutTest: true });
    if (row.state !== 'integrated' || !row.integratedHead) throw Error(row.reason ?? 'Die Übernahme läuft noch.');
    done = true;
    return { projectId, cardId, integratedHead: row.integratedHead };
  } finally {
    // A card that only had its place for this gives it back, with what Git joined by itself. So the next common selection can hold it again,
    // for example after the computer slept in between. With a merge that a person has to solve it keeps it.
    if (!done) {
      if (waited || decide) releaseIntegration(store, cardId);
      else try { withdrawIntegration(store, cardId); } catch { releaseIntegration(store, cardId); }
    }
  }
}
