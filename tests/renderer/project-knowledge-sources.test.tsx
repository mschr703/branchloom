// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { ProjectMemoryHit, ProjectMemorySearch } from '../../src/shared/project-memory-index';
import { ProjectKnowledgeIndex } from '../../src/renderer/components/ProjectKnowledgeIndex';

vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right' },
  ReactFlow: ({ children }: { children: ReactNode }) => <div>{children}</div>,
  Controls: () => null,
}));

const date = '2026-01-03T08:00:00Z';
const card = { id: 'one', title: 'Water level', projectId: 'p', labels: [], description: 'First measurement',
  planningArea: 'Garden', updatedAt: date, archivedAt: null };
const second = { ...card, id: 'two', title: 'Monitor flow', description: 'Second measurement' };
const hit: ProjectMemoryHit = { kind: 'task', cardId: card.id, sourceId: card.id, title: card.title,
  snippet: card.description, updatedAt: date, sessionId: null, gitRef: null, path: null };
const status = { projectId: 'p', indexedAt: date, state: 'ready' as const, gitRef: null, warning: null,
  counts: { task: 2, conversation: 0, code: 0, commit: 0 }, codeFilesSeen: 0, codeFilesIndexed: 0 };
const sourceTab = '.knowledge-index-view-tabs button:last-child';
const graph = '.knowledge-index-reveal';
const detail = '.knowledge-index-detail';
const open = detail + ' button:first-of-type';
const found = '.knowledge-index-result';

async function setup() {
  const page = { status, hits: [hit] };
  const search = vi.fn(async (): Promise<ProjectMemorySearch> => page);
  const refresh = vi.fn(async () => status);
  const show = vi.fn(), read = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    searchProjectMemoryIndex: search, refreshProjectMemoryIndex: refresh,
    readProjectMemorySource: read, projectMemoryMapSources: async () => ({ gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 }),
    cardContextReferences: async () => [],
  });
  const host = document.body.appendChild(document.createElement('main'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const render = (cards = [card, second], projectId = 'p') => act(async () => {
    const snapshot = { project: { id: projectId }, cards, agents: [], sessions: [], notes: [] } as unknown as ProjectSnapshot;
    root.render(<ProjectKnowledgeIndex snapshot={snapshot} onOpenCard={show} />);
  });
  const click = (selector: string, title?: string) => act(async () => {
    const node = [...host.querySelectorAll<HTMLButtonElement>(selector)].find(el => !title || el.textContent === title);
    expect(node, selector).toBeTruthy();
    node!.click();
  });
  const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
  const select = async () => { await click(sourceTab); await settle(); await click(found); };
  await render();
  return { host, render, click, select, search, show, read, settle, page, refresh };
}

it('keeps the previous graph view across tabs and separates topics from saved relationships', async () => {
  const { host, click, select, show } = await setup();
  const heading = () => host.querySelector('.knowledge-map-inspector h3')?.textContent;
  await click('.knowledge-map-list button', second.title);
  expect(heading()).toBe(second.title);
  expect(host.querySelector('.knowledge-topics')?.textContent).toContain(card.title);
  expect(host.querySelectorAll('.knowledge-map-related li')).toHaveLength(0);
  await click('.knowledge-topics button');
  expect(heading()).toBe(card.title);
  await click('.knowledge-map-return');
  expect(heading()).toBe(second.title);
  await select();
  await click(graph);
  expect(heading()).toBe(card.title);
  await click('.knowledge-map-return');
  expect(heading()).toBe(second.title);
  expect(show).not.toHaveBeenCalled();
});

it.each([open, graph])('revalidates a result before following it through %s', async selector => {
  const { host, click, select, search, show } = await setup();
  await select();
  search.mockResolvedValueOnce({ status, hits: [{ ...hit, snippet: 'Replacement' }] });
  await click(selector);
  expect(show).not.toHaveBeenCalled();
  expect(host.querySelector(sourceTab)?.getAttribute('aria-pressed')).toBe('true');
  expect(host.querySelector(detail)?.textContent).not.toContain(hit.snippet);
  expect(host.querySelector('.knowledge-index-warning[role=status]')?.textContent).toContain('nicht mehr verfügbar');
});

it('refuses an identically named result from another project and ignores late replies on switch', async () => {
  const { host, click, select, search, render, show, page } = await setup();
  await select();
  search.mockResolvedValueOnce({ ...page, status: { ...status, projectId: 'foreign' } });
  await click(open);
  expect(host.querySelector(found)).toBeNull();
  expect(show).not.toHaveBeenCalled();
  await click('.knowledge-index-view-tabs button:first-child');
  await select();
  const pending = Promise.withResolvers<ProjectMemorySearch>();
  search.mockReturnValueOnce(pending.promise);
  await click(graph);
  await render([], 'new');
  await act(async () => { pending.resolve(page); });
  expect(host.textContent).not.toContain(card.title);
  expect(host.querySelector('.knowledge-map-return')).toBeNull();
});

it('detects replacement when count and update date stay unchanged, including a rejected refresh', async () => {
  const { host, render, select, search, show, settle, refresh } = await setup();
  await select();
  search.mockResolvedValue({ status, hits: [] });
  await render([{ ...card, id: 'three', title: 'Other card' }, second]);
  await settle();
  expect(refresh).toHaveBeenCalledTimes(2);
  expect(host.querySelector(found)).toBeNull();
  expect(host.querySelector(detail)?.textContent).not.toContain(hit.snippet);
  search.mockRejectedValueOnce(Error('Access lost'));
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  await settle();
  expect(host.querySelector(detail)?.textContent).not.toContain(hit.snippet);
  expect(host.querySelector('.knowledge-index-warning[role=status]')?.textContent).toContain('nicht mehr verfügbar');
  expect(show).not.toHaveBeenCalled();
});

it('updates availability on a failed jump, keeps other verified results and removes the old file details', async () => {
  const { host, click, select, search, read, settle } = await setup();
  const file = { sourceId: 'old', path: 'a.ts', updatedAt: date };
  const git = { ...status, gitRef: 'first', localTaskComparison: true };
  const source = { ...hit, kind: 'code' as const, ...file, cardId: null, gitRef: git.gitRef };
  search.mockResolvedValue({ status: git, hits: [source] });
  const inventory = vi.fn().mockResolvedValue({ gitRef: git.gitRef, headCommit: null, codeFiles: [file], totalCodeFiles: 1 });
  window.studio.projectMemoryMapSources = inventory;
  read.mockResolvedValue({ ...source, body: 'Former sample' });
  await select();
  expect(host.querySelector(detail)?.textContent).toContain('Former sample');
  await click(graph);
  await settle();
  expect(host.querySelector('.knowledge-map-inspector')?.textContent).toContain('Former sample');
  await select();
  inventory.mockResolvedValue({ gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 });
  search.mockResolvedValue({ status: { ...status, indexedAt: '2026-01-03T08:01:00Z', localTaskComparison: false }, hits: [hit] });
  await click(graph);
  expect(host.querySelector(found)?.textContent).toContain(card.title);
  expect(host.querySelector(detail)?.textContent).not.toContain('Former sample');
  await click('.knowledge-index-view-tabs button:first-child');
  await settle();
  expect(host.textContent).not.toContain('Former sample');
  expect(host.querySelector('.local-knowledge-bar')?.textContent).not.toContain('Ähnliche Karten');
});

it('opens an unchanged source once after matching the current project again', async () => {
  const { click, select, show, search } = await setup();
  await select();
  await click(open);
  expect(search).toHaveBeenCalledTimes(2);
  expect(show).toHaveBeenCalledExactlyOnceWith(card.id);
});
