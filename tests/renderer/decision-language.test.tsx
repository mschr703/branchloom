import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { DecisionInbox, ReviewInboxList } from '../../src/renderer/components/DecisionInbox';
import { CrossProjectInbox } from '../../src/renderer/components/CrossProjectInbox';
import { TeamPlanRequestInbox } from '../../src/renderer/components/TeamPlanRequestInbox';
import { TeamPlanBundleInbox } from '../../src/renderer/components/TeamPlanBundleInbox';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Example', path: 'example', createdAt: '' },
  columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

it.each([
  ['de', 'Entscheidungen', 'Agentenfragen', 'Alle Projekte', 'Whiteboard-Anträge', 'Verknüpfte Aufgaben', 'Als gelesen markieren'],
  ['en', 'Decisions', 'Agent questions', 'All projects', 'Whiteboard requests', 'Linked tasks', 'Mark as read'],
  ['fr', 'Décisions', 'Questions des agents', 'Tous les projets', 'Demandes du tableau blanc', 'Tâches liées', 'Marquer comme lu'],
  ['zh-CN', '决策', '智能体问题', '所有项目', '白板申请', '关联任务', '标为已读'],
  ['ru', 'Решения', 'Вопросы агентов', 'Все проекты', 'Запросы с холста', 'Связанные задачи', 'Отметить как прочитанное'],
] as const)('shows decision entry points in %s without changing review text', (language, title, questions, projects, plans, links, mark) => {
  const action = vi.fn();
  const team = { workspaceId: 'ws', projectId: 'p', board: null, canDecide: true, onOpenNode: action };
  const page = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <DecisionInbox snapshot={snapshot} onOpenCard={action} onOpenSession={action} onOpenWorkflow={action}
      onOpenGlobalItem={action} onOpenDiffComment={action} onOpenQueue={action} onOpenQaReport={action}
      onAcknowledgeSession={action} onOpenPlan={action} />
    <CrossProjectInbox onOpen={action} />
    <TeamPlanRequestInbox {...team} />
    <TeamPlanBundleInbox {...team} />
    <ReviewInboxList items={[{ id: 'g', sourceId: 'c', projectId: 'p', sourceTitle: 'Plan öffnen',
      location: 'Hafen $&', body: 'Freigabe', kind: 'guest', createdAt: '2026-01-01T10:00:00Z' }]}
      hasMore={false} loadingMore={false} busy={null} onOpenCard={action} onOpenPlan={action}
      onOpenDiffComment={action} onOpenQaReport={action} onAcknowledge={action} onLoadMore={action} />
  </UiLanguageContext.Provider>);
  expect(page).toContain('<h2>' + title + '</h2>');
  for (const label of [questions, projects, plans, links, mark]) expect(page).toContain(label);
  expect(page).toContain('<h4>Plan öffnen</h4>');
  expect(page).toContain('<p>Freigabe</p>');
  expect(page).toContain('Hafen $&amp;');
  expect(action).not.toHaveBeenCalled();
});
