import { useEffect, useState } from 'react';
import type { IntegrationReviewEvidence, IntegrationTestEvidence } from '../../shared/integration-evidence';
import type { ResultCard } from '../use-result-cards';

const states = ['running', 'passed', 'failed'] as const;
export interface CardTestResult {
  state: typeof states[number];
  /** It ran on the current work, including the project checkout after adoption. Null when Git cannot tell. */
  current: boolean | null;
  /** A test of the card as it stands now has no fingerprint from the end of the run. */
  cardOnly?: boolean;
  /** This test belongs to a prior version. It cannot attest to the current project. */
  historical?: boolean;
}
interface Found extends Omit<CardTestResult, 'state'> { state: string; startedAt: string }
interface Checks {
  test: CardTestResult | null | undefined;
  /** A person reviewed the prepared diff. This says nothing about trying out the running app. */
  reviewed: boolean;
  historicalReview?: boolean;
  stale: boolean;
}
const pending: Checks = { test: undefined, reviewed: false, stale: false };

/** Read the test and the human review together. Never show the previous run's answer while waiting. */
export function useResultChecks({ facts: { row: { item }, result, integration, session } }: ResultCard, projectId: string): Checks {
  const { cardId, source, sessionId, runId } = item;
  const [outcome, setOutcome] = useState<Checks & { key: string; run: typeof result; item: typeof integration }>();
  const end = session?.projectId === projectId && session.cardId === cardId && session.id === sessionId && result?.run.id === sessionId
    ? session.endedAt : undefined;
  // Someone may have edited the project in another window while these results stayed open.
  const [returning, refresh] = useState(0);
  useEffect(() => {
    if (source !== 'local' || integration?.state !== 'integrated') return;
    const check = () => refresh(version => version + 1);
    window.addEventListener('focus', check);
    return () => window.removeEventListener('focus', check);
  }, [source, integration?.state]);
  const key = JSON.stringify([projectId, source, cardId, sessionId, runId, end, returning]);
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
      const adopted = prepared?.state === 'integrated';
      const applies = (record: IntegrationTestEvidence | IntegrationReviewEvidence) => !adopted ? record.current
        : prepared.integratedHead !== record.sourceHead ? false : record.adoptedCurrent ?? null;
      const checked = !!review && belongs(review, review.reviewedAt) && (!adopted || prepared.reviewMode === 'human');
      const reviewed = checked && applies(review) === true;
      const historicalReview = adopted && checked && !reviewed;
      const ended = Date.parse(end ?? ''), started = Date.parse(cardTest?.startedAt ?? '');
      // Even if the source folder still matches, the project may have moved on since adoption.
      const projectResult = adopted || (!!session?.worktreePath && result?.inProject === true);
      const ownTest = !cardTest ? cardTest : !Number.isFinite(ended) || !Number.isFinite(started) ? undefined
        : { ...cardTest, cardOnly: true, historical: projectResult && started >= ended,
          current: started < ended ? false : projectResult ? null : cardTest.current };
      const unknown = evidence === undefined || ownTest === undefined || (source === 'local' && !result);
      const matches = !!test && belongs(test, test.startedAt);
      const currentTest = matches && applies(test);
      const found: (Found | null | undefined)[] = [ownTest, test && { ...test,
        current: currentTest, historical: matches && adopted && !currentTest }];
      const [last] = found.flatMap(test => {
        const state = states.find(name => name === test?.state);
        return test && state ? [{ ...test, state }] : [];
      }).sort((a, b) => Number(b.current === true) - Number(a.current === true) || Date.parse(b.startedAt) - Date.parse(a.startedAt));
      setOutcome({ key, run: result, item: integration, reviewed, historicalReview,
        stale: last ? last.current === false || !!last.historical : test?.state === 'stale',
        test: last ? { state: last.state, current: last.current, cardOnly: last.cardOnly, historical: last.historical } : unknown ? undefined : null });
    });
    return () => { current = false; };
  }, [key, projectId, cardId, source, end, session?.worktreePath, integration, result]);
  return outcome?.key === key && outcome.run === result && outcome.item === integration ? outcome : pending;
}

export function useCardTest(card: ResultCard, projectId: string): CardTestResult | null | undefined {
  return useResultChecks(card, projectId).test;
}
