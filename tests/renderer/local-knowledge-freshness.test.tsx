// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { KnowledgeAnswer } from '../../src/shared/local-knowledge';
import type { ProjectMemoryHit, ProjectMemorySearchInput } from '../../src/shared/project-memory-index';
import { LocalKnowledgeSearch } from '../../src/renderer/components/LocalKnowledgeSearch';

const task: ProjectMemoryHit = { kind: 'task', sourceId: 'a', cardId: 'a', sessionId: null, path: null, gitRef: null,
  title: 'Source A', snippet: 'Marker A', updatedAt: '2026-03-01T10:00:00Z' };
const other = { ...task, sourceId: 'b', cardId: 'b', title: 'Source B', snippet: 'Marker B' };
const run: ProjectMemoryHit = { ...task, kind: 'conversation', sessionId: 'a', title: 'Run A', snippet: 'Marker run' };
const model = { name: 'synthetic', digest: 'c'.repeat(64), size: 12_000_000 };
const answer = { answer: 'Sample reply [2]', citations: [2] };
const click = async (target: HTMLElement) => { await act(async () => { target.click(); }); };
const focus = async () => { await act(async () => { window.dispatchEvent(new Event('focus')); }); };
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
  const status = { projectId: 'p', localTaskComparison: true };
  const index = { task: [task, other], conversation: [run], active: [{ ...task, snippet: 'Semantic excerpt' }] };
  const api = {
    searchProjectMemoryIndex: vi.fn(async ({ kind, activeTasksOnly }: ProjectMemorySearchInput) => ({
      status, hits: activeTasksOnly ? index.active : kind === 'task' ? index.task : index.conversation,
    })),
    askLocalKnowledge: vi.fn<() => Promise<KnowledgeAnswer>>().mockResolvedValue(answer),
    localKnowledgeModels: vi.fn().mockResolvedValue([model]),
    localKnowledgeSearchModels: vi.fn().mockResolvedValue([model]),
    searchLocalKnowledge: vi.fn().mockResolvedValue({ ids: ['a'] }),
    stopLocalKnowledge: vi.fn().mockResolvedValue(undefined),
  };
  vi.stubGlobal('studio', api);
  const host = document.body.appendChild(document.createElement('div'));
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    host.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const card = vi.fn(), session = vi.fn(), reveal = vi.fn();
  const render = async (revision: string, projectId = 'p') => {
    await act(async () => {
      root.render(<LocalKnowledgeSearch projectId={projectId} revision={revision} localTaskComparison={status.localTaskComparison}
        onOpenCard={card} onOpenSession={session} onReveal={reveal} />);
    });
  };
  await render('1');
  const button = (text: string) => Array.from(host.querySelectorAll('button')).find(b => b.textContent?.trim().startsWith(text))!;
  const select = (name: string) => host.querySelector<HTMLSelectElement>('select[aria-label="' + name + '"]')!;
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  await edit(search, 'Marker');
  const delayTaskPage = () => {
    let finish!: () => void;
    api.searchProjectMemoryIndex.mockImplementationOnce(() => new Promise(resolve => {
      finish = () => resolve({ status, hits: [task, other] });
    }));
    return async () => { await act(async () => { finish(); }); };
  };
  const prepareQuestion = async (second = 1) => {
    await click(button('Lokal fragen'));
    await edit(select('Lokales Modell wählen'), model.name);
    await edit(host.querySelector('textarea')!, 'Which marker?');
    const boxes = host.querySelectorAll<HTMLInputElement>('input[type=checkbox]');
    await click(boxes[0]!);
    await click(boxes[second]!);
  };
  const ask = async (second = 1) => {
    await prepareQuestion(second);
    await click(button('An Ollama senden'));
  };
  return { host, api, index, card, session, reveal, status, render, button, select, prepareQuestion, ask, search, delayTaskPage };
}

it.each(['removed', 'changed'])('keeps the draft without sending when a selected task is %s just before submission', async change => {
  const { host, api, index, button, prepareQuestion } = await fixture();
  await prepareQuestion();
  expect(button('An Ollama senden').disabled).toBe(false);
  index.task = change === 'removed' ? [other] : [{ ...task, snippet: 'Updated excerpt' }, other];
  await click(button('An Ollama senden'));
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')?.value).toBe('Which marker?');
  expect(host.querySelector('textarea')?.disabled).toBe(false);
  expect(host.textContent).not.toMatch(/Marker A|Sample reply/);
  expect(host.textContent).toContain('nicht mehr verfügbar');
});

