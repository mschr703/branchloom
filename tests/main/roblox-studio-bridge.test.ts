import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { RobloxStudio, setProjectStudio } from '../../src/main/roblox-studio';
import { RobloxStudioBridge, studioServers } from '../../src/main/roblox-studio-bridge';
import { StudioStore } from '../../src/main/store';
import { studioStandIn } from './roblox-studio-stand-in';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-studio-bridge-'));
  onTestFinished(() => removeFolder(root));
  mkdirSync(join(root, 'garden'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => store.close());
  const project = store.createProject({ name: 'Garden', path: join(root, 'garden') }), outside = studioStandIn();
  setProjectStudio(store.db, { projectId: project.id, shared: false, place: { key: 'place:4711', name: 'Synthetic Garden' } });
  const studio = new RobloxStudio(store.db, { find: () => outside.command, onChange: () => {}, wanted: () => false, backups: root, settle: 0 }), bridge = new RobloxStudioBridge(studio);
  onTestFinished(() => { bridge.close(); studio.dispose(); });
  await studio.look();
  await bridge.start();
  const access = bridge.begin({ id: 'run', projectId: project.id, title: 'Tische' });
  const send = (message: unknown, headers: Record<string, string> = {}, method = 'POST') => fetch(access.BRANCHLOOM_STUDIO_URL, { method,
    headers: { authorization: `Bearer ${access.BRANCHLOOM_STUDIO_TOKEN}`, 'content-type': 'application/json', ...headers }, ...(method === 'POST' && { body: typeof message === 'string' ? message : JSON.stringify(message) }) });
  const ask = async (method: string, params: object = {}) => (await (await send({ jsonrpc: '2.0', id: 1, method, params })).json()) as { result?: any; error?: { message: string } };
  return { bridge, outside, access, send, ask };
}

it('speaks the protocol and hands over what Studio answers', async () => {
  const f = await fixture();
  expect((await f.ask('initialize', { protocolVersion: '2025-06-18' })).result.protocolVersion).toBe('2025-06-18');
  expect((await f.send({ jsonrpc: '2.0', method: 'notifications/initialized' })).status).toBe(202);
  expect((await f.ask('ping')).result).toEqual({});
  expect((await f.ask('tools/list')).result.tools.map((tool: { name: string }) => tool.name)).toContain('multi_edit');
  expect((await f.ask('tools/call', { name: 'multi_edit', arguments: { file_path: 'game.X' } })).result.content[0].text).toBe('multi_edit done in Synthetic Garden');
  expect((await f.ask('tools/call', { name: 'close_place' })).result.isError).toBe(true);
  expect((await f.ask('resources/list')).error?.message).toBe('Not offered.');
});

it('begins its answer at once, because an agent gives up after a minute without a sign', async () => {
  const f = await fixture();
  f.outside.change({ silent: ['get_console_output'] });
  const message = (name: string) => ({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name } }), accept = { accept: 'application/json, text/event-stream' };
  const waiting = await f.send(message('get_console_output'), accept);
  expect(waiting.headers.get('content-type')).toBe('text/event-stream');
  const reader = waiting.body!.getReader();
  expect(new TextDecoder().decode((await reader.read()).value)).toMatch(/^: /);
  const finished = (await (await f.send(message('execute_luau'), accept)).text()).split('\n').find(line => line.startsWith('data: '))!;
  expect(JSON.parse(finished.slice(6))).toEqual({ jsonrpc: '2.0', id: 1, result: { content: [{ type: 'text', text: 'execute_luau done in Synthetic Garden' }], isError: false } });
  // The run ends while Studio still works on something.
  await f.bridge.finish('run');
  expect(new TextDecoder().decode((await reader.read()).value)).toContain('"isError":true');
});

it('answers only this run, only here and only until it ends', async () => {
  const f = await fixture(), message = { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'multi_edit', arguments: {} } };
  expect((await f.send(message, { authorization: 'Bearer wrong' })).status).toBe(401);
  // A web page in a browser on this computer.
  expect((await f.send(message, { origin: 'https://example.invalid' })).status).toBe(403);
  expect((await f.send(message, {}, 'GET')).status).toBe(405);
  expect((await f.send(message, { 'content-type': 'text/plain' })).status).toBe(415);
  expect((await f.send('{')).status).toBe(400);
  expect(f.outside.calls()).toEqual([]);
  await f.bridge.finish('run');
  expect((await f.send(message)).status).toBe(401);
  expect(f.outside.calls()).toEqual([]);
});

it('names neither address nor token in the file for Claude Code', async () => {
  const f = await fixture();
  expect(studioServers).not.toContain('127.0.0.1');
  expect(Object.values(f.access).every(value => !studioServers.includes(value))).toBe(true);
  expect(Object.keys(f.access).every(key => studioServers.includes(`\${${key}}`))).toBe(true);
});
