// @vitest-environment jsdom
import { act, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import type { Node, Viewport } from '@xyflow/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { ProjectMemoryHit } from '../../src/shared/project-memory-index';
import type { CardContextReference, ProjectSnapshot } from '../../src/shared/types';
import { ProjectKnowledgeMap } from '../../src/renderer/components/ProjectKnowledgeMap';

let flow: { getViewport: () => Viewport; setViewport: (value: Viewport) => Promise<boolean> };
vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right' },
  Controls: () => null,
  ReactFlow({ defaultViewport, onInit, nodes }: { defaultViewport: Viewport; onInit: (api: typeof flow) => void; nodes: Node[] }) {
    useEffect(() => {
      // Each keyed canvas has its own viewport. Updating a discarded instance must not pass the test.
      let viewport = defaultViewport;
      flow = {
        getViewport: () => viewport,
        setViewport: async (value) => { viewport = value; return true; },
      };
      onInit(flow);
    }, []);
    return <>{nodes.map(node => <div key={node.id} className={node.className}>{String(node.data.title)}</div>)}</>;
  },
}));

const date = '2026-01-02T00:00:00Z';
function snapshot(projectId = 'sample'): ProjectSnapshot {
  const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
  return {
    project: { id: projectId, name: projectId, path: 'synthetic', createdAt: date },
    cards: ids.map((id, position) => ({ id, projectId, title: 'Task ' + id, position, description: '', columnId: 'todo',
      labels: [], priority: 'none', wireframeRequired: false, assigneeMemberId: null, archivedAt: null, createdAt: date, updatedAt: date })),
    sessions: ids.map((cardId) => ({ id: 'run-' + cardId, projectId, cardId, agentId: 'agent', state: 'exited',
      startedAt: date, endedAt: date, exitCode: 0, output: 'Saved work' })),
    agents: [], columns: [], notes: [], workflows: [],
    queue: { projectId, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId, state: 'active', requestedAt: null, running: [] },
  };
}

type Hit = ProjectMemoryHit & { token: number };
function task(cardId: string, token: number): Hit {
  return { kind: 'task', cardId, token, sourceId: cardId, title: 'Task ' + cardId, snippet: '', updatedAt: date,
    gitRef: null, path: null, sessionId: null };
}

let host: HTMLDivElement, root: ReturnType<typeof createRoot>;
const project = snapshot();
const render = (reveal: Hit | null = null, data = project) =>
  act(async () => root.render(<ProjectKnowledgeMap snapshot={data} reveal={reveal} />));
const heading = () => host.querySelector('.knowledge-map-inspector h3')?.textContent;
const previous = 'button.knowledge-map-return:enabled';
const click = (selector: string, label?: string) => act(async () => {
  const button = [...host.querySelectorAll<HTMLButtonElement>(selector)].find((item) => !label || item.textContent?.trim() === label);
  expect(button, label ?? selector).toBeTruthy();
  button!.click();
});
const filter = (selector: string, value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement>(selector)!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    cardContextReferences: async () => [],
    projectMemoryMapSources: async () => ({ gitRef: 'abc', headCommit: null, totalCodeFiles: 1,
      codeFiles: [{ sourceId: 'file', path: 'src/view.ts', updatedAt: date }] }),
  });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.unstubAllGlobals();
});

it('restores the selected task, page, filters, network overview and viewport after a search jump', async () => {
  await render();
  await click('[aria-label="Weitere Aufgaben zeigen"]');
  await click('.knowledge-map-layers button', 'Alle');
  await click('.knowledge-map-scope button', 'Gesamtbild');
  await filter('.knowledge-map-file-search input', 'src/');
  await filter('.knowledge-map-list-search input', 'Task f');
  await click('.knowledge-map-list button', 'Task f');
  const view = { x: -145, y: 82, zoom: 1.65 };
  await flow.setViewport(view);
  expect(host.querySelector(previous)).toBeNull();

  await render(task('b', 1));
  expect(heading()).toBe('Task b');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('Aufgaben 1/2');
  expect(flow.getViewport()).not.toEqual(view);
  await filter('.knowledge-map-list-search input', 'Task b');
  expect(host.querySelector(previous)?.textContent).toContain('Zum vorigen Ausschnitt');
  await click(previous);

  expect(heading()).toBe('Task f');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('Aufgaben 2/2');
  expect(host.querySelector('.knowledge-map-layers [aria-pressed="true"]')?.textContent).toBe('Alle');
  expect(host.querySelector('.knowledge-map-scope [aria-pressed="true"]')?.textContent).toBe('Gesamtbild');
  expect(host.querySelector<HTMLInputElement>('.knowledge-map-file-search input')?.value).toBe('src/');
  expect(host.querySelector<HTMLInputElement>('.knowledge-map-list-search input')?.value).toBe('Task f');
  expect(flow.getViewport()).toEqual(view);
  expect(host.querySelector(previous)).toBeNull();
});

