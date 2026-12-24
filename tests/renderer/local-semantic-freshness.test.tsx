// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SemanticSearchRequest, SemanticSearchResult } from '../../src/shared/local-knowledge';
import type { ProjectMemoryHit, ProjectMemorySearchInput } from '../../src/shared/project-memory-index';
import { LocalKnowledgeSearch } from '../../src/renderer/components/LocalKnowledgeSearch';
import { LocalSemanticSearch } from '../../src/renderer/components/LocalSemanticSearch';

const first: ProjectMemoryHit = { kind: 'task', sourceId: 'a', cardId: 'a', sessionId: null, path: null, gitRef: null,
  title: 'Card A', snippet: 'Marker A', updatedAt: '2026-03-01T10:00:00Z' };
const second = { ...first, sourceId: 'b', cardId: 'b', title: 'Card B', snippet: 'Marker B' };
const page = (hits: ProjectMemoryHit[] = [first, second]) => ({ status: { projectId: 'p', localTaskComparison: true }, hits });
const model = { name: 'synthetic', digest: 'c'.repeat(64), size: 12_000_000 };
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); };
const refocus = async () => { await act(async () => { window.dispatchEvent(new Event('focus')); }); };
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, finish: async (value: T) => { await act(async () => { resolve(value); }); } };
}

async function fixture(panel = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const read = vi.fn<() => Promise<ReturnType<typeof page>>>().mockResolvedValue(page());
  const comparison = deferred<SemanticSearchResult>();
  const api = {
    searchProjectMemoryIndex: vi.fn(async (input: ProjectMemorySearchInput) => input.activeTasksOnly ? read() : page([])),
    localKnowledgeSearchModels: vi.fn().mockResolvedValue([model]),
    searchLocalKnowledge: vi.fn<(input: SemanticSearchRequest) => Promise<SemanticSearchResult>>().mockReturnValue(comparison.promise),
    askLocalKnowledge: vi.fn(), stopLocalKnowledge: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    host.remove(); vi.unstubAllGlobals();
  });
  const results = vi.fn(), revoked = vi.fn(), open = vi.fn(), reveal = vi.fn();
  let token = 0;
  const refresh = async () => {
    await act(async () => {
      root.render(<LocalSemanticSearch projectId="p" query="Marker" short={false}
        refreshToken={++token} onResults={results} onRevoked={revoked} />);
    });
  };
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent === text)!;
  const select = (name: string) => host.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')!;
  const boxes = () => Array.from(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  if (panel) {
    await act(async () => {
      root.render(<LocalKnowledgeSearch projectId="p" revision="v1" localTaskComparison onOpenCard={open} onReveal={reveal} />);
    });
    await click(button('Ähnliche Karten'));
  } else await refresh();
  const choose = (label: string, value: string) => act(async () => {
    select(label).value = value;
    select(label).dispatchEvent(new Event('change', { bubbles: true }));
  });
  await choose('Suchmodell wählen', model.name);
  await choose('Gerät', 'cpu');
  await click(button('Alle auswählen'));
  return { api, host, read, refresh, results, revoked, comparison, select, choose, boxes, button, open, reveal };
}

it.each(['focus', 'Enter'])('rechecks the preview on %s and preserves choices across reordering', async trigger => {
  const { host, api, read, boxes, select } = await fixture(true);
  await click(boxes()[1]!);
  read.mockResolvedValueOnce(page([{ ...second, snippet: 'New excerpt' }, { ...first }]));
  await act(async () => {
    if (trigger === 'focus') window.dispatchEvent(new Event('focus'));
    else host.querySelector('input[type=search]')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
  });
  expect(read).toHaveBeenCalledTimes(2);
  expect(host.textContent).toContain('New excerpt');
  expect(boxes().map(box => box.checked)).toEqual([false, true]);
  expect(select('Suchmodell wählen').value).toBe(model.name);
  expect(select('Gerät').value).toBe('cpu');
  expect(api.localKnowledgeSearchModels).toHaveBeenCalledTimes(1);
  expect(api.searchLocalKnowledge).not.toHaveBeenCalled();
});

