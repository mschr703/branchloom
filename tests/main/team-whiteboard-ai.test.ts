import { randomUUID } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';
import { TEAM_WHITEBOARD_AI_MESSAGE_PREFIX, type TeamWhiteboardAiInput } from '../../src/shared/team-whiteboard-ai';
import { discussTeamWhiteboardSelection, localOllamaModels, shareTeamWhiteboardAiDraft } from '../../src/main/team-whiteboard-ai';
import type { TeamRemoteClient } from '../../src/main/team-remote-client';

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
      expect(reply.citedNodeIds).toEqual([firstId, secondId]);
      expect(reply.sources).toHaveLength(2);
      expect(reply.connections).toHaveLength(1);
      expect(reply.model).toBe('qwen3:4b-instruct');
      expect(current.postProjectMessage).not.toHaveBeenCalled();
    }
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
