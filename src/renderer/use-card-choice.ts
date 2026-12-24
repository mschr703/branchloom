import { useEffect, useRef, useState } from 'react';
import { cardFieldLabels, lostConnection } from './components/team-card-fields-language';
import { failureText } from './failure-text';
import { laterCard } from './later-card';
import { useUiLanguage } from './ui-language';

const TRIES = 3;

/** One choice on a team card that is not saved yet. It survives other changes to the card and never sends itself.
 * `pick` is for a field whose choice counts at once. What did not get through stays chosen and can be sent again. */
export function useCardChoice<T extends string | null>({ cardId, revision, current, send, reload, onSaved }: {
  cardId: string; revision: number; current: T;
  send: (value: T, request: { expectedRevision: number; mutationId: string }) => Promise<{ revision?: number } | void>;
  reload: () => Promise<void>; onSaved?: () => void;
}) {
  const t = cardFieldLabels(useUiLanguage());
  const [draft, setDraft] = useState<{ cardId: string; value: T; base: T; savedAs?: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState('');
  // A lost reply repeats exactly this request. The host then recognizes it instead of saving twice.
  const [unconfirmed, setUnconfirmed] = useState<{ expectedRevision: number; mutationId: string } | null>(null);
  const sending = useRef(false);
  const latest = useRef({ cardId, revision, current });
  latest.current = { cardId, revision, current };
  const field = useRef<HTMLSelectElement>(null), held = useRef(false);
  // Saving locks the field and the browser drops the focus with it. Give it back, so that the keyboard goes on from here.
  useEffect(() => {
    if (!busy && held.current && document.activeElement === document.body) field.current?.focus({ preventScroll: true });
  }, [busy]);
  const reset = () => { setDraft(null); setUnconfirmed(null); setProblem(''); };
  useEffect(() => {
    if (draft && (draft.cardId !== cardId || draft.value === current || (draft.savedAs !== undefined && revision >= draft.savedAs))) reset();
  }, [draft, cardId, current, revision]);

  const open = draft?.cardId === cardId ? draft : null;
  const value = open ? open.value : current;
  const pending = !!open && open.savedAs === undefined && value !== current;
  async function deliver(chosen: T, base: T, request: { expectedRevision: number; mutationId: string }, triesLeft: number): Promise<void> {
    try {
      const saved = await send(chosen, request);
      setUnconfirmed(null);
      setDraft(before => before && { ...before, savedAs: saved?.revision ?? request.expectedRevision + 1 });
      onSaved?.();
      try { await reload(); } catch { setProblem(t('savedNotLoaded')); }
    } catch (reason) {
      const message = failureText(reason), lost = lostConnection(message), changed = !lost && message.includes('changed');
      if (changed && triesLeft > 0) {
        const fresh = await reload().then(() => laterCard(latest, request.expectedRevision), () => null);
        // Somebody moved the card or changed another field. The value is still the one this choice replaces.
        if (fresh?.cardId === cardId && fresh.current === base)
          return deliver(chosen, base, { expectedRevision: fresh.revision, mutationId: crypto.randomUUID() }, triesLeft - 1);
      }
      setUnconfirmed(lost ? request : null);
      setProblem(lost ? t('uncertain') : changed ? t('changed') : message);
    }
  }
  async function start(chosen: T, base: T, request: { expectedRevision: number; mutationId: string }, tries: number) {
    held.current = !!field.current && document.activeElement === field.current;
    sending.current = true; setBusy(true); setProblem('');
    try { await deliver(chosen, base, request, tries); }
    finally { sending.current = false; setBusy(false); }
  }
  return {
    value, field, pending, busy, problem, uncertain: !!unconfirmed,
    moved: pending && open!.base !== current,
    choose(next: T) {
      reset();
      if (next !== current) setDraft({ cardId, value: next, base: current });
    },
    async apply() {
      if (!pending || sending.current) return;
      await start(value, open!.base, unconfirmed ?? { expectedRevision: revision, mutationId: crypto.randomUUID() }, 0);
    },
    async pick(next: T) {
      if (sending.current) return;
      reset();
      if (next === current) return;
      setDraft({ cardId, value: next, base: current });
      await start(next, current, { expectedRevision: revision, mutationId: crypto.randomUUID() }, TRIES - 1);
    },
    async refresh() {
      try { await reload(); setProblem(''); } catch { setProblem(t('reloadFailed')); }
    },
  };
}
