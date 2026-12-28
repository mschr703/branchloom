import { useCallback, useEffect, useRef, useState } from 'react';
import type { RoleScope } from '../shared/custom-roles';
import type { FeedbackCall, FeedbackView } from '../shared/feedback-round';

export const scopeKey = (scope: RoleScope | undefined): string => JSON.stringify([scope?.projectId, scope?.team?.workspaceId, scope?.team?.expectedMemberId]);
type Action = FeedbackCall extends infer Call ? Call extends FeedbackCall ? Omit<Call, keyof RoleScope> : never : never;

/** The round of this project as the main process knows it. `null` until the first answer. */
export function useFeedbackRound(scope: RoleScope | undefined): { view: FeedbackView | null; send(action: Action): Promise<FeedbackView> } {
  const key = scopeKey(scope), [seen, setSeen] = useState<{ key: string; view: FeedbackView } | null>(null);
  const latest = useRef({ key, scope, asked: 0, shown: 0 });
  latest.current.key = key; latest.current.scope = scope;
  // Answers can overtake each other.
  const send = useCallback(async (action: Action) => {
    const { scope: target, key: from } = latest.current, asked = ++latest.current.asked;
    const view = await window.studio.feedbackRound({ ...target!, ...action } as FeedbackCall);
    if (latest.current.key === from && asked > latest.current.shown) { latest.current.shown = asked; setSeen({ key: from, view }); }
    return view;
  }, []);
  useEffect(() => {
    if (!scope || typeof window.studio.onFeedbackRound !== 'function') return;
    const read = () => void send({ action: 'read' }).catch(() => { /* The button then offers a new round, and starting it says what is wrong. */ });
    read();
    const offRound = window.studio.onFeedbackRound(read), offImports = window.studio.onStudioImportsChanged?.(read);
    return () => { offRound(); offImports?.(); };
  }, [key, send]);
  return { view: seen?.key === key ? seen.view : null, send };
}

/** A picture from the main process as an address for `<img>`. */
export function usePictureUrl(key: string, load: () => Promise<Uint8Array>): string | null | undefined {
  const [found, setFound] = useState<{ key: string; url: string | null }>();
  useEffect(() => {
    let live = true, url: string | null = null;
    load().then(bytes => { if (live) setFound({ key, url: url = URL.createObjectURL(new Blob([bytes as Uint8Array<ArrayBuffer>])) }); }, () => { if (live) setFound({ key, url: null }); });
    return () => { live = false; if (url) URL.revokeObjectURL(url); };
  }, [key]);
  return found?.key === key ? found.url : undefined;
}
