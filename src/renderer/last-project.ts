import type { SharedProjectTarget } from './use-team-projects';

export type LastProject = { projectId: string; workspaceId?: string; memberId?: string };
const KEY = 'branchloom:last-project';
const text = (value: unknown) => typeof value === 'string' && value.length > 0 && value.length <= 200;

/** Only ids. Names stay with the project, so nothing readable is left once access ends. */
export function rememberProject(project: LastProject | SharedProjectTarget) {
  const { workspaceId, projectId } = project;
  const memberId = 'expectedMemberId' in project ? project.expectedMemberId : 'memberId' in project ? project.memberId : undefined;
  if (!projectId || (workspaceId && !memberId)) return;
  try { localStorage.setItem(KEY, JSON.stringify({ projectId, ...(workspaceId && { workspaceId, memberId }) })); }
  catch { /* The project opens as before, only not by itself next time. */ }
}

export function lastProject(): LastProject | null {
  try {
    const saved = JSON.parse(localStorage.getItem(KEY) ?? 'null') as LastProject | null;
    if (!saved || !text(saved.projectId)) return null;
    if (saved.workspaceId === undefined) return { projectId: saved.projectId };
    return text(saved.workspaceId) && text(saved.memberId)
      ? { projectId: saved.projectId, workspaceId: saved.workspaceId, memberId: saved.memberId } : null;
  } catch { return null; }
}

export const isLastProject = (last: LastProject | null, item: SharedProjectTarget) => Boolean(last?.workspaceId &&
  last.workspaceId === item.workspaceId && last.projectId === item.projectId && last.memberId === item.expectedMemberId);

/** The project a start opens on this device. */
export function startProject(projects: { id: string }[]): string | null {
  const last = lastProject();
  return (last && !last.workspaceId && projects.find(item => item.id === last.projectId) || projects[0])?.id ?? null;
}
