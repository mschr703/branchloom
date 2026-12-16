import { randomUUID } from 'node:crypto';
import { expect, it, vi } from 'vitest';
import { teamAgentRpc } from '../../src/main/team-agent-mcp';

const request = (method: string, params: unknown = {}) => ({ jsonrpc: '2.0', id: 'test-1', method, params });
const call = (name: string, args: unknown) => request('tools/call', { name, arguments: args });
const view = { revision: 1, yourCard: randomUUID(), agreement: 'Use UTC.', cards: [], messages: [] };
const success = (data: unknown) => ({ jsonrpc: '2.0', id: 'test-1',
  result: { content: [{ type: 'text', text: JSON.stringify(data) }], isError: false } });

it('negotiates supported protocol versions, accepts initialization and pings without touching the team', async () => {
  const exchange = vi.fn();
  for (const protocolVersion of ['2025-03-26', '2025-06-18', '2025-11-25', '2026-01-01']) {
    const body = request('initialize', { protocolVersion, capabilities: { roots: {} }, clientInfo: { name: 'Test', version: '1' } });
    expect(await teamAgentRpc(body, exchange)).toEqual({ jsonrpc: '2.0', id: body.id, result: {
      protocolVersion: protocolVersion === '2026-01-01' ? '2025-11-25' : protocolVersion,
      capabilities: { tools: { listChanged: false } }, serverInfo: { name: 'branchloom-team', version: expect.any(String) },
    } });
  }
  expect(await teamAgentRpc({ jsonrpc: '2.0', method: 'notifications/initialized' }, exchange)).toBeUndefined();
  expect(await teamAgentRpc({ jsonrpc: '2.0', id: 0, method: 'ping' }, exchange))
    .toEqual({ jsonrpc: '2.0', id: 0, result: {} });
  expect(exchange).not.toHaveBeenCalled();
});

it('advertises only the two narrow tools and passes no client metadata to team_read', async () => {
  const exchange = vi.fn(async () => view);
  const listing = await teamAgentRpc(request('tools/list'), exchange) as {
    result: { tools: { name: string; inputSchema: { properties: Record<string, unknown>; additionalProperties: boolean } }[] };
  };
  const tools = listing.result.tools;
  expect(tools.map((tool) => tool.name)).toEqual(['team_read', 'team_post']);
  expect(tools.every((tool) => tool.inputSchema.additionalProperties === false)).toBe(true);
  expect(tools[0]!.inputSchema.properties).toEqual({ after: expect.objectContaining({ type: 'integer', minimum: 0, maximum: 20 }) });
  expect(tools[0]!.inputSchema.properties.after).toMatchObject({ description: expect.stringMatching(/task.*next.*full history/) });
  expect(Object.keys(tools[1]!.inputSchema.properties).sort()).toEqual(['kind', 'mutationId', 'replyTo', 'text']);
  expect(tools[1]!.inputSchema.properties.text).toMatchObject({ maxLength: 480 });
  expect(exchange).not.toHaveBeenCalled();
  const result = await teamAgentRpc(request('tools/call', { name: 'team_read', _meta: { progressToken: 3 } }), exchange);
  expect(result).toEqual(success(view));
  expect(await teamAgentRpc(call('team_read', {}), exchange)).toEqual(success(view));
  expect(exchange.mock.calls).toEqual([[], []]);
});

it('allows an explicit message offset only on a read, with full history still available', async () => {
  const exchange = vi.fn(async (_input?: unknown, _after?: number) => view);
  for (const after of [-1, 21, 0.1, null, false, undefined, '1', {}, []]) {
    expect(await teamAgentRpc(call('team_read', { after }), exchange)).toMatchObject({ error: { code: -32602 } });
  }
  for (const args of [call('team_post', { kind: 'note', text: 'Ready', after: 0 }),
    call('team_read', { after: 1, runId: randomUUID() })]) {
    expect(await teamAgentRpc(args, exchange)).toMatchObject({ error: { code: -32602 } });
  }
  expect(exchange).not.toHaveBeenCalled();
  for (const after of [0, 7, 20]) {
    expect(await teamAgentRpc(call('team_read', { after }), exchange)).toEqual(success(view));
    expect(exchange).toHaveBeenLastCalledWith(undefined, after);
  }
  expect(await teamAgentRpc(call('team_read', {}), exchange)).toEqual(success(view));
  expect(exchange).toHaveBeenLastCalledWith();
});

