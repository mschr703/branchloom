import { useRef, useState } from 'react';

type Draft<T> = { value: T; state: 'typed' | 'sending' | 'held' };

/** A setting that counts as soon as it is chosen. Typed text counts once its field is left.
 * What cannot be saved yet stays chosen and is `held`. A refused choice falls back to the saved one. */
export function useInstantChoice<T>({ saved, same, ready, send }: {
  saved: T; same: (a: T, b: T) => boolean;
  /** Whether this choice may be saved. */
  ready: (value: T) => boolean;
  /** Resolves with something falsy when the choice was refused. */
  send: (value: T) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState<Draft<T> | null>(null);
  const waiting = useRef<{ value: T } | null>(null), busy = useRef(false);
  const latest = useRef({ saved, ready, send });
  latest.current = { saved, ready, send };

  async function choose(value: T) {
    waiting.current = { value };
    setDraft({ value, state: 'sending' });
    // A choice made during a save goes out after it, so the last one always wins.
    if (busy.current) return;
    busy.current = true;
    let known: { value: T } | null = null;
    while (waiting.current) {
      const next: { value: T } = waiting.current;
      waiting.current = null;
      let held = false;
      if (!same(next.value, known ? known.value : latest.current.saved)) {
        if (!latest.current.ready(next.value)) held = true;
        else if (await latest.current.send(next.value)) known = next;
      }
      if (!waiting.current) setDraft(held ? { value: next.value, state: 'held' } : null);
    }
    busy.current = false;
  }

  return {
    value: draft ? draft.value : saved,
    held: draft?.state === 'held',
    changed: draft !== null,
    choose,
    type: (value: T) => setDraft({ value, state: 'typed' }),
    settle: async () => { if (draft?.state === 'typed') await choose(draft.value); },
  };
}
