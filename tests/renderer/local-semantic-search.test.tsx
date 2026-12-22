// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { SemanticSearchRequest, SemanticSearchResult } from '../../src/shared/local-knowledge';
import type { ProjectMemorySearchInput } from '../../src/shared/project-memory-index';
import { LocalKnowledgeSearch } from '../../src/renderer/components/LocalKnowledgeSearch';

const model = { name: 'example-search', digest: 'c'.repeat(64) };
const answerModel = { name: 'example-answer', digest: 'a'.repeat(64) };
const task = (sourceId: string) => ({ kind: 'task', sourceId, title: 'Card ' + sourceId,
  snippet: 'Excerpt ' + sourceId, updatedAt: '2026-01-02T00:00:00Z' });
const card = (id: string) => ({ ...task(id), cardId: id });
const run = { ...task('1'), kind: 'conversation', title: 'Agent run', snippet: 'Run text', sessionId: '1' };
const word = { ...card('1'), snippet: 'Marker in keyword excerpt' };

async function click(element: HTMLElement) {
  await act(async () => { element.click(); });
}
async function edit(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(160); });
}

async function fixture() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const recent = [run, { ...card('archived'), archived: true }, card('1'),
    ...Array.from({ length: 30 }, (_, i) => card(String(i + 1)))];
  const api = {
    searchProjectMemoryIndex: vi.fn(async ({ query, kind, projectId }: ProjectMemorySearchInput) => ({
      status: { projectId }, hits: kind === 'conversation' ? [run] : query ? [word] : recent,
    })),
    localKnowledgeSearchModels: vi.fn().mockResolvedValue([{ ...model, license: 'MIT', size: 123_000_000 }]),
    localKnowledgeModels: vi.fn().mockResolvedValue([answerModel]),
    searchLocalKnowledge: vi.fn<(input: SemanticSearchRequest) => Promise<SemanticSearchResult>>()
      .mockResolvedValue({ ids: ['2', '1'] }),
    stopLocalKnowledge: vi.fn().mockResolvedValue(undefined),
    askLocalKnowledge: vi.fn().mockResolvedValue({ answer: 'Sample reply', citations: [1] }),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const open = vi.fn(), reveal = vi.fn();
  const render = async (projectId: string, revision = 'v1') => {
    await act(async () => {
      root.render(<LocalKnowledgeSearch projectId={projectId} revision={revision} onOpenCard={open} onReveal={reveal} />);
    });
  };
  await render('p');
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim().startsWith(text))!;
  const select = (label: string) => host.querySelector<HTMLSelectElement>('select[aria-label="' + label + '"]')!;
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  const checkboxes = () => Array.from(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]'));
  const prepare = async () => {
    await click(button('Ähnliche Karten'));
    await click(button('Suchmodelle prüfen'));
    await edit(select('Suchmodell wählen'), model.name);
    await click(button('Alle auswählen'));
  };
  await edit(search, 'Marker');
  return { api, host, search, render, open, reveal, button, select, checkboxes, prepare };
}

it('previews at most 24 distinct active tasks and only compares explicitly selected excerpts', async () => {
  const { host, api, search, button, select, checkboxes, reveal } = await fixture();
  expect(api.searchProjectMemoryIndex).toHaveBeenCalledTimes(2);
  await click(button('Ähnliche Karten'));
  expect(api.searchProjectMemoryIndex).toHaveBeenLastCalledWith({ projectId: 'p', kind: 'task', query: '' });
  const preview = host.querySelector('ul[aria-label="Letzte aktive Karten"]')!;
  expect(preview.textContent).toContain('Excerpt 24');
  expect(preview.textContent).not.toMatch(/archived|Run text|Card 25/);
  expect(checkboxes()).toHaveLength(24);
  expect(checkboxes().every(item => !item.checked)).toBe(true);
  expect(api.localKnowledgeSearchModels).not.toHaveBeenCalled();
  await click(button('Suchmodelle prüfen'));
  expect(select('Suchmodell wählen').textContent).toMatch(/123\s*MB · MIT/);
  expect(select('Suchmodell wählen').value).toBe('');
  await edit(select('Suchmodell wählen'), model.name);
  expect(button('Mit Ollama vergleichen').disabled).toBe(true);
  await click(checkboxes()[1]!);
  await edit(select('Gerät'), 'cpu');
  await edit(search, 'x');
  expect(button('Mit Ollama vergleichen').disabled).toBe(true);
  await edit(search, 'Marker');
  expect(api.searchLocalKnowledge).not.toHaveBeenCalled();
  expect(api.localKnowledgeSearchModels).toHaveBeenCalledTimes(1);
  expect(api.localKnowledgeModels).not.toHaveBeenCalled();
  api.searchLocalKnowledge.mockResolvedValueOnce({ ids: ['unknown', '3', '2', '2'] });
  await click(button('Mit Ollama vergleichen'));
  expect(api.searchLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', requestId: expect.any(String),
    confirmed: true, model, query: 'Marker', device: 'cpu', sources: [task('2')] });
  expect(host.textContent).toContain('Ähnlichkeit · Aufgabe');
  expect(host.textContent).not.toContain('Card 3');
  expect(host.textContent).toContain(word.snippet);
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  await click(button('Im Graphen zeigen'));
  expect(reveal).toHaveBeenCalledWith(expect.objectContaining({ sourceId: '2', kind: 'task' }));
});

