import { useEffect, useRef, useSyncExternalStore } from 'react';
import type { PlanningScope } from '../shared/project-planning';

/** A view may still be loading. After that, the proposal opens without it. */
const VIEW_MS = 1_500;
let wanted: PlanningScope | undefined;
const listeners = new Set<() => void>();
const set = (next?: PlanningScope) => { wanted = next; for (const changed of listeners) changed(); };
const read = () => wanted;
const listen = (changed: () => void) => { listeners.add(changed); return () => { listeners.delete(changed); }; };
const keyOf = ({ projectId, team, source }: PlanningScope) => JSON.stringify([projectId, team?.workspaceId, team?.expectedMemberId, source]);

/** Asks the open view for its planning dialog. An open one stays, because it can hold choices that are not saved. */
export function requestPlanning(scope: PlanningScope): boolean {
  if (document.querySelector('.pp-dialog')) return false;
  set(scope);
  return true;
}

/** The first planning button of the same board or the same ideas takes the request. Its view knows what to refresh afterwards. */
export function useRequestedPlanning(scope: PlanningScope, available: boolean, open: () => void) {
  const request = useSyncExternalStore(listen, read, read);
  const latest = useRef(open);
  latest.current = open;
  const mine = available && !!request && keyOf(request) === keyOf(scope);
  useEffect(() => { if (mine && wanted) { set(); latest.current(); } }, [mine]);
}

/** For a request that no view took. */
export function useUnclaimedPlanning(open: (scope: PlanningScope) => void) {
  const request = useSyncExternalStore(listen, read, read);
  const latest = useRef(open);
  latest.current = open;
  useEffect(() => {
    if (!request) return;
    const timer = setTimeout(() => { set(); latest.current(request); }, VIEW_MS);
    return () => clearTimeout(timer);
  }, [request]);
}
