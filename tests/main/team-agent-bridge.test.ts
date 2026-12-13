import { randomUUID } from 'node:crypto';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { NO_TEAM_AGENT_ACCESS, TeamAgentBridge, teamAgentContext, teamCodexArgs } from '../../src/main/team-agent-bridge';
import type { TeamCoordinationGroup, TeamCoordinationPost } from '../../src/shared/team-coordination';

const privatePathFixture = 'Path ' + ['', 'home', 'synthetic', 'private'].join('/');

type Access = ReturnType<TeamAgentBridge['authorize']>;
type Post = Pick<TeamCoordinationPost, 'kind' | 'text' | 'mutationId' | 'replyTo'>;
let bridge: TeamAgentBridge;
beforeEach(async () => {
  bridge = new TeamAgentBridge();
  await bridge.start();
});
afterEach(() => bridge.close());

function fixture(agreement = 'Read the public schema.') {
  const cardId = randomUUID(), peerId = randomUUID(), runId = randomUUID();
  const updatedAt = new Date().toISOString();
  const group: TeamCoordinationGroup = {
    id: randomUUID(), revision: 1, agreement, updatedAt, stale: false,
    cards: [cardId, peerId].map((id, index) => ({ id, title: 'Card ' + index, active: true, changed: false })),
    messages: [{ id: randomUUID(), cardId: peerId, runId: randomUUID(), kind: 'question',
      text: 'Which property?', replyTo: null, createdAt: updatedAt }],
  };
  const read = vi.fn(async (): Promise<TeamCoordinationGroup | null> => group);
  const post = vi.fn(async (input: Post) => {
    group.messages.push({ id: randomUUID(), runId, cardId, kind: input.kind, text: input.text,
      replyTo: input.replyTo ?? null, createdAt: updatedAt });
    return group;
  });
  const grant = { runId, cardId, group: { id: group.id, revision: group.revision }, read, post };
  return { group, grant, access: bridge.authorize(grant) };
}

