import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { OwnFiles, readOwnFile } from '../../src/main/creation-own-files';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';

const A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', TEAM = { workspaceId: A, expectedMemberId: B };
const ogg = Buffer.from('OggS and the rest'), png = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from('rest')]);
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-own-files-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const path = join(root, 'Beispielprojekt');
  mkdirSync(path);
  return { root, store, files: new OwnFiles(store), projectId: store.createProject({ name: 'Beispielprojekt', path }).id, write: (name: string, content: string | Buffer) => { const file = join(root, name); writeFileSync(file, content); return file; } };
}

it.each([['Bumm.ogg', ogg, 'sound'], ['Münze.PNG', png, 'picture'], ['foto.jpeg', Buffer.from([0xff, 0xd8, 0xff, 1]), 'picture'], ['x.webp', Buffer.from('RIFF1234WEBPVP8 '), 'picture'], ['x.wav', Buffer.from('RIFF1234WAVEfmt '), 'sound'], ['x.flac', Buffer.from('fLaC1'), 'sound'],
  ['x.mp3', Buffer.from('ID3 1'), 'sound'], ['y.mp3', Buffer.from([0xff, 0xfb, 0x90]), 'sound'], ['x.glb', Buffer.from('glTF1'), 'model'], ['x.fbx', Buffer.from('Kaydara FBX Binary'), 'model'], ['x.obj', Buffer.from('# Truhe\nv 0 0 0\n'), 'model'], ['x.rbxm', Buffer.from('<roblox!1'), 'model'],
  ['x.rbxmx', Buffer.from('<roblox xml'), 'model'], ['x.blend', Buffer.from('BLENDER-v'), 'model'], ['y.blend', Buffer.from([0x28, 0xb5, 0x2f, 0xfd]), 'model'], ['z.fbx', Buffer.from('; FBX 7.4.0 project file'), 'model']] as const)('knows what %s is', async (name, content, kind) => {
  const f = fixture(), read = await readOwnFile(f.write(name, content));
  expect(read).toMatchObject({ kind, bytes: content, file: { file: name, size: content.length, sha256: expect.stringMatching(/^[0-9a-f]{64}$/) } });
});

it('takes nothing whose content is not what its name says', async () => {
  const f = fixture();
  for (const [name, content] of [['x.png', ogg], ['x.ogg', png], ['x.glb', 'MZ'], ['x.obj', Buffer.from([0, 1, 2])], ['x.mp3', 'text']] as const) await expect(readOwnFile(f.write(name, content))).rejects.toThrow('Der Inhalt passt nicht zur Endung der Datei.');
  for (const name of ['x.exe', 'x.zip', 'x', 'x.gif']) await expect(readOwnFile(f.write(name, 'text'))).rejects.toThrow('Diese Art von Datei geht hier nicht.');
  await expect(readOwnFile(f.write('leer.ogg', ''))).rejects.toThrow('Die Datei ist leer.');
  await expect(readOwnFile(f.write('gross.ogg', Buffer.concat([ogg, Buffer.alloc(25 * 1024 * 1024)])))).rejects.toThrow('Die Datei ist größer als 25 MB.');
  mkdirSync(join(f.root, 'ordner.ogg'));
  await expect(readOwnFile(join(f.root, 'ordner.ogg'))).rejects.toThrow('Diese Art von Datei geht hier nicht.');
});

it('keeps a copy for as long as the project does', async () => {
  const f = fixture(), scope = { projectId: f.projectId }, sound = await readOwnFile(f.write('Bumm.ogg', ogg)), team = { projectId: A, team: TEAM };
  expect(f.files.path(scope, A, sound.file)).toBeNull();
  await f.files.keep(scope, A, sound);
  await f.files.keep(team, B, sound);
  const path = f.files.path(scope, A, sound.file)!;
  expect(readFileSync(path)).toEqual(ogg);
  // What another project keeps is no file of this one, and half a file is none.
  expect(f.files.path(scope, B, sound.file)).toBeNull();
  expect(f.files.path(scope, A, { ...sound.file, size: 3 })).toBeNull();
  f.files.keepOnly(scope, [A]);
  expect(existsSync(path)).toBe(true);
  f.files.keepOnly(scope, []);
  expect(existsSync(path)).toBe(false);
  expect(f.files.path(team, B, sound.file)).not.toBeNull();
  // A project that is gone leaves its files to the next start of the app.
  await f.files.keep(scope, A, sound);
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(f.projectId);
  f.files.sweep();
  expect(readdirSync(join(path, '..'))).toEqual([`${B}.ogg`]);
});