it('keeps the draft and ignores a late index page after stopping before submission', async () => {
  const { host, api, button, prepareQuestion, delayTaskPage } = await fixture();
  await prepareQuestion();
  const finish = delayTaskPage();
  await click(button('An Ollama senden'));
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  expect(host.textContent).not.toContain('Ollama antwortet');
  await click(button('Stoppen'));
  expect(api.stopLocalKnowledge).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')?.value).toBe('Which marker?');
  expect(host.querySelector('textarea')?.disabled).toBe(false);
  await finish();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')?.value).toBe('Which marker?');
  expect(host.textContent).toContain('Anfrage abgebrochen');
  expect(host.textContent).not.toContain(answer.answer);
});

it('ignores a previous selection after the project changes during the last source check', async () => {
  const { host, api, button, prepareQuestion, delayTaskPage, render } = await fixture();
  await prepareQuestion();
  const finish = delayTaskPage();
  await click(button('An Ollama senden'));
  await render('1', 'another');
  await finish();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  expect(api.stopLocalKnowledge).not.toHaveBeenCalled();
  expect(host.textContent).not.toMatch(/Source A|Marker A|Sample reply/);
  expect(host.querySelector<HTMLTextAreaElement>('textarea')?.value).not.toBe('Which marker?');
});

it('sends an unchanged selection once after explicit submission and a successful index check', async () => {
  const { host, api, button, prepareQuestion, delayTaskPage } = await fixture();
  await prepareQuestion();
  await focus();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  const finish = delayTaskPage();
  await click(button('An Ollama senden'));
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  await finish();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
  expect(host.textContent).toContain(answer.answer);
  await focus();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
});

it.each(['unchanged', 'changed'])('handles %s sources when focus returns during the last check before sending', async state => {
  const { host, api, index, button, prepareQuestion, delayTaskPage } = await fixture();
  await prepareQuestion();
  const finish = delayTaskPage();
  await click(button('An Ollama senden'));
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  if (state === 'changed') index.task = [{ ...task, snippet: 'Updated excerpt' }, other];
  await focus();
  await finish();
  if (state === 'changed') {
    expect(api.askLocalKnowledge).not.toHaveBeenCalled();
    expect(host.textContent).toContain('nicht mehr verfügbar');
    expect(host.querySelector('textarea')?.value).toBe('Which marker?');
  } else {
    expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
    expect(host.textContent).toContain(answer.answer);
  }
});

it('cancels the extra source check requested when the window regains focus', async () => {
  const { host, api, button, prepareQuestion, delayTaskPage } = await fixture();
  await prepareQuestion();
  const first = delayTaskPage();
  await click(button('An Ollama senden'));
  await focus();
  await focus();
  const latest = delayTaskPage();
  await first();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  await click(button('Stoppen'));
  await latest();
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
  expect(api.stopLocalKnowledge).not.toHaveBeenCalled();
  expect(host.querySelector('textarea')?.value).toBe('Which marker?');
  expect(host.textContent).toContain('Anfrage abgebrochen');
});

it.each(['source check', 'model response'])('keeps Stop focused so Escape cancels the pending %s', async phase => {
  const { host, api, button, prepareQuestion, delayTaskPage } = await fixture();
  await prepareQuestion();
  const finish = delayTaskPage();
  const reply = Promise.withResolvers<KnowledgeAnswer>();
  api.askLocalKnowledge.mockReturnValueOnce(reply.promise);
  const send = button('An Ollama senden');
  send.focus();
  await click(send);
  expect(document.activeElement).toBe(button('Stoppen'));
  if (phase === 'model response') {
    await finish();
    expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(button('Stoppen'));
  }
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  if (phase === 'source check') await finish();
  await act(async () => reply.resolve(answer));
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(phase === 'source check' ? 0 : 1);
  expect(api.stopLocalKnowledge).toHaveBeenCalledTimes(phase === 'source check' ? 0 : 1);
  expect(host.querySelector('textarea')?.value).toBe('Which marker?');
  expect(host.querySelector('textarea')?.disabled).toBe(false);
  expect(host.textContent).toContain('Anfrage abgebrochen');
  expect(host.textContent).not.toContain(answer.answer);
});

it('preserves the submitted numbering after reordering and opens the cited card or graph node', async () => {
  const { host, index, card, reveal, button, ask } = await fixture();
  await ask();
  index.task = [other, task];
  await focus();
  expect(host.querySelector('li bdi')?.textContent).toBe(other.title);
  await click(button('[2] Aufgabe · Source B'));
  expect(card).toHaveBeenCalledExactlyOnceWith('b');
  await click(button('Im Graphen zeigen [2]'));
  expect(reveal).toHaveBeenCalledExactlyOnceWith(other);
});

