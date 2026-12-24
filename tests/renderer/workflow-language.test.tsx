// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import { workflowPauseCopy } from '../../src/renderer/components/workflow-pause';
import { TeamWorkflowView } from '../../src/renderer/components/TeamWorkflowView';
import { WorkflowStepRows } from '../../src/renderer/components/WorkflowStepRows';
import { ProposalPreview } from '../../src/renderer/components/WorkflowPlanner';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Atlas', path: 'example', createdAt: '2026-03-01T10:00:00Z' },
  columns: [{ id: 'todo', name: 'To Do', projectId: 'p', position: 0, agentId: null, autoStart: false, model: null, effort: null }],
  cards: [], agents: [], workflows: [], sessions: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

it.each([
  ['de', 'Automatik', 'Neuer Workflow', 'Ablauf vorschlagen', 'Schritt freigeben', 'Entscheidungen', 'Freigabe vor Start'],
  ['en', 'Autopilot', 'New workflow', 'Propose workflow', 'Approve step', 'Decisions', 'Approval before start'],
  ['fr', 'Automatique', 'Nouveau flux', 'Proposer un flux', 'Approuver l’étape', 'Décisions', 'Approbation avant démarrage'],
  ['zh-CN', '自动处理', '新建工作流', '提出工作流建议', '批准步骤', '决策', '启动前审批'],
  ['ru', 'Автоматика', 'Новый процесс', 'Предложить процесс', 'Одобрить шаг', 'Решения', 'Одобрение до запуска'],
] as const)('uses %s across the workflow surfaces and keeps the queue target and proposal content stable',
  (language, queue, create, propose, approve, decisions, approval) => {
    const host = document.createElement('main');
    host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
      <WorkflowView snapshot={snapshot} mutate={vi.fn()} />
      <TeamWorkflowView workspaceId="ws" expectedMemberId="member" projectId="p"
        onOpenAgents={vi.fn()} onOpenCard={vi.fn()} onOpenDecisions={vi.fn()} />
      <WorkflowStepRows columns={snapshot.columns} agents={[]} selectedIds={['todo']} approvalIds={[]}
        worktreeIds={[]} parallelIds={[]} agentByColumn={{}} modelByColumn={{}} effortByColumn={{}} codex={{ models: undefined, reload: vi.fn() }}
        toggleStep={vi.fn()} toggleApproval={vi.fn()} toggleWorktree={vi.fn()} toggleParallel={vi.fn()}
        changeAgent={vi.fn()} changeEffort={vi.fn()} changeModel={vi.fn()} />
      <ProposalPreview snapshot={snapshot} proposal={{ title: 'Ridge {0}', explanation: 'Route [column:todo]',
        cards: [{ title: 'Map', description: 'Offline' }], columnIds: ['todo'] }} accepting={false} onAccept={vi.fn()} />
    </UiLanguageContext.Provider>);
    expect(host.querySelector('#workflow-queue')?.getAttribute('aria-label')).toBe(queue);
    expect(host.querySelector('.workflow-workbench .view-header')?.textContent).toContain(create);
    expect(host.querySelector('.planner-request button')?.textContent).toContain(propose);
    expect(host.querySelector('.team-workflows .view-header')?.textContent).toContain(decisions);
    expect(host.querySelector('.workflow-step-row')?.textContent).toContain(approval);
    expect(host.querySelector('.workflow-step-row input[type="checkbox"]')?.hasAttribute('checked')).toBe(true);
    expect(host.querySelector('.proposal-preview h3')?.textContent).toBe('Ridge {0}');
    expect(host.querySelector('.proposal-preview p')?.textContent).toBe('Route [column:todo]');
    expect(host.querySelector('.workflow-plan-citations')?.textContent).toContain('To Do');
    expect(workflowPauseCopy('approval', language).action).toBe(approve);
  });

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('keeps the long rules of the queue folded in %s, each with its most important sentence beside its switch', language => {
  const host = document.createElement('main');
  host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <WorkflowView snapshot={{ ...snapshot, queue: { ...snapshot.queue, completedCount: 7 } }} mutate={vi.fn()} />
  </UiLanguageContext.Provider>);
  const rules = [...host.querySelectorAll<HTMLDetailsElement>('#workflow-queue .queue-rule')];
  expect(rules).toHaveLength(4);
  for (const rule of rules) {
    expect(rule.open).toBe(false);
    const short = rule.querySelector('summary')!.textContent!, long = rule.querySelector('p')!.textContent!;
    expect(short.length).toBeGreaterThan(5);
    expect(long.length).toBeGreaterThan(short.length);
  }
  for (const part of ['summary', 'p']) expect(new Set(rules.map(rule => rule.querySelector(part)!.textContent)).size).toBe(4);
  // Each one follows the switches that it explains, the last one closes the list.
  expect(rules.slice(0, 3).map(rule => rule.previousElementSibling!.className)).toEqual(['queue-policy', 'queue-policy', 'queue-policy']);
  expect(rules[3]!.querySelector('summary')!.textContent).toContain('7');
});
