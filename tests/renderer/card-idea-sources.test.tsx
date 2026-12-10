// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { CardIdeaSources } from '../../src/renderer/components/CardIdeaSources';
import type { Idea } from '../../src/shared/ideas';

const source = (id: string, projectId: string, cardId: string | null): Idea => ({
  id, projectId, cardId, title: `Source ${id}`, body: 'Synthetic note', category: 'idea', turns: [],
  acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
});

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('shows every accepted source for the exact project and card, and opens each saved ID', async () => {
  const previous = Object.getOwnPropertyDescriptor(window, 'studio');
  const ideas = vi.fn(async () => [source('first', 'project', 'card'), source('synthesis', 'project', 'card'),
    source('second', 'project', 'other-card'),
    source('foreign', 'other-project', 'card'), source('open', 'project', null)]);
  Object.defineProperty(window, 'studio', { configurable: true, value: { ideas } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('dl'); document.body.append(host);
  const root = createRoot(host);
  const onOpenIdea = vi.fn();
  try {
    await act(async () => { root.render(<CardIdeaSources projectId="project" cardId="card" onOpenIdea={onOpenIdea} />); });
    expect(ideas).toHaveBeenCalledWith('project');
    expect(host.textContent).toContain('Source first');
    expect(host.textContent).toContain('Source synthesis');
    expect(host.textContent).not.toContain('Source second');
    expect(host.textContent).not.toContain('Source foreign');
    expect(host.textContent).not.toContain('Source open');
    const buttons = host.querySelectorAll<HTMLButtonElement>('.card-overview-whiteboard-link button');
    expect(buttons).toHaveLength(2);
    await act(async () => { buttons[0]!.click(); buttons[1]!.click(); });
    expect(onOpenIdea.mock.calls).toEqual([['first'], ['synthesis']]);
  } finally {
    await act(async () => { root.unmount(); });
    if (previous) Object.defineProperty(window, 'studio', previous);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('discards a late lookup after switching cards', async () => {
  const previous = Object.getOwnPropertyDescriptor(window, 'studio');
  const pending: Array<(ideas: Idea[]) => void> = [];
  Object.defineProperty(window, 'studio', { configurable: true, value: { ideas: (projectId: string) => {
    if (projectId !== 'project') throw new Error('Unexpected project');
    return new Promise<Idea[]>((resolve) => { pending.push(resolve); });
  } } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('dl'); document.body.append(host);
  const root = createRoot(host);
  try {
    await act(async () => { root.render(<CardIdeaSources projectId="project" cardId="first" onOpenIdea={() => undefined} />); });
    await act(async () => { root.render(<CardIdeaSources projectId="project" cardId="second" onOpenIdea={() => undefined} />); });
    await act(async () => { pending[0]!([source('stale', 'project', 'first')]); });
    expect(host.textContent).not.toContain('Source stale');
    await act(async () => { pending[1]!([source('current', 'project', 'second')]); });
    expect(host.textContent).toContain('Source current');
  } finally {
    await act(async () => { root.unmount(); });
    if (previous) Object.defineProperty(window, 'studio', previous);
    else Reflect.deleteProperty(window, 'studio');
  }
});
