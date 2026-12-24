// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard, TeamProjectMember } from '../../src/main/team-remote-client';
import { groupTeamPlannerCards, TeamPlannerTableView } from '../../src/renderer/components/TeamPlannerTableView';

const board: CollaborativeTeamBoard = {
  projectName: 'Sample', observedAt: '2026-01-01T10:00:00Z',
  columns: [{ id: 'todo', name: 'To Do' }, { id: 'doing', name: 'In progress' }],
  cards: [
    { id: 'card-a', columnId: 'todo', title: 'Plan header', priority: 'high', planningArea: 'Interface', nextStep: 'Review spacing', plannedDueDate: '2026-12-09', runningSince: null, revision: 1, assigneeMemberId: 'member-a', memberRun: null },
    { id: 'card-b', columnId: 'doing', title: 'Review navigation', priority: 'medium', planningArea: 'Interface', nextStep: null, plannedDueDate: null, runningSince: null, revision: 2, assigneeMemberId: null, memberRun: null },
    { id: 'card-c', columnId: 'todo', title: 'Choose scope', priority: 'none', planningArea: null, nextStep: null, plannedDueDate: null, runningSince: null, revision: 3, assigneeMemberId: 'removed-member', memberRun: null },
  ],
  recentMemberRuns: [], queueState: 'off', projectPauseState: 'active', truncated: false,
};
const members: TeamProjectMember[] = [{ id: 'member-a', displayName: 'Alex Lee', role: 'developer', roleRevision: 1,
  projectAccess: 'edit', canEditDraft: true, canManageTask: true, canStartAgent: true, colorKey: 'rose', colorRevision: 1 }];

it('uses the project roster color only for a resolvable assignee in the table', async () => {
  const view = await render('area');
  try {
    expect(view.host.querySelector('[data-card-id="card-a"] .team-planner-table-avatar')?.getAttribute('data-color')).toBe('rose');
    expect(view.host.querySelector('[data-card-id="card-c"] .team-planner-table-avatar')).toBeNull();
    expect(view.host.querySelector('[data-card-id="card-a"] .team-planner-table-owner')?.textContent).toContain('Alex Lee');
  } finally { await view.cleanup(); }
});

const priorAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (priorAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', priorAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  document.body.innerHTML = '';
});

async function render(groupBy: 'area' | 'stage', source = board, roster: TeamProjectMember[] | null = members) {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  await act(async () => { root.render(<TeamPlannerTableView board={source} members={roster} groupBy={groupBy} language="en" onOpenCard={onOpenCard} />); });
  return { host, onOpenCard, async cleanup() { await act(async () => { root.unmount(); }); host.remove(); } };
}