function call(access: Access, init: RequestInit = {}) {
  const headers = new Headers(init.headers);
  headers.set('Authorization', 'Bearer ' + access.BRANCHLOOM_TEAM_TOKEN);
  return fetch(access.BRANCHLOOM_TEAM_URL, { ...init, headers });
}
function post(access: Access, data: unknown) {
  return call(access, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
}

it('serves only scoped team tools to Codex via inline configuration without changing permissions or exposing a token in argv', async () => {
  const { access, group, grant } = fixture();
  const rpc = { ...access, BRANCHLOOM_TEAM_URL: access.BRANCHLOOM_TEAM_URL + '/mcp' };
  const args = teamCodexArgs(access);
  expect(args).toEqual(['-c', `mcp_servers.branchloom_team={url='${rpc.BRANCHLOOM_TEAM_URL}',bearer_token_env_var='BRANCHLOOM_TEAM_TOKEN'}`]);
  expect(JSON.stringify(args)).not.toContain(access.BRANCHLOOM_TEAM_TOKEN);
  expect(() => teamCodexArgs({ ...access, BRANCHLOOM_TEAM_URL: 'https://other.invalid' })).toThrow();
  const prompt = teamAgentContext(group, grant.cardId, false, true);
  expect(prompt).toContain('team_read');
  expect(prompt).toContain('team_post');
  expect(teamAgentContext(group, grant.cardId, true, true)).not.toMatch(/team_read|team_post|BRANCHLOOM_TEAM/);
  const send = async (method: string, params = {}) => (await post(rpc, { jsonrpc: '2.0', id: 5, method, params })).json();
  expect((await call(rpc)).status).toBe(405);
  expect((await send('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion).toBe('2025-06-18');
  expect((await post(rpc, { jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  expect((await send('tools/list')).result.tools.map((tool: { name: string }) => tool.name)).toEqual(['team_read', 'team_post']);
  const questionId = group.messages[0]!.id;
  const reply = await send('tools/call', { name: 'team_post', arguments: { kind: 'answer', replyTo: questionId, text: 'Use qty.' } });
  expect(reply.result.isError).toBe(false);
  expect(grant.post).toHaveBeenCalledOnce();
  const snapshot = JSON.parse((await send('tools/call', { name: 'team_read' })).result.content[0].text);
  expect(snapshot.messages.at(-1)).toMatchObject({ cardId: grant.cardId, text: 'Use qty.', replyTo: questionId });
  expect(JSON.stringify(snapshot)).not.toContain(grant.runId);
  bridge.revoke(grant.runId);
  expect((await post(rpc, { jsonrpc: '2.0', id: 7, method: 'tools/list' })).status).toBe(401);
});

it('projects only the current assignment and directs every read and write to the issuing run', async () => {
  const a = fixture(), b = fixture('Only visible to the second run.');
  expect(a.access.BRANCHLOOM_TEAM_URL).toMatch(/^http:\/\/127\.0\.0\.1:\d+\/v1\/coordination$/);
  expect(a.access.BRANCHLOOM_TEAM_TOKEN).not.toBe(b.access.BRANCHLOOM_TEAM_TOKEN);
  Object.assign(a.group, { privateNotes: 'PRIVATE_NOTES' });
  Object.assign(a.group.cards[0]!, { description: 'PRIVATE_BRIEF' });
  Object.assign(a.group.messages[0]!, { transcript: 'PRIVATE_OUTPUT' });
  const response = await call(a.access);
  expect(response.status).toBe(200);
  expect(response.headers.get('cache-control')).toBe('no-store');
  const snapshot = await response.json();
  expect(snapshot).toMatchObject({ revision: 1, yourCard: a.grant.cardId, agreement: a.group.agreement,
    messages: [{ id: a.group.messages[0]!.id, text: 'Which property?' }] });
  const answer = { kind: 'answer', replyTo: a.group.messages[0]!.id, mutationId: randomUUID(), text: 'Use id.' };
  const posted = await post(a.access, answer);
  expect(posted.status).toBe(200);
  expect((await posted.json()).messages.at(-1)).toMatchObject({ cardId: a.grant.cardId, kind: 'answer', text: 'Use id.' });
  expect(a.grant.post).toHaveBeenCalledWith(answer);
  expect(b.grant.post).not.toHaveBeenCalled();
  expect(b.grant.read).not.toHaveBeenCalled();
  const agentInput = JSON.stringify(snapshot) + teamAgentContext(a.group, a.grant.cardId);
  for (const hidden of ['PRIVATE_', a.group.id, a.group.messages[0]!.runId, a.grant.runId, a.access.BRANCHLOOM_TEAM_TOKEN,
    b.access.BRANCHLOOM_TEAM_TOKEN, b.group.agreement]) expect(agentInput).not.toContain(hidden);
  expect((await (await call(b.access)).json()).messages).toHaveLength(1);
});

it('keeps older unanswered peer questions with their reply IDs alongside the three most recent short excerpts', async () => {
  const { group, grant, access } = fixture();
  const question = group.messages[0]!;
  for (let i = 1; i <= 5; i++) {
    group.messages.push({ ...question, id: randomUUID(), kind: 'note', text: 'Note ' + i + ' ' + 'x'.repeat(230) + ' END' });
  }
  const prompt = teamAgentContext(group, grant.cardId);
  expect(prompt).toContain(question.id);
  expect(prompt).toContain(question.text);
  expect(prompt).toContain('Note 3');
  expect(prompt).toContain('Note 5');
  expect(prompt).not.toMatch(/Note [12]| END/);
  const history = await (await call(access)).json();
  expect(history.messages).toHaveLength(6);
  expect(history.messages[5].text).toContain(' END');
  await post(access, { mutationId: randomUUID(), kind: 'answer', replyTo: question.id, text: 'Use id.' });
  expect(teamAgentContext(group, grant.cardId)).not.toContain(question.text);
});

it('rejects unauthenticated, browser, unsupported and malformed requests before reaching a grant callback', async () => {
  const { access, grant } = fixture();
  const url = access.BRANCHLOOM_TEAM_URL;
  expect((await fetch(url)).status).toBe(401);
  expect((await call({ ...access, BRANCHLOOM_TEAM_TOKEN: 'z'.repeat(43) })).status).toBe(401);
  expect((await call(access, { headers: { Origin: 'https://example.invalid' } })).status).toBe(403);
  expect((await call(access, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(403);
  expect((await call({ ...access, BRANCHLOOM_TEAM_URL: url + '?cardId=' + randomUUID() })).status).toBe(403);
  expect((await call(access, { method: 'DELETE' })).status).toBe(405);
  expect((await call(access, { method: 'POST', body: 'text' })).status).toBe(415);
  expect((await call(access, { method: 'POST', body: '{', headers: { 'Content-Type': 'application/json' } })).status).toBe(400);
  const valid = { mutationId: randomUUID(), kind: 'note', text: 'Draft ready.' };
  for (const change of [{ runId: grant.runId }, { cardId: grant.cardId }, { mutationId: 'invalid' }, { kind: 'approve' },
    { kind: 'answer' }, { kind: 'answer', replyTo: 1 }, { replyTo: randomUUID() }, { text: '' },
    { text: '   ' }, { text: 'x'.repeat(481) }, { text: 'y'.repeat(4_097) }, { text: access.BRANCHLOOM_TEAM_TOKEN },
    { text: privatePathFixture }, { text: 'password=synthetic' }, { text: 'Bad\u0000control' }]) {
    const response = await post(access, { ...valid, ...change });
    expect(response.status).toBe(400);
    expect(await response.text()).not.toContain(access.BRANCHLOOM_TEAM_TOKEN);
  }
  expect(grant.read).not.toHaveBeenCalled();
  expect(grant.post).not.toHaveBeenCalled();
});

it('revokes previous tokens, suppresses late replies and denies all further access after a run ends', async () => {
  const { access, grant, group } = fixture();
  const replacement = bridge.authorize(grant);
  expect((await call(access)).status).toBe(401);
  let release!: () => void, entered!: () => void;
  const started = new Promise<void>((resolve) => { entered = resolve; });
  const waiting = new Promise<void>((resolve) => { release = resolve; });
  grant.read.mockImplementationOnce(async () => { entered(); await waiting; return group; });
  const late = call(replacement);
  await started;
  bridge.revoke(grant.runId);
  release();
  const denied = await late;
  expect(denied.status).toBe(401);
  expect(await denied.text()).not.toContain(group.agreement);
  expect((await call(replacement)).status).toBe(401);
  expect((await post(replacement, { mutationId: randomUUID(), kind: 'note', text: 'Too late' })).status).toBe(401);
  expect(grant.post).not.toHaveBeenCalled();
  bridge.close();
  expect(bridge.available).toBe(false);
  expect(() => bridge.authorize(grant)).toThrow();
  expect(NO_TEAM_AGENT_ACCESS).toEqual({ BRANCHLOOM_TEAM_URL: '', BRANCHLOOM_TEAM_TOKEN: '' });
});

it('returns generic errors when rights, revision or scope change and never echoes private exception data', async () => {
  const { access, grant, group } = fixture();
  const privateError = new Error('PRIVATE_EXCEPTION ' + access.BRANCHLOOM_TEAM_TOKEN);
  grant.read.mockRejectedValueOnce(privateError);
  grant.post.mockRejectedValueOnce(privateError);
  for (const response of [await call(access), await post(access, { kind: 'note', mutationId: randomUUID(), text: 'Update' })]) {
    expect(response.status).toBe(409);
    const body = await response.text();
    expect(body).not.toMatch(/PRIVATE_EXCEPTION|Bearer|BRANCHLOOM_TEAM/);
    expect(body).not.toContain(access.BRANCHLOOM_TEAM_TOKEN);
  }
  const question = group.messages[0]!;
  for (const invalid of [null, { ...group, stale: true }, { ...group, revision: group.revision + 1 },
    { ...group, id: randomUUID() }, { ...group, cards: group.cards.map((card) => ({ ...card, id: randomUUID() })) },
    { ...group, cards: [group.cards[0]!, group.cards[0]!] },
    { ...group, cards: group.cards.map((card) => ({ ...card, active: false })) },
    { ...group, messages: [question, question] },
    { ...group, messages: [{ ...question, text: 'password=synthetic' }] },
    { ...group, messages: [{ ...question, createdAt: 'not-a-date' }] },
    { ...group, messages: [{ ...question, kind: 'answer' as const, replyTo: randomUUID() }] },
    { ...group, agreement: privatePathFixture }]) {
    grant.read.mockResolvedValueOnce(invalid);
    const response = await call(access);
    expect(response.status).toBe(409);
    expect(await response.text()).not.toContain(group.agreement);
  }
});

it('bounds requests independently per run', async () => {
  const first = fixture(), second = fixture();
  for (let i = 0; i < 40; i++) expect((await call(first.access)).status).toBe(200);
  expect((await call(first.access)).status).toBe(429);
  expect(first.grant.read).toHaveBeenCalledTimes(40);
  expect((await call(second.access)).status).toBe(200);
});
