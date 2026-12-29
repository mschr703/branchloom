import { useCallback, useEffect, useRef, useState } from 'react';
import { CREATION_DENIED } from '../shared/creations';
import type { AddCreationFileCall, CreationCall, CreationFormat, CreationScope, CreationsView } from '../shared/creations';
import { useTeamProjectNews } from './team-project-news';

const LOOK_MS = 1_000;
/** A window that only shows a part of the app makes nothing. */
export const makesCreations = () => typeof window.studio.creations === 'function';
type Step = CreationCall extends infer Call ? Call extends CreationCall ? Omit<Call, keyof CreationScope> : never : never;

/** What a project has made for it, while that part of the Design tab is open. */
export function useCreations(scope: CreationScope, host?: string) {
  const [view, setView] = useState<CreationsView>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const live = useRef(true), read = useRef(false);
  /** One step after the other, so that an older answer never comes last. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback((step: Step) => {
    const sent = line.current.then(() => window.studio.creations({ ...scope, ...step } as CreationCall)).then(next => { read.current = true; if (live.current) setView(next); return next; }, reason => {
      if (live.current && step.action === 'read' && scope.team && reason instanceof Error && reason.message.endsWith(CREATION_DENIED)) {
        read.current = false; setView(undefined); setError(reason);
      }
      throw reason;
    });
    line.current = sent.catch(() => {});
    return sent;
  }, []);
  const look = useCallback(() => {
    const first = !read.current, tell = (reason?: unknown) => { if (first && live.current) setError(reason); };
    void send({ action: 'read' }).then(() => tell(), tell);
  }, []);
  useEffect(() => {
    live.current = true;
    if (makesCreations()) look();
    const off = window.studio.onStudioImportsChanged?.(() => {
      setView(current => current?.robloxSounds ? { ...current, robloxSounds: undefined } : current);
      if (makesCreations()) look();
    });
    return () => { live.current = false; off?.(); };
  }, []);
  const news = scope.team?.workspaceId ?? host;
  useTeamProjectNews(news ?? '', scope.projectId, look, Boolean(news) && makesCreations());
  const asking = Boolean(view?.asking);
  useEffect(() => {
    if (!asking) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [asking]);

  /** Whether it worked is the answer. What went wrong stays until the next step. With `aside` everything else can be pressed meanwhile and then waits for its turn. */
  const attempt = useCallback(async (work: () => Promise<unknown>, aside = false): Promise<boolean> => {
    if (!aside) setBusy(true);
    setError(undefined);
    try { await work(); return true; }
    catch (reason) {
      if (live.current) setError(reason);
      // Somebody else may have been faster. The next try needs the current state.
      if (read.current) await send({ action: 'read' }).catch(() => {});
      return false;
    } finally { if (live.current && !aside) setBusy(false); }
  }, []);
  /** Saved when somebody leaves the field, often with a click on the next thing. That click has to count. */
  const rename = useCallback((creationId: string, name: string) => attempt(() => send({ action: 'renameCreation', creationId, name }), true), []);
  const run = useCallback((step: Step, before?: () => Promise<unknown>) => attempt(async () => { await before?.(); await send(step); }), []);
  /** Answers with what is in the collection now. */
  const add = useCallback(async (call: Omit<AddCreationFileCall, keyof CreationScope> = {}) => {
    let added: string | undefined;
    await attempt(async () => { const made = await window.studio.addCreationFile({ ...scope, ...call }); if (made) { await send({ action: 'read' }); added = made.creationId; } });
    return added;
  }, []);
  const save = useCallback((creationId: string, format: CreationFormat) => attempt(() => window.studio.saveCreation({ ...scope, creationId, format })), []);
  return { view, error, busy, asking, look, run, rename, add, save };
}
