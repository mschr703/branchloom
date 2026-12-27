import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi, onTestFinished } from 'vitest';
import { readRojoSelection, RojoPreview } from '../../src/main/rojo-preview';

async function fixture() {
  const local = await mkdtemp(join(tmpdir(), 'rojo-preview-test-'));
  onTestFinished(() => rm(local, { recursive: true, force: true, maxRetries: 5 }));
  const file = join(local, 'Menu.luau');
  await writeFile(file, 'return { cost = 0 }');
  return { file, local };
}

it('only snapshots bounded, named modules and rejects duplicates and executable scripts', async () => {
  const { file, local } = await fixture();
  expect([...await readRojoSelection([file])]).toEqual([['Menu', 'return { cost = 0 }']]);
  for (const name of ['Menu.server.lua', 'Menu.client.luau', 'default.project.json', '.luau', 'menu.lua']) {
    await expect(readRojoSelection([file, join(local, name)])).rejects.toThrow('name');
  }
  await expect(readRojoSelection(Array(33).fill(file))).rejects.toThrow('selection');
  await writeFile(file, Buffer.alloc(260 * 1024));
  await expect(readRojoSelection([file])).rejects.toThrow('size');
  await writeFile(file, 'return "a"\0');
  await expect(readRojoSelection([file])).rejects.toThrow('invalid');
});

it('cancels selection or confirmation without starting, and rejects an unverified runtime', async () => {
  const { file } = await fixture();
  const confirm = vi.fn(async () => false);
  const choose = vi.fn(async () => [file]);
  const server = new RojoPreview(file, choose, confirm);
  choose.mockResolvedValueOnce([]);
  await server.start();
  expect(confirm).not.toHaveBeenCalled();
  await server.start();
  expect(confirm).toHaveBeenCalledWith(['Menu'], expect.stringMatching(/^Branchloom_[0-9a-f]{32}$/));
  expect(server.current()).toBeUndefined();
  confirm.mockResolvedValueOnce(true);
  await expect(server.start()).rejects.toThrow('changed');
  expect(server.current()).toBeUndefined();
});

it('honors stop and excludes overlapping requests while a dialog is open', async () => {
  const { file } = await fixture();
  const choose = vi.fn(async () => [file]);
  const confirm = vi.fn(async () => true);
  const server = new RojoPreview(file, choose, confirm);
  const pending = server.start();
  void server.start();
  server.stop();
  await pending;
  expect(choose).toHaveBeenCalledOnce();
  expect(confirm).not.toHaveBeenCalled();
  expect(server.current()).toBeUndefined();
});
