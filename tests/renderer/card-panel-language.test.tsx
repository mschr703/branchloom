// @vitest-environment jsdom
import { chooseEffort, effortSlider } from './effort-slider';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { cardDiagnostic, cardPanelCopy } from '../../src/renderer/components/card-panel-language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { CardStartRequest, StartPackagePreview } from '../../src/shared/start-package';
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
  ['de', 'Titel', 'Dringend', 'Agent für diesen Start', 'Auftrag', 'Agent starten', 'Git-Werkzeuge', 'Termin speichern'],
  ['en', 'Title', 'Urgent', 'Agent for this run', 'Instructions', 'Start agent', 'Git tools', 'Save date'],
  ['fr', 'Titre', 'Urgente', 'Agent pour cette exécution', 'Consignes', 'Lancer l’agent', 'Outils Git', 'Enregistrer la date'],
  ['zh-CN', '标题', '紧急', '本次运行的智能体', '指令', '启动智能体', 'Git 工具', '保存日期'],
  ['ru', 'Название', 'Срочный', 'Агент для этого запуска', 'Задание', 'Запустить агента', 'Инструменты Git', 'Сохранить дату'],
] as const)('shows card controls in %s without altering project data or entering a prompt', (language, title, urgent, choose, prompt, start, gitTools, saveDate) => {
  const mutate = vi.fn();
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>
    <CardPanel card={card} snapshot={snapshot} mutate={mutate} onClose={vi.fn()} onOpenCard={vi.fn()} focusWorktree={{ target: 'basis', token: 1 }} />
  </UiLanguageContext.Provider>);
  const editor = host.querySelector('.card-content-editor')!;
  expect(editor.querySelector('label')?.textContent).toBe(title);
  expect(editor.querySelector('input')?.value).toBe(card.title);
  expect(editor.querySelector('textarea')?.value).toBe(card.description);
  const choices = host.querySelector('.card-metadata-group')!;
  expect(choices.querySelector('option[value="urgent"]')?.textContent).toBe(urgent);
  expect(choices.querySelector('option[value="todo"]')?.textContent).toBe('Angepasst');
  expect(choices.querySelector('.card-label-editor-chip button')?.getAttribute('aria-label')).toContain('Start $&');
  const option = host.querySelector('option[value="worker"]')!;
  expect(option.textContent).toContain('Titel');
  expect(option.closest('label')?.textContent).toContain(choose);
  const instructions = host.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!;
  expect(instructions.closest('label')?.textContent).toBe(prompt);
  expect(instructions.value).toBe('');
  expect(host.querySelector('.agent-actions .primary-button')?.textContent?.trim()).toBe(start);
  expect(host.textContent).toContain(gitTools);
  expect(host.querySelector('.card-schedule-controls button')?.textContent).toBe(saveDate);
  expect(host.querySelector<HTMLInputElement>('.card-schedule-controls input')?.value).toBe(card.plannedDueDate);
  expect(mutate).not.toHaveBeenCalled();
});

it('translates only known card diagnostics', () => {
  expect(cardDiagnostic('fr', 'Keine neuen Commits im Worktree.')).toBe('Aucun nouveau commit dans le worktree.');
  expect(cardDiagnostic('zh-CN', 'Höchstens 12 Labels pro Karte.')).toBe('每张卡片最多 12 个标签。');
  expect(cardDiagnostic('ru', 'Agent starten')).toBe('Agent starten');
});

