import { useCallback, useEffect, useRef, useState } from 'react';
import { checkedStyleCard, emptyStyle, type ProjectStyleView, type StyleCall, type StyleCard, type StyleScope } from '../shared/project-style';
import { useTeamProjectNews } from './team-project-news';

const SAVE_MS = 500, LOOK_MS = 1_000;
/** A window that only shows a part of the app has no style. */
const known = () => typeof window.studio.projectStyle === 'function';
type Step = StyleCall extends infer Call ? Call extends StyleCall ? Omit<Call, keyof StyleScope> : never : never;

/** The style of one project while the Design tab is open. What the person writes is saved after a short pause and never replaced by an answer that comes in later. */
export function useProjectStyle(scope: StyleScope) {
  const [view, setView] = useState<ProjectStyleView>(), [card, setCard] = useState<StyleCard>(emptyStyle), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const latest = useRef<{ card: StyleCard; asking: boolean; read: boolean }>({ card, asking: false, read: false }), unsaved = useRef<ReturnType<typeof setTimeout>>(undefined), live = useRef(true);
  /** One step after the other, so that an older answer never comes last. */
  const line = useRef<Promise<unknown>>(Promise.resolve());

  const show = useCallback((next: StyleCard) => { latest.current.card = next; setCard(next); }, []);
  const send = useCallback((step: Step) => {
    const sent = line.current.then(() => window.studio.projectStyle({ ...scope, ...step } as StyleCall)).then(next => {
      const { asking, read } = latest.current, { desk } = next;
      latest.current.asking = Boolean(desk?.asking); latest.current.read = true;
      if (!live.current) return;
      setView(next);
      if (desk && (!read || step.action === 'undo' || asking && !desk.asking)) show(desk.card);
    });
    line.current = sent.catch(() => {});
    return sent;
  }, []);
  const save = useCallback(async () => {
    if (!unsaved.current) return;
    clearTimeout(unsaved.current); unsaved.current = undefined;
    await send({ action: 'save', card: checkedStyleCard(latest.current.card) });
  }, []);
  const look = useCallback(() => {
    const first = !latest.current.read, tell = (reason?: unknown) => { if (first && live.current) setError(reason); };
    void send({ action: 'read' }).then(() => tell(), tell);
  }, []);

  useEffect(() => {
    live.current = true;
    if (known()) look();
    const keep = () => { void save().catch(() => {}); };
    window.addEventListener('pagehide', keep);
    return () => { live.current = false; window.removeEventListener('pagehide', keep); keep(); };
  }, []);
  useTeamProjectNews(scope.team?.workspaceId ?? '', scope.projectId, look, Boolean(scope.team) && known());
  const asking = Boolean(view?.desk?.asking);
  useEffect(() => {
    if (!asking) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [asking]);

  /** What was written before goes first. Whether it worked is the answer. */
  const run = useCallback(async (step: Step | (() => Promise<Step>)): Promise<boolean> => {
    setBusy(true); setError(undefined);
    try { await save(); await send(typeof step === 'function' ? await step() : step); return true; }
    catch (reason) {
      if (live.current) setError(reason);
      // Somebody else may have been faster. The next try needs the current state.
      if (latest.current.read) await send({ action: 'read' }).catch(() => {});
      return false;
    } finally { if (live.current) setBusy(false); }
  }, []);
  const edit = useCallback((change: Partial<StyleCard>) => {
    show({ ...latest.current.card, ...change });
    clearTimeout(unsaved.current);
    unsaved.current = setTimeout(() => { save().catch(reason => { if (live.current) setError(reason); }); }, SAVE_MS);
  }, []);
  return { view, card, error, busy, asking, edit, run, latest: () => checkedStyleCard(latest.current.card) };
}
