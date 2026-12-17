// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { boardCount, boardLabels } from '../../src/renderer/board-language';
import { BoardView } from '../../src/renderer/components/BoardView';
import { PlannerTableView } from '../../src/renderer/components/PlannerTableView';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { TeamPlannerTableView } from '../../src/renderer/components/TeamPlannerTableView';
import type { ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-03-01T10:00:00Z';
const card = { id: 'test-card', projectId: 'p', columnId: 'c', title: 'Ridge {0}', description: '',
  priority: 'urgent' as const, labels: [], position: 0, createdAt: stamp, updatedAt: stamp,
  archivedAt: null, plannedDueDate: '2026-03-03', nextStep: null, assigneeMemberId: null };
const snapshot = {
  project: { id: 'p', name: 'Atlas', path: 'example', createdAt: stamp },
  columns: [{ id: 'c', projectId: 'p', name: 'Trail', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], agents: [], sessions: [], workflows: [], notes: [],
} as ProjectSnapshot;
const board = { columns: [{ id: 'c', name: 'Trail', startsAgent: false }],
  cards: [{ ...card, revision: 1, runningSince: null, planningArea: null, memberRun: null }], projectName: 'Atlas',
  observedAt: stamp, recentMemberRuns: [], queueState: 'off', projectPauseState: 'active', truncated: false,
} as CollaborativeTeamBoard;

it.each([
  ['de', 'Karten suchen', 'Neue Aufgabe', 'Tabelle', 'Dringend', 'Nächster Schritt', 'Agentensitzungen', 'Nicht zugewiesen'],
  ['en', 'Search cards', 'New task', 'Table', 'Urgent', 'Next step', 'Agent sessions', 'Unassigned'],
  ['fr', 'Rechercher des cartes', 'Nouvelle tâche', 'Tableau', 'Urgente', 'Étape suivante', 'Sessions d’agents', 'Non attribuée'],
  ['zh-CN', '搜索卡片', '新建任务', '表格', '紧急', '下一步', '智能体会话', '未分配'],
  ['ru', 'Найти карточки', 'Новая задача', 'Таблица', 'Срочный', 'Следующий шаг', 'Сеансы агентов', 'Не назначено'],
] as const)('shows local and shared board controls and both tables in %s', (language, search, create, table, priority, next, sessions, unassigned) => {
  const local = renderToStaticMarkup(<BoardView snapshot={snapshot} mutate={vi.fn()} language={language} />);
  const remote = renderToStaticMarkup(<RemoteTeamBoardView workspaceId="w" projectId="p" projectName="Atlas"
    onTeam={vi.fn()} language={language} />);
  for (const html of [local, remote]) {
    expect(html).toContain(`aria-label="${search}"`);
    expect(html).toContain(`>${table}</button>`);
  }
  expect(local).toContain(create);
  expect(local).toContain(sessions);
  expect(local).toContain(priority);
  const localTable = renderToStaticMarkup(<PlannerTableView cards={[card]} columns={snapshot.columns}
    groupBy="stage" sessions={[]} projectMembers={null} language={language} onOpenCard={vi.fn()} onSavePlanning={vi.fn()} />);
  const sharedTable = renderToStaticMarkup(<TeamPlannerTableView board={board} members={null}
    groupBy="stage" language={language} onOpenCard={vi.fn()} />);
  for (const html of [localTable, sharedTable]) {
    expect(html).toContain(`data-label="${next}"`);
    expect(html).toContain(priority);
    expect(html).toContain(unassigned);
    expect(html).toContain('Ridge {0}');
    expect(html).toContain('Trail');
  }
  expect(localTable).toContain(boardLabels(language)('editDate', card.title));
});

it('keeps task titles literal and uses the correct Russian counts', () => {
  expect(boardLabels('en')('openCard', '{1} $&', 'Drafts')).toBe('Open card “{1} $&” in “Drafts”');
  expect([1, 2, 5, 11, 21].map(n => boardCount('ru', 'tasks', n)))
    .toEqual(['1 задача', '2 задачи', '5 задач', '11 задач', '21 задача']);
});
