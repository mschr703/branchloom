// @vitest-environment jsdom
import { act, useEffect, useRef, useState } from 'react';
import type { Viewport } from '@xyflow/react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { sessionMemoryDraft } from '../../src/renderer/activity-transcript';
import { ProjectKnowledgeMap } from '../../src/renderer/components/ProjectKnowledgeMap';
import type { ProjectSnapshot, Session } from '../../src/shared/types';

vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right' },
  Controls: () => null,
  ReactFlow({ nodes, edges, defaultViewport, onInit, onMoveEnd }: {
    nodes: { id: string }[]; edges: { source: string; target: string }[];
    defaultViewport: Viewport;
    onInit: (api: { getViewport: () => Viewport; setViewport: (value: Viewport) => Promise<boolean> }) => void;
    onMoveEnd: (event: null, viewport: Viewport) => void;
  }) {
    // The initial viewport belongs to this canvas. A subsequent move updates both the API and the visible zoom.
    const viewport = useRef(defaultViewport);
    const [zoom, setZoom] = useState(defaultViewport.zoom);
    async function setViewport(value: Viewport) {
      viewport.current = value;
      setZoom(value.zoom);
      onMoveEnd(null, value);
      return true;
    }
    useEffect(() => { onInit({ getViewport: () => viewport.current, setViewport }); }, []);
    return <div data-flow data-zoom={zoom}>
      <button data-zoom-out onClick={() => void setViewport({ ...viewport.current, zoom: 0.3 })} />
      <button data-zoom-in onClick={() => void setViewport({ ...viewport.current, zoom: 1.1 })} />
      {nodes.map(node => <span key={node.id} data-node={node.id} />)}
      {edges.map(({ source, target }) => <span key={source + target} data-link={source + '/' + target} />)}
    </div>;
  },
}));

const day = '2026-03-29';
const date = new Date(day + 'T12:00:00').toISOString();
const old = '2025-01-02T09:00:00Z';
function project(id = 'p'): ProjectSnapshot {
  const keys = ['a', 'b', 'c', 'd', 'e', 'f'];
  const cards = keys.map((key, position) => ({
    id: key, projectId: id, title: 'Card ' + key, position, description: '', columnId: 'draft',
    labels: [], priority: 'none' as const, wireframeRequired: false, assigneeMemberId: null,
    planningArea: key === 'a' || key === 'f' ? 'Rivers' : undefined,
    archivedAt: null, createdAt: old, updatedAt: key === 'f' ? old : date,
  }));
  const sessions: Session[] = keys.map(cardId => ({ id: 'run-' + cardId, projectId: id, cardId, agentId: 'agent',
    state: cardId === 'f' ? 'failed' : 'exited', exitCode: cardId === 'f' ? 1 : 0,
    output: 'Example', startedAt: old, endedAt: cardId === 'f' ? old : date }));
  const note = { ...sessionMemoryDraft(sessions[5]!, 'Card f', 'Reader'), id: 'note', projectId: id,
    createdAt: date, updatedAt: date };
  return {
    project: { id, name: id, path: 'example', createdAt: old }, cards, sessions, notes: [note],
    agents: [], columns: [], workflows: [],
    queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: id, state: 'active', requestedAt: null, running: [] },
  };
}

async function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    projectMemoryMapSources: vi.fn(async () => ({ gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 })),
    cardContextReferences: vi.fn(async () => []),
    searchProjectMemoryIndex: vi.fn(), searchLocalKnowledge: vi.fn(),
  };
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); vi.unstubAllGlobals();
  });
  const start = project();
  const render = async (data = start, hit?: string) => {
    await act(async () => root.render(<ProjectKnowledgeMap snapshot={data} reveal={hit ? {
      kind: 'task', cardId: hit, sourceId: hit, sessionId: null, gitRef: null, path: null, token: 1,
    } : null} />));
  };
  await render();
  const button = (selector: string, label?: string) => [...host.querySelectorAll<HTMLElement>(selector)]
    .find(el => label === undefined || el.textContent?.trim() === label);
  const click = async (selector: string, label?: string) => {
    const target = button(selector, label);
    expect(target, label ?? selector).toBeTruthy();
    await act(async () => target!.click());
  };
  const field = (name: string) => host.querySelector<HTMLSelectElement | HTMLInputElement>('[name="' + name + '"]');
  const expand = async () => {
    if (button('.knowledge-filter-toggle')?.getAttribute('aria-expanded') === 'false') await click('.knowledge-filter-toggle');
  };
  const change = async (name: string, value: string) => {
    await expand();
    const el = field(name)!;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), 'value')!.set!;
    await act(async () => {
      setter.call(el, value);
      el.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(field(name)?.value).toBe(value);
  };
  const nodes = () => [...host.querySelectorAll<HTMLElement>('[data-node]')].map(el => el.dataset.node).sort();
  const title = () => host.querySelector('.knowledge-map-inspector h3')?.textContent;
  return { host, api, click, field, expand, change, render, nodes, title };
}

