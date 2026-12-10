// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProjectChat } from '../../src/renderer/components/ProjectChat';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = { project: { id: 'project-idea', name: 'Synthetic project', path: '/synthetic', createdAt: '' },
  columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [], queue: { state: 'off' } } as ProjectSnapshot;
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

it('discusses the current text as a private editable idea and saves only after a separate click', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const discussIdea = vi.fn().mockResolvedValue({ reply: 'Which view should own this?',
    suggestedTitle: 'Review planning', suggestedBody: 'Compare the current planning views.', suggestedCategory: 'backlog' });
  const saveIdea = vi.fn().mockImplementation(async (input: { title: string; body: string; category: string }) => ({
    id: 'saved-idea-42', projectId: snapshot.project.id, title: input.title, body: input.body,
    category: input.category, turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  }));
  const createCard = vi.fn();
  const discussProject = vi.fn();
  const onOpenIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    discussIdea, saveIdea, createCard, discussProject,
  } });
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<ProjectChat snapshot={snapshot} onOpenIdea={onOpenIdea} />); });
    const text = host.querySelector<HTMLTextAreaElement>('#project-chat-message')!;
    await act(async () => { typeIn(text, 'Ich habe Idee X, adde die'); });
    expect(discussIdea).not.toHaveBeenCalled();
    expect(saveIdea).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent === 'Als Idee besprechen')!.click(); });
    expect(discussIdea).toHaveBeenCalledWith({ projectId: snapshot.project.id,
      turns: [{ role: 'user', text: 'Ich habe Idee X, adde die' }], title: '', body: '', category: 'idea' });
    expect(discussProject).not.toHaveBeenCalled();
    const preview = host.querySelector<HTMLElement>('[aria-label="Ideenvorschau"]')!;
    expect(preview.textContent).toContain('Which view should own this?');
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
        { role: 'user', text: 'Ich habe Idee X, adde die' },
        { role: 'assistant', text: 'Which view should own this?' },
      ] });
    expect(createCard).not.toHaveBeenCalled();
    expect(preview.textContent).toContain('Als offene Eingangsnotiz gespeichert');
    await act(async () => { [...preview.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Gespeicherte Idee öffnen'))!.click(); });
    expect(onOpenIdea).toHaveBeenCalledWith('saved-idea-42');
  } finally { await act(async () => { root.unmount(); }); host.remove(); }
});

it('keeps an AI discussion unsaved when the preview is discarded', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: { saveIdea,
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

it('does not show an old project idea reply after switching projects', async () => {
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  let resolve!: (value: { reply: string; suggestedTitle: string; suggestedBody: string;
    suggestedCategory: 'idea' }) => void;
  const pending = new Promise<Parameters<typeof resolve>[0]>((done) => { resolve = done; });
  const saveIdea = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    discussIdea: vi.fn(() => pending), saveIdea,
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
