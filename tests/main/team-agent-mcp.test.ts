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
  expect(Object.keys(tools[0]!.inputSchema.properties)).toEqual([]);
  expect(Object.keys(tools[1]!.inputSchema.properties).sort()).toEqual(['kind', 'mutationId', 'replyTo', 'text']);
  expect(tools[1]!.inputSchema.properties.text).toMatchObject({ maxLength: 480 });
  expect(exchange).not.toHaveBeenCalled();
  const result = await teamAgentRpc(request('tools/call', { name: 'team_read', _meta: { progressToken: 3 } }), exchange);
  expect(result).toEqual(success(view));
  expect(await teamAgentRpc(call('team_read', {}), exchange)).toEqual(success(view));
  expect(exchange.mock.calls).toEqual([[], []]);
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
