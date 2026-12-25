import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { LocalKnowledge } from '../../src/main/local-knowledge';
import { searchProjectMemoryIndex, syncTasks } from '../../src/main/project-memory-index';
import { StudioStore } from '../../src/main/store';
import type { KnowledgeRequest, KnowledgeSource } from '../../src/shared/local-knowledge';

const model = { name: 'synthetic:1', digest: 'a'.repeat(64) };
const installed = { ...model, size: 1024, details: { format: 'gguf' } };
const local = { details: installed.details, capabilities: ['completion'], modelfile: 'FROM /test/blobs/sha256-' + 'b'.repeat(64) };
const reply = (citations: number[] = [1]) => ({ done: true, message: { role: 'assistant',
  content: JSON.stringify({ answer: 'See the marker.', citations }) } });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'knowledge-synthetic-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Never share name', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const card = store.createCard({ projectId, columnId, title: 'Sample', description: 'Marker in task' });
  store.createCard({ projectId, columnId, title: 'Other', description: 'Excluded data' });
  const session = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
  store.appendOutput(session.id, 'Marker in run');
  store.finishSession(session.id, 'exited', 0);
  syncTasks(store, projectId);
  const query = 'Marker';
  const sources: KnowledgeSource[] = (['task', 'conversation'] as const).map(kind => {
    const hit = searchProjectMemoryIndex(store, { projectId, query, kind }).hits[0]!;
    return { kind, sourceId: hit.sourceId, title: hit.title, snippet: hit.snippet, updatedAt: hit.updatedAt };
  });
  const input: KnowledgeRequest = { projectId, requestId: randomUUID(), confirmed: true, model, query,
    question: 'Where is the marker?', sources };
  const transport = vi.fn<typeof fetch>(async url => {
    if (url === 'http://127.0.0.1:11434/api/tags') return Response.json({ models: [installed] });
    if (url === 'http://127.0.0.1:11434/api/show') return Response.json(local);
    if (url === 'http://127.0.0.1:11434/api/chat') return Response.json(reply([2, 1]));
    throw Error('unexpected endpoint');
  });
  return { store, input, card, transport, service: new LocalKnowledge(store, transport) };
}

it('sends only the confirmed text to a checked local completion model and returns bounded source numbers', async () => {
  const { service, input, transport } = fixture();
  expect(transport).not.toHaveBeenCalled();
  expect(await service.ask(input)).toEqual({ answer: 'See the marker.', citations: [2, 1] });
  const endpoint = 'http://127.0.0.1:11434/api/';
  const tags = [endpoint + 'tags', 'GET', undefined];
  const show = [endpoint + 'show', 'POST', { model: model.name, verbose: false }];
  expect(transport.mock.calls.map(([url, init]) => [url, init?.method, init?.body && JSON.parse(String(init.body))]))
    .toStrictEqual([tags, show, [endpoint + 'chat', 'POST', expect.objectContaining({ model: model.name })], tags, show]);
  for (const [, init] of transport.mock.calls) expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
  const data = String(transport.mock.calls[2]![1]!.body);
  expect(data).toContain(input.question);
  expect(data).toContain('Marker in task');
  expect(data).toContain('Marker in run');
  for (const privateText of ['Excluded data', input.projectId, 'Never share name', ...input.sources.map(s => s.sourceId)])
    expect(data).not.toContain(privateText);
  expect(JSON.parse(data)).not.toHaveProperty('tools');
});

it('rejects a chat reply that explicitly names a different model', async () => {
  const { service, input, transport } = fixture();
  transport.mockResolvedValueOnce(Response.json({ models: [installed] })).mockResolvedValueOnce(Response.json(local))
    .mockResolvedValueOnce(Response.json({ ...reply(), model: 'synthetic:2' }));
  await expect(service.ask(input)).rejects.toThrow('KNOWLEDGE_ANSWER');
});

it.each(['digest', 'blob', 'size'])('discards a chat reply if the selected model changed during generation (%s)', async change => {
  const { service, input, transport } = fixture();
  const tag = change === 'digest' ? { ...installed, digest: 'c'.repeat(64) }
    : change === 'size' ? { ...installed, size: installed.size + 1 } : installed;
  const info = change === 'blob' ? { ...local, modelfile: 'FROM /test/blobs/sha256-' + 'd'.repeat(64) } : local;
  transport.mockResolvedValueOnce(Response.json({ models: [installed] })).mockResolvedValueOnce(Response.json(local))
    .mockResolvedValueOnce(Response.json({ ...reply(), model: model.name }))
    .mockResolvedValueOnce(Response.json({ models: [tag] })).mockResolvedValueOnce(Response.json(info));
  await expect(service.ask(input)).rejects.toThrow('KNOWLEDGE_MODEL');
  expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/chat'))).toHaveLength(1);
});

