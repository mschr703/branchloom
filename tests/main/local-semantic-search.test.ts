import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { localCardTrash } from '../../src/main/card-trash';
import { LocalKnowledge } from '../../src/main/local-knowledge';
import { searchProjectMemoryIndex, syncTasks } from '../../src/main/project-memory-index';
import { StudioStore } from '../../src/main/store';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { trashRequest } from '../../src/shared/card-trash';
import { MAX_SEMANTIC_TASKS, type KnowledgeRequest, type KnowledgeSource,
  type SemanticSearchRequest } from '../../src/shared/local-knowledge';

const endpoint = 'http://127.0.0.1:11434/api/';
const model = { name: 'synthetic-embed:1', digest: 'a'.repeat(64) };
const writer = { name: 'synthetic-chat:1', digest: 'b'.repeat(64) };
const installed = { ...model, size: 1024, details: { format: 'gguf' } };
const local = { details: installed.details, capabilities: ['embedding'], license: 'MIT',
  modelfile: 'FROM /test/blobs/sha256-' + 'c'.repeat(64) };
const answer = { answer: 'Follow the link.', citations: [2] };
// The first row is the query. A raw dot product would rank [3, 1] above [1, 0].
const embeddings = [[2, 0], [-2, 1], [1, 0], [0, 3], [2, 2], [3, 1], [1, 1]];

function excerpts(store: StudioStore, projectId: string, kind: KnowledgeSource['kind'] = 'task', query = ''): KnowledgeSource[] {
  return searchProjectMemoryIndex(store, { projectId, kind, query }).hits
    .map(({ sourceId, title, snippet, updatedAt, archived }) => ({ kind, sourceId, title, snippet, updatedAt, archived }));
}

function activeTasks(store: StudioStore, projectId: string): KnowledgeSource[] {
  return searchProjectMemoryIndex(store, { projectId, kind: 'task', query: '', activeTasksOnly: true }).hits
    .map(({ sourceId, title, snippet, updatedAt, archived }) => ({ kind: 'task', sourceId, title, snippet, updatedAt, archived }));
}

function question({ projectId, query }: SemanticSearchRequest, chosen: KnowledgeSource[]): KnowledgeRequest {
  return { projectId, requestId: randomUUID(), confirmed: true, model: writer, query, question: 'How do I regain access?',
    sources: chosen.map(source => ({ ...source, semantic: true })) };
}

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'semantic-synthetic-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Private project name', path: root }).id;
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const add = (title: string, description = '') => store.createCard({ projectId, columnId, title, description });
  const cards = [
    add('Release checklist', 'Package the update'),
    add('Kontozugriff', 'Anmeldedaten über E-Mail erneuern.' + ' Details'.repeat(32) + ' Private tail'),
    add('Datenexport', 'Tabelle sichern'),
    add('Zugangshilfe', 'Support benachrichtigen'),
    add('Account recovery', 'Follow the link in your inbox'),
    add('Kontaktformular', 'Send a request'),
  ];
  add('Unselected card', 'Private draft');
  const session = store.createSession({ cardId: cards[1]!.id, agentId: store.agents()[0]!.id });
  store.appendOutput(session.id, 'Private transcript');
  store.finishSession(session.id, 'exited', 0);
  syncTasks(store, projectId);
  const candidates = activeTasks(store, projectId);
  const input: SemanticSearchRequest = { projectId, requestId: randomUUID(), confirmed: true, model, device: 'cpu',
    query: 'Passwort vergessen', sources: cards.map(card => candidates.find(source => source.sourceId === card.id)!) };

  const tags = vi.fn(() => Response.json({ models: [installed, { ...installed, ...writer }] }));
  const show = vi.fn((name: string) => Response.json(name === writer.name ? { ...local, capabilities: ['completion'] } : local));
  const embed = vi.fn(async (body: { model: string; input: string[] }, _signal?: AbortSignal | null) =>
    Response.json({ model: body.model, embeddings: body.input.map((_, i) => embeddings[i] ?? [0, 1]) }));
  const transport = vi.fn<typeof fetch>(async (url, init) => {
    if (url === endpoint + 'tags') return tags();
    const body = JSON.parse(String(init?.body));
    if (url === endpoint + 'show') return show(body.model);
    if (url === endpoint + 'embed') return embed(body, init?.signal);
    if (url === endpoint + 'chat') return Response.json({ done: true, message: { role: 'assistant', content: JSON.stringify(answer) } });
    throw Error('unexpected endpoint');
  });
  return { store, root, add, input, cards, tags, show, embed, transport, service: new LocalKnowledge(store, transport) };
}

