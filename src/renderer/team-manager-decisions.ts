import type { TeamPlanBundleRequest, TeamPlanRequest } from '../shared/team-whiteboard';
import type { TeamCardPlanningDecisionList } from '../main/team-card-planning-requests';

type DecisionBase = {
  id: string;
  title: string;
  requesterName: string;
  createdAt: string;
};
export type TeamManagerDecisionItem = DecisionBase & (
  { kind: 'task' | 'bundle'; sourceNodeId: string } |
  { kind: 'card'; cardId: string; hasSource: boolean }
);

/** Only confirmed pending requests for this project; titles and source IDs come from the coordinator. */
export function teamManagerDecisionItems(projectId: string, tasks: TeamPlanRequest[],
  bundles: TeamPlanBundleRequest[], cardDecisions: TeamCardPlanningDecisionList['items'] = []): TeamManagerDecisionItem[] {
  const taskItems: TeamManagerDecisionItem[] = tasks.filter((request) => request.projectId === projectId &&
    request.status === 'pending').map((request) => ({ id: request.id, kind: 'task', title: request.title,
      requesterName: request.requesterName, createdAt: request.createdAt, sourceNodeId: request.nodeId }));
  const bundleItems: TeamManagerDecisionItem[] = bundles.filter((request) => request.projectId === projectId &&
    request.status === 'pending').map((request) => ({ id: request.id, kind: 'bundle',
      title: `${request.preview.source.title} + ${request.preview.target.title}`,
      requesterName: request.requesterName, createdAt: request.createdAt,
      sourceNodeId: request.preview.sourceNodeId }));
  const cardItems: TeamManagerDecisionItem[] = cardDecisions.map((item) => ({
    id: item.requestId, kind: 'card', title: item.cardTitle, requesterName: item.authorName,
    createdAt: item.createdAt, cardId: item.cardId, hasSource: item.hasSource }));
  return [...taskItems, ...bundleItems, ...cardItems].sort((a, b) =>
    a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
}
