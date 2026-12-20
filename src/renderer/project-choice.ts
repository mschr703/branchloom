import type { StudioAPI } from '../shared/types';
import type { SharedProjectTarget } from './use-team-projects';

type Named = { id: string; name: string };

/** Keep the original label unless another option looks the same. Never use a label as a target. */
export function choiceLabels(options: readonly Named[]) {
  const groups = new Map<string, Named[]>();
  for (const option of options) {
    const key = option.name.normalize('NFKC').trim().toLowerCase();
    const group = groups.get(key) ?? [];
    group.push(option);
    groups.set(key, group);
  }
  const labels = new Map<string, string>();
  for (const group of groups.values()) {
    const prefixes = group.map(item => item.id.slice(0, 8));
    const length = new Set(prefixes).size === group.length ? 8 : undefined;
    for (const item of group)
      labels.set(item.id, group.length === 1 ? item.name : `${item.name} · #${item.id.slice(0, length)}`);
  }
  return labels;
}

export function sharedProjectChoices(projects: readonly SharedProjectTarget[], fallback: string) {
  const groups = new Map<string, SharedProjectTarget[]>();
  for (const project of projects) {
    const items = groups.get(project.workspaceId) ?? [];
    items.push(project);
    groups.set(project.workspaceId, items);
  }
  const teams = choiceLabels([...groups].map(([id, items]) => ({ id, name: items[0]!.workspaceName || fallback })));
  const names = new Map<SharedProjectTarget, string>();
  for (const items of groups.values()) {
    const labels = choiceLabels(items.map(item => ({ id: item.projectId, name: item.projectName })));
    for (const item of items) names.set(item, labels.get(item.projectId)!);
  }
  return { groups, teams, names };
}

type Workspace = Awaited<ReturnType<StudioAPI['teamWorkspace']>>;

export function currentOwnerProject(state: Workspace, workspaceId: string, projectId: string, expectedMemberId: string) {
  return state.member.workspaceId === workspaceId && state.member.id === expectedMemberId &&
    state.member.role === 'owner' && !state.member.revokedAt &&
    state.projects.some(item => item.id === projectId && !item.archived);
}
