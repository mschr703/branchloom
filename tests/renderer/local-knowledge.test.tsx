// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import type { KnowledgeAnswer, KnowledgeRequest } from '../../src/shared/local-knowledge';
import { ProjectKnowledgeIndex } from '../../src/renderer/components/ProjectKnowledgeIndex';

vi.mock('../../src/renderer/components/ProjectKnowledgeMap', () => ({
  ProjectKnowledgeMap: ({ reveal }: { reveal?: { sourceId: string } }) => <div data-revealed={reveal?.sourceId} />,
}));
const task = { kind: 'task', sourceId: 't', title: 'Demo task', snippet: 'Marker in task',
  updatedAt: '2026-01-01T00:00:00Z' };
const run = { kind: 'conversation', sourceId: 's', title: 'Demo task', snippet: 'Marker in run',
  updatedAt: '2026-01-02T00:00:00Z' };
const model = { name: 'synthetic', digest: 'c'.repeat(64) };
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); };
async function setValue(element: HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(element), 'value')!.set!.call(element, value);
    element.dispatchEvent(new Event(element.tagName === 'SELECT' ? 'change' : 'input', { bubbles: true }));
  });
  await act(async () => { await vi.advanceTimersByTimeAsync(160); });
}
async function fixture() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const status = { indexedAt: '2026-01-02T01:00:00Z', counts: { task: 1, conversation: 1, code: 0, commit: 0 } };
  const api = {
    refreshProjectMemoryIndex: vi.fn(async (projectId: string) => ({ ...status, projectId })),
    searchProjectMemoryIndex: vi.fn(async ({ projectId, kind }: { projectId: string; kind: string }) => ({
      status: { ...status, projectId }, hits: kind === 'task' ? [{ ...task, cardId: 't' }] : [{ ...run, cardId: 't', sessionId: 's' }],
    })),
    localKnowledgeModels: vi.fn().mockResolvedValue([model]), openOllamaPage: vi.fn(async () => undefined),
    askLocalKnowledge: vi.fn<(input: KnowledgeRequest) => Promise<KnowledgeAnswer>>()
      .mockResolvedValue({ answer: 'Sample reply', citations: [1] }),
    stopLocalKnowledge: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const card = vi.fn(), session = vi.fn();
  const render = async (id: string, workspaceId?: string) => {
    const snapshot = { project: { id }, team: workspaceId && { workspaceId }, sessions: [], cards: [] } as unknown as ProjectSnapshot;
    await act(async () => { root.render(<ProjectKnowledgeIndex snapshot={snapshot} onOpenCard={card} onOpenSession={session} />); });
  };
  await render('p');
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim().startsWith(text))!;
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  const filter = host.querySelector<HTMLSelectElement>('[aria-label="Quellen filtern"]')!;
  const prepare = async () => {
    await setValue(search, 'Marker');
    await click(button('Lokal fragen'));
    const picker = host.querySelector<HTMLSelectElement>('[aria-label="Lokales Modell wählen"]')!;
    expect(picker.value).toBe('');
    await setValue(host.querySelector('textarea')!, 'What marker?');
    await click(host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]!);
    expect(button('An Ollama senden').disabled).toBe(true);
    await setValue(picker, model.name);
    expect(api.askLocalKnowledge).not.toHaveBeenCalled();
    await click(button('An Ollama senden'));
  };
  return { host, api, render, search, button, filter, card, session, prepare };
}

it('searches tasks and agent runs above the graph, filters and navigates to either source without a model', async () => {
  const { host, api, search, filter, card, session, button } = await fixture();
  await setValue(search, 'x');
  expect(api.searchProjectMemoryIndex).not.toHaveBeenCalled();
  await setValue(search, 'Marker');
  expect(api.searchProjectMemoryIndex.mock.calls.map(([input]) => input.kind)).toEqual(['task', 'conversation']);
  expect(host.textContent).toContain('Agentenläufe');
  expect(host.textContent).toContain(run.snippet);
  await click(button('Quelle öffnen'));
  expect(card).toHaveBeenCalledWith('t');
  await setValue(filter, 'conversation');
  expect(host.textContent).not.toContain(task.snippet);
  await click(button('Quelle öffnen'));
  expect(session).toHaveBeenCalledWith('s');
  await click(button('Im Graphen zeigen'));
  expect(host.querySelector('[data-revealed=s]')).not.toBeNull();
  expect(api.localKnowledgeModels).not.toHaveBeenCalled();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
});

