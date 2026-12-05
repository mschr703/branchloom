import type { TeamPlanBundleRequest, TeamPlanRequest } from '../shared/team-whiteboard';

export interface TeamManagerDecisionItem {
  id: string;
  kind: 'task' | 'bundle';
  title: string;
  requesterName: string;
  createdAt: string;
  sourceNodeId: string;
}

/** Only confirmed pending requests for this project; titles and source IDs come from the coordinator. */
export function teamManagerDecisionItems(projectId: string, tasks: TeamPlanRequest[],
  bundles: TeamPlanBundleRequest[]): TeamManagerDecisionItem[] {
  const taskItems: TeamManagerDecisionItem[] = tasks.filter((request) => request.projectId === projectId &&
    request.status === 'pending').map((request) => ({ id: request.id, kind: 'task', title: request.title,
      requesterName: request.requesterName, createdAt: request.createdAt, sourceNodeId: request.nodeId }));
  const bundleItems: TeamManagerDecisionItem[] = bundles.filter((request) => request.projectId === projectId &&
    request.status === 'pending').map((request) => ({ id: request.id, kind: 'bundle',
      title: `${request.preview.source.title} + ${request.preview.target.title}`,
      requesterName: request.requesterName, createdAt: request.createdAt,
      sourceNodeId: request.preview.sourceNodeId }));
  return [...taskItems, ...bundleItems].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