it.each(['direct', 'graph'])('rejects a changed run excerpt when following a %s citation', async destination => {
  const { host, api, index, session, reveal, button, ask } = await fixture();
  await ask(2);
  index.conversation = [{ ...run, snippet: 'New run excerpt' }];
  await click(button(destination === 'graph' ? 'Im Graphen zeigen [2]' : '[2] Agentenlauf'));
  expect(session).not.toHaveBeenCalled();
  expect(reveal).not.toHaveBeenCalled();
  expect(host.textContent).not.toMatch(/Marker run|Sample reply/);
  expect(host.textContent).toContain('New run excerpt');
  expect(host.textContent).toContain('nicht mehr verfügbar');
  expect(document.activeElement).toBe(host.querySelector('input[type=search]'));
  expect(button('An Ollama senden').disabled).toBe(true);
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
});

it('rejects mismatched target IDs on a direct jump and removed sources on a graph jump', async () => {
  const { host, api, index, card, reveal, button } = await fixture();
  index.task = [{ ...task, cardId: 'b' }, other];
  await click(button('Quelle öffnen'));
  expect(card).not.toHaveBeenCalled();
  index.task = [];
  await click(button('Im Graphen zeigen'));
  expect(reveal).not.toHaveBeenCalled();
  expect(host.textContent).not.toMatch(/Source A|Marker A|Source B|Marker B/);
  expect(api.localKnowledgeModels).not.toHaveBeenCalled();
});

it.each(['completed', 'pending'])('drops the entire %s reply when an uncited input is missing on focus', async state => {
  const { host, api, index, ask } = await fixture();
  let finish!: (value: KnowledgeAnswer) => void;
  if (state === 'pending') api.askLocalKnowledge.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await ask();
  if (state === 'completed') expect(host.textContent).toContain(answer.answer);
  index.task = [other];
  await focus();
  if (state === 'pending') {
    expect(api.stopLocalKnowledge).toHaveBeenCalledTimes(1);
    await act(async () => { finish(answer); });
  }
  expect(host.textContent).not.toMatch(/Source A|Marker A|Sample reply/);
  expect(host.querySelector('input:checked')).toBeNull();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
});

it('rechecks the original sources before displaying a late answer, even without a focus event', async () => {
  const { host, api, index, ask } = await fixture();
  let finish!: (value: KnowledgeAnswer) => void;
  api.askLocalKnowledge.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await ask();
  index.task = [task];
  await act(async () => { finish(answer); });
  expect(host.textContent).not.toMatch(/Source B|Marker B|Sample reply/);
  expect(host.textContent).toContain('nicht mehr verfügbar');
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
});

it('drops stale evidence reported by the model service and permits a manual index lookup without retrying the question', async () => {
  const { host, api, ask } = await fixture();
  api.askLocalKnowledge.mockRejectedValueOnce(Error('KNOWLEDGE_STALE'));
  await ask();
  expect(host.textContent).not.toMatch(/Source A|Marker A|Sample reply/);
  const search = host.querySelector<HTMLInputElement>('input[type=search]')!;
  await act(async () => { search.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true })); });
  expect(host.textContent).toContain(task.snippet);
  expect(host.querySelector('input:checked')).toBeNull();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
});

it.each(['Quelle öffnen', '[2] Aufgabe', 'Im Graphen zeigen [2]'])('lets Escape cancel a pending jump from %s', async label => {
  const { host, card, reveal, button, ask, search, delayTaskPage } = await fixture();
  if (label !== 'Quelle öffnen') await ask();
  const finish = delayTaskPage();
  const sender = button(label);
  sender.focus();
  expect(document.activeElement).toBe(sender);
  await click(sender);
  expect(document.activeElement).toBe(search);
  await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  expect(host.querySelector('.local-knowledge-panel')).toBeNull();
  await finish();
  expect(card).not.toHaveBeenCalled();
  expect(reveal).not.toHaveBeenCalled();
  expect(document.activeElement).toBe(search);
});

it('stops a pending index check after the answer arrives and ignores the late page', async () => {
  const { host, api, button, ask, search, delayTaskPage } = await fixture();
  let finish!: ReturnType<typeof delayTaskPage>;
  api.askLocalKnowledge.mockImplementationOnce(async () => {
    finish = delayTaskPage();
    return answer;
  });
  await ask();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
  await click(button('Stoppen'));
  expect(search.disabled).toBe(false);
  expect(button('Lokal fragen').disabled).toBe(false);
  expect(host.textContent).toContain('Anfrage abgebrochen');
  expect(host.textContent).not.toMatch(/Wird geladen|Source A|Marker run|Sample reply/);
  await finish();
  expect(host.textContent).toContain('Anfrage abgebrochen');
  expect(host.textContent).not.toMatch(/Source A|Marker run|Sample reply/);
  await edit(search, 'Next marker');
  expect(host.textContent).toContain(task.snippet);
  expect(host.querySelector('input:checked')).toBeNull();
  expect(api.askLocalKnowledge).toHaveBeenCalledTimes(1);
});