it('keeps search and navigation available when no local model is installed or Ollama is offline', async () => {
  const { host, api, button, search, card } = await fixture();
  api.localKnowledgeModels.mockRejectedValueOnce(Error('KNOWLEDGE_OFFLINE')).mockResolvedValueOnce([]).mockRejectedValueOnce(Error());
  await click(button('Lokal fragen'));
  expect(host.textContent).toContain('Ollama läuft auf diesem Gerät nicht. Starte es oder installiere es zuerst. Die Suche geht auch ohne.');
  await click(button('Ollama laden'));
  // Whoever started Ollama comes back to this window. Nobody has to press anything for that.
  await act(async () => { window.dispatchEvent(new Event('focus')); });
  expect(host.textContent).toContain('Ollama läuft, hat aber noch kein Sprachmodell.');
  await click(button('Modelle ansehen'));
  expect(api.openOllamaPage.mock.calls).toEqual([['download'], ['models']]);
  await click(button('Erneut prüfen'));
  expect(host.textContent).toContain('Die Suche bleibt verfügbar');
  await setValue(search, 'Marker');
  await click(button('Quelle öffnen'));
  expect(card).toHaveBeenCalledWith('t');
  // Without a model there is nothing to fill in.
  expect(button('An Ollama senden')).toBeUndefined();
  expect(host.querySelector('textarea')).toBeNull();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
});

it('requires explicit model and evidence choices and opens the cited run from the reply', async () => {
  const { host, api, button, prepare, session, search } = await fixture();
  await prepare();
  expect(api.askLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', requestId: expect.any(String),
    question: 'What marker?', query: 'Marker', sources: [run], model, confirmed: true });
  expect(host.textContent).toContain('Sample reply');
  await click(button('[1] Agentenlauf'));
  expect(session).toHaveBeenCalledWith('s');
  await setValue(search, 'Other');
  expect(host.textContent).not.toContain('Sample reply');
  expect(button('An Ollama senden').disabled).toBe(true);
});

it.each(['same project', 'different project', 'different workspace'])(
  'restores only the unsent question when returning from sources in the same scope (%s)', async destination => {
    const { host, api, button, render } = await fixture();
    if (destination === 'different workspace') await render('p', 'north');
    const picker = () => host.querySelector<HTMLSelectElement>('[aria-label="Lokales Modell wählen"]')!;
    await click(button('Lokal fragen'));
    await setValue(host.querySelector('textarea')!, 'Which marker?');
    await setValue(picker(), model.name);
    await click(host.querySelector<HTMLInputElement>('input[type=checkbox]')!);
    expect(button('An Ollama senden').disabled).toBe(false);
    await click(button('Quellen durchsuchen'));
    expect(host.querySelector('textarea')).toBeNull();
    if (destination === 'different project') await render('q');
    if (destination === 'different workspace') await render('p', 'west');
    await click(button('Beziehungen'));
    expect(host.querySelector('textarea')).toBeNull();
    expect(api.localKnowledgeModels).toHaveBeenCalledOnce();

    await click(button('Lokal fragen'));
    await act(async () => { await vi.advanceTimersByTimeAsync(160); });
    expect(host.querySelector('textarea')?.value).toBe(destination === 'same project' ? 'Which marker?' : '');
    expect(picker().value).toBe('');
    expect(host.querySelectorAll('input[type=checkbox]')).toHaveLength(2);
    expect(host.querySelector('input:checked')).toBeNull();
    expect(button('An Ollama senden').disabled).toBe(true);
    expect(host.textContent).not.toContain('Sample reply');
    expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  });