it('generates fresh mutation IDs, preserves a supplied retry ID and projects only validated message fields', async () => {
  const exchange = vi.fn(async (_message?: unknown) => view);
  for (const kind of ['note', 'question']) {
    const result = await teamAgentRpc(call('team_post', { kind, text: ' Use UTC.\r\nCheck JSON. ' }), exchange);
    expect(result).toEqual(success(view));
    expect(exchange).toHaveBeenLastCalledWith({ kind, text: 'Use UTC.\nCheck JSON.', mutationId: expect.stringMatching(
      /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/) });
  }
  const ids = exchange.mock.calls.map(([message]) => (message as { mutationId: string }).mutationId);
  expect(ids[0]).not.toBe(ids[1]);
  const answer = { kind: 'answer', replyTo: randomUUID(), text: 'x'.repeat(480), mutationId: randomUUID() };
  await teamAgentRpc(request('tools/call', { name: 'team_post', arguments: answer, _meta: { progressToken: 1 } }), exchange);
  expect(exchange).toHaveBeenLastCalledWith(answer);
});

it('rejects malformed or batched requests, invalid IDs and unadvertised methods without dispatch', async () => {
  const exchange = vi.fn();
  const write = call('team_post', { kind: 'note', text: 'Example' });
  for (const body of [null, [], [write], { ...write, jsonrpc: '1.0' }, { ...write, server: 'other' },
    { jsonrpc: '2.0', method: write.method, params: write.params },
    ...[null, true, {}, 3.14, Number.MAX_SAFE_INTEGER + 1, 'x'.repeat(180)].map((id) => ({ ...write, id }))]) {
    expect(await teamAgentRpc(body, exchange)).toMatchObject({ jsonrpc: '2.0', error: { code: -32600 } });
  }
  expect(await teamAgentRpc(request('resources/list'), exchange)).toMatchObject({ id: 'test-1', error: { code: -32601 } });
  expect(exchange).not.toHaveBeenCalled();
});

it('rejects scope overrides, approvals, malformed answers, secrets and unsupported arguments before exchange', async () => {
  const exchange = vi.fn();
  const note = { kind: 'note', text: 'Example' };
  const bad = [
    ...['server', 'token', 'scope', 'cardId', 'runId', 'credential', 'workspaceId', 'approve', 'deviceId']
      .map((key) => ({ ...note, [key]: randomUUID() })),
    {}, null, [], { ...note, kind: 'approval' }, { ...note, kind: 'answer' }, { ...note, replyTo: randomUUID() },
    { ...note, kind: 'answer', replyTo: 'invalid' }, { ...note, mutationId: null }, { ...note, mutationId: 'invalid' },
    ...['', ' ', 'x'.repeat(481), 'bad\x00', 'Bearer example', 'password=example', false].map((text) => ({ ...note, text })),
  ];
  for (const body of [...bad.map((args) => call('team_post', args)), call('team_read', { runId: randomUUID() }),
    call('team_approve', {}), request('tools/call', { name: 'team_post', arguments: note, token: 'example' }),
    request('tools/call', []), request('initialize', { protocolVersion: 1 })]) {
    const reply = await teamAgentRpc(body, exchange);
    expect(reply).toMatchObject({ id: 'test-1', error: { code: -32602 } });
    expect(JSON.stringify(reply)).not.toContain('example');
  }
  expect(exchange).not.toHaveBeenCalled();
});

