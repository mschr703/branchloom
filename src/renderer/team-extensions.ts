import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { SpecialistRole } from '../shared/card-specialists';
import type { ProjectRole, RoleLibrary, RoleScope } from '../shared/custom-roles';
import type { ExtensionState } from '../shared/extensions';
import { builtInReviews, type ReviewSkill, type SkillLanguage, type SkillRequest } from '../shared/review-skills';
import type { ProjectSkill } from '../shared/skill-library';
import { pausedPlugins, teamExtensionKey, validTeamExtensionItem, type PluginDuty, type TeamExtensionEntry, type TeamExtensionItem, type TeamExtensionList,
  type TeamExtensionOperation, type TeamExtensionResult, type TeamExtensionScope } from '../shared/team-extensions';
import { profileNameKey } from '../shared/team-profile';
import type { RoleTemplate } from './components/role-copy';

export type ExtensionFailure = Extract<TeamExtensionResult, { error: string }>['error'];
export type LibraryPanel = 'skills' | 'roles';
/** Where the project opens. A start only fills in what the person then confirms or drops. */
export type LibraryTarget = { panel: 'skills'; skill?: SpecialistRole; start?: 'template' | 'own' }
  | { panel: 'roles'; start?: RoleTemplate | 'own' };
export type DeviceLibrary = {
  skills: ReviewSkill[]; roles: ProjectRole[]; agents: RoleLibrary['agents'];
  problems: Partial<Record<LibraryPanel, 'limited' | 'failed'>>;
};
export const noLibrary: DeviceLibrary = { skills: [], roles: [], agents: [], problems: {} };

/** Reads what this project already uses on this device. Without the needed rights nothing is shown. */
export async function readLibrary(project: RoleScope, only?: Set<string>): Promise<DeviceLibrary> {
  const [skills, roles] = await Promise.allSettled([
    only && !only.has('skill') ? { active: [] } : window.studio.reviewSkills({ ...project, action: 'list' }),
    only && !only.has('role') ? { roles: [], agents: [] } : window.studio.customRoles({ ...project, action: 'list' })]);
  const problem = (result: PromiseSettledResult<unknown>) => result.status === 'fulfilled' ? undefined
    : /SKILL_ACCESS|Project access changed/.test(String(result.reason)) ? 'limited' as const : 'failed' as const;
  return { skills: skills.status === 'fulfilled' ? skills.value.active : [],
    roles: roles.status === 'fulfilled' ? roles.value.roles : [], agents: roles.status === 'fulfilled' ? roles.value.agents : [],
    problems: { skills: problem(skills), roles: problem(roles) } };
}

/** What an entry of the project means for this device. Nothing here is guessed for other members. */
/** Skills for agents need nothing from anybody. Every device loads them by itself. */
export type DeviceItem = Exclude<TeamExtensionItem, { kind: 'agent-skill' }>;
export type ExtensionStatus = 'active' | 'off' | 'missing' | 'differs' | 'outdated' | 'blocked' | 'limited' | 'unknown';

export function newerVersion(a: string, b: string): boolean {
  const [left, right] = [a, b].map(value => value.split('.').map(Number));
  const index = left!.findIndex((part, position) => part !== right![position]);
  return index >= 0 && left![index]! > right![index]!;
}

export function extensionStatus(item: DeviceItem, plugins: ExtensionState[], library: DeviceLibrary): ExtensionStatus {
  if (item.kind === 'plugin') {
    const known = plugins.find(entry => entry.id === item.id);
    if (!known || newerVersion(item.version, known.version)) return 'outdated';
    if (known.blocked) return 'blocked';
    return !known.installed ? 'missing' : known.review ? 'differs' : known.enabled ? 'active' : 'off';
  }
  const problem = library.problems[item.kind === 'role' ? 'roles' : 'skills'];
  if (problem) return problem === 'limited' ? 'limited' : 'unknown';
  if (item.kind === 'role') {
    const own = ownRole(item, library);
    // A role that is required here still covers what the project asks for.
    return !own ? 'missing' : own.mission === item.mission && (own.mode === 'required' ? 'context' : own.mode) === item.mode ? 'active' : 'differs';
  }
  const own = library.skills.find(skill => skill.role === item.role);
  return !own ? 'missing' : own.criteria.join('\n') === item.criteria.join('\n') ? 'active' : 'differs';
}

export function ownRole(item: Extract<TeamExtensionItem, { kind: 'role' }>, library: DeviceLibrary) {
  return library.roles.find(role => profileNameKey(role.name) === teamExtensionKey(item));
}