it('discards a completed answer when stopped during its final model check', async () => {
  const { service, input, transport } = fixture();
  const respond = transport.getMockImplementation()!;
  let checks = 0;
  transport.mockImplementation(async (url, init) => {
    if (String(url).endsWith('/show') && ++checks === 2) service.stop(input);
    return respond(url, init);
  });
  await expect(service.ask(input)).rejects.toThrow('KNOWLEDGE_STOPPED');
  expect(transport.mock.calls.at(-1)?.[1]?.signal?.aborted).toBe(true);
  expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/chat'))).toHaveLength(1);
});

it('omits remote and unverified models and refuses a changed digest, a remote alias and a non-chat model', async () => {
  const { service, input, transport } = fixture();
  transport.mockResolvedValueOnce(Response.json({ models: [installed, { ...installed, name: 'example:cloud' },
    { ...installed, remote_host: 'other' }, { ...installed, size: 0 }, { ...installed, digest: '' }] }));
  expect(await service.models()).toEqual([model]);
  await expect(service.ask({ ...input, model: { ...model, digest: 'c'.repeat(64) } })).rejects.toThrow('MODEL');
  for (const data of [{ ...local, remote_model: 'remote' }, { ...local, capabilities: ['embedding'] }, { ...local, modelfile: 'FROM remote' }]) {
    transport.mockResolvedValueOnce(Response.json({ models: [installed] })).mockResolvedValueOnce(Response.json(data));
    await expect(service.ask(input)).rejects.toThrow('MODEL');
  }
  expect(transport.mock.calls.some(([url]) => String(url).endsWith('/chat'))).toBe(false);
});

it('offers no answer model when the only tag is embedding-only, remote or unverified', async () => {
  const { service, transport } = fixture();
  for (const info of [{ ...local, capabilities: ['embedding'] }, { ...local, remote_model: 'remote' },
    { ...local, modelfile: 'FROM remote' }, { ...local, digest: 'c'.repeat(64) }]) {
    transport.mockClear().mockResolvedValueOnce(Response.json({ models: [installed] }))
      .mockResolvedValueOnce(Response.json(info));
    expect(await service.models()).toEqual([]);
    expect(transport.mock.calls.map(([url, init]) => [url, init?.method, init?.body && JSON.parse(String(init.body))])).toEqual([
      ['http://127.0.0.1:11434/api/tags', 'GET', undefined],
      ['http://127.0.0.1:11434/api/show', 'POST', { model: model.name, verbose: false }],
    ]);
  }
});

it('reports unavailable instead of an empty answer model list when every metadata request fails', async () => {
  const { service, transport } = fixture();
  const other = { ...installed, name: 'synthetic:2', digest: 'c'.repeat(64) };
  transport.mockResolvedValueOnce(Response.json({ models: [installed, other] }))
    .mockRejectedValue(new TypeError('fetch failed'));
  await expect(service.models()).rejects.toThrow('KNOWLEDGE_UNAVAILABLE');
  expect(transport.mock.calls.map(([url]) => String(url))).toEqual([
    'http://127.0.0.1:11434/api/tags', 'http://127.0.0.1:11434/api/show', 'http://127.0.0.1:11434/api/show',
  ]);
});

it('discards partial model choices and stops inspecting tags when the caller cancels', async () => {
  const { service, transport } = fixture();
  const controller = new AbortController();
  const models = Array.from({ length: 10 }, (_, i) => ({ ...installed, name: 'synthetic:' + i }));
  transport.mockResolvedValueOnce(Response.json({ models })).mockImplementation(async () => {
    if (transport.mock.calls.length === 6) controller.abort();
    return Response.json(local);
  });
  await expect(service.models(controller.signal)).rejects.toThrow('KNOWLEDGE_UNAVAILABLE');
  expect(transport).toHaveBeenCalledTimes(6);
  expect(transport.mock.calls[5]![1]?.signal?.aborted).toBe(true);
});