it.each(['changed', 'unchanged'])('rechecks the model when cards return after an empty preview (%s digest)', async version => {
  const { api, read, refresh, boxes, select, choose, button, comparison } = await fixture();
  read.mockResolvedValueOnce(page([]));
  await refresh();
  expect(boxes()).toHaveLength(0);
  expect(api.localKnowledgeSearchModels).toHaveBeenCalledTimes(1);

  const digest = version === 'changed' ? 'd'.repeat(64) : model.digest;
  api.localKnowledgeSearchModels.mockResolvedValue([{ ...model, digest }]);
  await refresh();
  expect(api.localKnowledgeSearchModels).toHaveBeenCalledTimes(2);
  expect(select('Gerät').value).toBe('cpu');
  expect(select('Suchmodell wählen').value).toBe(version === 'changed' ? '' : model.name);
  expect(boxes().map(box => box.checked)).toEqual([false, false]);
  await click(button('Alle auswählen'));
  expect(boxes().map(box => box.checked)).toEqual([true, true]);
  if (version === 'changed') {
    expect(button('Mit Ollama vergleichen').disabled).toBe(true);
    await click(button('Mit Ollama vergleichen'));
    expect(api.searchLocalKnowledge).not.toHaveBeenCalled();
    await choose('Suchmodell wählen', model.name);
  }
  expect(button('Mit Ollama vergleichen').disabled).toBe(false);
  await click(button('Mit Ollama vergleichen'));
  expect(api.searchLocalKnowledge).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({
    model: { name: model.name, digest }, device: 'cpu',
  }));
  await comparison.finish({ ids: [first.sourceId] });
});

it('keeps focus in the search while hiding old excerpts and restores the same checkbox after reordering', async () => {
  const { host, read, boxes } = await fixture(true);
  const pending = deferred<ReturnType<typeof page>>();
  read.mockReturnValueOnce(pending.promise);
  boxes()[0]!.focus();
  await refocus();
  expect(host.contains(document.activeElement)).toBe(true);
  expect(boxes()).toHaveLength(0);
  expect(host.textContent).not.toMatch(/Card A|Card B|Marker A|Marker B/);
  await pending.finish(page([second, first]));
  expect(document.activeElement).toBe(boxes()[1]);
  expect(boxes()[1]!.checked).toBe(true);
  expect(boxes()[1]!.closest('label')?.textContent).toContain(first.title);
});

it.each(['revoked', 'failed', 'removed', 'blocked'])('returns keyboard focus to the search field when %s', async mode => {
  const { read, host, boxes } = await fixture(true);
  boxes()[0]!.focus();
  if (mode === 'revoked') read.mockResolvedValueOnce({ ...page(), status: { projectId: 'p', localTaskComparison: false } });
  if (mode === 'failed') read.mockRejectedValueOnce(Error());
  if (mode === 'removed') read.mockResolvedValueOnce(page([second]));
  if (mode === 'blocked') read.mockResolvedValueOnce(page([{ ...first, comparisonBlocked: true }, second]));
  await refocus();
  expect(document.activeElement).toBe(host.querySelector('input[type=search]'));
});

it('does not pull focus away from a control chosen while the preview is unavailable', async () => {
  const { read, boxes, select } = await fixture(true);
  const pending = deferred<ReturnType<typeof page>>();
  read.mockReturnValueOnce(pending.promise);
  boxes()[1]!.focus();
  await refocus();
  select('Gerät').focus();
  await pending.finish(page([second, first]));
  expect(document.activeElement).toBe(select('Gerät'));
});

it('disables submission until the latest preview is verified and ignores a superseded read', async () => {
  const { api, read, refresh, boxes, button, host } = await fixture();
  const older = deferred<ReturnType<typeof page>>();
  read.mockReturnValueOnce(older.promise);
  boxes()[1]!.focus();
  await refresh();
  expect(host.textContent).not.toContain('Marker A');
  expect(host.textContent).not.toContain('Card B');
  expect(boxes()).toHaveLength(0);
  expect(button('Mit Ollama vergleichen').disabled).toBe(true);
  await click(button('Mit Ollama vergleichen'));
  expect(api.searchLocalKnowledge).not.toHaveBeenCalled();
  await refresh();
  await older.finish(page([]));
  expect(boxes().map(box => box.checked)).toEqual([true, true]);
  expect(document.activeElement).toBe(boxes()[1]);
  expect(button('Mit Ollama vergleichen').disabled).toBe(false);
  expect(api.localKnowledgeSearchModels).toHaveBeenCalledTimes(1);
});

it.each([{ title: 'Other' }, { snippet: 'Other' }, { updatedAt: '2026-03-02T10:00:00Z' }, { cardId: 'c' },
  { sessionId: 'run' }, { sourceId: 'c', cardId: 'c' }, { comparisonBlocked: true }, { archived: true }] as const)(
  'forgets only the affected selection after %j, even when the original card returns', async change => {
    const { read, refresh, boxes, host } = await fixture();
    read.mockResolvedValueOnce(page([{ ...first, ...change }, second]));
    await refresh();
    expect(host.textContent).toContain('nicht mehr verfügbar');
    expect(boxes().filter(box => box.checked)).toHaveLength(1);
    await refresh();
    expect(boxes().map(box => box.checked)).toEqual([false, true]);
  });

