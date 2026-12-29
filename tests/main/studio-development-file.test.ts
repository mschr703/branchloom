import { constants, copyFileSync, cpSync, existsSync, linkSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, statSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { copyFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { removeFolder } from '../../src/main/remove-folder';
import { createStudioDevelopmentFile, studioDevelopmentFile } from '../../src/main/studio-development-file';

vi.mock('node:fs/promises', async load => {
  const fs = await load<typeof import('node:fs/promises')>();
  return { ...fs, copyFile: vi.fn(fs.copyFile) };
});

const scratch: string[] = [];
afterEach(() => {
  vi.mocked(copyFile).mockReset();
  for (const dir of scratch.splice(0)) removeFolder(dir);
});

function fixture(name = 'Café Garden.rbxl') {
  const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'branchloom-studio-development-')));
  scratch.push(dir);
  const root = join(dir, 'data', 'games'), source = join(dir, name);
  const original = Buffer.from([0, 1, 200, 255, 0, 64]);
  writeFileSync(source, original);
  const create = (project = 'game') => createStudioDevelopmentFile(root, project, source);
  const find = (identity: string, project = 'game') => studioDevelopmentFile(root, project, identity);
  return { dir, root, source, original, create, find };
}

it.each(['Café Garden.rbxl', 'Café Garden.RBXLX'])('makes independent copies of %s and accepts an ordinary Studio save after a restart', async name => {
  const { dir, root, create, find, original, source } = fixture(name);
  const [first, second] = await Promise.all([create(), create()]);
  expect(isAbsolute(first)).toBe(true);
  expect(basename(first)).toContain('Café-Garden');
  expect(first.endsWith(name.endsWith('X') ? '.rbxlx' : '.rbxl')).toBe(true);
  expect(basename(second)).not.toBe(basename(first));
  expect(readFileSync(first)).toEqual(original);
  expect(statSync(first).nlink).toBe(1);
  expect(find(first)).toBe(first);
  expect(find(basename(first))).toBe(first);
  expect(find(first, 'other')).toBeNull();
  expect(find(source)).toBeNull();
  const newer = join(dir, 'studio-save');
  writeFileSync(newer, 'saved by Studio');
  renameSync(newer, first);
  vi.resetModules();
  const reopened = await import('../../src/main/studio-development-file.js');
  expect(reopened.studioDevelopmentFile(root, 'game', basename(first))).toBe(first);
  expect(readFileSync(source)).toEqual(original);
  expect(readFileSync(second)).toEqual(original);
});

it('binds personal copies to their project and keeps older team receipts separate', async () => {
  const { root, create, source, original } = fixture();
  const personal = await createStudioDevelopmentFile(root, 'game', source, { shared: false });
  const team = await create();
  for (const id of [personal, basename(personal)]) {
    expect(studioDevelopmentFile(root, 'game', id, false)).toBe(personal);
    expect(studioDevelopmentFile(root, 'game', id)).toBeNull();
    expect(studioDevelopmentFile(root, 'other', id, false)).toBeNull();
  }
  expect(studioDevelopmentFile(root, 'game', team, false)).toBeNull();
  expect(studioDevelopmentFile(root, 'game', team)).toBe(team);
  expect(studioDevelopmentFile(root, 'game', source, false)).toBeNull();
  writeFileSync(personal, 'independent changes');
  expect(readFileSync(source)).toEqual(original);
  expect(readFileSync(team)).toEqual(original);
});

it('does not issue a receipt if the project changes during the picker or file copy', async () => {
  const { root, source, original } = fixture();
  let active = false, candidate = '';
  const make = () => createStudioDevelopmentFile(root, 'game', source, { shared: false, current: () => active });
  await expect(make()).rejects.toThrow();
  expect(existsSync(root)).toBe(false);
  active = true;
  vi.mocked(copyFile).mockImplementationOnce(async (from, to, flags) => {
    candidate = String(to);
    copyFileSync(from, to, flags);
    active = false;
  });
  await expect(make()).rejects.toThrow();
  expect(candidate).not.toBe('');
  expect(studioDevelopmentFile(root, 'game', candidate, false)).toBeNull();
  expect(studioDevelopmentFile(root, 'game', candidate)).toBeNull();
  expect(readFileSync(source)).toEqual(original);
});