it('lists only verified local embedding models and exposes bounded metadata', async () => {
  const { service, tags, show, transport } = fixture();
  tags.mockReturnValueOnce(Response.json({ models: [installed, { ...installed, ...writer },
    { ...installed, name: 'remote:cloud' }, { ...installed, name: 'alias', remote_host: 'other' },
    { ...installed, name: 'invalid', digest: '' }, { ...installed, name: 'empty', size: 0 },
    { ...installed, name: 'redirect' }, { ...installed, name: 'unverified' }, { ...installed, name: 'unknown-license' }] }));
  show.mockImplementation(name => {
    if (name === writer.name) return Response.json({ ...local, capabilities: ['completion'] });
    if (name === 'redirect') return Response.json({ ...local, remote_model: 'remote' });
    if (name === 'unverified') return Response.json({ ...local, modelfile: 'FROM remote' });
    if (name === 'unknown-license') return Response.json({ ...local, license: '/private/path/to/LICENSE' });
    return Response.json(local);
  });
  expect(await service.searchModels()).toEqual([{ ...model, size: installed.size, license: 'MIT' },
    { ...model, name: 'unknown-license', size: installed.size }]);
  for (const [url, init] of transport.mock.calls) {
    expect([endpoint + 'tags', endpoint + 'show']).toContain(url);
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit' });
    if (url === endpoint + 'show') expect(JSON.parse(String(init?.body))).toEqual({ model: expect.any(String), verbose: false });
  }
});

it('lists local models by capability without inference even when one model cannot be inspected', async () => {
  const { service, tags, show, transport } = fixture();
  const both = { name: 'synthetic-mixed:1', digest: 'd'.repeat(64) };
  const broken = { name: 'synthetic-broken:1', digest: 'e'.repeat(64) };
  tags.mockImplementation(() => Response.json({ models: [
    { ...installed, ...writer }, { ...installed, ...broken }, installed, { ...installed, ...both },
  ] }));
  show.mockImplementation(name => {
    if (name === broken.name) return new Response(null, { status: 500 });
    if (name === writer.name) return Response.json({ ...local, capabilities: ['completion'] });
    if (name === both.name) return Response.json({ ...local, capabilities: ['completion', 'embedding'] });
    return Response.json(local);
  });

  expect(await service.models()).toStrictEqual([writer, both]);
  expect(await service.searchModels()).toStrictEqual([
    { ...model, size: installed.size, license: 'MIT' },
    { ...both, size: installed.size, license: 'MIT' },
  ]);
  expect(show).toHaveBeenCalledWith(broken.name);
  for (const [url] of transport.mock.calls) expect([endpoint + 'tags', endpoint + 'show']).toContain(url);
});

function modelfileFixture(modelfile: string) {
  const state = fixture();
  state.tags.mockImplementation(() => Response.json({ models: [installed] }));
  state.show.mockImplementation(() => Response.json({ ...local, modelfile }));
  return state;
}