it('merges ranked cards once, keeps runs and requires a separate source and model choice to answer', async () => {
  const { host, api, button, select, open, checkboxes, prepare } = await fixture();
  await prepare();
  api.searchLocalKnowledge.mockResolvedValueOnce({ ids: ['2', '1', '2', '5', '4', '3', '6'] });
  await click(button('Mit Ollama vergleichen'));
  expect(api.searchLocalKnowledge.mock.calls[0]![0].device).toBe('auto');
  expect(Array.from(host.querySelectorAll('li bdi'), title => title.textContent))
    .toEqual(['Card 2', 'Card 1', 'Card 5', 'Card 4', 'Card 3', 'Agent run']);
  await click(button('Quelle öffnen'));
  expect(open).toHaveBeenCalledWith('2');
  await click(button('Lokal fragen'));
  expect(checkboxes().every(item => !item.checked)).toBe(true);
  await click(button('Ollama-Modelle prüfen'));
  await edit(select('Lokales Modell wählen'), answerModel.name);
  await edit(host.querySelector('textarea')!, 'Sample question');
  expect(button('An Ollama senden').disabled).toBe(true);
  await click(checkboxes()[0]!);
  await click(button('An Ollama senden'));
  expect(api.askLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', requestId: expect.any(String),
    confirmed: true, model: answerModel, question: 'Sample question', query: 'Marker', sources: [{ ...task('2'), semantic: true }] });
  await click(button('[1] Ähnlichkeit'));
  expect(open).toHaveBeenCalledTimes(2);
  await click(button('Nur Wortsuche'));
  expect(host.textContent).not.toMatch(/Sample reply|Ähnlichkeit|Card 2/);
  expect(host.textContent).toContain(word.snippet);
  expect(button('An Ollama senden').disabled).toBe(true);
});

it('keeps keyword navigation available with missing, offline or unverified search models', async () => {
  const { host, api, button, open, select, checkboxes } = await fixture();
  api.localKnowledgeSearchModels.mockResolvedValueOnce([]).mockRejectedValueOnce(Error());
  await click(button('Ähnliche Karten'));
  await click(button('Suchmodelle prüfen'));
  expect(host.textContent).toContain('Kein lokales Suchmodell');
  await click(button('Suchmodelle prüfen'));
  expect(host.textContent).toContain('Suchmodell nicht verfügbar');
  await click(button('Suchmodelle prüfen'));
  await edit(select('Suchmodell wählen'), model.name);
  await click(checkboxes()[0]!);
  api.searchLocalKnowledge.mockRejectedValueOnce(Error('KNOWLEDGE_MODEL'));
  await click(button('Mit Ollama vergleichen'));
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
  expect(select('Suchmodell wählen')).toBeNull();
  await click(button('Quelle öffnen'));
  expect(open).toHaveBeenCalledWith('1');
  await edit(select('Quellen filtern'), 'conversation');
  expect(button('Ähnliche Karten').disabled).toBe(true);
  expect(host.textContent).toContain(run.snippet);
});

it('discards stale selections without retrying and never previews another project', async () => {
  const { host, api, button, checkboxes, prepare } = await fixture();
  await prepare();
  api.searchLocalKnowledge.mockRejectedValueOnce(Error('KNOWLEDGE_STALE'));
  await click(button('Mit Ollama vergleichen'));
  expect(host.textContent).toContain('Die Fundstellen haben sich geändert');
  expect(checkboxes()).toHaveLength(0);
  await click(button('Ähnliche Karten'));
  api.searchProjectMemoryIndex.mockResolvedValueOnce({ status: { projectId: 'other' }, hits: [card('other')] });
  await click(button('Ähnliche Karten'));
  expect(host.textContent).not.toContain('Card other');
  expect(checkboxes()).toHaveLength(0);
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
});

it.each(['stop', 'escape', 'query', 'filter', 'project', 'revision'])('ignores a late result after %s', async mode => {
  const { api, host, prepare, button, search, select, render } = await fixture();
  let finish!: (value: SemanticSearchResult) => void;
  api.searchLocalKnowledge.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await prepare();
  await click(button('Mit Ollama vergleichen'));
  if (mode === 'stop') await click(button('Stoppen'));
  if (mode === 'escape') await act(async () => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
  if (mode === 'query') await edit(search, 'New search');
  if (mode === 'filter') await edit(select('Quellen filtern'), 'task');
  if (mode === 'project') await render('q');
  if (mode === 'revision') await render('p', 'v2');
  expect(api.stopLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p',
    requestId: api.searchLocalKnowledge.mock.calls[0]![0].requestId });
  await act(async () => { finish({ ids: ['2'] }); });
  expect(host.textContent).not.toContain('Ähnlichkeit · Aufgabe');
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
});