it('binds the project and the complete path without interpreting project IDs or searching by basename', async () => {
  const { dir, root, create, find } = fixture();
  const project = '../../elsewhere', copy = await create(project), name = basename(copy);
  expect(relative(root, copy).startsWith('..')).toBe(false);
  expect(copy).not.toContain('elsewhere');
  expect(find(name, project)).toBe(copy);
  expect(find(name)).toBeNull();
  const other = join(dir, name);
  copyFileSync(copy, other);
  for (const identity of [other, 'file:' + name, '.' + sep + name, '..' + sep + name, dirname(copy) + sep + '..' + sep + basename(dirname(copy)) + sep + name])
    expect(find(identity, project)).toBeNull();
  const impostor = join(dir, 'impostor');
  cpSync(root, impostor, { recursive: true });
  expect(studioDevelopmentFile(impostor, project, name)).toBeNull();
});

it('cannot overwrite a file created at the destination between directory creation and copying', async () => {
  const { create, find, source, original } = fixture();
  let conflict = '';
  vi.mocked(copyFile).mockImplementationOnce(async (from, to, flags) => {
    conflict = String(to);
    writeFileSync(conflict, 'already there', { flag: 'wx' });
    copyFileSync(from, to, flags);
  });
  await expect(create()).rejects.toThrow();
  expect(readFileSync(conflict, 'utf8')).toBe('already there');
  expect(find(conflict)).toBeNull();
  expect(readFileSync(source)).toEqual(original);
});

it('does not mark a copy as ready when the source changed while it was being copied', async () => {
  const { create, find, source } = fixture();
  let stale = '';
  vi.mocked(copyFile).mockImplementationOnce(async (from, to, flags) => {
    stale = String(to);
    copyFileSync(from, to, flags);
    writeFileSync(source, 'a newer manual save');
  });
  await expect(create()).rejects.toThrow();
  expect(readFileSync(source, 'utf8')).toBe('a newer manual save');
  expect(find(basename(stale))).toBeNull();
});

it('never accepts a partial copy or a hand-made file even with the expected name', async () => {
  const { create, find, source, original } = fixture();
  let partial = '';
  vi.mocked(copyFile).mockImplementationOnce(async (_from, to, flags) => {
    expect(flags).toBe(constants.COPYFILE_EXCL);
    partial = String(to);
    writeFileSync(partial, 'half', { flag: 'wx' });
    expect(find(basename(partial))).toBeNull();
    throw new Error('disk full');
  });
  await expect(create()).rejects.toThrow('disk full');
  expect(find(partial)).toBeNull();
  writeFileSync(partial, original);
  expect(find(basename(partial))).toBeNull();
  expect(readFileSync(source)).toEqual(original);
});

it('refuses a link to the original, a linked source and a redirected development folder', async () => {
  const { dir, root, source, create, find, original } = fixture();
  const copy = await create();
  unlinkSync(copy);
  linkSync(source, copy);
  expect(find(copy)).toBeNull();
  await expect(create()).rejects.toThrow();
  unlinkSync(copy);
  const clean = await create();
  const moved = join(dir, 'moved');
  renameSync(dirname(clean), moved);
  symlinkSync(moved, dirname(clean), 'junction');
  expect(find(basename(clean))).toBeNull();
  const redirected = join(dir, 'linked'), outside = join(dir, 'elsewhere');
  mkdirSync(outside);
  copyFileSync(source, join(outside, basename(source)));
  symlinkSync(outside, redirected, 'junction');
  await expect(createStudioDevelopmentFile(root, 'game', join(redirected, basename(source)))).rejects.toThrow();
  await expect(createStudioDevelopmentFile(join(redirected, 'nested'), 'game', source)).rejects.toThrow();
  expect(existsSync(join(outside, 'nested'))).toBe(false);
  expect(readFileSync(source)).toEqual(original);
});

it('rejects empty games, directories, relative paths and files with other extensions', async () => {
  const { dir, root, source, create } = fixture('not-a-game.rbxl.zip');
  await expect(create()).rejects.toThrow();
  const empty = join(dir, 'empty.rbxl'), folder = join(dir, 'directory.rbxlx');
  writeFileSync(empty, '');
  mkdirSync(folder);
  for (const path of [empty, folder, basename(source), 'game.rbxl'])
    await expect(createStudioDevelopmentFile(root, 'game', path)).rejects.toThrow();
  await expect(createStudioDevelopmentFile('relative', 'game', source)).rejects.toThrow();
  expect(existsSync(root)).toBe(false);
});
