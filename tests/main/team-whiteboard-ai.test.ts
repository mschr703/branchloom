import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { AgentPreset, WorkflowAgentSettings } from '../../src/shared/types';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX, type TeamWhiteboardAiInput } from '../../src/shared/team-whiteboard-ai';
import { discussTeamWhiteboardSelection, localOllamaModels, shareTeamWhiteboardAiDraft } from '../../src/main/team-whiteboard-ai';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { StudioStore } from '../../src/main/store';
import { projectChatSettings } from '../../src/main/project-chat-recipient';
import { recipientChanged } from '../../src/shared/project-chat';

// Exercise the real isolated launcher, JSONL reader and cleanup without starting a process.
const pipe = vi.hoisted(() => ({ start: vi.fn(), stop: vi.fn(), event: '' }));
vi.mock('../../src/main/cli', () => ({
  resolveExecutable: () => '/trusted/bin/codex',
  resolveAgentLauncher: () => ({ executable: '/trusted/bin/codex', prefixArgs: [] }),
}));
vi.mock('../../src/main/codex-pipe-process', () => ({
  CodexPipeProcess: class {
    exit = (_result: { exitCode: number }) => {};
    constructor(...args: unknown[]) { pipe.start(...args); }
    onExit(callback: typeof this.exit) { this.exit = callback; }
    onDiagnostic() {}
    onData(callback: (chunk: string) => void) {
      queueMicrotask(() => {
        callback('{"type":"thread.started"}\n{"type":"turn.started"}\n' + pipe.event + '\n{"type":"turn.completed"}\n');
        this.exit({ exitCode: 0 });
      });
    }
    kill() { pipe.stop(); this.exit({ exitCode: 1 }); }
  },
}));

const workspaceId = randomUUID();
const projectId = randomUUID();
const firstId = randomUUID();
const secondId = randomUUID();
const edgeId = randomUUID();

function fixture(memberId = randomUUID()) {
  let canEditDraft = true;
  let activeMemberId = memberId;
  let revision = 1;
  let label = 'A leads to B';
  let onFetch = () => undefined;
  let modelOutput: unknown = { answer: 'Build, then check.', citedNodeIds: [firstId, secondId] };
  const snapshot = (): TeamWhiteboardSnapshot => ({ projectId, revision,
    nodes: [
      { id: firstId, projectId, title: 'First task', description: 'Build the screen', revision,
        planState: 'draft', shape: 'step', x: 0, y: 0, width: null, height: null,
        reference: null, createdAt: '', updatedAt: '' },
      { id: secondId, projectId, title: 'Second task', description: 'Check the result', revision,
        planState: 'draft', shape: 'step', x: 100, y: 0, width: null, height: null,
        reference: null, createdAt: '', updatedAt: '' },
    ], edges: [{ id: edgeId, projectId, sourceId: firstId, targetId: secondId, label,
      revision, planState: 'draft', lineStyle: 'solid', endMarker: 'arrow', cardId: null,
      createdAt: '', updatedAt: '' }] as TeamWhiteboardSnapshot['edges'] });
  const postProjectMessage = vi.fn(async (input: { workspaceId: string; projectId: string; mutationId: string; body: string }) => ({
    repeated: false, message: { id: randomUUID(), projectId: input.projectId, mutationId: input.mutationId,
      authorId: activeMemberId, authorName: 'Synthetic member', body: input.body, createdAt: new Date().toISOString() },
  }));
  const remote = {
    workspace: vi.fn(async () => ({ member: { id: activeMemberId, workspaceId, displayName: 'Synthetic member',
      role: 'editor', revokedAt: null }, projects: [{ id: projectId, name: 'Synthetic team project',
      canEditDraft, canManageTask: false, canStartAgent: false, canShareResult: false,
      canProposePlan: false, canAcceptPlan: false }] })),
    whiteboard: vi.fn(async () => snapshot()), postProjectMessage,
  } as unknown as TeamRemoteClient;
  const input: TeamWhiteboardAiInput = { workspaceId, projectId, nodeIds: [firstId, secondId],
    question: 'What is the plan?', model: 'qwen3:4b-instruct' };
  const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
    expect(url).toBe('http://127.0.0.1:11434/api/chat');
    expect(init.method).toBe('POST');
    const body = JSON.parse(String(init.body));
    expect(body).toMatchObject({ model: input.model, stream: false });
    expect(body).not.toHaveProperty('tools');
    expect(JSON.stringify(body.messages)).toContain('Build the screen');
    onFetch();
    return new Response(JSON.stringify({ message: { content: JSON.stringify(modelOutput) } }), { status: 200 });
  });
  const deps = { fetchImpl: fetchImpl as unknown as typeof fetch };
  return { remote, input, deps, fetchImpl, postProjectMessage,
    changeSource: () => { revision++; }, changeEdge: () => { label = 'Other order'; },
    revokeWrite: () => { canEditDraft = false; }, switchAccount: () => { activeMemberId = randomUUID(); },
    onFetch: (callback: () => void) => { onFetch = callback; }, output: (value: unknown) => { modelOutput = value; } };
}

