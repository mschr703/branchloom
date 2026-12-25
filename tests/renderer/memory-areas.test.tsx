// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { MemoryNote, ProjectSnapshot } from '../../src/shared/types';
import { MemoryView } from '../../src/renderer/components/MemoryView';

const note = (id: string, title: string, body = ''): MemoryNote =>
  ({ id, projectId: 'p', title, body, links: [], tags: [], createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z' });
let dispose: (() => Promise<void>) | undefined;
afterEach(async () => { await dispose?.(); dispose = undefined; vi.unstubAllGlobals(); });

/** The page after its start, or after a click on one of its areas. */
async function page(snapshot: ProjectSnapshot, area?: string, workspaceId?: string) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
  const askLocalKnowledge = vi.fn();
  vi.stubGlobal('studio', { memoryGitSource: async () => null, refreshProjectMemoryIndex: () => new Promise(() => undefined),
    askLocalKnowledge, localKnowledgeModels: async () => [{ name: 'synthetic', digest: 'c'.repeat(64) }],
    searchProjectMemoryIndex: () => new Promise(() => undefined), projectMemoryMapSources: () => new Promise(() => undefined) });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  dispose = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (next: ProjectSnapshot, workspace?: string) => act(async () => root.render(
    <MemoryView snapshot={next} workspaceId={workspace} mutate={async action => action()} />));
  const open = (id: string) => act(async () => host.querySelector<HTMLButtonElement>(`[data-area="${id}"]`)!.click());
  await render(snapshot, workspaceId);
  if (area) await open(area);
  return { host, html: host.innerHTML, render, open, askLocalKnowledge };
}

it('places the graph beside the note list and exposes keyboard-reachable graph nodes', async () => {
  const snapshot: ProjectSnapshot = {
    project: { id: 'p', name: 'Test', path: 'C:\\test', createdAt: '2026-01-01T00:00:00Z' },
    columns: [], cards: [], agents: [], sessions: [], workflows: [],
    notes: [note('a', 'Alpha', '[[Beta]]'), note('b', 'Beta')],
  };
  const { html } = await page(snapshot, 'graph');
  expect(html).toContain('data-area="graph" aria-current="page"');
  expect(html).toContain('Projektquellen');
  expect(html).toContain('Notizen');
  expect(html).not.toContain('aria-label="Automatischer Projektindex"');
  expect(html.indexOf('class="memory-list"')).toBeLessThan(html.indexOf('class="graph-panel"'));
  expect(html.indexOf('class="graph-panel"')).toBeLessThan(html.indexOf('class="memory-main"'));
  expect(html).toContain('aria-label="Graphansicht"');
  expect(html).toContain('aria-label="Notiz Alpha öffnen"');
  expect(html).toContain('aria-label="Notizgraph vergrößern"');
  expect(html).toContain('aria-label="Notizgraph verkleinern"');
  expect(html).toContain('aria-label="Notizgraph einpassen"');
  expect(html).toContain('tabindex="0"');
  expect(html).toContain('1 Verweis');
  expect(html).toContain('<details class="memory-transfer"><summary>Import &amp; Export</summary>');
});

it('shows the automatic relationship map for saved agent work without an empty manual-note circle', async () => {
  const snapshot: ProjectSnapshot = {
    project: { id: 'p', name: 'Test', path: 'synthetic', createdAt: '2026-01-01T00:00:00Z' },
    columns: [],
    cards: [{ id: 'card', projectId: 'p', columnId: 'todo', title: 'Review relay', description: 'Check the bridge', priority: 'none', labels: [], wireframeRequired: false, position: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', archivedAt: null }],
    agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
    sessions: [{ id: 'run', projectId: 'p', cardId: 'card', agentId: 'agent', state: 'exited', startedAt: '2026-01-01T00:00:00Z', endedAt: '2026-01-01T01:00:00Z', exitCode: 0, output: 'Saved result' }],
    workflows: [], notes: [],
  };
  const { html } = await page(snapshot, 'sources');
  expect(html).toContain('Beziehungskarte aus Aufgaben, Agentenläufen, Memory-Notizen und Git-Quellen');
  expect(html).toContain('1 Aufgabe · 1 Lauf');
  expect(html).toContain('Quellen als Liste');
  expect(html).toContain('data-area="sources" aria-current="page"');
  expect(html).toContain('Quellen durchsuchen');
  expect(html).toContain('Git-Quellen');
  expect(html).toContain('Index aktualisieren');
  expect(html).not.toContain('aria-label="Manuelle Notizverknüpfungen"');
});

it.each(['same project', 'different project', 'different workspace'])(
  'restores an unsent local question after visiting the map only in its original scope (%s)', async scope => {
    const snapshot: ProjectSnapshot = {
      project: { id: 'p', name: 'Test', path: 'synthetic', createdAt: '2026-01-01T00:00:00Z' },
      columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
    };
    const workspace = scope === 'different workspace' ? 'w1' : undefined;
    const { host, render, open, askLocalKnowledge } = await page(snapshot, 'sources', workspace);
    const ask = () => act(async () => [...host.querySelectorAll<HTMLButtonElement>('.local-knowledge button')]
      .find(button => button.textContent === 'Lokal fragen')!.click());
    const field = () => host.querySelector<HTMLTextAreaElement>('.local-knowledge-question textarea')!;
    const draft = 'Which tasks need review?';
    await ask();
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field(), draft);
      field().dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(field().value).toBe(draft);
    await open('map');
    expect(host.querySelector('[data-area="map"]')?.getAttribute('aria-current')).toBe('page');
    if (scope === 'different project') await render({ ...snapshot, project: { ...snapshot.project, id: 'q' } });
    if (scope === 'different workspace') await render(snapshot, 'w2');
    await open('sources');
    await ask();
    expect(field().value).toBe(scope === 'same project' ? draft : '');
    expect(askLocalKnowledge).not.toHaveBeenCalled();
  });

it('starts with the map of the project and opens a note from it', async () => {
  const { host } = await page({ project: { id: 'p', name: 'Test', path: 'synthetic', createdAt: '2026-01-01T00:00:00Z' },
    columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [note('a', 'Alpha', '[[Beta]]'), note('b', 'Beta')] });
  const press = (element: Element | null | undefined) => act(async () => (element as HTMLButtonElement).click());
  expect(host.querySelector('[data-area="map"]')?.getAttribute('aria-current')).toBe('page');
  expect(host.querySelectorAll('.knowledge-atlas [role="option"]')).toHaveLength(2);
  // Notes that link to each other are joined by a line, and nothing is drawn around them.
  expect([...host.querySelectorAll<SVGPathElement>('.net-all .net-lines path')].map(path => [path.dataset.kind, path.dataset.count])).toEqual([['note', '1']]);
  expect(host.querySelector('.atlas-region')).toBeNull();
  const search = host.querySelector<HTMLInputElement>('.atlas-search input')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'beta'); search.dispatchEvent(new Event('input', { bubbles: true })); });
  await press(host.querySelector('.atlas-hits li button'));
  await press(host.querySelector('.atlas-actions .primary-button'));
  expect(host.querySelector('[data-area="notes"]')?.getAttribute('aria-current')).toBe('page');
  expect(host.querySelector('.memory-preview h2')?.textContent).toBe('Beta');
  await press(host.querySelector('[data-area="map"]'));
  expect(host.querySelector('.atlas-detail h3')?.textContent).toBe('Beta');
});
