import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { findStudio, StudioClient } from '../../src/main/roblox-studio-client';
import { studioStandIn } from './roblox-studio-stand-in';

const connect = (command: ConstructorParameters<typeof StudioClient>[0]) => {
  const client = new StudioClient(command);
  onTestFinished(() => client.close());
  return client;
};

it('finds the connection next to Roblox Studio and only where Studio exists', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-find-studio-'));
  onTestFinished(() => removeFolder(root));
  expect(findStudio('linux', { HOME: root })).toBe('unsupported');
  expect(findStudio('win32', { LOCALAPPDATA: root })).toBe('missing');
  expect(findStudio('win32', {})).toBe('missing');
  mkdirSync(join(root, 'Roblox'));
  const launcher = join(root, 'Roblox', 'mcp.bat'), named = (version: string) => writeFileSync(launcher, `@echo off\r\n"%LOCALAPPDATA%\\Roblox\\Versions\\${version}\\StudioMCP.exe"\r\n`);
  named('version-0123456789abcdef');
  expect(findStudio('win32', { LOCALAPPDATA: root })).toBe('missing');
  const folder = join(root, 'Roblox', 'Versions', 'version-0123456789abcdef');
  mkdirSync(folder, { recursive: true });
  writeFileSync(join(folder, 'StudioMCP.exe'), '');
  // Only the version is read. No shell runs, so nothing is left behind when the connection ends.
  expect(findStudio('win32', { LOCALAPPDATA: root })).toEqual({ executable: join(realpathSync.native(root), 'Roblox', 'Versions', 'version-0123456789abcdef', 'StudioMCP.exe'), args: [], cwd: join(realpathSync.native(root), 'Roblox', 'Versions', 'version-0123456789abcdef') });
  named('..');
  expect(findStudio('win32', { LOCALAPPDATA: root })).toBe('missing');
  mkdirSync(join(root, 'Applications/RobloxStudio.app/Contents/MacOS'), { recursive: true });
  writeFileSync(join(root, 'Applications/RobloxStudio.app/Contents/MacOS/StudioMCP'), '');
  expect(findStudio('darwin', { HOME: root })).toMatchObject({ args: [], executable: join(root, 'Applications/RobloxStudio.app/Contents/MacOS/StudioMCP') });
});

it('lists tools and calls them, also several at once', async () => {
  const studio = studioStandIn(), client = connect(studio.command);
  expect((await client.tools()).map(tool => tool.name)).toContain('multi_edit');
  const answers = await Promise.all([client.call('list_roblox_studios', {}), client.call('get_console_output', { studio_id: 'studio-1' }), client.call('get_console_output', { studio_id: 'other' })]);
  expect(JSON.parse(answers[0].content[0]!.text!).studios[0].name).toBe('Synthetic Garden');
  expect(answers[1].content[0]!.text).toBe('get_console_output done in Synthetic Garden');
  expect(answers[2].isError).toBe(true);
});

it('keeps every call and every change while the test and the stand-in write at the same time', async () => {
  const studio = studioStandIn(), client = connect(studio.command), rounds = 100;
  await client.tools();
  const calls = Promise.allSettled(Array.from({ length: rounds }, () => client.call('get_console_output', { studio_id: 'studio-1' })));
  for (let round = 1; round <= rounds; round++) {
    studio.change({ gameId: String(round) });
    await new Promise(done => setImmediate(done));
    expect(studio.read().gameId).toBe(String(round));
  }
  expect((await calls).filter(call => call.status === 'rejected')).toEqual([]);
  expect(studio.calls()).toHaveLength(rounds);
});

it('gives up on a call that gets no answer, on a run that ended and on a program that is gone', async () => {
  const studio = studioStandIn(), client = connect(studio.command);
  studio.change({ silent: ['get_console_output'] });
  await expect(client.call('get_console_output', { studio_id: 'studio-1' }, 50)).rejects.toThrow('did not answer in time');
  const run = new AbortController(), call = client.call('get_console_output', { studio_id: 'studio-1' }, 30_000, run.signal);
  run.abort();
  await expect(call).rejects.toThrow('The run has ended.');
  // Still usable afterwards.
  expect((await client.call('execute_luau', { studio_id: 'studio-1' })).content[0]!.text).toContain('execute_luau done');
  client.close();
  expect(client.open).toBe(false);
  await expect(client.call('execute_luau', {})).rejects.toThrow('has ended');
  const gone = connect({ executable: join(studio.root, 'missing-program'), args: [], cwd: studio.root });
  await expect(gone.tools()).rejects.toThrow('has ended');
  const quits = connect({ executable: process.execPath, args: ['-e', 'process.exit(3)'], cwd: studio.root });
  await expect(quits.tools()).rejects.toThrow('has ended');
});