it('does not restore an answered question as a draft when returning from sources', async () => {
  const { host, api, button, prepare } = await fixture();
  await prepare();
  expect(host.textContent).toContain('Sample reply');
  await click(button('Quellen durchsuchen'));
  await click(button('Beziehungen'));
  await click(button('Lokal fragen'));
  await act(async () => { await vi.advanceTimersByTimeAsync(160); });
  expect(host.querySelector('textarea')?.value).toBe('');
  expect(host.textContent).not.toContain('Sample reply');
  expect(api.askLocalKnowledge).toHaveBeenCalledOnce();
});

it.each(['unchanged', 'replaced'])('keeps the draft and checks the chosen model on reopening (digest %s)', async state => {
  const { host, api, button, search } = await fixture();
  const picker = () => host.querySelector<HTMLSelectElement>('[aria-label="Lokales Modell wählen"]')!;
  const source = () => host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[1]!;
  await setValue(search, 'Marker');
  await click(button('Lokal fragen'));
  await setValue(picker(), model.name);
  await setValue(host.querySelector('textarea')!, 'What marker?');
  await click(source());
  expect(button('An Ollama senden').disabled).toBe(false);
  await click(button('Lokal fragen'));

  const current = { ...model, digest: state === 'replaced' ? 'd'.repeat(64) : model.digest };
  api.localKnowledgeModels.mockResolvedValue([current]);
  await click(button('Lokal fragen'));
  expect(host.querySelector('textarea')!.value).toBe('What marker?');
  expect(picker().value).toBe(state === 'replaced' ? '' : model.name);
  expect(source().checked).toBe(false);
  await click(source());
  if (state === 'replaced') {
    expect(button('An Ollama senden').disabled).toBe(true);
    await click(button('An Ollama senden'));
    expect(api.askLocalKnowledge).not.toHaveBeenCalled();
    await setValue(picker(), current.name);
  }
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  expect(button('An Ollama senden').disabled).toBe(false);
  await click(button('An Ollama senden'));
  expect(api.askLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', requestId: expect.any(String),
    question: 'What marker?', query: 'Marker', sources: [run], model: current, confirmed: true });
});

it('does not restore an old model choice after a missing model or a late list', async () => {
  const { host, api, button } = await fixture();
  const picker = () => host.querySelector<HTMLSelectElement>('[aria-label="Lokales Modell wählen"]');
  const toggle = () => click(button('Lokal fragen'));
  await toggle();
  await setValue(picker()!, model.name);
  await toggle();
  const late = Promise.withResolvers<(typeof model)[]>();
  api.localKnowledgeModels.mockReturnValueOnce(late.promise).mockResolvedValueOnce([]);
  await toggle();
  expect(picker()).toBeNull();
  await toggle();
  await toggle();
  await click(button('Erneut prüfen'));
  expect(picker()!.value).toBe('');
  await setValue(picker()!, model.name);
  await act(async () => { late.resolve([{ ...model, digest: 'e'.repeat(64) }]); });
  expect(picker()!.value).toBe(model.name);
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
});

it('clears an invalid model instead of silently retrying the question', async () => {
  const { host, api, button, prepare } = await fixture();
  api.askLocalKnowledge.mockRejectedValueOnce(Error('KNOWLEDGE_MODEL'));
  await prepare();
  expect(host.textContent).toContain('Lokales Modell nicht bestätigt');
  expect(button('An Ollama senden')).toBeUndefined();
  expect(host.querySelector('[aria-label="Lokales Modell wählen"]')).toBeNull();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
  // The question is still there once a model is.
  await click(button('Erneut prüfen'));
  expect(host.querySelector('textarea')!.value).toBe('What marker?');
});

it.each(['stop', 'leave'])('stops only the pending question on %s and ignores a late answer', async mode => {
  const { host, api, button, prepare, render } = await fixture();
  let finish!: (value: KnowledgeAnswer) => void;
  api.askLocalKnowledge.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  await prepare();
  if (mode === 'stop') await click(button('Stoppen')); else await render('q');
  expect(api.stopLocalKnowledge).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', requestId: api.askLocalKnowledge.mock.calls[0]![0].requestId });
  await act(async () => { finish({ answer: 'Obsolete', citations: [1] }); });
  expect(host.textContent).not.toContain('Obsolete');
});
