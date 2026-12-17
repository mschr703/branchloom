// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { cardDiagnostic } from '../../src/renderer/components/card-panel-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-02T10:00:00Z';
const card: Card = {
  id: 'card', projectId: 'p', columnId: 'todo', title: 'Agent starten', description: 'Beschreibung $& {title}',
  labels: ['Start $&'], priority: 'urgent', position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null,
  plannedDueDate: '2026-01-10',
};
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Sample', path: 'fixture', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'p', name: 'Angepasst', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], sessions: [], workflows: [], notes: [],
  agents: [{ id: 'worker', kind: 'custom', name: 'Titel', command: 'sample', args: [], model: null, enabled: true, role: 'review' }],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

it.each([
  ['de', 'Titel', 'Dringend', 'Agent für diesen Start', 'Auftrag', 'Agent starten', 'Git-Worktree prüfen', 'Termin speichern'],
  ['en', 'Title', 'Urgent', 'Agent for this run', 'Instructions', 'Start agent', 'Review Git worktree', 'Save date'],
  ['fr', 'Titre', 'Urgente', 'Agent pour cette exécution', 'Consignes', 'Lancer l’agent', 'Vérifier le worktree Git', 'Enregistrer la date'],
  ['zh-CN', '标题', '紧急', '本次运行的智能体', '指令', '启动智能体', '检查 Git 工作树', '保存日期'],
  ['ru', 'Название', 'Срочный', 'Агент для этого запуска', 'Задание', 'Запустить агента', 'Проверить рабочее дерево Git', 'Сохранить дату'],
] as const)('shows card controls in %s without altering project data or entering a prompt', (language, title, urgent, choose, prompt, start, review, saveDate) => {
  const mutate = vi.fn();
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <CardPanel card={card} snapshot={snapshot} mutate={mutate} onClose={vi.fn()} onOpenCard={vi.fn()} />
  </UiLanguageContext.Provider>);
  const editor = host.querySelector('.card-content-editor')!;
  expect(editor.querySelector('label')?.textContent).toBe(title);
  expect(editor.querySelector('input')?.value).toBe(card.title);
  expect(editor.querySelector('textarea')?.value).toBe(card.description);
  expect(editor.querySelector('option[value="urgent"]')?.textContent).toBe(urgent);
  expect(editor.querySelector('option[value="todo"]')?.textContent).toBe('Angepasst');
  expect(editor.querySelector('.card-label-editor-chip button')?.getAttribute('aria-label')).toContain('Start $&');
  const option = host.querySelector('option[value="worker"]')!;
  expect(option.textContent).toContain('Titel');
  expect(option.closest('label')?.textContent).toContain(choose);
  const instructions = host.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!;
  expect(instructions.closest('label')?.textContent).toBe(prompt);
  expect(instructions.value).toBe('');
  expect(host.querySelector('.agent-actions .primary-button')?.textContent?.trim()).toBe(start);
  expect(host.textContent).toContain(review);
  expect(host.querySelector('.card-schedule-controls button')?.textContent).toBe(saveDate);
  expect(host.querySelector<HTMLInputElement>('.card-schedule-controls input')?.value).toBe(card.plannedDueDate);
  expect(mutate).not.toHaveBeenCalled();
});

it('translates only known card diagnostics', () => {
  expect(cardDiagnostic('fr', 'Keine neuen Commits im Worktree.')).toBe('Aucun nouveau commit dans le worktree.');
  expect(cardDiagnostic('zh-CN', 'Höchstens 12 Labels pro Karte.')).toBe('每张卡片最多 12 个标签。');
  expect(cardDiagnostic('ru', 'Agent starten')).toBe('Agent starten');
});
