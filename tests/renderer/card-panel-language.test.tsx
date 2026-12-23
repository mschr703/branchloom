// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { CardPanel, directCardPrompt } from '../../src/renderer/components/CardPanel';
import { cardDiagnostic, cardPanelCopy } from '../../src/renderer/components/card-panel-language';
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

it.each(Object.values(cardPanelCopy))('includes the stored task once and keeps the blank and manual paths distinct', labels => {
  const compose = (instruction: string, include = true) => directCardPrompt(instruction, card.description, include, labels);
  expect(compose('  ').prompt).toBeUndefined();
  expect(compose('  Check only  ', false).prompt).toBe('Check only');
  expect(compose('Check only').prompt).toBe([labels.description, card.description, '', labels.prompt, 'Check only'].join('\n'));
  expect(compose(card.description + '\nFollow up').prompt).toBe(card.description + '\nFollow up');
  expect(directCardPrompt('One\nTwo', 'One\r\nTwo', true, labels).prompt).toBe('One\nTwo');
  expect(directCardPrompt('Check', ' ', true, labels).prompt).toBe('Check');
  expect(compose('x'.repeat(30_000)).tooLong).toBe(true);
  expect(compose('x'.repeat(30_000), false).tooLong).toBe(false);
  expect(compose('x'.repeat(30_001), false).tooLong).toBe(true);
});

it('previews exactly what starts, allows opting out and never saves uncommitted description edits', async () => {
  const host = document.body.appendChild(document.createElement('main'));
  const root = createRoot(host);
  const startSession = vi.fn(async () => null), updateCard = vi.fn();
  const empty = async () => [];
  // The prompt must be usable while unrelated card inspectors are still loading.
  const loading = () => new Promise<never>(() => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    startSession, updateCard, cardWorkspace: async (cardId: string) => ({ cardId, repository: false, choice: { folder: null, baseRef: null }, own: false, standardOwn: false, ranBefore: false, standardBase: null, base: null, baseMissing: null, checkedOut: null, existing: false, branches: [] }), cardAttachments: empty, cardContextReferences: empty, cardQaReports: empty,
    teamBoardCardComments: empty, teamProjectLink: async () => null, hostedTeamMemberRunForCard: async () => null,
    cardComponentChoiceState: loading, cardCriteria: loading, requirementConflictBoard: loading,
    cardSplitLinks: loading, devEnvironmentProfile: loading, bugScenarios: empty,
    listReviewComments: empty, cardDevEnvironment: loading, devEnvironmentAudit: loading,
    previewCardDeletion: async () => ({ canDelete: false }), cardRunGate: async () => ({
      cardId: card.id, canStart: true, dependencies: [], blockers: [], running: [], runningCount: 0, capacity: 1,
    }),
  });
  const edit = async (selector: string, value: string) => act(async () => {
    const field = host.querySelector<HTMLTextAreaElement>(selector)!;
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  try {
    await act(async () => root.render(<CardPanel card={card}
      snapshot={{ ...snapshot, columns: [{ ...snapshot.columns[0]!, agentId: 'worker' }] }}
      mutate={async action => action()} onClose={vi.fn()} onOpenCard={vi.fn()} />));
    const input = 'label.field-label > textarea';
    const start = () => host.querySelector<HTMLButtonElement>('.agent-actions .primary-button')!;
    await edit(input, 'Additional task');
    const toggle = host.querySelector<HTMLInputElement>('.card-prompt-context input')!;
    expect(toggle.checked).toBe(true);
    await edit('.card-content-editor textarea', 'Unsaved');
    expect(host.textContent).toContain(cardPanelCopy.de.taskUnsaved);
    const preview = host.querySelector('.card-prompt-context pre')!.textContent;
    expect(preview).toContain(card.description);
    expect(preview).not.toContain('Unsaved');
    await act(async () => start().click());
    expect(startSession).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: preview }));
    await act(async () => toggle.click());
    await act(async () => start().click());
    expect(startSession).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: 'Additional task' }));
    await edit(input, 'X'.repeat(30_001));
    expect(start().disabled).toBe(true);
    expect(updateCard).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
