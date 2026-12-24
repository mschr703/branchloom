import { useEffect, useRef, useSyncExternalStore } from 'react';
import { teamAccessDenied } from '../shared/team-access';
import { checkedLocalProjectProfile, type LocalProjectScope } from '../shared/local-project-profile';
import { checkedProjectProfile, type ProjectProfile, type ProjectProfileColor, type ProjectProfileScope } from '../shared/team-project-profile';

/** A team's membership, or a project that only exists on this device. */
export type ProjectScope = ProjectProfileScope | LocalProjectScope;

/** The part of a project profile that helps to recognize a project in a list. */
export interface ProjectMark { picture: string | null; color: ProjectProfileColor }

const minute = 60_000;
const limit = 200;
const marks = new Map<string, { mark: ProjectMark | null; at: number; revision?: number }>();
const loading = new Set<string>();
const listeners = new Set<() => void>();
let version = 0;

// A picture belongs to one membership. Another account on this device must request it again.
export function projectScopeKey(scope: ProjectScope): string {
  return 'workspaceId' in scope ? [scope.workspaceId, scope.projectId, scope.expectedMemberId].join('/') : 'local/' + scope.projectId;
}

export async function readProjectProfile(scope: ProjectScope): Promise<ProjectProfile> {
  if (!('workspaceId' in scope)) {
    const local = { projectId: scope.projectId };
    return checkedLocalProjectProfile(await window.studio.localProjectProfile(local), local);
  }
  const team = { workspaceId: scope.workspaceId, projectId: scope.projectId, expectedMemberId: scope.expectedMemberId };
  return checkedProjectProfile(await window.studio.teamProjectProfile(team), team);
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
}

/** Keep every confirmed answer, no matter which view asked for it. */
export function rememberProjectMark(scope: ProjectScope, profile: ProjectProfile | null) {
  const key = projectScopeKey(scope);
  const before = marks.get(key)?.mark;
  const mark = profile && { picture: profile.picture, color: profile.details?.color ?? 'none' };
  marks.delete(key);
  marks.set(key, { at: Date.now(), mark, revision: profile?.revision });
  if (marks.size > limit) marks.delete(marks.keys().next().value!);
  if (before !== undefined && before?.picture === mark?.picture && before?.color === mark?.color) return;
  version++;
  for (const listener of listeners) listener();
}

/** Load a few at a time. A long project list must not use up the request limit of a team server. */
async function load(scopes: ProjectScope[], age: number, live: () => boolean) {
  const waiting = scopes.filter(scope => {
    const known = marks.get(projectScopeKey(scope));
    return !loading.has(projectScopeKey(scope)) && !(known && Date.now() - known.at < age);
  });
  const remote = waiting.filter(scope => 'workspaceId' in scope).slice(0, 30);
  const queue = [...remote, ...waiting.filter(scope => !('workspaceId' in scope))];
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (queue.length && live()) {
      const scope = queue.shift()!;
      const key = projectScopeKey(scope);
      if (loading.has(key)) continue;
      loading.add(key);
      const before = marks.get(key);
      try {
        const profile = await readProjectProfile(scope);
        // A dialog can confirm an edit while the list is still loading.
        const current = marks.get(key);
        if (current === before || (current?.revision !== undefined && profile.revision > current.revision))
          rememberProjectMark(scope, profile);
      } catch (reason) {
        if (marks.get(key) === before || teamAccessDenied(reason)) rememberProjectMark(scope, null);
      } finally { loading.delete(key); }
    }
  }));
}

function useLoadedMarks(scopes: ProjectScope[], age: number) {
  const latest = useRef(scopes);
  latest.current = scopes;
  const request = scopes.map(projectScopeKey).join('\n');
  useEffect(() => {
    if (!request) return;
    let live = true;
    const read = () => { if (!document.hidden) void load(latest.current, age, () => live); };
    read();
    // A little later than the age, so that the timer never finds an entry that is only almost old enough.
    const timer = setInterval(read, age + 100);
    return () => { live = false; clearInterval(timer); };
  }, [request, age]);
}

/** Pictures and colors for the open project and a visible list. Unknown ones stay undefined until they are loaded. */
export function useProjectMarks(active: ProjectScope | undefined, listed: ProjectScope[]) {
  useSyncExternalStore(subscribe, () => version, () => version);
  useLoadedMarks(active ? [active] : [], minute);
  useLoadedMarks(listed, 5 * minute);
  return (scope: ProjectScope | undefined) => scope && marks.get(projectScopeKey(scope))?.mark;
}