it('tells an Ollama that does not run from one that gives no usable answer', async () => {
  const { service, input, transport } = fixture();
  const refused = Object.assign(new TypeError('fetch failed'), { cause: Object.assign(Error('connect ECONNREFUSED 127.0.0.1:11434'), { code: 'ECONNREFUSED' }) });
  transport.mockRejectedValueOnce(refused);
  await expect(service.models()).rejects.toThrow('KNOWLEDGE_OFFLINE');
  transport.mockRejectedValueOnce(refused);
  await expect(service.searchModels()).rejects.toThrow('KNOWLEDGE_OFFLINE');
  // It was closed between choosing the model and asking.
  transport.mockRejectedValueOnce(refused);
  await expect(service.ask(input)).rejects.toThrow('KNOWLEDGE_OFFLINE');
  transport.mockResolvedValueOnce(new Response('busy', { status: 503 }));
  await expect(service.models()).rejects.toThrow('KNOWLEDGE_UNAVAILABLE');
});

it('rejects unconfirmed, sensitive, unrelated or stale excerpts before any model request', async () => {
  const { service, input, card, transport, store } = fixture();
  const first = input.sources[0]!;
  for (const patch of [{ confirmed: false }, { sources: [] }, { sources: [first, first] },
    { sources: [{ ...first, kind: 'code' }] }, { sources: [{ ...first, snippet: 'altered' }] }, { projectId: randomUUID() }]) {
    await expect(service.ask({ ...input, ...patch } as KnowledgeRequest)).rejects.toThrow();
  }
  await expect(service.ask({ ...input, question: 'sk-' + 'x'.repeat(32) })).rejects.toThrow('BLOCKED');
  store.updateCard({ id: card.id, description: 'New text before the next refresh' });
  await expect(service.ask(input)).rejects.toThrow('STALE');
  expect(transport).not.toHaveBeenCalled();
});

it('rechecks the actual task before sending the prompt and validates the reply against the chosen sources', async () => {
  const { service, input, card, transport, store } = fixture();
  for (const data of [reply([0]), reply([3]), reply([]), reply([1, 1]), { ...reply(), done: false },
    { ...reply(), message: { role: 'assistant', content: JSON.stringify({ answer: 'See [3].', citations: [1] }) } },
    { ...reply(), message: { ...reply().message, tool_calls: [{}] } }, { output: 'x'.repeat(25_000) }]) {
    transport.mockResolvedValueOnce(Response.json({ models: [installed] })).mockResolvedValueOnce(Response.json(local))
      .mockResolvedValueOnce(Response.json(data));
    await expect(service.ask(input)).rejects.toThrow('ANSWER');
  }
  transport.mockClear().mockResolvedValueOnce(Response.json({ models: [installed] })).mockImplementationOnce(async () => {
    store.updateCard({ id: card.id, description: 'Changed during model check' });
    return Response.json(local);
  });
  await expect(service.ask(input)).rejects.toThrow('STALE');
  expect(transport).toHaveBeenCalledTimes(2);
});

it('keeps independently selected task matches and literal run excerpts in their original citation order', async () => {
  const { service, store, input, card, transport } = fixture();
  const task = searchProjectMemoryIndex(store, { projectId: input.projectId, kind: 'task', query: '' })
    .hits.find(hit => hit.sourceId === card.id)!;
  const semantic: KnowledgeSource = { kind: 'task', semantic: true, sourceId: task.sourceId,
    title: task.title, snippet: task.snippet, updatedAt: task.updatedAt };
  const run = input.sources[1]!;
  const selected = { ...input, sources: [run, semantic] };
  await expect(service.ask(selected)).resolves.toMatchObject({ citations: [2, 1] });
  const body = JSON.parse(String(transport.mock.calls.find(([url]) => String(url).endsWith('/chat'))![1]!.body));
  expect(JSON.parse(body.messages[1].content).sources).toMatchObject([
    { number: 1, excerpt: run.snippet }, { number: 2, excerpt: semantic.snippet },
  ]);
  expect(JSON.stringify(body)).not.toContain('Excluded data');
  transport.mockClear();
  await expect(service.ask({ ...input, sources: [semantic, input.sources[0]!] })).rejects.toThrow('STALE');
  await expect(service.ask({ ...input, sources: [{ ...run, semantic: true }] })).rejects.toThrow('STALE');
  expect(transport).not.toHaveBeenCalled();
});