/** Exactly what the others would see. The agent, the checks and the consultation setting stay on this device. */
export const sharedRole = ({ name, mission, mode }: ProjectRole): DeviceItem =>
  ({ kind: 'role', name, mission, mode: mode === 'required' ? 'context' : mode });
/** For everybody means that everybody has to allow it. The owner can take that back. */
export const sharedPlugin = ({ id, name, version }: ExtensionState): DeviceItem => ({ kind: 'plugin', id, name, version, required: true });
export function sharedSkill({ role, criteria, source, origin }: ReviewSkill): DeviceItem {
  const item = { kind: 'skill' as const, role, criteria, source, origin: origin ?? null };
  return validTeamExtensionItem(item) ? item : { kind: 'skill', role, criteria, source: 'file', origin: null };
}

/** Uses the project's text with an agent of this device. An existing role keeps its agent and its own checks. */
export async function adoptRole(project: RoleScope, item: Extract<TeamExtensionItem, { kind: 'role' }>, agentId: string) {
  const library = await window.studio.customRoles({ ...project, action: 'list' });
  const own = library.roles.find(role => profileNameKey(role.name) === teamExtensionKey(item));
  const { name, mission, mode } = item;
  await window.studio.customRoles({ ...project, action: 'save', revision: library.revision, role: own
    ? { ...own, name, mission, mode: own.mode === 'required' ? own.mode : mode }
    : { name, mission, mode, agentId, skills: [], tools: [], advisor: null } });
}

/** Loads the questions from where they came from and only continues when they still read the same. */
export async function adoptSkill(project: RoleScope, item: Extract<TeamExtensionItem, { kind: 'skill' }>) {
  const { role, criteria, source, origin } = item;
  const language = source === 'built-in' && (Object.keys(builtInReviews[role]) as SkillLanguage[])
    .find(key => criteria.every(line => builtInReviews[role][key].includes(line)));
  const from: Extract<SkillRequest, { action: 'preview' }>['from'] = language ? { source: 'built-in', language }
    : origin ? { source: 'github', url: origin } : { source: 'file', markdown: criteria.map(line => '- ' + line).join('\n') };
  const { draft, revision } = await window.studio.reviewSkills({ ...project, action: 'preview', role, from });
  const selected = criteria.map(line => draft?.criteria.indexOf(line) ?? -1);
  if (!draft || selected.includes(-1)) throw Error('The source no longer matches.');
  await window.studio.reviewSkills({ ...project, action: 'activate', revision, ticket: draft.ticket, selected, confirmed: true });
}

const skipKey = 'branchloom.extension-skips';
function readSkips(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(skipKey) ?? '[]');
    return Array.isArray(saved) ? saved.filter(item => typeof item === 'string') : [];
  } catch { return []; }
}
/** A skip ends as soon as someone changes the entry. */
const skipId = (scope: TeamExtensionScope, entry: TeamExtensionEntry) => [scope.expectedMemberId, scope.projectId, entry.stamp].join('/');

export type SharedExtensions = {
  /** The list only changes while the project is open for changes. */
  readOnly: boolean;
  state: 'loading' | 'ready' | ExtensionFailure;
  list: TeamExtensionList | null; hidden: number;
  /** Who has to allow which plugin. Empty with an older team server. */ duty?: PluginDuty;
  /** How far this device is with the skills for everybody. */ skills: ProjectSkill[];
  /** Entries this device could set up now, without the skipped ones. */
  missing: number;
  reload: () => void;
  change: (operation: TeamExtensionOperation) => Promise<ExtensionFailure | null>;
  skipped: (entry: TeamExtensionEntry) => boolean;
  skip: (entry: TeamExtensionEntry, on: boolean) => void;
};
const minute = 60_000;

