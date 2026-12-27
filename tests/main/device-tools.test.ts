import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi, onTestFinished } from 'vitest';
import { DeviceTools } from '../../src/main/device-tools';

async function fixture() {
  const local = await mkdtemp(join(tmpdir(), 'device-tools-'));
  onTestFinished(() => rm(local, { recursive: true, force: true, maxRetries: 5 }));
  const root = join(local, 'local-tools');
  const approve = vi.fn(async () => true);
  const show = vi.fn();
  const load = vi.fn(async () => new Response('wrong contents'));
  const api = new DeviceTools(root, approve, show, { LOCALAPPDATA: local, SystemRoot: local }, load);
  return { local, root, approve, show, load, api };
}

it('only inspects when asked and never accepts a URL or command as tool', async () => {
  const { api, load, approve } = await fixture();
  expect((await api.handle({ action: 'inspect' })).tools.map(t => t.id)).toEqual(['rojo', 'rojo-plugin', 'blender']);
  expect((await api.handle({ action: 'install', tool: 'unknown' } as never)).failure).toBe('failed');
  expect(load).not.toHaveBeenCalled();
  expect(approve).not.toHaveBeenCalled();
});

it.runIf(process.platform === 'win32' && process.arch === 'x64')('requires native consent and rejects changed downloads without installing or leaving the archive', async () => {
  const { api, root, load, approve } = await fixture();
  approve.mockResolvedValueOnce(false);
  expect((await api.handle({ action: 'install', tool: 'rojo' })).failure).toBe('cancelled');
  expect(load).not.toHaveBeenCalled();
  expect((await api.handle({ action: 'install', tool: 'rojo' })).failure).toBe('changed');
  expect(load).toHaveBeenCalledTimes(1);
  expect(await readdir(root)).toEqual([]);
});

it.runIf(process.platform === 'win32' && process.arch === 'x64')('never overwrites another Studio plugin', async () => {
  const { api, local, load } = await fixture();
  const folder = join(local, 'Roblox', 'Plugins'), path = join(folder, 'Rojo.rbxm');
  await mkdir(folder, { recursive: true });
  await writeFile(path, 'existing');
  const result = await api.handle({ action: 'install', tool: 'rojo-plugin' });
  expect(result.tools.find(t => t.id === 'rojo-plugin')?.state).toBe('conflict');
  expect(await readFile(path, 'utf8')).toBe('existing');
  expect(load).not.toHaveBeenCalled();
});

it.runIf(process.platform === 'win32' && process.arch === 'x64')('asks once for the exact selection and downloads nothing on cancellation', async () => {
  const { api, load, approve } = await fixture();
  approve.mockResolvedValueOnce(false);
  expect((await api.handle({ action: 'setup', tools: ['rojo','rojo-plugin'] })).failure).toBe('cancelled');
  expect(approve).toHaveBeenCalledWith([expect.objectContaining({ id: 'rojo' }), expect.objectContaining({ id: 'rojo-plugin' })]);
  expect((await api.handle({ action: 'setup', tools: ['rojo','rojo'] })).failure).toBe('failed');
  expect((await api.handle({ action: 'startRojo' })).failure).toBe('failed');
  expect(approve).toHaveBeenCalledOnce();
  expect(load).not.toHaveBeenCalled();
});
