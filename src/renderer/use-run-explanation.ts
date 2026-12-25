import { useCallback, useEffect, useRef, useState } from 'react';
import type { RunExplanationScope, RunExplanationView } from '../shared/run-explanation';
import type { LanguagePreference } from './language';

/** The run to explain. `revision` of a card that only the team server knows. */
export type ExplanationTarget = RunExplanationScope & { revision?: number };

/** What is known about a run in plain words. An agent is only asked by `ask`, or at once when the click that opened this was already the question. */
export function useRunExplanation(target: ExplanationTarget | undefined, language: LanguagePreference, start: boolean) {
  const [view, setView] = useState<RunExplanationView | null>(null);
  const [asking, setAsking] = useState(!!target && start), [problem, setProblem] = useState<unknown>();
  const current = useRef(true), latest = useRef(target), first = useRef(start);
  latest.current = target;
  const send = useCallback(async (call: { action: 'read' | 'stop' } | { action: 'ask'; readerId?: string }) => {
    const { revision, ...scope } = latest.current!;
    if (call.action === 'ask') { setAsking(true); setProblem(undefined); }
    try {
      const next = await window.studio.runExplanation({ ...scope, language, ...call, ...(call.action === 'ask' && revision !== undefined && { revision }) });
      if (!current.current) return;
      setView(next);
      // Somebody asked before this page was opened. The answer is still on its way.
      if (call.action === 'read' && next.asking) void send({ action: 'ask' });
      else setAsking(false);
    } catch (reason) { if (current.current) { setAsking(false); if (call.action !== 'read') setProblem(reason); } }
  }, [language]);
  const known = !!target;
  useEffect(() => {
    current.current = true;
    // One click is one question. After a change of the language somebody has to click again.
    if (known) void send({ action: first.current ? 'ask' : 'read' });
    first.current = false;
    return () => { current.current = false; };
  }, [known, send]);
  /** There is something to read besides the button. */
  const there = asking || problem !== undefined || !!(view?.explanation || view?.failure || view?.nothing);
  return { view, asking, problem, there, ask: (readerId?: string) => void send({ action: 'ask', ...(readerId && { readerId }) }), stop: () => void send({ action: 'stop' }) };
}
