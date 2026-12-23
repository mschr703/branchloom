import { expect, it } from 'vitest';
import type { TeamCardChangeRequest } from '../../src/shared/team-card-change';
import type { TeamPlanBundleRequest, TeamPlanRequest } from '../../src/shared/team-whiteboard';
import { teamManagerDecisionItems, withCardChanges } from '../../src/renderer/team-manager-decisions';

const task = (id: string, projectId = 'project', status: TeamPlanRequest['status'] = 'pending') => ({
  id, projectId, status, title: `Task ${id}`, requesterName: 'Alex', nodeId: `node-${id}`,
  createdAt: '2026-12-05T05:00:00.000Z',
}) as TeamPlanRequest;
const bundle = (id: string, projectId = 'project', status: TeamPlanBundleRequest['status'] = 'pending') => ({
  id, projectId, status, requesterName: 'Sam', createdAt: '2026-12-05T04:00:00.000Z',
  preview: { source: { title: 'API' }, target: { title: 'UI' }, sourceNodeId: `node-${id}` },
}) as TeamPlanBundleRequest;

it('uses only pending requests from the selected project and keeps their exact source IDs', () => {
  const items = teamManagerDecisionItems('project',
    [task('task'), task('accepted', 'project', 'approved'), task('foreign', 'other')],
    [bundle('bundle'), bundle('foreign-bundle', 'other')]);
  expect(items).toEqual([
    { id: 'bundle', kind: 'bundle', title: 'API + UI', requesterName: 'Sam',
      sourceNodeId: 'node-bundle', createdAt: '2026-12-05T04:00:00.000Z' },
    { id: 'task', kind: 'task', title: 'Task task', requesterName: 'Alex',
      sourceNodeId: 'node-task', createdAt: '2026-12-05T05:00:00.000Z' },
  ]);
});

it('returns no invented decision when both authenticated request lists are empty', () => {
  expect(teamManagerDecisionItems('project', [], [])).toEqual([]);
});

it('places a confirmed card proposal in the same chronological decision list', () => {
  expect(teamManagerDecisionItems('project', [task('task')], [], [{
    requestId: 'proposal', cardId: 'card', cardTitle: 'Review navigation',
    authorName: 'Jo', createdAt: '2026-12-05T04:30:00.000Z', hasSource: true,
  }])).toEqual([
    { id: 'proposal', kind: 'card', title: 'Review navigation', requesterName: 'Jo',
      cardId: 'card', hasSource: true, createdAt: '2026-12-05T04:30:00.000Z' },
    { id: 'task', kind: 'task', title: 'Task task', requesterName: 'Alex',
      sourceNodeId: 'node-task', createdAt: '2026-12-05T05:00:00.000Z' },
  ]);
});

it('puts open changes to cards between the other requests and keeps the one that is on the screen', () => {
  const change = (id: string, status: TeamCardChangeRequest['status'], createdAt: string) => ({ id, status, createdAt, cardId: 'card', cardTitle: 'Steg', authorName: 'Robin' }) as TeamCardChangeRequest;
  const items = teamManagerDecisionItems('project', [task('task')], [bundle('bundle')]);
  const changes = [change('late', 'pending', '2026-12-05T06:00:00.000Z'), change('between', 'pending', '2026-12-05T04:30:00.000Z'), change('done', 'accepted', '2026-12-05T04:10:00.000Z')];
  expect(withCardChanges(items, changes).map(item => item.id)).toEqual(['bundle', 'between', 'task', 'late']);
  expect(withCardChanges(items, changes)[1]).toEqual({ id: 'between', kind: 'change', title: 'Steg', requesterName: 'Robin', createdAt: '2026-12-05T04:30:00.000Z', request: changes[1] });
  expect(withCardChanges(items, changes, 'done').map(item => item.id)).toEqual(['bundle', 'done', 'between', 'task', 'late']);
});
