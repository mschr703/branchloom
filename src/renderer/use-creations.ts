import { useCallback, useEffect, useRef, useState } from 'react';
import { CREATION_DENIED } from '../shared/creations';
import type { AddCreationFileCall, CopyCall, CreationCall, CreationFormat, CreationScope, CreationsView, ProjectCopy } from '../shared/creations';
import { useTeamProjectNews } from './team-project-news';

const LOOK_MS = 1_000;
/** A window that only shows a part of the app makes nothing. */
export const makesCreations = () => typeof window.studio.creations === 'function';
type Step = CreationCall extends infer Call ? Call extends CreationCall ? Omit<Call, keyof CreationScope> : never : never;

/** What a project has made for it, while that part of the Design tab is open. A team server that is `offline` is not asked again and again. */
export function useCreations(scope: CreationScope, host?: string, offline = false) {
  const [view, setView] = useState<CreationsView>(), [left, setLeft] = useState<readonly ProjectCopy[]>(), [error, setError] = useState<unknown>(), [busy, setBusy] = useState(false);
  const live = useRef(true), read = useRef(false);
  /** One step after the other, so that an older answer never comes last. */
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const send = useCallback((step: Step) => {
    const sent = line.current.then(() => window.studio.creations({ ...scope, ...step } as CreationCall)).then(next => {
      if (live.current) setLeft(next.copies ?? []);
      // What lies in the project folder never brings back a collection that this person may no longer see.
      if (!next.alone && step.action !== 'listCopies') { read.current = true; if (live.current) setView(next); }
      return next;
    }, reason => {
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
  /** Without the team server there is no collection to show. What lies in the project folder is known on this device, and so is the way back. */
  const alone = useCallback(() => { void send({ action: 'listCopies' }).catch(() => {}); }, []);
  useEffect(() => {
    live.current = true;
    if (makesCreations() && !offline) look();
    const off = window.studio.onStudioImportsChanged?.(() => {
      setView(current => current?.robloxSounds ? { ...current, robloxSounds: undefined } : current);
      if (makesCreations()) look();
    });
    return () => { live.current = false; off?.(); };
  }, [offline]);
  const news = scope.team?.workspaceId ?? host;
  useTeamProjectNews(news ?? '', scope.projectId, look, Boolean(news) && makesCreations());
  const asking = Boolean(view?.asking);
  useEffect(() => {
    if (!asking || offline) return;
    const timer = setInterval(look, LOOK_MS);
    return () => clearInterval(timer);
  }, [asking, offline]);

  /** Whether it worked is the answer. What went wrong stays until the next step. With `aside` everything else can be pressed meanwhile and then waits for its turn. */
  const attempt = useCallback(async (work: () => Promise<unknown>, aside = false): Promise<boolean> => {
    if (!aside) setBusy(true);
    setError(undefined);
    try { await work(); if (!read.current) look(); return true; }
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
  /** The same for a step whose answer says more than that it worked. */
  const ask = useCallback(async (step: Step) => { let next: CreationsView | undefined; await attempt(async () => { next = await send(step); }); return next; }, []);
  /** Only looks at the project folder, while somebody may still be typing. What went wrong is for whoever asked. */
  const plan = useCallback((call: Pick<Extract<CopyCall, { action: 'planCopy' }>, 'creationId' | 'format' | 'anyFormat' | 'path'>) => send({ action: 'planCopy', ...call }), []);
  /** Answers with what is in the collection now. */
  const add = useCallback(async (call: Omit<AddCreationFileCall, keyof CreationScope> = {}) => {
    let added: string | undefined;
    await attempt(async () => { const made = await window.studio.addCreationFile({ ...scope, ...call }); if (made) { await send({ action: 'read' }); added = made.creationId; } });
    return added;
  }, []);
  const save = useCallback((creationId: string, format: CreationFormat) => attempt(() => window.studio.saveCreation({ ...scope, creationId, format })), []);
  /** The file of the person that gave way at this place. */
  const saveOriginal = useCallback((original: string) => attempt(() => window.studio.saveCreation({ ...scope, original })), []);
  const clear = useCallback(() => setError(undefined), []);
  return { view, left, error, busy, asking, look, alone, run, rename, ask, plan, add, save, saveOriginal, clear };
}
