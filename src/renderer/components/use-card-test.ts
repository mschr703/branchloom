import { useEffect, useState } from 'react';
import type { ResultCard } from '../use-result-cards';

const states = ['running', 'passed', 'failed'] as const;
export interface CardTestResult {
  state: typeof states[number];
  /** It ran on exactly the work that is there now, or that was adopted. Null when Git cannot tell. */
  current: boolean | null;
}
interface Found { state: string; startedAt: string; current: boolean | null }

/** The last test of a card, whoever started it. Null without any, undefined as long as nobody knows.
 * Git is only read for cards that were tested or wait in line. */
export function useCardTest({ facts: { row: { item: { cardId, source } }, result, integration } }: ResultCard, projectId: string): CardTestResult | null | undefined {
  const [outcome, setOutcome] = useState<CardTestResult | null>();
  const own = result?.tested === true;
  useEffect(() => {
    let current = true;
    void Promise.all<Found | null | undefined>([
      own ? window.studio.designCheck({ action: 'card', projectId, cardId }).then(({ test }) => test).catch(() => undefined) : null,
      // The line tests what would come into the project. After the adoption exactly that is in it.
      integration ? window.studio.integrationEvidence(cardId).then(({ test }) => test && { ...test, current: test.current || (integration.state === 'integrated'
        && test.sourceHead === integration.sourceHead && test.targetHead === integration.targetHead) }).catch(() => undefined) : null,
    ]).then(found => {
      if (!current) return;
      const unknown = found.includes(undefined) || (source === 'local' && !result);
      const [last] = found.flatMap(test => { const state = states.find(name => name === test?.state); return test && state ? [{ ...test, state }] : []; })
        .sort((a, b) => Number(b.current === true) - Number(a.current === true) || Date.parse(b.startedAt) - Date.parse(a.startedAt));
      setOutcome(last ? { state: last.state, current: last.current } : unknown ? undefined : null);
    });
    return () => { current = false; };
  }, [projectId, cardId, source, integration, own, result]);
  return outcome;
}
