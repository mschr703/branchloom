import { useEffect, useState } from 'react';
import type { IntegrationReviewEvidence, IntegrationTestEvidence } from '../../shared/integration-evidence';
import type { ResultCard } from '../use-result-cards';

const states = ['running', 'passed', 'failed'] as const;
export interface CardTestResult {
  state: typeof states[number];
  /** It ran on exactly the work that is there now, or that was adopted. Null when Git cannot tell. */
  current: boolean | null;
  /** A test of the card as it stands now has no fingerprint from the end of the run. */
  cardOnly?: boolean;
}
interface Found { state: string; startedAt: string; current: boolean | null; cardOnly?: boolean }
interface Checks {
  test: CardTestResult | null | undefined;
  /** A person reviewed the prepared diff. This says nothing about trying out the running app. */
  reviewed: boolean;
  stale: boolean;
}
const pending: Checks = { test: undefined, reviewed: false, stale: false };

/** Read the test and the human review together. Never show the previous run's answer while waiting. */
export function useResultChecks({ facts: { row: { item }, result, integration, session } }: ResultCard, projectId: string): Checks {
  const { cardId, source, sessionId, runId } = item;
  const [outcome, setOutcome] = useState<Checks & { key: string; run: typeof result; item: typeof integration }>();
  const end = session?.projectId === projectId && session.cardId === cardId && session.id === sessionId && result?.run.id === sessionId
    ? session.endedAt : undefined;
  const key = JSON.stringify([projectId, source, cardId, sessionId, runId, end]);
  useEffect(() => {
    let current = true;
    const own = result?.tested === true && source === 'local';
    const prepared = source === 'local' && integration?.sourceKind === 'local-run' && integration.projectId === projectId
      && integration.cardId === cardId ? integration : undefined;
    void Promise.all([
      own ? window.studio.designCheck({ action: 'card', projectId, cardId })
        .then(check => check.projectId === projectId && check.cardId === cardId ? check.test : undefined).catch(() => undefined) : null,
      prepared ? window.studio.integrationEvidence(cardId).catch(() => undefined) : null,
    ]).then(([cardTest, evidence]) => {
      if (!current) return;
      const changes = result?.run.changes;
      const belongs = (record: IntegrationTestEvidence | IntegrationReviewEvidence, at: string) =>
        !!prepared && record.cardId === cardId && record.sourceHead === prepared.sourceHead && record.targetHead === prepared.targetHead
        && record.cardFingerprint === prepared.cardFingerprint && !!end && Date.parse(at) >= Date.parse(end)
        && !!changes && !changes.open && changes.head === prepared.sourceHead;
      const review = evidence?.review, test = evidence?.test;
      const adopted = prepared?.state === 'integrated' && !!prepared.integratedHead;
      const reviewed = !!review && belongs(review, review.reviewedAt)
        && (review.current || (adopted && prepared.reviewMode === 'human'));
      const ended = Date.parse(end ?? ''), started = Date.parse(cardTest?.startedAt ?? '');
      const ownTest = !cardTest ? cardTest : !Number.isFinite(ended) || !Number.isFinite(started) ? undefined
        : { ...cardTest, cardOnly: true, current: started < ended ? false : cardTest.current };
      const unknown = evidence === undefined || ownTest === undefined || (source === 'local' && !result);
      const found: (Found | null | undefined)[] = [ownTest, test && { ...test,
        current: belongs(test, test.startedAt) && (test.current || adopted) }];
      const [last] = found.flatMap(test => {
        const state = states.find(name => name === test?.state);
        return test && state ? [{ ...test, state }] : [];
      }).sort((a, b) => Number(b.current === true) - Number(a.current === true) || Date.parse(b.startedAt) - Date.parse(a.startedAt));
      setOutcome({ key, run: result, item: integration, reviewed, stale: last ? last.current === false : test?.state === 'stale',
        test: last ? { state: last.state, current: last.current, cardOnly: last.cardOnly } : unknown ? undefined : null });
    });
    return () => { current = false; };
  }, [key, projectId, cardId, source, end, integration, result]);
  return outcome?.key === key && outcome.run === result && outcome.item === integration ? outcome : pending;
}

export function useCardTest(card: ResultCard, projectId: string): CardTestResult | null | undefined {
  return useResultChecks(card, projectId).test;
}