export function useTeamExtensions(scope: TeamExtensionScope | undefined, library: RoleScope | undefined, readOnly: boolean): SharedExtensions | undefined {
  const key = scope && [scope.workspaceId, scope.projectId, scope.expectedMemberId].join('/');
  const current = useRef(key);
  current.current = key;
  const [held, setHeld] = useState<{ key?: string; state: SharedExtensions['state']; list: TeamExtensionList | null; hidden: number; duty?: PluginDuty; skills: ProjectSkill[] }>(
    { state: 'loading', list: null, hidden: 0, skills: [] });
  const [missing, setMissing] = useState<{ key?: string; entries: TeamExtensionEntry[] }>({ entries: [] });
  const [skips, setSkips] = useState(readSkips);
  const turn = useRef(0);
  const changing = useRef<string | undefined>(undefined);
  const send = useCallback(async (operation: TeamExtensionOperation): Promise<ExtensionFailure | null> => {
    if (!scope || !key) return 'failed';
    const reading = operation.action === 'read';
    // A read next to a change could bring back the state from before it.
    if (reading && changing.current === key) return null;
    const id = ++turn.current;
    if (!reading) changing.current = key;
    let result: TeamExtensionResult = { error: 'failed' };
    try { result = await window.studio.teamExtensions({ ...scope, operation }); } catch { /* The list keeps its last confirmed state. */ }
    if (!reading && changing.current === key) changing.current = undefined;
    if (current.current !== key || turn.current !== id) return 'error' in result ? result.error : null;
    if ('error' in result) {
      if (reading) setHeld(old => old.key === key && old.state === result.error ? old
        : { ...(old.key === key ? old : { list: null, hidden: 0, skills: [] }), key, state: result.error });
      return result.error;
    }
    const { list, hidden, skills = [] } = result, demands = list.entries.some(({ item }) => item.kind === 'plugin' && item.required);
    setHeld(old => {
      // Without an answer about the plugins, the last one still holds.
      const next = { key, state: 'ready' as const, list, hidden, skills, duty: result.duty ?? (demands && old.key === key ? old.duty : undefined) };
      return JSON.stringify(old) === JSON.stringify(next) ? old : next;
    });
    return null;
  }, [key]);
  const reload = useCallback(() => { void send({ action: 'read' }); }, [send]);
  useEffect(() => {
    if (!key) return;
    let last = Date.now();
    reload();
    const refresh = () => {
      if (document.hidden || Date.now() - last < minute - 1000) return;
      last = Date.now();
      reload();
    };
    const timer = setInterval(refresh, minute);
    window.addEventListener('focus', refresh);
    // What was just allowed or taken back here reaches the team right away.
    window.addEventListener('branchloom:extensions-changed', reload);
    return () => { clearInterval(timer); window.removeEventListener('focus', refresh); window.removeEventListener('branchloom:extensions-changed', reload); };
  }, [key, reload]);
  const paused = held.key === key && pausedPlugins(held.duty).length > 0;
  useEffect(() => {
    if (!paused) return;
    // Whoever waits for the owner should not wait a whole minute more once the duty is gone.
    const timer = setInterval(() => { if (!document.hidden) reload(); }, 10_000);
    return () => clearInterval(timer);
  }, [paused, reload]);
  const list = held.key === key ? held.list : null;
  useEffect(() => {
    if (!list || !library) return;
    let live = true;
    const count = () => {
      const kinds = new Set<string>(list.entries.map(entry => entry.item.kind));
      if (!kinds.size) return setMissing({ key, entries: [] });
      void Promise.all([window.studio.extensionCatalog(), readLibrary(library, kinds)]).then(([plugins, own]) => {
        if (live) setMissing({ key, entries: list.entries.filter(({ item }) => item.kind !== 'agent-skill' && extensionStatus(item, plugins, own) === 'missing') });
      }).catch(() => undefined);
    };
    count();
    window.addEventListener('branchloom:extensions-changed', count);
    return () => { live = false; window.removeEventListener('branchloom:extensions-changed', count); };
  }, [list, library?.projectId, library?.team?.expectedMemberId]);
  const skipped = useCallback((entry: TeamExtensionEntry) => !!scope && skips.includes(skipId(scope, entry)), [key, skips]);
  const skip = useCallback((entry: TeamExtensionEntry, on: boolean) => {
    if (!scope) return;
    const id = skipId(scope, entry);
    const next = [...readSkips().filter(item => item !== id), ...(on ? [id] : [])].slice(-200);
    try { localStorage.setItem(skipKey, JSON.stringify(next)); } catch { /* It still counts until the next start. */ }
    setSkips(next);
  }, [key]);
  return useMemo(() => key ? { readOnly, state: held.key === key ? held.state : 'loading', list, hidden: held.key === key ? held.hidden : 0, skills: held.key === key ? held.skills : [], ...(held.key === key && held.duty && { duty: held.duty }),
    missing: missing.key === key && list ? missing.entries.filter(entry => list.entries.some(item => item.stamp === entry.stamp) && !skipped(entry)).length : 0,
    reload, change: send, skipped, skip } : undefined, [key, readOnly, held, list, missing, reload, send, skipped, skip]);
}