it.each(['project', 'revision', 'permission'])('ignores a delayed jump across a %s change', async change => {
  const { host, index, status, render, card, button, delayTaskPage } = await fixture();
  const finish = delayTaskPage();
  await click(button('Quelle öffnen'));
  index.task = [];
  if (change === 'permission') status.localTaskComparison = false;
  await render(change === 'revision' ? '2' : '1', change === 'project' ? 'q' : 'p');
  await finish();
  expect(card).not.toHaveBeenCalled();
  expect(host.textContent).not.toMatch(/Source A|Marker A/);
});

it('keeps the semantic order across a focus refresh but waits for the latest confirmation', async () => {
  const { host, api, index, button, select, delayTaskPage } = await fixture();
  index.active.push({ ...other, snippet: 'Semantic excerpt B' });
  api.searchLocalKnowledge.mockResolvedValueOnce({ ids: ['b', 'a'] });
  await click(button('Ähnliche Karten'));
  await edit(select('Suchmodell wählen'), model.name);
  await click(button('Alle auswählen'));
  const first = delayTaskPage();
  await click(button('Mit Ollama vergleichen'));
  expect(host.textContent).not.toContain('Semantic excerpt');
  const latest = delayTaskPage();
  await focus();
  await first();
  expect(host.textContent).not.toContain('Semantic excerpt');
  expect(button('Lokal fragen').disabled).toBe(true);
  await latest();
  await click(button('Lokal fragen'));
  expect(Array.from(host.querySelectorAll('li bdi'), title => title.textContent)).toEqual([other.title, task.title, run.title]);
  expect(host.querySelector('li')?.textContent).toContain('Semantic excerpt B');
  expect(host.querySelector('input:checked')).toBeNull();
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
  expect(api.askLocalKnowledge).not.toHaveBeenCalled();
});

it.each(['source', 'question', 'changed', 'revoked', 'Escape'])('keeps keyboard control while refreshing answer sources (%s)', async action => {
  const { host, index, status, button, select, prepareQuestion, delayTaskPage, search } = await fixture();
  await click(button('Ähnliche Karten'));
  await edit(select('Suchmodell wählen'), model.name);
  await click(button('Alle auswählen'));
  await click(button('Mit Ollama vergleichen'));
  await prepareQuestion(2);
  // The run and the first semantic card share a source ID.
  const runBox = () => host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')[2]!;
  runBox().focus();
  if (action === 'changed') index.conversation = [{ ...run, snippet: 'Revised run' }];
  const finish = delayTaskPage();
  await focus();
  expect(host.querySelector('input[type=checkbox]')).toBeNull();
  expect(host.contains(document.activeElement)).toBe(true);
  if (action === 'revoked') status.localTaskComparison = false;
  if (action === 'question') host.querySelector('textarea')!.focus();
  if (action === 'Escape') await act(async () => {
    document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
  });
  await finish();
  if (action === 'Escape') {
    expect(host.querySelector('.local-knowledge-panel')).toBeNull();
    expect(document.activeElement).toBe(search);
  } else if (action === 'revoked') {
    expect(host.querySelector('input[type=checkbox]')).toBeNull();
    expect(host.textContent).not.toContain('Semantic excerpt');
    expect(document.activeElement).toBe(search);
  } else if (action === 'changed') {
    expect(runBox().checked).toBe(false);
    expect(document.activeElement).toBe(search);
  } else {
    expect(runBox().checked).toBe(true);
    expect(document.activeElement).toBe(action === 'question' ? host.querySelector('textarea') : runBox());
  }
});

it('cannot use a keyword hit to confirm a newly blocked comparison excerpt', async () => {
  const { host, api, index, button, select, reveal, ask } = await fixture();
  await click(button('Ähnliche Karten'));
  await edit(select('Suchmodell wählen'), model.name);
  await click(button('Alle auswählen'));
  await click(button('Mit Ollama vergleichen'));
  await ask();
  expect(host.textContent).toContain(answer.answer);
  index.active = [{ ...index.active[0]!, comparisonBlocked: true }];
  await click(button('Im Graphen zeigen'));
  expect(reveal).not.toHaveBeenCalled();
  expect(host.textContent).not.toMatch(/Semantic excerpt|Sample reply/);
  expect(host.textContent).toContain(task.snippet);
  expect(api.searchLocalKnowledge).toHaveBeenCalledTimes(1);
});
