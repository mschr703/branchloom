import { useCallback, useEffect, useRef, useState } from 'react';
import type { CardDesignCheck as Check, CardRequest } from '../../shared/design-check';

/** What Branchloom knows about the finished work of a card. It asks again as long as something runs or follows by itself. */
export function useCardCheck({ projectId, cardId, stamp, onCheck }: {
  projectId: string; cardId: string;
  /** Another value means that the card may have new work. */
  stamp: string;
  onCheck?: (check: Check | undefined) => void;
}) {
  const [check, setCheck] = useState<Check>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const turn = useRef(0);
  const report = useRef(onCheck);
  report.current = onCheck;

  const ask = useCallback(async (request: CardRequest): Promise<boolean> => {
    const own = ++turn.current;
    setBusy(true); setError('');
    try {
      const answer = await window.studio.designCheck(request);
      if (own !== turn.current || answer.cardId !== request.cardId) return false;
      setCheck(answer); report.current?.(answer);
      return true;
    } catch (reason) {
      if (own !== turn.current) return false;
      setError(reason instanceof Error ? reason.message : String(reason));
      // A refused start says nothing about what was read before.
      if (request.action === 'card') { setCheck(undefined); report.current?.(undefined); }
      return false;
    } finally { if (own === turn.current) setBusy(false); }
  }, []);

  useEffect(() => {
    setCheck(old => old?.cardId === cardId ? old : undefined);
    void ask({ action: 'card', projectId, cardId });
    return () => { turn.current++; };
  }, [ask, projectId, cardId, stamp]);

  /** A free place starts the next step without a click. */
  const due = Boolean(check?.next && check.next !== 'limit');
  const calling = check?.pages === 'running';
  const waiting = due || calling || check?.missing === 'running' || check?.team.some(item => item.state === 'running');
  useEffect(() => {
    if (!waiting) return;
    const timer = setInterval(() => { if (!document.hidden) void ask({ action: 'card', projectId, cardId }); }, 12_000);
    return () => clearInterval(timer);
  }, [ask, waiting, projectId, cardId]);

  const testing = check?.test?.state === 'running' ? check.test.id : undefined;
  useEffect(() => {
    if (!testing) return;
    let timer = 0;
    // A long test is asked for less often, because every answer reads Git.
    const look = (after: number) => { timer = window.setTimeout(async () => {
      if (!document.hidden) await ask({ action: 'card', projectId, cardId });
      if (timer) look(Math.min(after + 1_000, 12_000));
    }, after); };
    look(3_000);
    return () => { clearTimeout(timer); timer = 0; };
  }, [ask, testing, projectId, cardId]);

  const reviewing = [check?.review, check?.testReview].find(item => item?.state === 'running')?.id;
  useEffect(() => {
    if (!reviewing) return;
    let asking = false;
    const timer = setInterval(async () => {
      if (asking || document.hidden) return;
      asking = true;
      // The short list tells the end. Reading Git every few seconds would be wasteful.
      const marks = await window.studio.designCheck({ action: 'reviews', projectId }).catch(() => undefined);
      asking = false;
      const mark = marks?.find(item => item.cardId === cardId && item.state === 'running');
      if (marks && (!mark || (calling && !mark.pages))) void ask({ action: 'card', projectId, cardId });
    }, 3_000);
    return () => clearInterval(timer);
  }, [ask, reviewing, calling, projectId, cardId]);

  return { check, error, busy, ask, due, calling, reviewing };
}