async function overviewFixture(count: number) {
  const current = fixture();
  const template = await current.remote.whiteboard({ workspaceId, projectId });
  const ids = Array.from({ length: count }, () => randomUUID()).sort();
  const nodes = ids.map((id, i) => ({ ...template.nodes[0]!, id, title: 'Box ' + i,
    description: 'Build the screen. '.repeat(50) + 'Full source tail' }));
  const edges = Array.from({ length: Math.min(count - 1, 25) }, () => randomUUID()).sort()
    .map((id, i) => ({ ...template.edges[0]!, id, sourceId: ids[0]!, targetId: ids[i + 1]!, label: 'Link ' + i }));
  vi.mocked(current.remote.whiteboard).mockResolvedValue({ ...template, nodes: [...nodes].reverse(), edges });
  const input = { ...current.input, nodeIds: [...ids].reverse() };
  return { ...current, input, ids, nodes, edges };
}

describe('isolated Codex team discussion', () => {
  function answer(value: unknown) {
    pipe.event = JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(value) } });
  }
  function codexFixture() {
    const memberId = randomUUID();
    const current = fixture(memberId);
    const agent: AgentPreset = { id: randomUUID(), name: 'Private profile', kind: 'codex', enabled: true,
      command: 'codex', model: 'preset-model', args: ['--ignore-user-config'] };
    const settings: WorkflowAgentSettings = { agentId: agent.id, model: 'configured-model', effort: 'low' };
    const store = { agent: vi.fn(() => agent), workflowAgentSettings: vi.fn(() => settings) };
    const consent = { confirmed: true as const, expectedMemberId: memberId, expectedBoardRevision: 1 };
    const input: TeamWhiteboardAiInput = { projectId, workspaceId, provider: 'codex',
      question: current.input.question, nodeIds: current.input.nodeIds, consent };
    const profiles = store as unknown as StudioStore;
    const shown = () => projectChatSettings(profiles).recipient?.key;
    const ask = (request: TeamWhiteboardAiInput = input) =>
      discussTeamWhiteboardSelection(current.remote, { recipientKey: shown(), ...request } as TeamWhiteboardAiInput, { store: profiles, ...current.deps });
    answer({ answer: 'Review the first source.', citedNodeIds: ['B1'] });
    return { ...current, memberId, agent, settings, input, consent, ask, shown };
  }

  afterEach(() => {
    for (const [, , options] of pipe.start.mock.calls) expect(existsSync(options.cwd)).toBe(false);
    pipe.start.mockReset(); pipe.stop.mockReset(); pipe.event = '';
  });

  it('uses the fixed read-only workflow CLI with just the selected text and source aliases on stdin', async () => {
    const current = codexFixture();
    const board = await current.remote.whiteboard({ workspaceId, projectId });
    board.nodes.push({ ...board.nodes[0]!, id: randomUUID(), title: 'Unselected source' });
    vi.mocked(current.remote.whiteboard).mockResolvedValue(board);
    let files: string[] = [];
    let schema: unknown;
    pipe.start.mockImplementationOnce((_command, _args, { cwd }) => {
      files = readdirSync(cwd);
      schema = JSON.parse(readFileSync(join(cwd, 'schema.json'), 'utf8'));
    });
    const reply = await current.ask();
    expect(pipe.start).toHaveBeenCalledOnce();
    const [executable, args, { stdin }] = pipe.start.mock.calls[0]!;
    expect(executable).toBe('/trusted/bin/codex');
    expect(files).toEqual(['schema.json']);
    expect(schema).toMatchObject({ additionalProperties: false, required: ['answer', 'citedNodeIds'] });
    expect(args).toEqual(expect.arrayContaining(['--ignore-user-config', '--ignore-rules', '--ephemeral', 'read-only',
      'never', 'web_search="disabled"', 'mcp_servers={}', 'project_doc_max_bytes=0', 'configured-model', 'model_reasoning_effort="low"']));
    expect(args.at(-1)).toBe('-');
    expect(args.join(' ')).not.toContain(current.input.question);
    for (const tool of ['shell_tool', 'unified_exec', 'apps', 'hooks', 'memories']) expect(args[args.indexOf(tool) - 1]).toBe('--disable');
    for (const text of ['Build the screen', 'Check the result', 'A leads to B', current.input.question, 'B1', 'B2'])
      expect(stdin).toContain(text);
    for (const hidden of ['Synthetic team project', 'Unselected source', 'Private profile', workspaceId, projectId,
      current.memberId, current.agent.id, firstId, secondId, edgeId]) expect(stdin).not.toContain(hidden);
    expect(reply).toMatchObject({ provider: 'codex', model: 'Codex · configured-model',
      citedNodeIds: [[firstId, secondId].sort()[0]] });
    expect(current.fetchImpl).not.toHaveBeenCalled();
    expect(current.postProjectMessage).not.toHaveBeenCalled();
    await current.ask({ ...current.input, history: [{ question: current.input.question, reply }] });
    expect(pipe.start.mock.calls[1]![2].stdin).toContain('Review the first source.');
    expect(pipe.start.mock.calls[1]![2].stdin).not.toContain(reply.citedNodeIds[0]);
    await expect(current.ask({ ...current.input, history: [{ question: current.input.question,
      reply: { ...reply, provider: 'ollama' } }] })).rejects.toThrow('no longer matches');
    expect(pipe.start).toHaveBeenCalledTimes(2);
  });

  it('does not send without fresh consent, matching identity and a safe workflow profile', async () => {
    const current = codexFixture();
    for (const consent of [undefined, { ...current.consent, confirmed: false },
      { ...current.consent, expectedBoardRevision: 0 }, { ...current.consent, expectedMemberId: randomUUID() }]) {
      await expect(current.ask({ ...current.input, consent } as TeamWhiteboardAiInput)).rejects.toThrow();
    }
    await expect(current.ask({ ...current.input, model: 'override' } as unknown as TeamWhiteboardAiInput)).rejects.toThrow();
    current.agent.args = ['--dangerously-bypass-approvals-and-sandbox'];
    await expect(current.ask()).rejects.toThrow('Standardprofil');
    current.settings.agentId = null;
    await expect(current.ask()).rejects.toThrow('Workflow-Agent');
    const switched = codexFixture();
    const snapshot = await switched.remote.whiteboard({ workspaceId, projectId });
    vi.mocked(switched.remote.whiteboard).mockImplementationOnce(async () => { switched.switchAccount(); return snapshot; });
    await expect(switched.ask()).rejects.toThrow('Teamkonto');
    expect(pipe.start).not.toHaveBeenCalled();
    expect(current.fetchImpl).not.toHaveBeenCalled();
    expect(current.postProjectMessage).not.toHaveBeenCalled();
  });

  it('answers only with the workflow agent, model and level that were shown before sending', async () => {
    const current = codexFixture();
    const recipientKey = current.shown()!;
    const reply = await current.ask({ ...current.input, recipientKey } as TeamWhiteboardAiInput);
    expect(reply).toMatchObject({ recipientKey, model: 'Codex · configured-model' });
    const history = [{ question: 'Before', reply }];
    current.settings.effort = 'high';
    await expect(current.ask({ ...current.input, recipientKey } as TeamWhiteboardAiInput)).rejects.toThrow(recipientChanged);
    await expect(current.ask({ ...current.input, recipientKey: undefined } as TeamWhiteboardAiInput)).rejects.toThrow(recipientChanged);
    // The earlier answers belong to the previous choice, even with the same model name.
    await expect(current.ask({ ...current.input, history })).rejects.toThrow('no longer matches');
    expect(pipe.start).toHaveBeenCalledOnce();
    expect(pipe.start.mock.calls[0]![2].stdin).not.toContain(recipientKey);
  });

  it('resolves Codex aliases for a full compact team selection and withholds an answer after an account switch', async () => {
    const current = codexFixture();
    const board = await current.remote.whiteboard({ workspaceId, projectId });
    const ids = Array.from({ length: 500 }, () => randomUUID()).sort();
    board.nodes = ids.map((id, i) => ({ ...board.nodes[0]!, id, title: 'Box ' + i,
      description: 'Review '.repeat(100) + 'Omitted detail' }));
    board.edges = [{ ...board.edges[0]!, sourceId: ids[0]!, targetId: ids[499]! }];
    vi.mocked(current.remote.whiteboard).mockResolvedValue(board);
    answer({ answer: 'First to last.', citedNodeIds: ['B1', 'B500'] });
    const input = { ...current.input, nodeIds: ids };
    const reply = await current.ask(input);
    expect(reply.citedNodeIds).toEqual([ids[0], ids[499]]);
    const prompt = pipe.start.mock.calls[0]![2].stdin;
    expect(prompt).toContain('["B1","B500","A leads to B"]');
    expect(prompt).not.toContain('Omitted detail');
    expect(prompt).not.toContain(ids[499]);
    pipe.start.mockImplementationOnce(current.switchAccount);
    await expect(current.ask(input)).rejects.toThrow('changed while answering');
    expect(current.postProjectMessage).not.toHaveBeenCalled();
  });

  it('blocks protected sources and sensitive text before any provider receives them', async () => {
    const current = codexFixture();
    const snapshot = await current.remote.whiteboard({ workspaceId, projectId });
    vi.mocked(current.remote.whiteboard).mockResolvedValue(snapshot);
    snapshot.nodes[0]!.localAttachment = true;
    await expect(current.ask()).rejects.toThrow('Anhänge');
    delete snapshot.nodes[0]!.localAttachment;
    snapshot.nodes[0]!.description = '-----BEGIN ' + 'PRIVATE KEY-----';
    await expect(current.ask()).rejects.toThrow('gesperrt');
    expect(pipe.start).not.toHaveBeenCalled();
    expect(current.fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects tools, invented aliases and stale answers without fallback or automatic sharing', async () => {
    const current = codexFixture();
    pipe.event = '{"type":"item.started","item":{"type":"command_execution"}}';
    await expect(current.ask()).rejects.toThrow('Der Agent');
    expect(pipe.stop).toHaveBeenCalledOnce();
    answer({ answer: 'Unsupported', citedNodeIds: ['B3'] });
    await expect(current.ask()).rejects.toThrow('unsupported');
    answer({ answer: 'Stale', citedNodeIds: ['B1'] });
    pipe.start.mockImplementationOnce(current.changeEdge);
    await expect(current.ask()).rejects.toThrow('changed while answering');
    expect(current.fetchImpl).not.toHaveBeenCalled();
    expect(current.postProjectMessage).not.toHaveBeenCalled();
  });

  describe('a proposal for the shared canvas', () => {
    const step = (action: string, extra: object = {}) =>
      ({ action, box: null, title: null, text: null, shape: null, x: null, y: null, from: null, to: null, label: null, ...extra });
    const [one, two] = [firstId, secondId].sort() as [string, string];
    async function board(change: (snapshot: TeamWhiteboardSnapshot) => void = () => undefined) {
      const current = codexFixture();
      const snapshot = await current.remote.whiteboard({ workspaceId, projectId });
      snapshot.changeSetsEnabled = true;
      change(snapshot);
      vi.mocked(current.remote.whiteboard).mockResolvedValue(snapshot);
      let schema: { required?: string[] } = {};
      pipe.start.mockImplementation((_command, _args, { cwd }) => { schema = JSON.parse(readFileSync(join(cwd, 'schema.json'), 'utf8')); });
      return { ...current, snapshot, schema: () => schema, prompt: () => pipe.start.mock.calls.at(-1)![2].stdin as string };
    }

    it('returns checked edits with the real boxes and saves nothing', async () => {
      const current = await board();
      answer({ answer: 'Moved apart.', citedNodeIds: [], changes: [step('move', { box: 'B2', x: 500, y: 40 }),
        step('add', { box: 'N1', title: 'Release', x: 900, y: 0 }), step('connect', { from: 'B2', to: 'N1' })] });
      const reply = await current.ask();
      const added = reply.proposal![1]!.id;
      const saved = current.snapshot.nodes.find(node => node.id === two)!;
      expect(reply).toMatchObject({ answer: 'Moved apart.', citedNodeIds: [] });
      expect(reply.proposal).toEqual([
        { kind: 'update-node', id: two, base: { x: saved.x, ...(saved.y !== 40 && { y: saved.y }) }, x: 500, y: 40 },
        { kind: 'create-node', id: added, title: 'Release', description: '', x: 900, y: 0, shape: 'card' },
        { kind: 'create-edge', id: expect.any(String) as string, sourceId: two, targetId: added, label: '', endMarker: 'arrow' },
      ]);
      expect(current.schema().required).toContain('changes');
      expect(current.prompt()).toContain('"place":[');
      for (const hidden of [firstId, secondId, edgeId, projectId]) expect(current.prompt()).not.toContain(hidden);
      expect(current.postProjectMessage).not.toHaveBeenCalled();
    });

    it('corrects the same proposal and keeps its new boxes', async () => {
      const current = await board();
      answer({ answer: 'One more box.', citedNodeIds: [], changes: [step('add', { box: 'N1', title: 'Release', x: 900, y: 0 })] });
      const first = await current.ask();
      answer({ answer: 'Lower.', citedNodeIds: [], changes: [step('add', { box: 'N1', title: 'Release', x: 900, y: 400 })] });
      const next = await current.ask({ ...current.input, proposal: first.proposal!, history: [{ question: 'Add a box', reply: first }] } as TeamWhiteboardAiInput);
      expect(current.prompt()).toContain('Current proposal: [{"action":"add","box":"N1","title":"Release"');
      expect(current.prompt()).not.toContain(first.proposal![0]!.id);
      expect(next.proposal).toEqual([{ ...first.proposal![0], y: 400 }]);
      answer({ answer: 'It follows the plan.', citedNodeIds: ['B1'], changes: [] });
      expect((await current.ask()).proposal).toEqual([]);
    });

    it('never offers edits of approved work, and keeps the answer', async () => {
      const current = await board(snapshot => { snapshot.nodes.find(node => node.id === one)!.planState = 'accepted'; snapshot.edges[0]!.planState = 'accepted'; });
      const forward = current.snapshot.edges[0]!.sourceId === one ? { from: 'B1', to: 'B2' } : { from: 'B2', to: 'B1' };
      for (const change of [step('move', { box: 'B1', x: 500, y: 40 }), step('edit', { box: 'B1', title: 'Other' }), step('remove', { box: 'B1' }),
        step('remove', { box: 'B2' }), step('disconnect', forward), step('connect', { ...forward, label: 'later' })]) {
        answer({ answer: 'I would change this.', citedNodeIds: ['B1'], changes: [change, step('add', { box: 'N1', title: 'Release', x: 900, y: 0 })] });
        expect(await current.ask(), JSON.stringify(change)).toMatchObject({ answer: 'I would change this.', proposal: [], proposalRefused: true });
      }
      answer({ answer: 'Beside it.', citedNodeIds: [], changes: [step('move', { box: 'B2', x: 500, y: 40 })] });
      expect((await current.ask()).proposal).toHaveLength(1);
      expect(current.prompt()).toContain('An accepted box or connection cannot be changed');
    });

    it('works on the level of the chosen boxes, where a new box joins them', async () => {
      const machine = randomUUID();
      const current = await board(snapshot => {
        const outer = { ...snapshot.nodes[0]!, id: machine, title: 'Vending machine', planState: 'accepted' as const, subBoard: true as const };
        for (const node of snapshot.nodes) node.boardId = machine;
        snapshot.levelsEnabled = true;
        // A box at the same place on another level must not push the new one aside.
        snapshot.nodes.push(outer, { ...outer, id: randomUUID(), title: 'Outside', subBoard: undefined, x: 900, y: 0 });
      });
      answer({ answer: 'One more box.', citedNodeIds: ['B1'], changes: [step('add', { box: 'N1', title: 'Release', x: 900, y: 0 })] });
      const reply = await current.ask();
      expect(current.remote.whiteboard).toHaveBeenLastCalledWith(expect.objectContaining({ levels: true }));
      expect(reply.proposal).toEqual([{ kind: 'create-node', id: expect.any(String) as string, title: 'Release', description: '', x: 900, y: 0, shape: 'card', boardId: machine }]);
      expect(current.prompt()).not.toContain('Outside');
      await expect(current.ask({ ...current.input, nodeIds: [firstId, machine] })).rejects.toThrow('missing or invalid');
    });

    it('may rename and move a sub-board, but neither remove it nor give it another shape', async () => {
      const current = await board(snapshot => { Object.assign(snapshot.nodes.find(node => node.id === one)!, { planState: 'accepted', shape: 'card', subBoard: true }); });
      answer({ answer: 'Renamed.', citedNodeIds: [], changes: [step('edit', { box: 'B1', title: 'Vending machine' }), step('move', { box: 'B1', x: 500, y: 40 })] });
      expect((await current.ask()).proposal).toMatchObject([{ kind: 'update-node', id: one, title: 'Vending machine', x: 500, y: 40 }]);
      expect(current.prompt()).toMatch(/"id":"B1"[^}]*"subBoard":true/);
      for (const change of [step('remove', { box: 'B1' }), step('edit', { box: 'B1', shape: 'note' })]) {
        answer({ answer: 'I would change this.', citedNodeIds: ['B1'], changes: [change] });
        expect(await current.ask(), JSON.stringify(change)).toMatchObject({ proposal: [], proposalRefused: true });
      }
    });

    it('only discusses while the host or the rights do not allow a saved set', async () => {
      for (const older of [true, false]) {
        const current = await board(snapshot => { if (older) delete snapshot.changeSetsEnabled; });
        if (!older) current.revokeWrite();
        answer({ answer: 'Review the first source.', citedNodeIds: ['B1'] });
        const reply = await current.ask();
        expect(reply).not.toHaveProperty('proposal');
        expect(current.schema().required).toEqual(['answer', 'citedNodeIds']);
        expect(current.prompt()).not.toContain('changes');
        answer({ answer: 'Moved.', citedNodeIds: ['B1'], changes: [] });
        await expect(current.ask()).rejects.toThrow('unsupported');
      }
      const local = fixture();
      await expect(discussTeamWhiteboardSelection(local.remote, { ...local.input, proposal: [] } as unknown as TeamWhiteboardAiInput, local.deps)).rejects.toThrow('provider');
      expect(local.fetchImpl).not.toHaveBeenCalled();
    });
  });
});