it('handles generated comments, quoted templates and local Windows paths together', async () => {
  const blob = 'FROM D:\\sample folder\\blobs\\sha256-' + '3'.repeat(64);
  const rows = ['# FROM sample:latest', blob, 'TEMPLATE """Body', 'FROM template', 'end"""',
    'LICENSE "Synthetic', 'FROM notice"', 'MESSAGE user "Sample', 'FROM message"', 'PARAMETER num_ctx 1024'];
  const { service, input } = modelfileFixture(rows.join('\r\n'));
  expect((await service.search(input)).ids).toHaveLength(5);
});

it.each(['"', '"""'])('lists and uses a local model despite FROM in a multiline LICENSE quoted with %s', async quote => {
  const modelfile = `${local.modelfile}\nLICENSE ${quote}Synthetic notice\nFROM the sample collection\nEnd of notice${quote}`;
  const { service, input, embed } = modelfileFixture(modelfile);
  expect(await service.searchModels()).toEqual([{ ...model, size: installed.size, license: 'MIT' }]);
  expect((await service.search(input)).ids).toHaveLength(5);
  expect(embed).toHaveBeenCalledOnce();
});

it.each([
  ['a path in a template', 'TEMPLATE """Text\n' + local.modelfile + '\n"""'],
  ['ambiguous text after a quote', `${local.modelfile}\nLICENSE "Text" # more\nFROM remote\nLICENSE "End"`],
  ['ambiguous text after a multiline quote', `${local.modelfile}\nLICENSE """Text\nend""" # more\nFROM remote\nLICENSE """End"""`],
  ['two local sources', `${local.modelfile}\nLICENSE "Synthetic\nnotice"\n${local.modelfile}`],
  ['a remote source after the license', `${local.modelfile}\nLICENSE """Synthetic\nnotice"""\nFROM remote`],
  ['a local source only inside the license', `LICENSE "Synthetic\n${local.modelfile}\nnotice"`],
  ['a remote source with a local path inside the license', `FROM remote\nLICENSE """Synthetic\n${local.modelfile}\nnotice"""`],
  ['an unclosed double quote', `${local.modelfile}\nLICENSE "Synthetic\nnotice`],
  ['an unclosed triple quote', `${local.modelfile}\nLICENSE """Synthetic\nnotice`],
])('refuses to list or use a model with %s', async (_, modelfile) => {
  const { service, input, embed } = modelfileFixture(modelfile);
  expect(await service.searchModels()).toEqual([]);
  await expect(service.search(input)).rejects.toThrow('MODEL');
  expect(embed).not.toHaveBeenCalled();
});

it('finds an embedding model after 99 chat models and checks at most 100 tags, four at a time', async () => {
  const { store, input, tags, show, transport } = fixture();
  const chat = Array.from({ length: 99 }, (_, i) => ({ ...installed, name: 'chat-' + i }));
  tags.mockImplementation(() => Response.json({ models: [...chat, installed, { ...installed, name: 'beyond-limit' }] }));
  show.mockImplementation(name => Response.json(name.startsWith('chat-') ? { ...local, capabilities: ['completion'] } : local));
  let active = 0, peak = 0;
  const service = new LocalKnowledge(store, async (url, init) => {
    active++;
    peak = Math.max(peak, active);
    try { return await transport(url, init); } finally { active--; }
  });
  expect(await service.searchModels()).toEqual([{ ...model, size: installed.size, license: 'MIT' }]);
  expect(show).toHaveBeenCalledTimes(100);
  expect(show).not.toHaveBeenCalledWith('beyond-limit');
  expect(peak).toBeLessThanOrEqual(4);
  expect((await service.search(input)).ids).toHaveLength(5);
});

