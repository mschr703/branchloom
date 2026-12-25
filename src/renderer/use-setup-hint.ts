import { useEffect, useRef, useState } from 'react';
import type { SetupHint, SetupHintKind, SetupHintScope } from '../shared/setup-hints';

/** Coming back from another program may have changed something, for example a sign-in at the terminal. */
const AGAIN_AFTER = 15_000;

/** The notice that appeared by itself, and the cases that were already known then. They wait for the next visit instead of queueing up. */
interface Notice { kind: SetupHintKind | null; closed: boolean; later: SetupHintKind[] }

/**
 * The missing setting that the manager points out in this project, one at a time.
 * A notice stays until the person answers it, although its case counts as announced from its first moment on.
 * `cards` makes it look again when the board has more or fewer of them.
 */
export function useSetupHint(scope: SetupHintScope | null, cards?: number) {
  const key = scope && JSON.stringify([scope.projectId, scope.workspaceId, scope.memberId]);
  const [known, setKnown] = useState<{ key: string; hints: SetupHint[] } | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const look = useRef(() => {});

  useEffect(() => { setNotice(null); }, [key]);
  useEffect(() => {
    if (!scope || !key || typeof window.studio?.setupHints !== 'function') return;
    let active = true, last = 0, newest = 0;
    look.current = () => {
      const turn = ++newest;
      last = Date.now();
      // Without an answer nothing is proven.
      void window.studio.setupHints(scope).catch(() => []).then(hints => { if (active && turn === newest) setKnown({ key, hints }); });
    };
    look.current();
    const off = window.studio.onSetupHints?.(() => look.current());
    const back = () => { if (Date.now() - last > AGAIN_AFTER) look.current(); };
    window.addEventListener('focus', back);
    return () => { active = false; look.current = () => {}; off?.(); window.removeEventListener('focus', back); };
  }, [key, cards]);

  const hints = known && known.key === key ? known.hints : [];
  const find = (kind?: SetupHintKind | null) => hints.find(item => item.kind === kind);
  // A case that is gone can come back later, for example a lost sign-in. Then it is a new one.
  useEffect(() => {
    if (known?.key === key) setNotice(current => current && { ...current, kind: find(current.kind)?.kind ?? null, later: current.later.filter(find) });
  }, [known]);
  const own = find(notice?.kind), open = own && !notice!.closed ? own : undefined;
  const fresh = hints.find(item => !item.announced && item !== own && !notice?.later.includes(item.kind));
  const hint = open ?? fresh ?? own ?? hints.find(item => !item.announced) ?? hints[0] ?? null;

  const settle = async (how: 'announced' | 'dismissed') => {
    if (!scope || !hint) return;
    try { await window.studio.settleSetupHint({ projectId: scope.projectId, kind: hint.kind, how }); look.current(); }
    catch { /* It stays, and the person can try again. */ }
  };
  return {
    hint, appears: !!hint && (hint === open || hint === fresh),
    /** It is on the screen now. After the chat showed it, the corner stays quiet. */
    shown: (place: 'corner' | 'chat') => {
      if (!hint) return;
      if (hint !== open || place === 'chat')
        setNotice({ kind: hint.kind, closed: place === 'chat', later: hints.flatMap(item => item === hint || item.announced ? [] : [item.kind]) });
      if (!hint.announced) void settle('announced');
    },
    close: () => setNotice(current => current && { ...current, closed: true }),
    dismiss: () => void settle('dismissed'),
  };
}
export type SetupHintState = ReturnType<typeof useSetupHint>;
