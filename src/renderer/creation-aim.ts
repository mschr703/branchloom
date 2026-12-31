import { useEffect, useSyncExternalStore } from 'react';
import type { CreationKind } from '../shared/creations';

/** What somebody wants to make for a card. It leads from there to the Design tab and stays until it hangs on the card. */
export interface CreationAim { projectId: string; cardId: string; title: string; needId: string; kind: CreationKind; name: string }

/** Something that is there already, for example what the agent of a card built. */
interface CreationSight { projectId: string; creationId: string }

let aim: CreationAim | undefined, sight: CreationSight | undefined, fresh = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function aimCreation(next: CreationAim | undefined): void { aim = next; sight = undefined; fresh = Boolean(next); tell(); }
/** Leads to one of the suggestions. */
export function showCreation(projectId: string, creationId: string): void { aim = undefined; sight = { projectId, creationId }; fresh = true; tell(); }
/** Somebody sees it now. */
export function creationSeen(): void { sight = undefined; tell(); }
export function useShownCreation(projectId: string): string | undefined {
  const current = useSyncExternalStore(listen, () => sight, () => undefined);
  return current?.projectId === projectId ? current.creationId : undefined;
}
export function useCreationAim(projectId: string): CreationAim | undefined {
  const current = useSyncExternalStore(listen, () => aim, () => undefined);
  return current?.projectId === projectId ? current : undefined;
}
/** Goes there once for every aim. Whoever opens the Design tab later finds it as they left it. */
export function useAimedAt(projectId: string, open: () => void): void {
  const current = useCreationAim(projectId), shown = useShownCreation(projectId);
  useEffect(() => { if ((current || shown) && fresh) { fresh = false; open(); } }, [current, shown]);
}
/** For the app itself: a new aim leads to the Design tab. */
export function useCreationJump(open: () => unknown): void {
  useEffect(() => listen(() => { if ((aim || sight) && fresh) open(); }), [open]);
}
