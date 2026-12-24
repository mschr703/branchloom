import { useEffect, useState } from 'react';
import type { ResultCard } from '../use-result-cards';

type Outcome = 'passed' | 'failed';

/** The last test of a card, only if it ran on exactly the work that is there now. Git is only read for cards that were tested. */
export function useCardTest({ facts: { row: { item }, result, integration }, stage }: ResultCard, projectId: string): Outcome | null {
  const [outcome, setOutcome] = useState<Outcome | null>(null);
  const { cardId } = item;
  const queued = stage === 'ready' && !!integration, tested = result?.tested === true && ['review', 'queued', 'ready', 'blocked', 'checkFailed'].includes(stage);
  useEffect(() => {
    if (!queued && !tested) { setOutcome(null); return; }
    let current = true;
    void (async () => {
      const inLine = queued ? (await window.studio.integrationEvidence(cardId)).test : null;
      const test = inLine?.current ? inLine : tested ? (await window.studio.designCheck({ action: 'card', projectId, cardId })).test : null;
      return test?.current && (test.state === 'passed' || test.state === 'failed') ? test.state : null;
    })().catch(() => null).then(found => { if (current) setOutcome(found); });
    return () => { current = false; };
  }, [projectId, cardId, queued, tested, result]);
  return outcome;
}