it('keeps valid multilingual replies, bounds encoded size, and never returns exception details or retries writes', async () => {
  const large = { ...view, agreement: '約'.repeat(1_200),
    cards: Array.from({ length: 8 }, () => ({ id: randomUUID(), active: true, title: '圖'.repeat(160) })),
    messages: Array.from({ length: 20 }, () => ({ id: randomUUID(), text: '界'.repeat(480) })) };
  expect(Buffer.byteLength(JSON.stringify(large))).toBeGreaterThan(32 * 1024);
  expect(await teamAgentRpc(call('team_read', {}), async () => large)).toEqual(success(large));
  const circular: Record<string, unknown> = {};
  circular.nested = circular;
  for (const data of [null, circular, { agreement: '例'.repeat(23_000) }]) {
    const reply = await teamAgentRpc(call('team_read', {}), async () => data);
    expect(reply).toMatchObject({ result: { isError: true } });
    expect(Buffer.byteLength(JSON.stringify(reply))).toBeLessThan(512);
  }
  const exchange = vi.fn(async () => { throw new Error('private-details'); });
  const failed = await teamAgentRpc(call('team_post', { kind: 'note', text: 'Example' }), exchange);
  expect(failed).toMatchObject({ result: { isError: true } });
  expect(JSON.stringify(failed)).not.toContain('private-details');
  expect(exchange).toHaveBeenCalledTimes(1);
});

it('gives a stable retry ID after an uncertain post and never treats uncertainty as proof of publication', async () => {
  const exchange = vi.fn(async (_message?: unknown) => { throw new Error('PRIVATE_EXCEPTION'); });
  const args = { kind: 'note', text: 'Schema updated.' };
  const failed = await teamAgentRpc(call('team_post', args), exchange);
  const sent = exchange.mock.calls[0]![0] as { mutationId: string };
  expect(failed).toMatchObject({ result: { isError: true } });
  const serialized = JSON.stringify(failed);
  expect(serialized).toContain(sent.mutationId);
  expect(serialized).toMatch(/team_read.*mutationId/);
  expect(serialized).not.toContain('PRIVATE_EXCEPTION');
  await teamAgentRpc(call('team_post', { ...args, mutationId: sent.mutationId }), exchange);
  expect(exchange.mock.calls[1]).toEqual(exchange.mock.calls[0]);
  expect(exchange).toHaveBeenCalledTimes(2);
});

it('distinguishes known capacity errors from uncertain posts without exposing an arbitrary exception', async () => {
  for (const reason of ['Team coordination message limit reached.', 'Für diese Absprache sind bereits 20 Nachrichten gespeichert.']) {
    const result = await teamAgentRpc(call('team_post', { kind: 'question', text: 'Name?' }),
      async () => { throw new Error(reason); });
    expect(result).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(result)).toMatch(/limit.*team_read/i);
    expect(JSON.stringify(result)).not.toContain('mutationId');
  }
});

it('does not suggest replaying a post rejected for changed team state', async () => {
  const response = await teamAgentRpc(call('team_post', { kind: 'note', text: 'Example' }),
    async () => { throw new Error('Team coordination changed. Reload before retrying.'); });
  expect(response).toMatchObject({ result: { isError: true } });
  expect(JSON.stringify(response)).toContain('team_read');
  expect(JSON.stringify(response)).not.toContain('mutationId');
});

it('tells a worker to stop posting when the coordinator denies access, without replay or private details', async () => {
  for (const reason of [new Error('Team coordination is not permitted.'),
    Object.assign(new Error('PRIVATE_EXCEPTION'), { name: 'TeamRemoteAccessDeniedError' })]) {
    const response = await teamAgentRpc(call('team_post', { kind: 'note', text: 'Example' }), async () => { throw reason; });
    expect(response).toMatchObject({ result: { isError: true } });
    expect(JSON.stringify(response)).toMatch(/access denied/i);
    expect(JSON.stringify(response)).not.toMatch(/mutationId|PRIVATE_EXCEPTION/);
  }
});

it('never reflects private credentials passed as JSON-RPC IDs or as technical notes', async () => {
  const exchange = vi.fn();
  const token = 'a'.repeat(43);
  const response = await teamAgentRpc({ ...call('team_read', {}), id: token }, exchange);
  expect(response).toMatchObject({ id: null, error: { code: -32600 } });
  expect(JSON.stringify(response)).not.toContain(token);
  for (const text of ['Authorization: Basic ' + Buffer.from('demo:example').toString('base64'),
    'Cookie: sid=example', 'https://example.invalid/?X-Amz-Signature=example']) {
    const denied = await teamAgentRpc(call('team_post', { kind: 'note', text }), exchange);
    expect(denied).toMatchObject({ error: { code: -32602 } });
    expect(JSON.stringify(denied)).not.toContain('example');
  }
  expect(exchange).not.toHaveBeenCalled();
});
