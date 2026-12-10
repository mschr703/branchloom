// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea } from '../../src/shared/ideas';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot = {
  project: { id: 'project-one', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'project-one', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project-one', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;
const idea = (id: string, title: string, cardId: string | null, mergedIntoIdeaId: string | null): Idea => ({
  id, title, cardId, acceptedPlanNodeId: null, mergedIntoIdeaId, projectId: 'project-one', body: title, category: 'idea', turns: [],
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('keeps new notes separate from converted and merged notes while preserving their sources', async () => {
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const open = idea('open', 'Unfinished thought', null, null);
  const board = idea('board', 'Implemented task source', 'card-one', null);
  const plan = { ...idea('plan', 'Accepted plan source', null, null), acceptedPlanNodeId: 'node-one' };
  const merged = idea('merged', 'Duplicate source', null, 'open');
  Object.defineProperty(window, 'studio', { configurable: true, value: { ideas: vi.fn(async () => [open, board, plan, merged]) } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenCard = vi.fn();
  const onOpenWhiteboard = vi.fn();
  try {
    await act(async () => { root.render(<IdeasView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={onOpenCard} onOpenWhiteboard={onOpenWhiteboard} />); });
    const titles = () => [...host.querySelectorAll('.ideas-note-open strong')].map((element) => element.textContent);
    const status = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')].find((button) => button.textContent?.startsWith(name))!;
    expect(titles()).toEqual(['Unfinished thought']);
    expect(status('Offen').textContent).toContain('1');
    expect(status('Verarbeitet').textContent).toContain('2');
    expect(status('Verbunden').textContent).toContain('1');
    await act(async () => { status('Verarbeitet').click(); });
    expect(titles()).toEqual(['Implemented task source', 'Accepted plan source']);
    expect(host.querySelector('.ideas-note-foot')?.textContent).toContain('Im Board');
    const planNote = [...host.querySelectorAll<HTMLElement>('.ideas-note')].find((item) => item.textContent?.includes('Accepted plan source'))!;
    expect(planNote.textContent).toContain('Im Plan');
    expect(planNote.querySelector<HTMLButtonElement>('.ideas-note-foot button:last-child')?.getAttribute('aria-label'))
      .toBe('Planstelle von „Accepted plan source“ öffnen');
    await act(async () => { planNote.querySelector<HTMLButtonElement>('.ideas-note-foot button:last-child')!.click(); });
    expect(onOpenWhiteboard).toHaveBeenCalledWith('node-one');
    await act(async () => { planNote.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    expect(host.querySelector<HTMLElement>('.ideas-convert')?.textContent).toContain('akzeptierte Fassung');
    expect(host.querySelector<HTMLElement>('.ideas-convert')?.textContent).not.toContain('Übernahme prüfen');
    const planReview = [...host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Planstelle prüfen'))!;
    await act(async () => { planReview.click(); });
    expect(onOpenWhiteboard).toHaveBeenLastCalledWith('node-one');
    expect(onOpenWhiteboard).toHaveBeenCalledTimes(2);
    await act(async () => { status('Offen').click(); });
    await act(async () => { host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const body = host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(body, 'Unsaved thought');
      body.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => { status('Verarbeitet').click(); });
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    const planAction = [...host.querySelectorAll<HTMLElement>('.ideas-note')]
      .find((item) => item.textContent?.includes('Accepted plan source'))!
      .querySelector<HTMLButtonElement>('.ideas-note-foot button:last-child')!;
    await act(async () => { planAction.click(); });
    expect(confirm).toHaveBeenCalledOnce();
    expect(onOpenWhiteboard).toHaveBeenCalledTimes(2);
    confirm.mockReturnValue(true);
    await act(async () => { planAction.click(); });
    expect(onOpenWhiteboard).toHaveBeenCalledTimes(3);
    await act(async () => { status('Verbunden').click(); });
    expect(titles()).toEqual(['Duplicate source']);
    await act(async () => { status('Alle').click(); });
    expect(titles()).toEqual(['Unfinished thought', 'Implemented task source', 'Accepted plan source', 'Duplicate source']);
    expect(onOpenCard).not.toHaveBeenCalled();
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});