it('previews and starts with the same request, allows opting out and never saves uncommitted description edits', async () => {
  const host = document.body.appendChild(document.createElement('main'));
  const root = createRoot(host);
  const startSession = vi.fn(async (_input: CardStartRequest) => null), updateCard = vi.fn();
  const previewCardStart = vi.fn(async ({ prompt = '' }: CardStartRequest): Promise<StartPackagePreview> => ({
    text: `Task: ${card.title}\n\n${prompt}`, characters: prompt.length, surplus: Math.max(0, prompt.length - 30_000), attachments: 0, missingCode: [], left: [],
    parts: [{ id: 'title', characters: 20 }, { id: 'references', characters: 20, count: 1 }] }));
  const empty = async () => [], setCardStudio = vi.fn(async (input: object) => input);
  // The prompt must be usable while unrelated card inspectors are still loading.
  const loading = () => new Promise<never>(() => {});
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    startSession, previewCardStart, updateCard, cardWorkspace: async (cardId: string) => ({ cardId, repository: false, choice: { folder: null, baseRef: null }, own: false, standardOwn: false, ranBefore: false, standardBase: null, base: null, baseMissing: null, checkedOut: null, existing: false, branches: [] }), cardAttachments: empty, cardContextReferences: empty, cardQaReports: empty, runHandoffs: empty, onSessionEvent: () => () => {},
    cardStudio: async (input: object) => ({ ...input, uses: setCardStudio.mock.calls.length === 0 }), setCardStudio,
    projectStudio: async () => ({ projectId: 'p', state: 'ready', place: { key: 'island', name: 'Island' }, open: [] }),
    claudeCommands: async () => ({ projectId: 'p', allowed: true }),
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
      snapshot={{ ...snapshot, columns: [{ ...snapshot.columns[0]!, agentId: 'worker' }], agents: [{ ...snapshot.agents[0]!, kind: 'claude' }] }}
      mutate={async action => action()} onClose={vi.fn()} onOpenCard={vi.fn()} />));
    const input = 'label.field-label > textarea';
    const start = () => host.querySelector<HTMLButtonElement>('.agent-actions .primary-button')!;
    await edit(input, 'Additional task');
    const toggle = host.querySelector<HTMLInputElement>('.card-prompt-context input')!;
    expect(toggle.checked).toBe(true);
    await edit('.card-content-editor textarea', 'Unsaved');
    expect(host.textContent).toContain(cardPanelCopy.de.taskUnsaved);
    const settled = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 450)); });
    await settled();
    // The title always goes along, so only the own words of the person are sent.
    expect(host.querySelector('.card-start-preview pre')!.textContent).toBe(`Task: ${card.title}\n\nAdditional task`);
    await act(async () => start().click());
    const { memory: _, ...asked } = previewCardStart.mock.lastCall![0];
    expect(asked.expectedStudioKey).toBe('island');
    expect(startSession).toHaveBeenLastCalledWith(asked);
    // Claude Code works by itself unless somebody wants to sit at its terminal.
    expect(asked).toMatchObject({ prompt: 'Additional task', mode: 'one-shot' });
    expect(asked.leaveOut).toBeUndefined();
    await act(async () => toggle.click());
    await act(async () => host.querySelector<HTMLInputElement>('.card-start-preview li input')!.click());
    await settled();
    await act(async () => start().click());
    expect(startSession).toHaveBeenLastCalledWith(expect.objectContaining({ prompt: 'Additional task', leaveOut: ['description', 'references'] }));
    // The choice was for that one start.
    await settled();
    await act(async () => start().click());
    expect(startSession.mock.lastCall![0].leaveOut).toEqual(['description']);
    // Model and level count for this one start. Untouched, the card, its column or the profile decides.
    expect(startSession.mock.lastCall![0]).not.toHaveProperty('effort');
    await act(async () => { host.querySelector<HTMLDetailsElement>('.card-agent-choice')!.open = true; });
    const level = effortSlider(host.querySelector('.card-agent-choice')!);
    await act(async () => chooseEffort(level, 'high'));
    await settled();
    expect(host.querySelector('.card-agent-choice summary')!.textContent).toContain('High');
    await act(async () => start().click());
    expect(startSession.mock.lastCall![0]).toMatchObject({ effort: 'high' });
    expect(startSession.mock.lastCall![0]).not.toHaveProperty('model');
    // What the agent is told about Roblox Studio depends on this choice, so the preview is read anew.
    const seen = previewCardStart.mock.calls.length;
    await act(async () => host.querySelector<HTMLInputElement>('.card-studio-choice input')!.click());
    await settled();
    expect(setCardStudio).toHaveBeenCalledWith({ projectId: 'p', cardId: 'card', uses: false });
    expect(previewCardStart.mock.calls.length).toBeGreaterThan(seen);
    const mode = host.querySelector<HTMLSelectElement>('select[name=start-mode]')!;
    await act(async () => { mode.value = 'interactive'; mode.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelector('.card-studio-choice')).toBeNull();
    await settled();
    await act(async () => start().click());
    expect(startSession.mock.lastCall![0]).toMatchObject({ mode: 'interactive' });
    await edit(input, 'X'.repeat(30_001));
    await settled();
    expect(start().disabled).toBe(true);
    expect(updateCard).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
