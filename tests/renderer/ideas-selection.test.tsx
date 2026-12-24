// @vitest-environment jsdom
import { act } from 'react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = {
  project: { id: 'project-one', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'project-one', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project-one', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;
const idea = (id: string, title: string, cardId: string | null = null): Idea => ({
  id, projectId: 'project-one', title, body: `${title} details`, category: 'idea', turns: [],
  cardId, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('reviews two sources and saves an edited synthesis only after a second preview', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const first = idea('one', 'First note');
  const second = idea('two', 'Second note');
  const processed = idea('three', 'Processed note', 'card-one');
  const synthesis: Idea = { ...idea('four', 'Reviewed synthesis'), body: 'Keep both source links.',
    synthesisSources: [{ id: first.id, title: first.title, reviewedUpdatedAt: first.updatedAt },
      { id: second.id, title: second.title, reviewedUpdatedAt: second.updatedAt }] };
  let savedIdeas = [first, second, processed];
  const previewIdeaSelection = vi.fn(async () => ({ projectId: 'project-one',
    ideas: [first, second].map(({ id, title, body, category, updatedAt }) => ({ id, title, body, category, updatedAt })),
    previewToken: 'a'.repeat(64) }));
  const discussIdeaSelection = vi.fn(async () => ({ reply: 'Compare the two notes.', suggestedTitle: 'Draft synthesis',
    suggestedBody: 'Keep both source links.', suggestedCategory: 'idea' as const }));
  const previewIdeaSynthesis = vi.fn(async (input: { title: string; body: string; category: 'idea' }) => ({
    projectId: 'project-one', sourceIdeas: synthesis.synthesisSources!, title: input.title, body: input.body,
    category: input.category, previewToken: (input.title === 'Draft synthesis' ? 'b' : 'c').repeat(64) }));
  const saveIdeaSynthesis = vi.fn(async () => { savedIdeas = [synthesis, ...savedIdeas]; return synthesis; });
  const saveIdea = vi.fn();
  const convertIdeaToCard = vi.fn();
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    ideas: vi.fn(async () => savedIdeas), previewIdeaSelection, discussIdeaSelection,
    workflowAgentSettings: vi.fn(async () => ({ agentId: 'codex', model: null, effort: null })),
    previewIdeaSynthesis, saveIdeaSynthesis, saveIdea, convertIdeaToCard,
  } });
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { callback(0); return 1; });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      onOpenCard={() => undefined} />); });
    const select = (name: string) => host.querySelector<HTMLInputElement>(`input[aria-label="Idee „${name}“ für gemeinsames Gespräch auswählen"]`)!;
    expect(select('First note')).toBeTruthy();
    expect(select('Second note')).toBeTruthy();
    expect(previewIdeaSelection).not.toHaveBeenCalled();
    await act(async () => { select('First note').click(); select('Second note').click(); });
    expect(host.querySelector('.ideas-conversation')?.textContent).toContain('2 gespeicherte Ideen');
    expect(discussIdeaSelection).not.toHaveBeenCalled();
    const review = [...host.querySelectorAll<HTMLButtonElement>('.ideas-conversation button')]
      .find((button) => button.textContent?.includes('Auswahl prüfen'))!;
    await act(async () => { review.click(); });
    expect(previewIdeaSelection).toHaveBeenCalledWith({ projectId: 'project-one', ideaIds: ['one', 'two'] });
    const preview = host.querySelector('[aria-label="Gesprächsvorschau"]')!;
    expect(preview.textContent).toContain('First note');
    expect(preview.textContent).toContain('Second note');
    expect(preview.textContent).toContain('Nichts wird automatisch gespeichert');
    expect(discussIdeaSelection).not.toHaveBeenCalled();
    const message = host.querySelector<HTMLTextAreaElement>('.ideas-selection-discussion textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(message, 'How do they fit?');
      message.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-selection-discussion button[type="submit"]')!.click(); });
    expect(discussIdeaSelection).toHaveBeenCalledWith({ projectId: 'project-one', ideaIds: ['one', 'two'],
      previewToken: 'a'.repeat(64), turns: [{ role: 'user', text: 'How do they fit?' }] });
    expect(host.querySelector('.ideas-selection-suggestion')?.textContent).toContain('nicht gespeichert');
    expect(previewIdeaSynthesis).not.toHaveBeenCalled();
    expect(saveIdeaSynthesis).not.toHaveBeenCalled();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-selection-suggestion button')]
      .find((button) => button.textContent?.includes('Entwurf prüfen'))!.click(); });
    expect(previewIdeaSynthesis).toHaveBeenCalledWith({ projectId: 'project-one', ideaIds: ['one', 'two'],
      selectionPreviewToken: 'a'.repeat(64), title: 'Draft synthesis', body: 'Keep both source links.', category: 'idea' });
    expect(host.querySelector('.ideas-synthesis-preview')?.textContent).toContain('Die Ursprünge bleiben offen');
    expect(saveIdeaSynthesis).not.toHaveBeenCalled();
    const title = host.querySelector<HTMLInputElement>('.ideas-selection-suggestion input')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(title, 'Reviewed synthesis');
      title.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(host.querySelector('.ideas-synthesis-preview')).toBeNull();
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-selection-suggestion button')]
      .find((button) => button.textContent?.includes('Entwurf prüfen'))!.click(); });
    expect(previewIdeaSynthesis).toHaveBeenCalledTimes(2);
    expect(host.querySelector('.ideas-synthesis-preview')?.textContent).toContain('Reviewed synthesis');
    const pending = host.querySelector<HTMLTextAreaElement>('.ideas-selection-discussion .ideas-ask textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(pending, 'One more thought');
      pending.dispatchEvent(new Event('input', { bubbles: true }));
    });
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-synthesis-preview button')]
      .find((button) => button.textContent?.includes('Als neue Notiz speichern'))!.click(); });
    expect(confirm).toHaveBeenCalledWith('Ungesendete Nachricht verwerfen und neue Notiz speichern?');
    expect(pending.value).toBe('One more thought');
    expect(saveIdeaSynthesis).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    await act(async () => { [...host.querySelectorAll<HTMLButtonElement>('.ideas-synthesis-preview button')]
      .find((button) => button.textContent?.includes('Als neue Notiz speichern'))!.click(); });
    expect(saveIdeaSynthesis).toHaveBeenCalledWith({ projectId: 'project-one', ideaIds: ['one', 'two'],
      selectionPreviewToken: 'a'.repeat(64), title: 'Reviewed synthesis', body: 'Keep both source links.',
      category: 'idea', previewToken: 'c'.repeat(64) });
    expect(host.querySelector('.ideas-synthesis-sources')?.textContent).toContain('First note');
    expect(host.querySelector('.ideas-synthesis-sources')?.textContent).toContain('Second note');
    expect(host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.value).toBe('Keep both source links.');
    expect(saveIdea).not.toHaveBeenCalled();
    expect(convertIdeaToCard).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('keeps the question field at its height when the pointer leaves it, so the first click on the button counts', () => {
  document.documentElement.dataset.theme = 'light';
  const style = document.createElement('style');
  style.textContent = readFileSync(resolve(__dirname, '../../src/renderer/components/idea-composer.css'), 'utf8');
  document.head.append(style);
  document.body.innerHTML = '<form class="ideas-ask"><textarea placeholder="Question"></textarea><button>Discuss</button></form>';
  const field = document.querySelector('textarea')!;
  let step = 0;
  // jsdom keeps computed styles until the document changes, focus and typing alone do not count.
  const height = () => { document.body.dataset.step = String(++step); return getComputedStyle(field).minHeight; };
  try {
    const before = height();
    expect(before).toBe('40px');
    field.focus();
    expect(height()).toBe(before);
    field.value = 'How do they fit?';
    document.querySelector('button')!.focus();
    expect(height()).toBe(before);
  } finally { style.remove(); delete document.documentElement.dataset.theme; }
});