it('accepts ordinary slashes in a question but discards a late answer after its task moves', async () => {
  const { service, store, input, card, transport } = fixture();
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run('2025-01-02T03:04:05.000Z', card.id);
  syncTasks(store, input.projectId);
  const task = searchProjectMemoryIndex(store, { projectId: input.projectId, kind: 'task', query: '' })
    .hits.find(hit => hit.sourceId === card.id)!;
  const semantic: KnowledgeSource = { kind: 'task', semantic: true, sourceId: task.sourceId,
    title: task.title, snippet: task.snippet, updatedAt: task.updatedAt };
  const request = { ...input, query: 'UI/UX', question: 'Does CI/CD cover 1/2 of this flow?', sources: [semantic] };
  transport.mockResolvedValueOnce(Response.json({ models: [installed] })).mockResolvedValueOnce(Response.json(local))
    .mockImplementationOnce(async () => {
      const columnId = store.snapshot(input.projectId).columns[1]!.id;
      store.moveCard({ id: card.id, columnId });
      return Response.json(reply([1]));
    });
  await expect(service.ask(request)).rejects.toThrow('STALE');
  expect(transport.mock.calls.some(([url]) => String(url).endsWith('/chat'))).toBe(true);
});

it('cancels only the named request and permits another explicit attempt', async () => {
  const { service, input, transport } = fixture();
  transport.mockImplementationOnce(async (_url, init) => new Promise((_resolve, reject) => {
    init?.signal?.addEventListener('abort', () => reject(Error('cancelled')));
  }));
  const pending = service.ask(input);
  service.stop({ ...input, requestId: randomUUID() });
  await expect(service.ask({ ...input, requestId: randomUUID() })).rejects.toThrow('BUSY');
  service.stop(input);
  await expect(pending).rejects.toThrow('STOPPED');
  await expect(service.ask({ ...input, requestId: randomUUID() })).resolves.toMatchObject({ citations: [2, 1] });
});

it('detects a move even when the new card revision has the same timestamp and words', async () => {
  const { service, store, input, card, transport } = fixture();
  const task = input.sources[0]!;
  const columnId = store.snapshot(input.projectId).columns[1]!.id;
  transport.mockResolvedValueOnce(Response.json({ models: [installed] })).mockImplementationOnce(async () => {
    store.moveCard({ id: card.id, columnId });
    store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run(task.updatedAt, card.id);
    syncTasks(store, input.projectId);
    return Response.json(local);
  }).mockResolvedValueOnce(Response.json(reply([1])));
  await expect(service.ask({ ...input, sources: [task] })).rejects.toThrow('STALE');
  expect(transport).toHaveBeenCalledTimes(2);
  expect(store.card(card.id)).toMatchObject({ columnId, updatedAt: task.updatedAt });
});

it.each(['show', 'chat'])('rejects a literal task hit moved during /%s and accepts a fresh selection', async phase => {
  const { service, store, input, card, transport } = fixture();
  const { projectId, query } = input;
  const previous = '2025-01-02T03:04:05.000Z';
  store.db.prepare('UPDATE cards SET updated_at=? WHERE id=?').run(previous, card.id);
  syncTasks(store, projectId);
  function selectTask(): KnowledgeSource {
    const { sourceId, title, snippet, updatedAt } = searchProjectMemoryIndex(store, { projectId, query, kind: 'task' })
      .hits.find(hit => hit.sourceId === card.id)!;
    return { kind: 'task', sourceId, title, snippet, updatedAt };
  }
  const selected = selectTask();
  expect(selected.updatedAt).toBe(previous);
  const columnId = store.snapshot(projectId).columns[1]!.id;
  const respond = transport.getMockImplementation()!;
  let moved = false;
  transport.mockImplementation(async (url, init) => {
    if (!moved && String(url).endsWith('/' + phase)) {
      // The card revision changes while the indexed words and title stay the same.
      store.moveCard({ id: card.id, columnId });
      moved = true;
    }
    return String(url).endsWith('/chat') ? Response.json(reply([1])) : respond(url, init);
  });
  await expect(service.ask({ ...input, sources: [selected] })).rejects.toThrow('STALE');
  const current = store.card(card.id);
  expect(current.columnId).toBe(columnId);
  expect(current.updatedAt).not.toBe(previous);
  expect(transport.mock.calls.filter(([url]) => String(url).endsWith('/chat'))).toHaveLength(phase === 'show' ? 0 : 1);

  syncTasks(store, projectId);
  const fresh = selectTask();
  expect(fresh).toEqual({ ...selected, updatedAt: current.updatedAt });
  await expect(service.ask({ ...input, requestId: randomUUID(), sources: [fresh] })).resolves.toEqual({
    answer: 'See the marker.', citations: [1],
  });
});