it('ranks five task IDs by cosine, keeping ties stable, even without a German, English or mixed word match', async () => {
  const { store, input, service, transport, embed } = fixture();
  const ids = [1, 4, 3, 5, 2].map(i => input.sources[i]!.sourceId);
  const requests = ['Passwort vergessen', 'Forgot my password', 'Passwort reset']
    .map(query => ({ ...input, requestId: randomUUID(), query }));
  for (const { query } of requests) expect(excerpts(store, input.projectId, 'task', query)).toEqual([]);
  expect(excerpts(store, input.projectId, 'task', 'Datenexport')).toEqual([input.sources[2]]);
  expect(transport).not.toHaveBeenCalled();
  for (const request of requests) {
    expect(await service.search(request)).toEqual({ ids });
    expect(embed.mock.calls.at(-1)![0]).toEqual({ model: model.name, truncate: false, options: { num_gpu: 0 },
      input: [request.query, ...input.sources.map(source => source.title + '\n' + source.snippet)] });
  }
  expect(embed).toHaveBeenCalledTimes(requests.length);
  for (const [url, init] of transport.mock.calls) {
    expect([endpoint + 'tags', endpoint + 'show', endpoint + 'embed']).toContain(url);
    expect(init).toMatchObject({ redirect: 'error', credentials: 'omit', method: url === endpoint + 'tags' ? 'GET' : 'POST' });
  }
  const sent = transport.mock.calls.map(([, init]) => init?.body).join('\n');
  for (const privateText of ['Private transcript', 'Private tail', 'Private draft', 'Private project name', input.projectId,
    ...requests.map(request => request.requestId), ...input.sources.map(source => source.sourceId)]) expect(sent).not.toContain(privateText);
});

it('uses the E5 query and passage prefixes and leaves device selection to the local runtime in auto mode', async () => {
  const { service, input, tags, embed } = fixture();
  const e5 = { ...model, name: 'multilingual-e5-small:latest' };
  tags.mockImplementation(() => Response.json({ models: [{ ...installed, ...e5 }] }));
  await service.search({ ...input, device: 'auto', model: e5 });
  expect(embed.mock.calls[0]![0]).toEqual({ model: e5.name, truncate: false,
    input: ['query: ' + input.query, ...input.sources.map(source => 'passage: ' + source.title + '\n' + source.snippet)] });
});

it('answers from the explicitly chosen semantic hits only and checks citations against that selection', async () => {
  const { service, input, transport, embed } = fixture();
  const { ids } = await service.search(input);
  const chosen = ids.slice(0, 2).map(id => input.sources.find(source => source.sourceId === id)!);
  expect(transport.mock.calls.some(([url]) => url === endpoint + 'chat')).toBe(false);
  transport.mockClear();
  const request = question(input, chosen);
  await expect(service.ask({ ...request, sources: chosen })).rejects.toThrow('STALE');
  await expect(service.ask(question(input, [chosen[0]!, chosen[0]!]))).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  expect(await service.ask(request)).toEqual(answer);
  const chat = transport.mock.calls.find(([url]) => url === endpoint + 'chat')!;
  const prompt = JSON.parse(String(chat[1]!.body));
  expect(prompt.model).toBe(writer.name);
  expect(JSON.parse(prompt.messages.find((message: { role: string }) => message.role === 'user').content)).toEqual({
    question: request.question, sources: chosen.map(({ title, snippet }, index) =>
      ({ number: index + 1, kind: 'task', title, excerpt: snippet })),
  });
  // The simulated model always cites source 2. A smaller approval makes that answer invalid.
  await expect(service.ask(question(input, chosen.slice(0, 1)))).rejects.toThrow('ANSWER');
  expect(embed).toHaveBeenCalledOnce();
});

