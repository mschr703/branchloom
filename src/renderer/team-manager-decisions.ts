import type { TeamPlanBundleRequest, TeamPlanRequest } from '../shared/team-whiteboard';
import type { TeamCardPlanningDecisionList } from '../main/team-card-planning-requests';
import type { TeamCardChangeRequest } from '../shared/team-card-change';

type DecisionBase = {
  id: string;
  title: string;
  requesterName: string;
  createdAt: string;
};
export type TeamManagerDecisionItem = DecisionBase & (
  { kind: 'task' | 'bundle'; sourceNodeId: string } |
  { kind: 'card'; cardId: string; hasSource: boolean } |
  { kind: 'change'; request: TeamCardChangeRequest }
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
  return inOrder([...taskItems, ...bundleItems, ...cardItems]);
}

const inOrder = (items: TeamManagerDecisionItem[]) => items.sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));

/** Open changes to existing cards join the list. The one on the screen stays there with its decision. */
export function withCardChanges(items: TeamManagerDecisionItem[], changes: readonly TeamCardChangeRequest[], shownId?: string): TeamManagerDecisionItem[] {
  return inOrder([...items, ...changes.filter(({ id, status }) => status === 'pending' || id === shownId).map(request =>
    ({ id: request.id, kind: 'change' as const, title: request.cardTitle, requesterName: request.authorName, createdAt: request.createdAt, request }))]);
}