it('limits before paging, keeps both note anchors and restores the filtered source after a search jump', async () => {
  const { host, api, change, click, render, title, field, expand, nodes } = await setup();
  await change('kind', 'notes');
  await change('from', day);
  await change('to', day);
  await change('state', 'failed');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('1/1');
  await click('.knowledge-map-scope button', 'Gesamtbild');
  expect(nodes()).toEqual(['conversation:run-f', 'note:note', 'task:f']);
  expect(host.querySelectorAll('[data-link]')).toHaveLength(2);
  await click('.knowledge-map-list button', 'Card f');
  await render(undefined, 'c');
  expect(title()).toBe('Card c');
  await click('.knowledge-map-return');
  await expand();
  expect(field('kind')?.value).toBe('notes');
  expect(field('state')?.value).toBe('failed');
  expect(field('from')?.value).toBe(day);
  expect(field('to')?.value).toBe(day);
  expect(title()).toBe('Card f');
  expect(nodes()).toEqual(['conversation:run-f', 'note:note', 'task:f']);
  expect(api.searchLocalKnowledge).not.toHaveBeenCalled();
  expect(api.searchProjectMemoryIndex).not.toHaveBeenCalled();
});

it('offers a cross-page topic at low zoom without creating edges or leaking removed titles', async () => {
  const { host, change, click, render, title, nodes } = await setup();
  await change('kind', 'tasks');
  await click('[data-zoom-out]');
  expect(host.querySelector('.knowledge-topic-toggle')?.getAttribute('aria-expanded')).toBe('true');
  await click('.knowledge-topic-options input[value="area:rivers"]');
  expect(nodes()).toEqual(['task:a', 'task:f']);
  expect(host.querySelector('[data-link]')).toBeNull();
  await click('.knowledge-map-list button', 'Card f');
  await render(undefined, 'b');
  expect(title()).toBe('Card b');
  await click('.knowledge-map-return');
  expect(title()).toBe('Card f');
  expect(nodes()).toEqual(['task:a', 'task:f']);
  const next = project();
  await render({ ...next, cards: next.cards.filter(card => card.id !== 'f') }, 'b');
  expect(host.textContent).not.toContain('Card f');
  expect(host.textContent).not.toContain('Rivers');
  expect(nodes()).toEqual([]);
  expect(host.textContent).toContain('Keine Arbeitsquellen passen');
  await click('.knowledge-filter-reset');
  expect(nodes()).toContain('task:a');
  expect(host.querySelector('.knowledge-map-return')).toBeNull();
});

it('clears filters and history when resetting from the Git layer', async () => {
  const { host, change, click, render, field, expand, nodes } = await setup();
  await change('state', 'failed');
  await render(undefined, 'a');
  await change('kind', 'tasks');
  await click('.knowledge-map-layers button', 'Git-Quellen');
  await click('.knowledge-map-reset');
  expect(host.querySelector('.knowledge-map-return')).toBeNull();
  expect(host.querySelector('.knowledge-map-layers [aria-pressed=true]')?.textContent).toBe('Arbeit');
  await expand();
  expect(field('kind')?.value).toBe('all');
  expect(field('state')?.value).toBe('all');
  expect(nodes().some(id => id?.startsWith('conversation:'))).toBe(true);
});

it('does not reapply a previous project filter or an obsolete return target', async () => {
  const { host, change, click, render, field, expand, title } = await setup();
  await change('state', 'failed');
  await click('.knowledge-map-list button', 'Card f');
  await render(undefined, 'b');
  expect(host.querySelector('.knowledge-map-return')).toBeTruthy();
  const updated = project();
  await render({ ...updated, sessions: updated.sessions.filter(run => run.state !== 'failed') }, 'b');
  expect(host.querySelector('.knowledge-map-return')).toBeNull();
  expect(title()).toBe('Card b');
  await change('from', day);
  await render(project('other'));
  await expand();
  expect(field('from')?.value).toBe('');
  expect(host.querySelector('.knowledge-map-return')).toBeNull();
});