it('rejects invalid confirmation, requests, forged excerpts and sensitive content before contacting any model', async () => {
  const { service, input, add, store, transport } = fixture();
  const first = input.sources[0]!;
  for (const patch of [{ confirmed: false }, { query: '   ' }, { query: 'x'.repeat(161) }, { device: 'gpu' },
    { requestId: 'invalid' }, { projectId: randomUUID() }, { sources: [] }, { sources: [first, first] },
    ...[{ kind: 'commit' }, { kind: 'code' }, { title: 'forged' }, { snippet: 'forged' }, { updatedAt: 'forged' }]
      .map(fields => ({ sources: [{ ...first, ...fields }] }))]) {
    await expect(service.search({ ...input, ...patch } as SemanticSearchRequest)).rejects.toThrow();
  }
  const marker = 'sk-' + 'x'.repeat(32);
  await expect(service.search({ ...input, query: marker })).rejects.toThrow('BLOCKED');
  await expect(service.search({ ...input, query: 'docs/private.md' })).rejects.toThrow('BLOCKED');
  const sensitive = [add(marker), add('Example', marker)];
  syncTasks(store, input.projectId);
  for (const card of sensitive) {
    const source = excerpts(store, input.projectId).find(item => item.sourceId === card.id)!;
    const request = question(input, [source]);
    await expect(service.search({ ...input, sources: [first, source] })).rejects.toThrow('BLOCKED');
    await expect(service.ask(request)).rejects.toThrow('BLOCKED');
    await expect(service.ask({ ...request, query: '', sources: [source] })).rejects.toThrow('BLOCKED');
  }
  expect(transport).not.toHaveBeenCalled();
});

it('excludes genuine conversations, foreign tasks, archived tasks and trash even with a semantic marker', async () => {
  const { store, input, service, root, cards, transport } = fixture();
  const projectId = store.createProject({ name: 'Other', path: mkdtempSync(join(root, 'other-')) }).id;
  store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Other project task' });
  syncTasks(store, projectId);
  const conversation = excerpts(store, input.projectId, 'conversation')[0]!;
  expect(conversation.snippet).toContain('Private transcript');
  const archived = store.setCardArchived({ id: cards[2]!.id, archived: true });
  const archivedHit = excerpts(store, input.projectId).find(source => source.sourceId === archived.id)!;
  expect(archivedHit.archived).toBe(true);
  localCardTrash(store, trashRequest(cards[0]!));
  for (const source of [conversation, excerpts(store, projectId)[0]!, archivedHit, input.sources[2]!, input.sources[0]!]) {
    await expect(service.search({ ...input, sources: [source] })).rejects.toThrow();
    await expect(service.ask(question({ ...input, query: '' }, [source]))).rejects.toThrow();
  }
  expect(transport).not.toHaveBeenCalled();
});

it('can rank and cite older active tasks when the 24 most recent tasks are archived', async () => {
  const { store, input, service, add, transport } = fixture();
  for (let i = 0; i < MAX_SEMANTIC_TASKS; i++) {
    store.setCardArchived({ id: add('Archived draft ' + i).id, archived: true });
  }
  // Avoid relying on sub-millisecond creation order in this synthetic board.
  store.db.prepare('UPDATE cards SET updated_at=? WHERE project_id=? AND archived_at IS NOT NULL')
    .run('2099-01-01T00:00:00.000Z', input.projectId);
  syncTasks(store, input.projectId);
  const recent = excerpts(store, input.projectId);
  expect(recent).toHaveLength(MAX_SEMANTIC_TASKS);
  expect(recent.every(source => source.archived)).toBe(true);

  const sources = input.sources.slice(0, 2);
  expect(await service.search({ ...input, sources })).toEqual({ ids: [sources[1]!.sourceId, sources[0]!.sourceId] });
  expect(await service.ask(question(input, sources))).toEqual(answer);
  expect(transport.mock.calls.map(([, init]) => init?.body).join('\n')).not.toContain('Archived draft');
});

it('checks project sharing again before embedding and blocks subsequent semantic requests for a team board', async () => {
  const { store, input, service, embed, transport, show } = fixture();
  show.mockImplementationOnce(() => {
    createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', ownerName: 'Owner', projectId: input.projectId });
    return Response.json(local);
  });
  await expect(service.search(input)).rejects.toThrow('STALE');
  expect(embed).not.toHaveBeenCalled();
  transport.mockClear();
  await expect(service.search(input)).rejects.toThrow();
  await expect(service.ask(question(input, input.sources.slice(0, 2)))).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
});

