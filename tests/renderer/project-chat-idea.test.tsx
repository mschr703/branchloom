// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'project-idea', name: 'Synthetic project', path: '/synthetic', createdAt: '' },
  columns: [], cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
const workflowAgentSettings = () => Promise.resolve({ agentId: 'codex', model: null, effort: null });
const previousStudio = Object.getOwnPropertyDescriptor(window, 'studio');
const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
afterEach(() => {
  if (previousStudio) Object.defineProperty(window, 'studio', previousStudio);
  else Reflect.deleteProperty(window, 'studio');
  if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
  else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  document.body.innerHTML = '';
});

function typeIn(element: HTMLTextAreaElement | HTMLInputElement, text: string) {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, text);
  element.dispatchEvent(new Event('input', { bubbles: true }));
}

it('explains agent setup before either project-chat action while preserving the typed idea', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const discussIdea = vi.fn(async () => ({ reply: 'A draft thought.', suggestedTitle: '', suggestedBody: '', suggestedCategory: null }));
  const discussProject = vi.fn();
  const saveIdea = vi.fn();
  const saveWorkflowAgentSettings = vi.fn(async (value) => value);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings: async () => ({ agentId: null, model: null, effort: null }),
    saveWorkflowAgentSettings, discussIdea, discussProject, saveIdea,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { typeIn(field, 'My new idea'); });
    expect(field.disabled).toBe(true);
    expect(host.querySelector('.project-chat-compose-actions')?.hasAttribute('hidden')).toBe(true);
    expect(host.querySelector<HTMLButtonElement>('.project-chat-compose-actions button[type="submit"]')?.disabled).toBe(true);
    expect(field.value).toBe('My new idea');
    expect(discussIdea).not.toHaveBeenCalled();
    expect(discussProject).not.toHaveBeenCalled();
    await act(async () => host.querySelector<HTMLButtonElement>('.project-agent-choose')!.click());
    expect(saveWorkflowAgentSettings).not.toHaveBeenCalled();
    await act(async () => document.querySelector<HTMLButtonElement>('.project-agent-picker .secondary-button')!.click());
    const ideaButton = host.querySelector<HTMLButtonElement>('.chat-discuss')!;
    expect(field.disabled).toBe(false);
    expect(host.querySelector('.project-chat-recipient')).not.toBeNull();
    expect(document.querySelector('.project-agent-picker')).toBeNull();
    expect(saveWorkflowAgentSettings).toHaveBeenCalledWith({ agentId: 'codex', model: null, effort: null });
    expect(field.value).toBe('My new idea');
    expect(ideaButton.disabled).toBe(false);
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => { ideaButton.click(); });
    expect(discussIdea).toHaveBeenCalledOnce();
    expect(saveIdea).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('finds a newly created Codex profile after returning from Agenten without losing the chat text', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const noAgents = { ...snapshot, agents: [] };
  const onOpenAgents = vi.fn();
  let settings = { agentId: null as string | null, model: null, effort: null };
  const saveWorkflowAgentSettings = vi.fn(async (value: typeof settings) => { settings = value; return settings; });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings: vi.fn(async () => settings), saveWorkflowAgentSettings,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={noAgents} active onOpenAgents={onOpenAgents} />); });
    const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { typeIn(field, 'My setup question'); });
    await act(async () => host.querySelector<HTMLButtonElement>('.project-agent-choose')!.click());
    await act(async () => document.querySelector<HTMLButtonElement>('.project-agent-open-agents')!.click());
    expect(onOpenAgents).toHaveBeenCalledOnce();
    await act(async () => { root.render(<ProjectChat snapshot={noAgents} active={false} onOpenAgents={onOpenAgents} />); });
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} active onOpenAgents={onOpenAgents} />); });
    expect(field.value).toBe('My setup question');
    await act(async () => host.querySelector<HTMLButtonElement>('.project-agent-choose')!.click());
    expect(document.querySelector<HTMLSelectElement>('.project-agent-picker select')?.value).toBe('codex');
    const choose = document.querySelector<HTMLButtonElement>('.project-agent-picker .secondary-button')!;
    expect(choose.disabled).toBe(false);
    await act(async () => { choose.click(); });
    expect(saveWorkflowAgentSettings).toHaveBeenCalledWith({ agentId: 'codex', model: null, effort: null });
    expect(field.value).toBe('My setup question');
    expect([...host.querySelectorAll<HTMLButtonElement>('.project-chat-compose-actions button')]
      .find((button) => button.textContent === 'Als Idee besprechen')?.disabled).toBe(false);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('re-reads a workflow agent chosen in the Ideas room when the mounted chat becomes visible again', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  let settings = { agentId: null as string | null, model: null, effort: null };
  const workflowAgentSettings = vi.fn(async () => settings);
  Object.defineProperty(window, 'studio', { configurable: true, value: { workflowAgentSettings } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} active />); });
    const field = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { typeIn(field, 'Question kept across views'); });
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} active={false} />); });
    settings = { agentId: 'codex', model: null, effort: null };
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} active />); });
    expect(workflowAgentSettings).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.ideas-agent-setup')).toBeNull();
    expect(field.value).toBe('Question kept across views');
    expect([...host.querySelectorAll<HTMLButtonElement>('.project-chat-compose-actions button')]
      .find((button) => button.textContent === 'Als Idee besprechen')?.disabled).toBe(false);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('discusses the current text as a private editable idea and saves only after a separate click', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const placement = { columnId: 'manual-column', afterCardId: 'existing-card', reviewedOrder: ['existing-card'],
    reviewedAnchorUpdatedAt: '2026-12-10T18:00:00.000Z',
    reviewedBoard: [{ id: 'existing-card', title: 'Existing task', updatedAt: '2026-12-10T18:00:00.000Z',
      columnId: 'manual-column', columnName: 'Planning', position: 0 }] };
  const projectSnapshot = { ...snapshot, columns: [{ id: 'manual-column', name: 'Planning', autoStart: false }],
    cards: [{ id: 'existing-card', columnId: 'manual-column', title: 'Existing task', archivedAt: null,
      updatedAt: placement.reviewedAnchorUpdatedAt, createdAt: placement.reviewedAnchorUpdatedAt, position: 0 }] } as ProjectSnapshot;
  const discussIdea = vi.fn().mockResolvedValue({ reply: 'Which view should own this?',
    suggestedTitle: 'Review planning', suggestedBody: 'Compare the current planning views.', suggestedCategory: 'backlog',
    suggestedPlacement: placement });
  const saveIdea = vi.fn().mockImplementation(async (input: { title: string; body: string; category: string; placementDraft: typeof placement }) => ({
    id: 'saved-idea-42', projectId: snapshot.project.id, title: input.title, body: input.body,
    category: input.category, turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
    placementDraft: input.placementDraft,
  }));
  const createCard = vi.fn();
  const discussProject = vi.fn();
  const onOpenIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    discussIdea, saveIdea, createCard, discussProject, workflowAgentSettings,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={projectSnapshot} onOpenIdea={onOpenIdea} />); });
    const text = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { typeIn(text, 'Ich habe Idee X, adde die'); });
    const disclosure = host.querySelector<HTMLElement>('.project-chat-idea-disclosure');
    expect(disclosure?.textContent).toContain('bis zu 80 aktive Board-Karten');
    expect(disclosure?.textContent).toContain('Fehlt auf diesem Gerät eine nötige Einstellung, geht auch das mit.');
    expect(disclosure?.textContent).toContain('Spalten- und Karten-ID');
    expect(disclosure?.textContent).toContain('Bei mehr Karten ist diese Übersicht unvollständig');
    expect(disclosure?.compareDocumentPosition(host.querySelector<HTMLButtonElement>('.project-chat-compose-actions button'))
      & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(discussIdea).not.toHaveBeenCalled();
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    expect(discussIdea).toHaveBeenCalledWith({ projectId: snapshot.project.id,
      turns: [{ role: 'user', text: 'Ich habe Idee X, adde die' }], title: '', body: '', category: 'idea' });
    expect(discussProject).not.toHaveBeenCalled();
    const preview = host.querySelector<HTMLElement>('[aria-label="Ideenvorschau"]')!;
    expect(preview.textContent).toContain('Which view should own this?');
    expect(preview.textContent).toContain('nach „Existing task“ in „Planning“');
    expect(preview.textContent).toContain('Spalten- und Karten-ID sowie Position');
    expect(preview.textContent).toContain('Spaltenname');
    expect(preview.textContent).toContain('nicht im Team geteilt');
    expect(preview.textContent).toContain('Keine Karte, Arbeitsreihenfolge oder Queue');
    expect(preview.querySelector<HTMLInputElement>('input')!.value).toBe('Review planning');
    expect(preview.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('Compare the current planning views.');
    expect(preview.querySelector<HTMLSelectElement>('select')!.value).toBe('backlog');
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => {
      typeIn(preview.querySelector<HTMLInputElement>('input')!, 'Edited title');
      typeIn(preview.querySelector<HTMLTextAreaElement>('textarea')!, 'Edited note');
      const select = preview.querySelector<HTMLSelectElement>('select')!;
      Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value')!.set!.call(select, 'roadmap');
      select.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await act(async () => { [...preview.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Im Eingang speichern')!.click(); });
    expect(saveIdea).toHaveBeenCalledWith({ projectId: snapshot.project.id, title: 'Edited title',
      body: 'Edited note', category: 'roadmap', turns: [
        { role: 'user', text: 'Ich habe Idee X, adde die', sentAt: expect.any(String) },
        { role: 'assistant', text: 'Which view should own this?', sentAt: expect.any(String) },
      ], createToken: expect.any(String), placementDraft: placement });
    for (const { sentAt } of saveIdea.mock.calls[0]![0].turns) {
      expect(new Date(sentAt).toISOString()).toBe(sentAt);
    }
    expect(createCard).not.toHaveBeenCalled();
    expect(preview.textContent).toContain('Als offene Eingangsnotiz gespeichert');
    await act(async () => { [...preview.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Gespeicherte Idee öffnen'))!.click(); });
    expect(onOpenIdea).toHaveBeenCalledWith('saved-idea-42', placement);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps the saved note but refuses to forward a placement rejected as stale at save time', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const placement = { columnId: 'manual-column', afterCardId: 'existing-card', reviewedOrder: ['existing-card'],
    reviewedAnchorUpdatedAt: '2026-12-10T18:00:00.000Z',
    reviewedBoard: [{ id: 'existing-card', title: 'Existing task', updatedAt: '2026-12-10T18:00:00.000Z',
      columnId: 'manual-column', columnName: 'Planning', position: 0 }] };
  const projectSnapshot = { ...snapshot, columns: [{ id: 'manual-column', name: 'Planning', autoStart: false }],
    cards: [{ id: 'existing-card', columnId: 'manual-column', title: 'Existing task', archivedAt: null,
      updatedAt: placement.reviewedAnchorUpdatedAt, createdAt: placement.reviewedAnchorUpdatedAt, position: 0 }] } as ProjectSnapshot;
  const saveIdea = vi.fn(async () => ({ id: 'saved-idea', projectId: snapshot.project.id,
    cardId: null, placementDraft: null }));
  const onOpenIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings, saveIdea,
    discussIdea: vi.fn(async () => ({ reply: 'Place after the current task.', suggestedTitle: 'New idea',
      suggestedBody: 'Draft only', suggestedCategory: 'idea', suggestedPlacement: placement })),
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={projectSnapshot} onOpenIdea={onOpenIdea} />); });
    await act(async () => { typeIn(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Add idea'); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Im Eingang speichern')!.click(); });
    expect(saveIdea).toHaveBeenCalledWith(expect.objectContaining({ placementDraft: placement }));
    expect(host.querySelector('[aria-label="Ideenvorschau"]')?.textContent).toContain('Notiz gespeichert');
    expect(host.querySelector('[aria-label="Ideenvorschau"]')?.textContent).toContain('war beim Speichern veraltet');
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Gespeicherte Idee öffnen'))!.click(); });
    expect(onOpenIdea).toHaveBeenCalledWith('saved-idea');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps an AI discussion unsaved when the preview is discarded', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { saveIdea,
    workflowAgentSettings,
    discussIdea: vi.fn().mockResolvedValue({ reply: 'Consider a small scope.',
      suggestedTitle: '', suggestedBody: '', suggestedCategory: null }),
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    await act(async () => { typeIn(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Ich habe Idee X'); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    const preview = host.querySelector<HTMLElement>('[aria-label="Ideenvorschau"]')!;
    expect(preview.querySelector<HTMLInputElement>('input')!.value).toBe('Ich habe Idee X');
    expect(preview.querySelector<HTMLTextAreaElement>('textarea')!.value).toBe('Ich habe Idee X');
    await act(async () => { [...preview.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Entwurf verwerfen')!.click(); });
    expect(host.querySelector('[aria-label="Ideenvorschau"]')).toBeNull();
    expect(saveIdea).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('retries an uncertain idea save with the same token and locked payload', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const persisted = new Map<string, { id: string; projectId: string; cardId: null }>();
  const saveIdea = vi.fn(async (input: { projectId: string; createToken: string }) => {
    let result = persisted.get(input.createToken);
    if (!result) {
      result = { id: 'one-saved-idea', projectId: input.projectId, cardId: null };
      persisted.set(input.createToken, result);
      throw new Error('IPC response lost');
    }
    return result;
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    saveIdea, workflowAgentSettings, discussIdea: vi.fn().mockResolvedValue({ reply: 'Try a narrower scope.',
      suggestedTitle: 'Review first screen', suggestedBody: 'Compare two views.', suggestedCategory: 'idea' }),
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    await act(async () => { typeIn(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Review the UI'); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    const preview = host.querySelector<HTMLElement>('[aria-label="Ideenvorschau"]')!;
    await act(async () => { [...preview.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Im Eingang speichern')!.click(); });
    expect(preview.textContent).toContain('Speicherung prüfen');
    expect(preview.querySelector('input')?.disabled).toBe(true);
    expect(preview.querySelector('textarea')?.disabled).toBe(true);
    expect(preview.querySelector('select')?.disabled).toBe(true);
    expect(host.textContent).toContain('Speicherstand unklar');
    await act(async () => { [...preview.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Speicherung prüfen')!.click(); });
    expect(saveIdea).toHaveBeenCalledTimes(2);
    expect(saveIdea.mock.calls[0]![0]).toEqual(saveIdea.mock.calls[1]![0]);
    expect(persisted.size).toBe(1);
    expect(preview.textContent).toContain('Als offene Eingangsnotiz gespeichert');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('blocks deleting a saved conversation while its idea preview is unsaved', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const deleteProjectChatThread = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    workflowAgentSettings,
    listProjectChatThreads: vi.fn().mockResolvedValue([{ id: 'thread-1', title: 'Earlier chat' }]),
    getProjectChatThread: vi.fn().mockResolvedValue({ id: 'thread-1', turns: [] }),
    deleteProjectChatThread, discussIdea: vi.fn().mockResolvedValue({ reply: 'Name one constraint.',
      suggestedTitle: 'Review', suggestedBody: 'Check the first screen.', suggestedCategory: 'idea' }),
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    const deleteButton = () => [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Löschen')!;
    expect(deleteButton().disabled).toBe(false);
    await act(async () => { typeIn(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'A new idea'); });
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    expect(deleteButton().disabled).toBe(true);
    await act(async () => { deleteButton().click(); });
    expect(deleteProjectChatThread).not.toHaveBeenCalled();
    expect(host.querySelector('[aria-label="Ideenvorschau"]')).not.toBeNull();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Entwurf verwerfen')!.click(); });
    expect(deleteButton().disabled).toBe(false);
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('does not show an old project idea reply after switching projects', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  let resolve!: (value: { reply: string; suggestedTitle: string; suggestedBody: string;
    suggestedCategory: 'idea' }) => void;
  const pending = new Promise<Parameters<typeof resolve>[0]>((done) => { resolve = done; });
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    discussIdea: vi.fn(() => pending), saveIdea, workflowAgentSettings,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} />); });
    await act(async () => { typeIn(host.querySelector<HTMLTextAreaElement>('#project-chat-message')!, 'Old project idea'); });
    act(() => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    await act(async () => { root.render(<ProjectChat snapshot={{ ...snapshot,
      project: { ...snapshot.project, id: 'another-project' } }} />); });
    await act(async () => { resolve({ reply: 'Old answer', suggestedTitle: 'Old title',
      suggestedBody: 'Old notes', suggestedCategory: 'idea' }); });
    expect(host.querySelector('[aria-label="Ideenvorschau"]')).toBeNull();
    expect(host.textContent).not.toContain('Old answer');
    expect(saveIdea).not.toHaveBeenCalled();
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});