it('unwinds successive hits independently of local relationship navigation', async () => {
  await render();
  await click('.knowledge-map-arrangements button', 'Struktur');
  await click('.knowledge-map-list button', 'Task a');
  await render(task('b', 1));
  await render(task('c', 2));
  expect(heading()).toBe('Task c');
  await click('.knowledge-map-related button');
  expect(heading()).toBe('Agentenlauf');
  await click('.knowledge-map-back');
  expect(heading()).toBe('Task c');
  expect(host.querySelector('.knowledge-map-back')).toBeNull();
  await click(previous);
  expect(heading()).toBe('Task b');
  await click(previous);
  expect(heading()).toBe('Task a');
  expect(host.querySelector('.knowledge-map-arrangements [aria-pressed="true"]')?.textContent).toBe('Struktur');
  expect(host.querySelector(previous)).toBeNull();
});

it('never offers a stale title or jumps back to a removed task', async () => {
  await render();
  await click('[aria-label="Weitere Aufgaben zeigen"]');
  await click('.knowledge-map-list button', 'Task f');
  const hit = task('b', 1);
  await render(hit);
  expect(host.querySelector(previous)).toBeTruthy();
  await render(hit, { ...project, cards: project.cards.filter(({ id }) => id !== 'f'),
    sessions: project.sessions.filter(({ cardId }) => cardId !== 'f') });
  expect(host.innerHTML).not.toContain('Task f');
  if (host.querySelector(previous)) await click(previous);
  expect(heading()).toBe('Task b');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('Aufgaben 1/2');
});

it('drops return history when switching projects even if task IDs match', async () => {
  await render();
  await click('.knowledge-map-list button', 'Task b');
  await render(task('c', 1));
  expect(host.querySelector(previous)).toBeTruthy();
  await render(null, snapshot('other'));
  expect(host.querySelector(previous)).toBeNull();
});

it('returns to the new page of a saved task when an earlier task is removed', async () => {
  await render();
  await click('[aria-label="Weitere Aufgaben zeigen"]');
  await click('.knowledge-map-scope button', 'Gesamtbild');
  await click('.knowledge-map-list button', 'Task e');
  expect(heading()).toBe('Task e');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('Aufgaben 2/2');

  const hit = task('b', 1);
  await render(hit);
  expect(heading()).toBe('Task b');
  await render(hit, { ...project, cards: project.cards.filter(({ id }) => id !== 'a'),
    sessions: project.sessions.filter(({ cardId }) => cardId !== 'a') });
  await click(previous);
  expect(heading()).toBe('Task e');
  expect(host.querySelector('.knowledge-map-pagination')?.textContent).toContain('Aufgaben 1/2');
});

it('refreshes file references when the selected task changes without a change in visible task IDs', async () => {
  let target = 'src/removed.ts';
  window.studio.cardContextReferences = async (cardId) => cardId === 'b'
    ? [{ id: target, cardId, projectId: project.project.id, kind: 'file', target, addedAt: date, available: true }] : [];
  await render();
  await click('.knowledge-map-scope button', 'Gesamtbild');
  await click('.knowledge-map-list button', 'Task b');
  expect(host.querySelector('.knowledge-map-related')?.textContent).toContain('src/removed.ts');

  target = 'src/current.ts';
  await render(null, { ...project, cards: project.cards.map((card) =>
    card.id === 'b' ? { ...card, updatedAt: '2026-01-03T00:00:00Z' } : card) });
  expect(heading()).toBe('Task b');
  expect(host.querySelector('.knowledge-map-related')?.textContent).toContain('src/current.ts');
  expect(host.textContent).not.toContain('src/removed.ts');
});

it('keeps task B selected when the previously inspected folder has been detached', async () => {
  const folder = 'docs/removed';
  window.studio.cardContextReferences = async (cardId) => cardId === 'a'
    ? [{ id: 'ref', cardId, projectId: project.project.id, kind: 'folder', target: folder, addedAt: date, available: true }] : [];
  await render();
  await click('.knowledge-map-list button', folder);
  expect(heading()).toBe(folder);
  const hit = task('b', 1);
  await render(hit);
  expect(heading()).toBe('Task b');
  expect(host.querySelector(previous)).toBeTruthy();

  window.studio.cardContextReferences = async () => [];
  await render(hit, { ...project, cards: project.cards.map((card) =>
    card.id === 'a' ? { ...card, updatedAt: '2026-01-03T00:00:00Z' } : card) });
  if (host.querySelector(previous)) await click(previous);
  expect(heading()).toBe('Task b');
  expect(host.textContent).not.toContain(folder);
});

