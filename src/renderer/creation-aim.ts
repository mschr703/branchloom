import { useEffect, useSyncExternalStore } from 'react';
import type { CreationKind } from '../shared/creations';

/** What somebody wants to make for a card. It leads from there to the Design tab and stays until it hangs on the card. */
export interface CreationAim { projectId: string; cardId: string; title: string; needId: string; kind: CreationKind; name: string }

let aim: CreationAim | undefined, fresh = false;
const listeners = new Set<() => void>();
const tell = () => { for (const listener of [...listeners]) listener(); };
const listen = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener); }; };

export function aimCreation(next: CreationAim | undefined): void { aim = next; fresh = Boolean(next); tell(); }
export function useCreationAim(projectId: string): CreationAim | undefined {
  const current = useSyncExternalStore(listen, () => aim, () => undefined);
  return current?.projectId === projectId ? current : undefined;
}
/** Goes there once for every aim. Whoever opens the Design tab later finds it as they left it. */
export function useAimedAt(projectId: string, open: () => void): void {
  const current = useCreationAim(projectId);
  useEffect(() => { if (current && fresh) { fresh = false; open(); } }, [current]);
}
/** For the app itself: a new aim leads to the Design tab. */
export function useCreationJump(open: () => unknown): void {
  useEffect(() => listen(() => { if (aim && fresh) open(); }), [open]);
}