it('routes a member proposal and an exact admin request from the table to canonical card review', async () => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenProposal = vi.fn();
  const onReviewRequest = vi.fn();
  const requestId = '9716e41d-624a-48e0-9da0-50e7c9843bfb';
  try {
    await act(async () => { root.render(<TeamPlannerTableView board={board} members={members}
      groupBy="area" language="de" onOpenCard={vi.fn()} canPropose onOpenProposal={onOpenProposal} />); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('[data-card-id="card-a"] button')]
      .find((button) => button.textContent?.includes('Änderung vorschlagen'))!.click(); });
    expect(onOpenProposal).toHaveBeenCalledExactlyOnceWith('card-a');
    await act(async () => { root.render(<TeamPlannerTableView board={board} members={members}
      groupBy="area" language="de" onOpenCard={vi.fn()} onReviewRequest={onReviewRequest}
      pendingRequests={[{ requestId, cardId: 'card-a', cardTitle: 'Plan header',
        authorName: 'Alex Lee', createdAt: '2026-12-05T05:00:00Z', hasSource: true }]} />); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('[data-card-id="card-a"] button')]
      .find((button) => button.textContent?.includes('1 Vorschlag prüfen'))!.click(); });
    expect(onReviewRequest).toHaveBeenCalledExactlyOnceWith('card-a', requestId);
    expect(host.querySelectorAll('[data-card-id="card-b"] .team-planner-table-action button')).toHaveLength(0);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it.each(['truncated', 'error'] as const)('does not imply zero requests when the admin index is %s', async (coverage) => {
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  try {
    await act(async () => { root.render(<TeamPlannerTableView board={board} members={members}
      groupBy="area" language="de" onOpenCard={onOpenCard} canReview reviewCoverage={coverage}
      pendingRequests={coverage === 'truncated' ? [{ requestId: 'known', cardId: 'card-a',
        cardTitle: 'Plan header', authorName: 'Alex Lee', createdAt: '2026-12-05T05:00:00Z', hasSource: false }] : []} />); });
    const missing = host.querySelector<HTMLElement>('[data-card-id="card-b"] .team-planner-table-action')!;
    expect(missing.textContent).not.toContain('—');
    expect(missing.textContent).toContain('Anträge in Karte prüfen');
    expect(host.querySelector('.team-planner-table-note[role="status"]')?.textContent)
      .toContain(coverage === 'truncated' ? 'Mehr als 100 Anträge' : 'Antragsübersicht nicht erreichbar');
    await act(async () => { missing.querySelector('button')!.click(); });
    expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('card-b');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('groups the same canonical board cards by area or by workflow stage', () => {
  expect(groupTeamPlannerCards(board, 'area').map((group) => [group.label, group.cards.map((card) => card.id)]))
    .toEqual([['Interface', ['card-a', 'card-b']], ['', ['card-c']]]);
  expect(groupTeamPlannerCards(board, 'stage').map((group) => [group.label, group.cards.map((card) => card.id)]))
    .toEqual([['To Do', ['card-a', 'card-c']], ['In progress', ['card-b']]]);
});

it('sorts a copy by valid due date within each group and preserves canonical order for ties and missing dates', () => {
  const source = { ...board, cards: [
    { ...board.cards[0]!, plannedDueDate: null },
    { ...board.cards[1]!, plannedDueDate: '2026-12-10' },
    { ...board.cards[2]!, plannedDueDate: '2026-12-09', planningArea: 'Interface' },
    { ...board.cards[0]!, id: 'card-d', plannedDueDate: '2026-12-09' },
    { ...board.cards[0]!, id: 'card-e', plannedDueDate: '2026-02-31' },
  ] };
  expect(groupTeamPlannerCards(source, 'area', 'due')[0]?.cards.map((card) => card.id))
    .toEqual(['card-c', 'card-d', 'card-b', 'card-a', 'card-e']);
  expect(groupTeamPlannerCards(source, 'stage', 'due').find((group) => group.key === 'todo')?.cards.map((card) => card.id))
    .toEqual(['card-c', 'card-d', 'card-a', 'card-e']);
  expect(source.cards.map((card) => card.id)).toEqual(['card-a', 'card-b', 'card-c', 'card-d', 'card-e']);
  expect(groupTeamPlannerCards(source, 'area').find((group) => group.key === 'interface')?.cards.map((card) => card.id))
    .toEqual(['card-a', 'card-b', 'card-c', 'card-d', 'card-e']);
});

it('shows invalid dates as not planned without crashing a stale table', async () => {
  const view = await render('area', { ...board, cards: [{ ...board.cards[0]!, plannedDueDate: '2026-02-31' }] });
  try { expect(view.host.textContent).toContain('Not planned'); }
  finally { await view.cleanup(); }
});

it('shows real responsibility, next step and priority, and opens the canonical card', async () => {
  const view = await render('area');
  try {
    expect(view.host.textContent).toContain('Alex Lee');
    expect(view.host.textContent).toContain('Review spacing');
    expect(view.host.textContent).toContain('High');
    expect(view.host.textContent).toContain('Unassigned');
    expect(view.host.textContent).toContain('Member unavailable');
    expect(view.host.textContent).toContain('Not set');
    expect(view.host.textContent).toContain('Dec 09, 2026');
    expect(view.host.textContent).toContain('Not planned');
    await act(async () => { view.host.querySelector<HTMLButtonElement>('[data-card-id="card-b"] button')!.click(); });
    expect(view.onOpenCard).toHaveBeenCalledExactlyOnceWith('card-b');
    expect(view.host.querySelectorAll('input, select, textarea')).toHaveLength(0);
  } finally { await view.cleanup(); }
});

it('does not infer a missing member identity while the roster loads', async () => {
  const view = await render('stage', board, null);
  try {
    expect(view.host.textContent).toContain('Loading members');
    expect(view.host.textContent).not.toContain('Alex Lee');
  } finally { await view.cleanup(); }
});

it('shows the empty board without making up tasks', async () => {
  const view = await render('area', { ...board, cards: [] });
  try {
    expect(view.host.textContent).toContain('No tasks on this board.');
    expect(view.host.querySelectorAll('tbody tr')).toHaveLength(0);
  } finally { await view.cleanup(); }
});

it('keeps the card menu inside its row, so that a table has no scrollbar of its own', () => {
  const css = readFileSync('src/renderer/components/team-planner-table-view.css', 'utf8').replace(/\r\n/g, '\n');
  const menu = css.match(/\n(?::root\[data-theme\] )?\.team-planner-table-task \.team-table-card-actions \.card-quick-trigger \{([^}]*)\}/)![1]!;
  // Every other button in this cell is as high as the row. The menu once took that over and hung out of the last row.
  expect(menu).toMatch(/top: 50%; transform: translateY\(-50%\);/);
  expect(menu).toMatch(/min-height: 30px;/);
});