it('follows a selected task to its new page after editing without needing another jump', async () => {
  const { host, click, change, render, title, nodes } = await setup();
  await change('kind', 'tasks');
  await click('[aria-label="Weitere Aufgaben zeigen"]');
  await click('.knowledge-map-list button', 'Card f');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('2/2');
  const current = project();
  const updated = { ...current, cards: current.cards.map(card =>
    card.id === 'f' ? { ...card, updatedAt: '2026-04-10T07:00:00Z' } : card) };
  await render(updated);
  expect(title()).toBe('Card f');
  expect(nodes()).toContain('task:f');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('1/2');
  await render(updated, 'c');
  expect(title()).toBe('Card c');
  await click('.knowledge-map-return');
  expect(title()).toBe('Card f');
});

function folder(cardId: string) {
  return { id: 'ref-' + cardId, projectId: 'p', kind: 'folder' as const, target: 'research', cardId, addedAt: date, available: true };
}

it('never overwrites a more recent filter with the result of a pending attachment check', async () => {
  const { click, render, change, field, title, nodes } = await setup();
  window.studio.cardContextReferences = async cardId => cardId === 'a' ? [folder(cardId)] : [];
  await render({ ...project(), cards: project().cards.map(card => ({ ...card, updatedAt: old })) });
  await click('.knowledge-map-list button', 'research');
  await render(undefined, 'b');
  await change('kind', 'tasks');
  const pending = Promise.withResolvers<ReturnType<typeof folder>[]>();
  const check = vi.fn(() => pending.promise);
  window.studio.cardContextReferences = check;
  await click('.knowledge-map-return');
  expect(check).toHaveBeenCalledWith('a');
  await change('from', day);
  await act(async () => pending.resolve([folder('a')]));
  expect(field('from')?.value).toBe(day);
  expect(field('kind')?.value).toBe('tasks');
  expect(nodes()).not.toContain('source:folder:research');
  expect(title()).not.toBe('research');
});

it('finds a shared reference on a different page when the first card loses its attachment', async () => {
  const { host, click, render, title } = await setup();
  window.studio.cardContextReferences = async id => id === 'a' || id === 'b' ? [folder(id)] : [];
  await render({ ...project(), cards: project().cards.map(card => ({ ...card, updatedAt: old })) });
  await click('.knowledge-map-list button', 'research');
  await render(undefined, 'c');
  const next = project();
  window.studio.cardContextReferences = async id => id === 'b' ? [folder(id)] : [];
  await render({ ...next, sessions: next.sessions.filter(run => run.cardId !== 'b') }, 'c');
  expect(title()).toBe('Card c');
  await click('.knowledge-map-return');
  expect(title()).toBe('research');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('2/2');
});

it.each([
  { moved: true, page: '1/1', zoom: 1, expanded: 'false' },
  { moved: false, page: '2/2', zoom: 0.3, expanded: 'true' },
])('matches the topic list to the actual zoom of $zoom on return to page $page', async expected => {
  vi.stubGlobal('innerWidth', 1440);
  const { host, click, render, title } = await setup();
  const data = project();
  const start = { ...data, cards: data.cards.filter(card => card.id !== 'f').map(card => ({ ...card, planningArea: 'Rivers' })),
    sessions: data.sessions.filter(run => run.cardId !== 'f'), notes: [] };
  const zoom = () => Number(host.querySelector<HTMLElement>('[data-flow]')?.dataset.zoom);
  const expanded = () => host.querySelector('.knowledge-topic-toggle')?.getAttribute('aria-expanded');
  const depth = () => host.querySelector<HTMLSelectElement>('.knowledge-map-scope select')!;
  await render(start);
  await click('[aria-label="Weitere Aufgaben zeigen"]');
  await click('.knowledge-map-scope button', 'Gesamtbild');
  await click('.knowledge-map-list button', 'Card e');
  await click('.knowledge-map-scope button', 'Umgebung');
  await act(async () => {
    depth().value = '2';
    depth().dispatchEvent(new Event('change', { bubbles: true }));
  });
  await click('[data-zoom-out]');
  expect(title()).toBe('Card e');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('2/2');
  expect(zoom()).toBe(0.3);
  expect(expanded()).toBe('true');

  await render(start, 'b');
  expect(title()).toBe('Card b');
  expect(expanded()).toBe('false');
  if (expected.moved) {
    await render({ ...start, cards: start.cards.filter(card => card.id !== 'a'),
      sessions: start.sessions.filter(run => run.cardId !== 'a') }, 'b');
  }
  await click('.knowledge-map-return');
  expect(title()).toBe('Card e');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain(expected.page);
  expect(depth().value).toBe('2');
  expect(zoom()).toBe(expected.zoom);
  expect(expanded()).toBe(expected.expanded);
  if (expected.moved) await click('.knowledge-topic-toggle');
  expect(host.querySelector('.knowledge-topic-options input[value="area:rivers"]')).not.toBeNull();
});