it('keeps the selected Git file in the twelve visible files when new task references load on return', async () => {
  const gitRef = 'abc123';
  const codeFiles = Array.from('abcdefghijklm', letter => ({
    path: letter + '.ts', sourceId: letter + '.ts', updatedAt: date,
  }));
  window.studio.projectMemoryMapSources = async () => ({ gitRef, headCommit: null, codeFiles, totalCodeFiles: codeFiles.length });
  window.studio.readProjectMemorySource = async ({ sourceId }) => ({
    kind: 'code', sourceId, path: sourceId, title: sourceId, body: 'Saved file ' + sourceId, gitRef, updatedAt: date,
  });
  await render();
  await click('.knowledge-map-layers button', 'Git-Quellen');
  await click('.knowledge-map-list button', 'l.ts');
  expect(heading()).toBe('l.ts');
  expect(host.querySelector('.knowledge-map-list')?.textContent).not.toContain('m.ts');

  await render(task('f', 1));
  expect(heading()).toBe('Task f');
  const pending = Promise.withResolvers<CardContextReference[]>();
  const references = vi.fn(async (cardId: string) => cardId === 'a' ? pending.promise : []);
  window.studio.cardContextReferences = references;
  await click(previous);
  expect(references).toHaveBeenCalledWith('a');
  await act(async () => {
    pending.resolve([{ id: 'ref', projectId: project.project.id, cardId: 'a', kind: 'file', target: 'm.ts', addedAt: date, available: true }]);
  });

  expect(host.querySelectorAll('.knowledge-map-canvas .knowledge-map-node')).toHaveLength(12);
  expect(host.querySelector('.knowledge-map-canvas .knowledge-map-node.selected')?.textContent).toBe('l.ts');
  expect(host.querySelectorAll('.knowledge-map-list button')).toHaveLength(12);
  expect(host.querySelector('.knowledge-map-list button[aria-current="true"]')?.textContent).toBe('l.ts');
  expect(heading()).toBe('l.ts');
  expect(host.querySelector('.knowledge-map-list')?.textContent).toContain('m.ts');

  await filter('.knowledge-map-file-search input', 'm.ts');
  expect(host.querySelectorAll('.knowledge-map-list button')).toHaveLength(1);
  expect(host.querySelector('.knowledge-map-list button')?.textContent).toBe('m.ts');
  expect(host.querySelector('.knowledge-map-canvas')?.textContent).not.toContain('l.ts');
  expect(heading()).not.toBe('l.ts');
});

it('does not skip a saved commit while the inventory reloads after returning from the sources tab', async () => {
  const headCommit = { sourceId: 'abc123', title: 'Revision X', updatedAt: date };
  const inventory = { gitRef: headCommit.sourceId, headCommit, codeFiles: [], totalCodeFiles: 0 };
  const commit = { ...headCommit, kind: 'commit', token: 1, gitRef: inventory.gitRef, snippet: '',
    cardId: null, sessionId: null, path: null } satisfies Hit;
  window.studio.projectMemoryMapSources = async () => inventory;
  window.studio.readProjectMemorySource = async () => ({ ...commit, body: 'Saved revision' });
  await render();
  await click('.knowledge-map-list button', 'Task a');
  await render(commit);
  expect(heading()).toBe(headCommit.title);

  await act(async () => root.render(<ProjectKnowledgeMap snapshot={project} reveal={commit} visible={false} />));
  const pending = Promise.withResolvers<typeof inventory>();
  window.studio.projectMemoryMapSources = () => pending.promise;
  await render(task('b', 2));
  expect(heading()).toBe('Task b');
  // A return request may be deferred or disabled until the saved commit can be checked.
  if (host.querySelector(previous)) await click(previous);
  expect(heading()).not.toBe('Task a');
  await act(async () => { pending.resolve(inventory); });
  if (heading() === 'Task b') await click(previous);
  expect(heading()).toBe(headCommit.title);
  await click(previous);
  expect(heading()).toBe('Task a');
});

it('does not read a replacement revision for a verified code hit with the same path and source ID', async () => {
  const file = { sourceId: 'src/view.ts#1', path: 'src/view.ts', updatedAt: date };
  const inventory = { gitRef: 'abc123', headCommit: null, codeFiles: [file], totalCodeFiles: 1 };
  const hit = { ...file, kind: 'code', token: 1, gitRef: inventory.gitRef, title: file.path, snippet: '',
    cardId: null, sessionId: null } satisfies Hit;
  const read = vi.fn().mockResolvedValue({ ...hit, gitRef: 'def456', body: 'Only in revision Y' });
  window.studio.readProjectMemorySource = read;
  window.studio.projectMemoryMapSources = async () => inventory;
  await render();
  await act(async () => root.render(<ProjectKnowledgeMap snapshot={project} visible={false} />));

  window.studio.projectMemoryMapSources = async () => ({ ...inventory, gitRef: 'def456' });
  await render(hit);
  expect(read).not.toHaveBeenCalled();
  expect(heading()).not.toBe(file.path);
  expect(host.textContent).not.toContain('Only in revision Y');
});