it.each(['unchanged', 'changed', 'stop'])('holds a completed comparison during a refresh (%s)', async mode => {
  const { api, read, refresh, comparison, results, button } = await fixture();
  await click(button('Mit Ollama vergleichen'));
  const pending = deferred<ReturnType<typeof page>>();
  read.mockReturnValueOnce(pending.promise);
  await refresh();
  await comparison.finish({ ids: ['a'] });
  expect(results).not.toHaveBeenCalled();
  if (mode === 'stop') await click(button('Stoppen'));
  await pending.finish(page(mode === 'changed' ? [first] : [second, first]));
  if (mode === 'unchanged') {
    expect(results).toHaveBeenCalledExactlyOnceWith([{ ...first, semantic: true }]);
    expect(api.stopLocalKnowledge).not.toHaveBeenCalled();
  } else expect(results).not.toHaveBeenCalled();
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
  expect(api.localKnowledgeSearchModels).toHaveBeenCalledTimes(1);
});

it.each(['removed', 'blocked', 'failed', 'revoked'])('cancels the request and ignores a late result when %s', async mode => {
  const { api, read, refresh, comparison, results, revoked, button, boxes } = await fixture();
  await click(button('Mit Ollama vergleichen'));
  if (mode === 'removed') read.mockResolvedValueOnce(page([first]));
  if (mode === 'blocked') read.mockResolvedValueOnce(page([first, { ...second, comparisonBlocked: true }]));
  if (mode === 'failed') read.mockRejectedValueOnce(Error());
  if (mode === 'revoked') read.mockResolvedValueOnce({ ...page(), status: { projectId: 'p', localTaskComparison: false } });
  await refresh();
  expect(api.stopLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p',
    requestId: api.searchLocalKnowledge.mock.calls[0]![0].requestId });
  expect(revoked).toHaveBeenCalledTimes(mode === 'revoked' ? 1 : 0);
  if (mode === 'failed' || mode === 'revoked') expect(boxes()).toHaveLength(0);
  await comparison.finish({ ids: ['a'] });
  expect(results).not.toHaveBeenCalled();
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
});

it.each([
  { action: 'Quelle öffnen', change: 'removed' },
  { action: 'Im Graphen zeigen', change: 'edited' },
])('drops only the $change preview selection after a rejected keyword jump via $action', async ({ action, change }) => {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const { host, api, read, boxes, open, reveal } = await fixture(true);
  const keyword = { ...first, snippet: 'Keyword excerpt with Marker' };
  let words = [keyword, second];
  api.searchProjectMemoryIndex.mockImplementation(async ({ kind, activeTasksOnly }) =>
    activeTasksOnly ? read() : page(kind === 'task' ? words : []));
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'Marker');
    search.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(160); });

  const preview = () => host.querySelector('.local-semantic-search')!;
  const selected = () => boxes().filter(box => box.checked).map(box => box.value);
  const hit = Array.from(host.querySelectorAll('ul[aria-label="Fundstellen"] li'))
    .find(row => row.querySelector('bdi')?.textContent === first.title)!;
  expect(hit.textContent).toContain(keyword.snippet);
  expect(preview().textContent).toContain(first.snippet);
  expect(selected()).toEqual([first.sourceId, second.sourceId]);

  const updated = { ...first, title: 'Revised title', snippet: 'Current Marker excerpt', updatedAt: '2026-03-02T10:00:00Z' };
  words = change === 'removed' ? [second] : [{ ...updated, snippet: 'Marker in the updated word index' }, second];
  read.mockResolvedValue(page(change === 'removed' ? [second] : [updated, second]));
  await click(Array.from(hit.querySelectorAll('button')).find(button => button.textContent?.trim() === action)!);

  expect(open).not.toHaveBeenCalled();
  expect(reveal).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain(keyword.snippet);
  expect(host.textContent).not.toContain(first.title);
  expect(host.textContent).not.toContain(first.snippet);
  expect(selected()).toEqual([second.sourceId]);
  if (change === 'removed') expect(boxes().map(box => box.value)).toEqual([second.sourceId]);
  else {
    expect(preview().textContent).toContain(updated.snippet);
    expect(boxes().find(box => box.value === first.sourceId)?.checked).toBe(false);
  }
  expect(api.searchLocalKnowledge).not.toHaveBeenCalled();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
});
