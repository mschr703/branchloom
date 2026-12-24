import { useEffectEvent, useLayoutEffect, useMemo, useReducer } from 'react';
import type { PersonalAccount } from '../../shared/personal-account';

const maxDelay = 2_147_483_647;

export function useAccountExpiry(account: PersonalAccount | null, onExpiry: () => void): void {
  const deadlines = useMemo(() => {
    // Keep deadlines that can pass between rendering the directory and starting the timer.
    const now = Date.now();
    return (account?.teams ?? []).map(team => Date.parse(team.access?.endsAt ?? ''))
      .filter(end => end > now).sort((a, b) => a - b);
  }, [account]);
  useDeadlines(deadlines, onExpiry);
}

/** Check on submit as well. A window can resume before the overdue timer has fired. */
export function usePreviewExpiry(until: string | undefined, onExpiry: () => void) {
  const deadlines = useMemo(() => until ? [Date.parse(until) || 0] : [], [until]);
  useDeadlines(deadlines, onExpiry);
  return () => {
    if (until && Date.parse(until) > Date.now()) return true;
    onExpiry();
    return false;
  };
}

/** Render again when a confirmed period ends, also after the device was asleep. */
export function useDeadline(until: string | undefined) {
  const deadlines = useMemo(() => until ? [Date.parse(until) || 0] : [], [until]);
  useDeadlines(deadlines, () => undefined);
}

function useDeadlines(deadlines: number[], onExpiry: () => void) {
  const [, rerender] = useReducer((version: number) => version + 1, 0);
  const notify = useEffectEvent(onExpiry);
  useLayoutEffect(() => {
    if (!deadlines.length) return;
    let timer: number;
    let index = 0;
    function stop() {
      window.clearTimeout(timer);
      window.removeEventListener('focus', check);
      window.removeEventListener('pageshow', check);
      document.removeEventListener('visibilitychange', check);
    }
    function schedule() {
      const next = deadlines[index];
      if (next === undefined) return stop();
      timer = window.setTimeout(check, Math.min(maxDelay, Math.max(0, next - Date.now())));
    }
    function check() {
      window.clearTimeout(timer);
      const now = Date.now();
      const previous = index;
      // One account refresh covers simultaneous expiries and all deadlines missed during sleep.
      while (index < deadlines.length && deadlines[index]! <= now) index++;
      schedule();
      if (index !== previous) {
        rerender();
        notify();
      }
    }
    window.addEventListener('focus', check);
    window.addEventListener('pageshow', check);
    document.addEventListener('visibilitychange', check);
    schedule();
    return stop;
  }, [deadlines]);
}
