import { useEffect, useRef, useState } from 'react';
import { cardFieldLabels, lostConnection } from './components/team-card-fields-language';
import { failureText } from './failure-text';
import { useUiLanguage } from './ui-language';

/** One choice on a team card that is not sent yet. It survives other changes to the card and never sends itself. */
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
  const reset = () => { setDraft(null); setUnconfirmed(null); setProblem(''); };
  useEffect(() => {
    if (draft && (draft.cardId !== cardId || draft.value === current || (draft.savedAs !== undefined && revision >= draft.savedAs))) reset();
  }, [draft, cardId, current, revision]);

  const open = draft?.cardId === cardId ? draft : null;
  const value = open ? open.value : current;
  const pending = !!open && open.savedAs === undefined && value !== current;
  return {
    value, pending, busy, problem, uncertain: !!unconfirmed,
    moved: pending && open!.base !== current,
    choose(next: T) {
      reset();
      if (next !== current) setDraft({ cardId, value: next, base: current });
    },
    async apply() {
      if (!pending || sending.current) return;
      const request = unconfirmed ?? { expectedRevision: revision, mutationId: crypto.randomUUID() };
      sending.current = true; setBusy(true); setProblem('');
      try {
        const saved = await send(value, request);
        setUnconfirmed(null);
        setDraft(before => before && { ...before, savedAs: saved?.revision ?? request.expectedRevision + 1 });
        onSaved?.();
        try { await reload(); } catch { setProblem(t('savedNotLoaded')); }
      } catch (reason) {
        const message = failureText(reason), lost = lostConnection(message);
        setUnconfirmed(lost ? request : null);
        setProblem(lost ? t('uncertain') : message.includes('changed') ? t('changed') : message);
      } finally { sending.current = false; setBusy(false); }
    },
    async refresh() {
      try { await reload(); setProblem(''); } catch { setProblem(t('reloadFailed')); }
    },
  };
}