it('rejects changes beyond the visible excerpt made during model verification or while awaiting the ranking', async () => {
  const { service, store, cards, input, embed, show, transport } = fixture();
  const card = cards[1]!;
  const change = () => store.updateCard({ id: card.id, description: card.description + ' changed' });
  show.mockImplementationOnce(() => { change(); return Response.json(local); });
  await expect(service.search(input)).rejects.toThrow('STALE');
  expect(embed).not.toHaveBeenCalled();
  expect(excerpts(store, input.projectId)).toContainEqual(input.sources[1]);
  transport.mockClear();
  await expect(service.ask(question(input, [input.sources[1]!]))).rejects.toThrow('STALE');
  expect(transport).not.toHaveBeenCalled();
  syncTasks(store, input.projectId);
  const refreshed = excerpts(store, input.projectId).find(source => source.sourceId === card.id)!;
  embed.mockImplementationOnce(async () => {
    store.updateCard({ id: card.id, description: card.description + ' changed again' });
    return Response.json({ embeddings: [[1, 0], [1, 0]] });
  });
  await expect(service.search({ ...input, sources: [refreshed] })).rejects.toThrow('STALE');
  expect(embed).toHaveBeenCalledOnce();
});

it.each(['changed', 'unchanged'])('rechecks the full %s task after reindexing during embedding with the same timestamp and excerpt', async state => {
  const { service, store, cards, input, embed } = fixture();
  const card = cards[1]!;
  const approved = input.sources[1]!;
  expect(card.description.length).toBeGreaterThan(220);
  const description = state === 'changed' ? card.description + ' revised' : card.description;
  embed.mockImplementationOnce(async () => {
    // Keep updated_at fixed and let the index catch up before /embed returns.
    store.db.prepare('UPDATE cards SET description = ? WHERE id = ?').run(description, card.id);
    syncTasks(store, input.projectId);
    return Response.json({ embeddings: [[1, 0], [1, 0]] });
  });
  const ranking = service.search({ ...input, sources: [approved] });
  if (state === 'changed') await expect(ranking).rejects.toThrow('KNOWLEDGE_STALE');
  else await expect(ranking).resolves.toEqual({ ids: [card.id] });
  expect(embed).toHaveBeenCalledOnce();
  expect(store.card(card.id).description).toBe(description);
  expect(activeTasks(store, input.projectId)).toContainEqual(approved);
});

it('accepts a full batch of 24 tasks and refuses a larger approval without silently truncating it', async () => {
  const { service, input, add, store, transport, embed } = fixture();
  for (let i = 0; i < MAX_SEMANTIC_TASKS; i++) add('Extra ' + i, 'Short task');
  syncTasks(store, input.projectId);
  const sources = activeTasks(store, input.projectId);
  expect(sources).toHaveLength(MAX_SEMANTIC_TASKS);
  const extra = [...input.sources, ...excerpts(store, input.projectId, 'task', 'Extra')]
    .find(item => !sources.some(source => source.sourceId === item.sourceId))!;
  expect(extra).toBeDefined();
  await expect(service.search({ ...input, sources: [...sources, extra] })).rejects.toThrow();
  expect(transport).not.toHaveBeenCalled();
  expect((await service.search({ ...input, sources })).ids).toHaveLength(5);
  expect(embed.mock.calls[0]![0].input).toHaveLength(MAX_SEMANTIC_TASKS + 1);
});