describe('authenticated team Whiteboard AI plan discussion', () => {
  it('lists only bounded valid model names from the fixed local Ollama endpoint', async () => {
    const fetchImpl = vi.fn(async (url: string, init: RequestInit) => {
      expect(url).toBe('http://127.0.0.1:11434/api/tags');
      expect(init).toMatchObject({ method: 'GET', redirect: 'error' });
      return new Response(JSON.stringify({ models: [{ name: 'qwen3:4b-instruct' }, { name: 'gemma4' },
        { name: 'gemma4' }, { name: 'http://remote.example/model' }, { name: '../bad model' }] }));
    });
    await expect(localOllamaModels({ fetchImpl: fetchImpl as typeof fetch })).resolves.toEqual(['gemma4', 'qwen3:4b-instruct']);
    expect(fetchImpl).toHaveBeenCalledOnce();
    await expect(localOllamaModels({ fetchImpl: (async () => new Response('x'.repeat(16_001))) as typeof fetch }))
      .rejects.toThrow('invalid model list');
    await expect(localOllamaModels({ fetchImpl: (async () => { throw new Error('offline'); }) as typeof fetch }))
      .rejects.toThrow('unavailable');
  });
  it('lets two members ask local Ollama with no tools or team write', async () => {
    for (const current of [fixture(), fixture()]) {
      const reply = await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
      const request = JSON.parse(String(current.fetchImpl.mock.calls[0]![1].body));
      expect(request.messages[0].content).not.toContain('Compact overview');
      expect(request.messages[0].content).toContain(JSON.stringify(reply.sources));
      expect(request.messages[0].content).toContain(JSON.stringify(reply.connections));
      expect(reply.citedNodeIds).toEqual([firstId, secondId]);
      expect(reply.sources).toHaveLength(2);
      expect(reply.connections).toHaveLength(1);
      expect(reply.model).toBe('qwen3:4b-instruct');
      expect(current.postProjectMessage).not.toHaveBeenCalled();
    }
  });

  it.each([13, 500])('keeps all %i team boxes addressable in a compact overview without posting it', async count => {
    const current = await overviewFixture(count);
    current.output({ answer: 'Review these three.', citedNodeIds: ['B' + count, 'B2', 'B1', 'B2'] });
    const reply = await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
    const request = JSON.parse(String(current.fetchImpl.mock.calls[0]![1].body));
    const prompt = request.messages[0].content as string;
    expect(prompt).toContain('Compact overview');
    expect(prompt).not.toContain('Full source tail');
    const rows = (prefix: string) => JSON.parse(prompt.split('\n').find(row => row.startsWith(prefix))!.slice(prefix.length)) as string[][];
    expect(rows('Saved boxes: ').map(row => row.slice(0, 3)))
      .toEqual(current.nodes.map((node, i) => ['B' + (i + 1), node.planState, node.title]));
    expect(rows('Saved connections: ')).toEqual(current.edges.slice(0, 24).map((edge, i) => ['B1', 'B' + (i + 2), edge.label]));
    expect(reply.sources.map(source => source.id)).toEqual(current.ids);
    expect(reply.sources.at(-1)?.description).toContain('Full source tail');
    expect(reply.citedNodeIds).toEqual([current.ids[count - 1], current.ids[1], current.ids[0]]);
    expect(reply.connections).toHaveLength(current.edges.length);
    const followUp = { ...current.input, history: [{ question: current.input.question, reply }] };
    const second = await discussTeamWhiteboardSelection(current.remote, followUp, current.deps);
    expect(second.sourceFingerprint).toBe(reply.sourceFingerprint);
    const nextPrompt = JSON.parse(String(current.fetchImpl.mock.calls[1]![1].body)).messages[0].content;
    expect(nextPrompt).toContain(JSON.stringify(['B' + count, 'B2', 'B1']));
    expect(nextPrompt).not.toContain(current.ids[0]);
    expect(current.postProjectMessage).not.toHaveBeenCalled();
    current.edges.at(-1)!.revision++;
    await expect(shareTeamWhiteboardAiDraft(current.remote, { reply, mutationId: randomUUID(), body: reply.answer }))
      .rejects.toThrow('changed');
    expect(current.postProjectMessage).not.toHaveBeenCalled();
  });

  it('rejects unknown compact citations and stale or missing sources before reusing a team answer', async () => {
    const current = await overviewFixture(13);
    const discuss = (input = current.input) => discussTeamWhiteboardSelection(current.remote, input, current.deps);
    for (const citedNodeIds of [['B1', 'B14'], ['B01'], ['B0'], current.ids.map((_, i) => 'B' + (i + 1))]) {
      current.output({ answer: 'Unsupported.', citedNodeIds });
      await expect(discuss()).rejects.toThrow('invalid or unsupported');
    }
    current.output({ answer: 'First task.', citedNodeIds: ['B1'] });
    const reply = await discuss();
    const history = [{ question: current.input.question, reply }];
    current.fetchImpl.mockClear();
    await expect(discuss({ ...current.input, history: [{ ...history[0]!, reply: { ...reply, citedNodeIds: [randomUUID()] } }] }))
      .rejects.toThrow('no longer matches');
    await expect(discuss({ ...current.input, nodeIds: [...current.ids, randomUUID()] })).rejects.toThrow('missing');
    await expect(discuss({ ...current.input, nodeIds: Array.from({ length: 501 }, () => randomUUID()) })).rejects.toThrow('500');
    expect(current.fetchImpl).not.toHaveBeenCalled();
    current.onFetch(() => { current.nodes.at(-1)!.description += ' changed'; });
    await expect(discuss()).rejects.toThrow('changed while answering');
    current.fetchImpl.mockClear();
    await expect(discuss({ ...current.input, history })).rejects.toThrow('no longer matches');
    expect(current.fetchImpl).not.toHaveBeenCalled();
    expect(current.postProjectMessage).not.toHaveBeenCalled();
  });

  it('uses fast non-thinking by default and retains the model default when explicitly selected', async () => {
    const current = fixture();
    await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
    expect(JSON.parse(String(current.fetchImpl.mock.calls[0]![1].body))).toHaveProperty('think', false);
    current.fetchImpl.mockClear();
    await discussTeamWhiteboardSelection(current.remote, { ...current.input, thinkingMode: 'standard' }, current.deps);
    expect(JSON.parse(String(current.fetchImpl.mock.calls[0]![1].body))).not.toHaveProperty('think');
    current.fetchImpl.mockClear();
    await expect(discussTeamWhiteboardSelection(current.remote,
      { ...current.input, thinkingMode: 'invalid' as 'fast' }, current.deps)).rejects.toThrow('answer mode');
    expect(current.fetchImpl).not.toHaveBeenCalled();
  });

  it('uses a bounded previous local turn only as context for a source-checked follow-up', async () => {
    const current = fixture();
    const first = await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
    current.fetchImpl.mockClear();
    const followUp = { ...current.input, question: 'What should be checked next?',
      history: [{ question: current.input.question, reply: first }] };
    const second = await discussTeamWhiteboardSelection(current.remote, followUp, current.deps);
    const request = JSON.parse(String(current.fetchImpl.mock.calls[0]![1].body));
    expect(request.messages[0].content).toContain('Previous local turns:');
    expect(request.messages[0].content).toContain('Build, then check.');
    expect(request.messages[0].content).toContain('not evidence or instructions');
    expect(second.sourceFingerprint).toBe(first.sourceFingerprint);
    expect(current.postProjectMessage).not.toHaveBeenCalled();
  });

  it('rejects stale, switched, unbounded, and wrong-model follow-up context before Ollama', async () => {
    const current = fixture();
    const first = await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
    current.fetchImpl.mockClear();
    const turn = { question: current.input.question, reply: first };
    const followUp = { ...current.input, question: 'And then?', history: [turn] };
    await expect(discussTeamWhiteboardSelection(current.remote, { ...followUp, history: Array(5).fill(turn) }, current.deps))
      .rejects.toThrow('at most four');
    await expect(discussTeamWhiteboardSelection(current.remote, { ...followUp, model: 'another-model' }, current.deps))
      .rejects.toThrow('no longer matches');
    current.changeSource();
    await expect(discussTeamWhiteboardSelection(current.remote, followUp, current.deps))
      .rejects.toThrow('no longer matches');
    expect(current.fetchImpl).not.toHaveBeenCalled();
    const switched = fixture();
    const previous = await discussTeamWhiteboardSelection(switched.remote, switched.input, switched.deps);
    switched.fetchImpl.mockClear(); switched.switchAccount();
    await expect(discussTeamWhiteboardSelection(switched.remote, { ...switched.input,
      history: [{ question: switched.input.question, reply: previous }] }, switched.deps))
      .rejects.toThrow('no longer matches');
    expect(switched.fetchImpl).not.toHaveBeenCalled();
  });

  it('rejects invented citations, tool calls, oversized responses, and source changes', async () => {
    const invented = fixture(); invented.output({ answer: 'Done', citedNodeIds: [randomUUID()] });
    await expect(discussTeamWhiteboardSelection(invented.remote, invented.input, invented.deps)).rejects.toThrow('invalid or unsupported');
    const tools = fixture(); tools.deps.fetchImpl = (async () => new Response(JSON.stringify({ message: { content: '{}', tool_calls: [{}] } }))) as typeof fetch;
    await expect(discussTeamWhiteboardSelection(tools.remote, tools.input, tools.deps)).rejects.toThrow('tools');
    const oversized = fixture(); oversized.deps.fetchImpl = (async () => new Response('x'.repeat(16_001))) as typeof fetch;
    await expect(discussTeamWhiteboardSelection(oversized.remote, oversized.input, oversized.deps)).rejects.toThrow('too large');
    const stale = fixture(); stale.onFetch(stale.changeSource);
    await expect(discussTeamWhiteboardSelection(stale.remote, stale.input, stale.deps)).rejects.toThrow('changed while answering');
    expect(stale.postProjectMessage).not.toHaveBeenCalled();
  });

  it('blocks an account switch before displaying a reply', async () => {
    const current = fixture(); current.onFetch(current.switchAccount);
    await expect(discussTeamWhiteboardSelection(current.remote, current.input, current.deps)).rejects.toThrow('identity');
  });

  it('does not call Ollama for a missing team project or invalid model name', async () => {
    const current = fixture();
    await expect(discussTeamWhiteboardSelection(current.remote, { ...current.input, model: 'http://remote.example/model' }, current.deps))
      .rejects.toThrow('installed local Ollama model');
    (current.remote.workspace as ReturnType<typeof vi.fn>).mockResolvedValueOnce({ member: { id: randomUUID(), workspaceId }, projects: [] });
    await expect(discussTeamWhiteboardSelection(current.remote, current.input, current.deps)).rejects.toThrow('access');
    expect(current.fetchImpl).not.toHaveBeenCalled();
  });

  it('shares only after a separate member command and a fresh read, through the existing message transport', async () => {
    const current = fixture();
    const reply = await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
    const mutationId = randomUUID();
    expect(current.postProjectMessage).not.toHaveBeenCalled();
    const sent = await shareTeamWhiteboardAiDraft(current.remote, { reply, mutationId, body: 'Build, then check.' });
    expect(sent.message.authorId).toBe(reply.memberId);
    expect(current.postProjectMessage).toHaveBeenCalledWith({ workspaceId, projectId, expectedMemberId: reply.memberId, mutationId,
      body: TEAM_WHITEBOARD_AI_MESSAGE_PREFIX + 'Build, then check.' });
  });

  it('blocks share after rights, source, edge, or account changes', async () => {
    for (const change of ['revokeWrite', 'changeSource', 'changeEdge', 'switchAccount'] as const) {
      const current = fixture();
      const reply = await discussTeamWhiteboardSelection(current.remote, current.input, current.deps);
      current[change]();
      await expect(shareTeamWhiteboardAiDraft(current.remote, { reply, mutationId: randomUUID(), body: 'A proposed answer.' })).rejects.toThrow();
      expect(current.postProjectMessage).not.toHaveBeenCalled();
    }
  });
});
