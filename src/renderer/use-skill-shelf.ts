import { useCallback, useEffect, useMemo, useState } from 'react';
import type { RoleScope } from '../shared/custom-roles';
import { pinned, skillKey, type CatalogSkill, type CatalogView, type PinnedSkill, type ProjectSkill, type SkillFailure, type SkillLibraryRequest, type SkillLibraryResponse, type SkillPage, type SkillPreview, type SkillSourceRequest } from '../shared/skill-library';
import type { TeamExtensionItem } from '../shared/team-extensions';
import type { SharedExtensions } from './team-extensions';

type Answered = Exclude<SkillLibraryResponse, { error: SkillFailure }>;
/** Either what was asked for or the reason in one word. */
export async function askSkills<K extends string>(request: SkillLibraryRequest, key: K): Promise<Extract<Answered, Record<K, unknown>> | { error: SkillFailure }> {
  try {
    const answer = await window.studio.skillLibrary(request);
    return key in answer || 'error' in answer ? answer as Extract<Answered, Record<K, unknown>> | { error: SkillFailure } : { error: 'failed' };
  } catch { return { error: 'failed' }; }
}
export const openSkillPage = (page: SkillPage) => { void askSkills({ action: 'open', page }, 'opened'); };

export const sharedSkillItem = (skill: PinnedSkill): Extract<TeamExtensionItem, { kind: 'agent-skill' }> => ({ kind: 'agent-skill', ...pinned(skill) });
export const sharedSkillEntry = (shared: SharedExtensions | undefined, skill: Pick<PinnedSkill, 'repository' | 'path'>) =>
  shared?.list?.entries.find(({ item }) => item.kind === 'agent-skill' && skillKey(item) === skillKey(skill));

type Loaded = { preview: SkillPreview } | { error: SkillFailure };
/** GitHub answers quicker to a few questions at once, and a pack stays readable while it loads. */
const AT_ONCE = 4;
/** The exact texts of these skills in their order. `retry` asks again for those that failed. */
export function useSkillPreviews(project: RoleScope | undefined, sources: readonly SkillSourceRequest[]): { answers: (Loaded | undefined)[]; retry: () => void } {
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map()), [turn, setTurn] = useState(0), keys = sources.map(source => JSON.stringify(source));
  useEffect(() => {
    let live = true;
    const waiting = sources.filter((_, index) => { const known = loaded.get(keys[index]!); return !known || 'error' in known; });
    const next = async (): Promise<void> => {
      const source = waiting.shift();
      if (!source || !live) return;
      const answer = await askSkills({ action: 'preview', scope: project ?? null, source }, 'preview');
      if (live) setLoaded(old => new Map(old).set(JSON.stringify(source), answer));
      return next();
    };
    for (let index = 0; index < AT_ONCE; index += 1) void next();
    return () => { live = false; };
  }, [keys.join(), turn]);
  const retry = useCallback(() => { setLoaded(old => new Map([...old].filter(([, answer]) => 'preview' in answer))); setTurn(count => count + 1); }, []);
  return { answers: keys.map(key => loaded.get(key)), retry };
}

/** Who already has it in this project, and whether that is this very version. */
export interface SkillUse { by: 'all' | 'mine'; digest: string }
export interface SkillShelf {
  view?: CatalogView; own: ProjectSkill[];
  refresh: () => Promise<void>;
  install: (tickets: string[]) => Promise<SkillFailure | null>;
  remove: (skill: PinnedSkill) => Promise<SkillFailure | null>;
  use: (skill: Pick<PinnedSkill, 'repository' | 'path'>) => SkillUse | undefined;
  /** What the catalogue says about it, in every language of the app. */
  listed: (skill: Pick<PinnedSkill, 'repository' | 'path'>) => CatalogSkill | undefined;
  /** The catalogue has a newer text than the one in use. */
  newer: (skill: PinnedSkill) => CatalogSkill | undefined;
}

export function useSkillShelf(project: RoleScope | undefined, shared: SharedExtensions | undefined): SkillShelf {
  const key = project && JSON.stringify([project.projectId, project.team?.workspaceId, project.team?.expectedMemberId]);
  const [view, setView] = useState<CatalogView>(), [held, setHeld] = useState<{ key?: string; skills: ProjectSkill[] }>({ skills: [] });
  const load = useCallback(async (refresh: boolean) => {
    const answer = await askSkills({ action: 'catalog', refresh }, 'catalog');
    if (!('error' in answer)) setView(answer.catalog);
  }, []);
  // What this device knows is there at once. The look at the public collection follows.
  useEffect(() => { void load(false).then(() => load(true)); }, [load]);
  useEffect(() => {
    let live = true;
    if (project) void askSkills({ action: 'own', scope: project }, 'skills').then(answer => { if (live && 'skills' in answer) setHeld({ key, skills: answer.skills }); });
    return () => { live = false; };
  }, [key]);
  const change = useCallback(async (request: SkillLibraryRequest): Promise<SkillFailure | null> => {
    const answer = await askSkills(request, 'skills');
    if ('error' in answer) return answer.error;
    setHeld({ key, skills: answer.skills });
    return null;
  }, [key]);
  const own = held.key === key ? held.skills : [];
  return useMemo(() => ({ view, own, refresh: () => load(true),
    install: async tickets => project ? change({ action: 'install', scope: project, tickets }) : 'denied',
    remove: async skill => project ? change({ action: 'remove', scope: project, key: skillKey(skill) }) : 'denied',
    use: skill => {
      const all = sharedSkillEntry(shared, skill)?.item, mine = own.find(item => skillKey(item) === skillKey(skill));
      return all?.kind === 'agent-skill' ? { by: 'all', digest: all.digest } : mine && { by: 'mine', digest: mine.digest };
    },
    listed: skill => view?.catalog.skills.find(item => skillKey(item) === skillKey(skill)),
    newer: skill => view?.catalog.skills.find(item => skillKey(item) === skillKey(skill) && item.digest !== skill.digest),
  }), [view, own, key, shared, change, load]);
}