it('refuses cloud aliases, unverifiable models and an exchanged manifest before sending any task', async () => {
  const { service, input, tags, show, embed } = fixture();
  await expect(service.search({ ...input, model: { ...model, name: 'synthetic:cloud' } })).rejects.toThrow();
  tags.mockReturnValueOnce(Response.json({ models: [{ ...installed, digest: 'd'.repeat(64) }] }));
  await expect(service.search(input)).rejects.toThrow('MODEL');
  for (const patch of [{ remote_host: 'other' }, { details: { ...local.details, remote_model: 'other' } },
    { capabilities: ['completion'] }, { details: { format: 'other' } }, { modelfile: 'FROM remote' },
    { modelfile: local.modelfile + '\nFROM remote' }, { modelfile: local.modelfile.replace('/test', '//server') }]) {
    show.mockReturnValueOnce(Response.json({ ...local, ...patch }));
    await expect(service.search(input)).rejects.toThrow('MODEL');
  }
  expect(embed).not.toHaveBeenCalled();
});

it('discards a completed embedding if the digest, local blob or hosting changed while the model ran', async () => {
  const { service, input, tags, show, embed } = fixture();
  for (const replace of [
    () => tags.mockReturnValueOnce(Response.json({ models: [{ ...installed, digest: 'e'.repeat(64) }] })),
    () => show.mockReturnValueOnce(Response.json({ ...local, modelfile: 'FROM /test/blobs/sha256-' + 'e'.repeat(64) })),
    () => show.mockReturnValueOnce(Response.json({ ...local, remote_model: 'remote' })),
  ]) {
    embed.mockImplementationOnce(async () => { replace(); return Response.json({ embeddings }); });
    await expect(service.search(input)).rejects.toThrow('MODEL');
  }
  expect(embed).toHaveBeenCalledTimes(3);
});

it('rejects malformed, oversized, incomplete and mismatched embeddings without breaking word search', async () => {
  const { service, input, store, embed, transport } = fixture();
  const single = { ...input, sources: input.sources.slice(0, 1) };
  const valid = { embeddings: [[1, 0], [1, 0]] };
  const wide = Array(8193).fill(1);
  for (const rows of [null, [], [[1]], [[1], [1], [1]], [[], []], [[0], [1]], [[1], [0]], [[1], [1, 2]],
    [[1], ['1']], [[1], [null]], [wide, wide]]) {
    embed.mockResolvedValueOnce(Response.json({ embeddings: rows }));
    await expect(service.search(single)).rejects.toThrow('ANSWER');
  }
  for (const response of [Response.json({ ...valid, model: 'other' }), Response.json({ ...valid, done: false }),
    Response.json({ ...valid, remote_host: 'other' }), Response.json({ ...valid, error: 'failure' }),
    new Response('{"embeddings":[[1],[1e999]]}'), new Response('{"embeddings":[[1],'),
    new Response(JSON.stringify(valid) + ' '.repeat(4 * 1024 * 1024)), new Response(null, { status: 503 })]) {
    embed.mockResolvedValueOnce(response);
    await expect(service.search(single)).rejects.toThrow(/^KNOWLEDGE_/);
  }
  transport.mockClear();
  expect(excerpts(store, input.projectId, 'task', 'Datenexport')).toEqual([input.sources[2]]);
  expect(transport).not.toHaveBeenCalled();
});

it('cancels the matching search, ignores its late response and allows an explicit retry', async () => {
  const { service, input, embed } = fixture();
  let finish!: (response: Response) => void;
  embed.mockReturnValueOnce(new Promise(resolve => { finish = resolve; }));
  const pending = service.search(input);
  await vi.waitFor(() => expect(embed).toHaveBeenCalledOnce());
  const signal = embed.mock.calls[0]![1];
  service.stop({ ...input, requestId: randomUUID() });
  expect(signal?.aborted).toBe(false);
  await expect(service.search({ ...input, requestId: randomUUID() })).rejects.toThrow('BUSY');
  await expect(service.ask(question(input, input.sources.slice(0, 2)))).rejects.toThrow('BUSY');
  service.stop(input);
  expect(signal?.aborted).toBe(true);
  finish(Response.json({ embeddings }));
  await expect(pending).rejects.toThrow('STOPPED');
  expect((await service.search({ ...input, requestId: randomUUID() })).ids).toHaveLength(5);
});
