import { randomUUID } from 'node:crypto';
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startCardCreations, startCreations } from '../../src/main/creation-files';
import { CreationService } from '../../src/main/creation-service';
import { changeCreations, projectCreations } from '../../src/main/creations';
import { DeviceExtensions } from '../../src/main/extensions';
import { setProjectStudio } from '../../src/main/roblox-studio';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { checkedCreations, type CreationsView } from '../../src/shared/creations';
import { robloxPage, robloxSearch, soundInLink } from '../../src/shared/roblox-sound';

const CARD = '44444444-4444-4444-8444-444444444444';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-roblox-sound-')), store = new StudioStore(join(root, 'studio.sqlite')), opened: string[] = [];
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id, scope = { projectId };
  const extensions = new DeviceExtensions(store);
  extensions.change({ id: 'studio-models', version: '1.0.0', action: 'install' });
  setProjectStudio(store.db, { projectId, shared: false, place: { key: 'place:1', name: 'Garden' } });
  const service = new CreationService({ store, extensions, remote: {} as never, owner: async () => null, raster: async () => Buffer.from('png'), browse: async url => { opened.push(url); } });
  const call = (input: object): Promise<CreationsView> => service.handle({ ...scope, ...input } as never);
  return { root, store, scope, extensions, service, call, opened, card: (title: string) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id };
}

it('reads the number of a sound from every address Roblox gives it', () => {
  const id = '9112854440';
  for (const link of [`https://create.roblox.com/store/asset/${id}/Big-Explosion`, `create.roblox.com/store/asset/${id}?viewFromStudio=true`, `https://create.roblox.com/marketplace/asset/${id}`, `https://create.roblox.com/dashboard/creations/store/${id}/configure`,
    `https://www.roblox.com/library/${id}/Big-Explosion`, `http://www.roblox.com/asset/?id=${id}`, `rbxassetid://${id}`, `  ${id}\n`]) expect(soundInLink(link)?.id).toBe(id);
  expect(soundInLink(`https://create.roblox.com/store/asset/${id}/Big-Explosion%20%26%20Echo_2`)?.name).toBe('Big Explosion & Echo 2');
  expect([soundInLink(id)?.name, soundInLink(`https://create.roblox.com/dashboard/creations/store/${id}/configure`)?.name]).toEqual([undefined, undefined]);
  expect(soundInLink(`https://create.roblox.com/store/asset/${id}/%E0%A4%A`)).toEqual({ id });
  // A game, a person or another website is no sound.
  for (const link of ['', 'Explosion', '12', '0123456', '1'.repeat(20), `https://www.roblox.com/games/${id}/Garden`, `https://www.roblox.com/users/${id}/profile`, `https://roblox.com.example.org/store/asset/${id}`, `https://example.org/?x=create.roblox.com/store/asset/${id}`, `https://notroblox.com/store/asset/${id}`, `https://someone@create.roblox.com/store/asset/${id}`, `ftp://create.roblox.com/store/asset/${id}`, `https://create.roblox.com@example.org/store/asset/${id}`])
    expect(soundInLink(link)).toBeUndefined();
});

it('only adds or searches with an enabled extension for this game, and keeps saved links usable', async () => {
  const f = fixture(), cardId = f.card('River');
  const { collection, robloxSounds } = await f.call({ action: 'addSound', link: '9112854440', cardId });
  expect(robloxSounds).toBe(true);
  expect((await f.service.card({ ...f.scope, cardId })).robloxSounds).toBe(true);
  for (const action of ['disable', 'remove'] as const) {
    f.extensions.change({ action, id: 'studio-models', version: '1.0.0' });
    expect((await f.call({ action: 'read' })).robloxSounds).toBeUndefined();
    expect((await f.service.card({ ...f.scope, cardId })).robloxSounds).toBeUndefined();
    await expect(f.call({ action: 'searchSounds', words: 'River' })).rejects.toThrow('Studio Models');
    await expect(f.call({ action: 'addSound', link: '9112854441' })).rejects.toThrow('Studio Models');
  }
  f.extensions.change({ action: 'install', id: 'studio-models', version: '1.0.0' });
  setProjectStudio(f.store.db, { ...f.scope, shared: false, place: null });
  await expect(f.call({ action: 'searchSounds', words: 'River' })).rejects.toThrow('Studio Models');
  expect((await f.call({ action: 'openSound', creationId: collection[0]!.id })).collection).toEqual(collection);
  expect(f.opened).toEqual([robloxPage('9112854440')]);
});

it('opens the collection of Roblox with the words, and the page of one sound', async () => {
  const f = fixture();
  expect(robloxSearch('Explosion, kurz & laut')).toBe('https://create.roblox.com/store/audio?keyword=Explosion%2C%20kurz%20%26%20laut');
  await f.call({ action: 'searchSounds', words: ' Explosion \n kurz ' });
  await expect(f.call({ action: 'searchSounds', words: '  ' })).rejects.toThrow('Schreib zuerst, was du brauchst.');
  await expect(f.call({ action: 'searchSounds', words: `ghp_${'a1B2'.repeat(9)}` })).rejects.toThrow('Wunsch');
  const { collection: [sound] } = await f.call({ action: 'addSound', link: '9112854440', name: '' });
  await f.call({ action: 'openSound', creationId: sound!.id });
  expect(f.opened).toEqual([robloxSearch('Explosion kurz'), robloxPage('9112854440')]);
  await expect(f.call({ action: 'openSound', creationId: randomUUID() })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('takes a sound of Roblox by its address and gives it to the card that needs it', async () => {
  const f = fixture(), cardId = f.card('Boss bauen'), { needId } = await f.service.card({ ...f.scope, cardId, change: { action: 'addNeed', kind: 'sound', name: 'Explosion', wait: true } });
  const link = 'https://create.roblox.com/store/asset/9112854440/Big-Explosion';
  await expect(f.call({ action: 'addSound', link: 'https://example.org/9112854440' })).rejects.toThrow('Das ist kein Link zu einem Sound bei Roblox. Öffne ihn dort und kopiere die Adresse.');
  const { collection, needs } = await f.call({ action: 'addSound', link, name: 'Großer Knall', cardId, needId });
  expect(collection).toEqual([{ id: expect.any(String), kind: 'sound', name: 'Großer Knall', roblox: '9112854440', cards: [cardId], mine: true }]);
  expect(needs).toMatchObject([{ id: needId, creationId: collection[0]!.id }]);
  // Once more is the same sound, on one more card.
  const other = f.card('Tor bauen');
  expect((await f.call({ action: 'addSound', link, cardId: other })).collection).toMatchObject([{ id: collection[0]!.id, name: 'Großer Knall', cards: [cardId, other] }]);
  // One card that is gone does not take it from the others.
  await expect(f.call({ action: 'addSound', link, cardId: randomUUID() })).rejects.toThrow('Diese Karte gibt es nicht mehr.');
  // Without a name of its own it has the one from the address, or a plain one.
  expect((await f.call({ action: 'addSound', link: link.replace('9112854440', '9112854441') })).collection[1]!.name).toBe('Big Explosion');
  expect((await f.call({ action: 'addSound', link: '9112854442' })).collection[2]!.name).toBe('Sound 9112854442');
  // There is no file here that could be played or saved.
  expect(await f.service.content({ ...f.scope, creationId: collection[0]!.id })).toBeNull();
  await expect(f.service.file({ ...f.scope, creationId: collection[0]!.id, format: 'file' })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');

  const { part, args, built } = startCardCreations(f.store, { id: cardId, projectId: f.scope.projectId }, 'claude', { report: 'message' });
  for (const words of ['- sound “Großer Knall”: rbxassetid://9112854440', 'Do not download', 'not a Roblox game']) expect(part!.text).toContain(words);
  expect(part!.text).not.toContain('Copy the ones');
  expect([part!.folder, part!.absent, args, built]).toEqual([undefined, undefined, [], [{ needId, creationId: collection[0]!.id }]]);
});

it('does not leave a sound behind that could not get to its card', async () => {
  const f = fixture();
  await expect(f.call({ action: 'addSound', link: '9112854440', cardId: randomUUID() })).rejects.toThrow('Diese Karte gibt es nicht mehr.');
  expect((await f.call({ action: 'read' })).collection).toEqual([]);
});

it('names sounds of Roblox next to files, and says honestly what did not fit', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-roblox-start-')), path = join(root, 'tor'), sound = (id: string, name: string) => ({ id, kind: 'sound' as const, name, roblox: '9112854440' });
  onTestFinished(() => removeFolder(root));
  writeFileSync(path, 'OggS');
  const file = { id: 'b', kind: 'sound' as const, name: 'Tor', file: { file: 'tor.ogg', size: 4, sha256: 'a'.repeat(64) }, path };
  const { part, args } = startCreations({ worktreeBase: join(root, 'worktrees') }, CARD, { items: [file, sound('a', 'Explosion')], needs: [{ id: 'n', cardId: CARD, kind: 'sound', name: 'Bumm', wait: false, creationId: 'a', place: 'src/boss.lua' }] }, 'claude');
  expect(readdirSync(part!.folder!)).toEqual(['tor.ogg']);
  for (const words of [`- sound “Tor”: ${join(part!.folder!, 'tor.ogg')}\n`, '- sound “Explosion”: rbxassetid://9112854440. It takes the place of the placeholder in: src/boss.lua\n', 'Copy the ones']) expect(part!.text).toContain(words);
  expect([part!.count, args.length]).toEqual([2, 2]);
  expect(startCreations({ worktreeBase: join(root, 'worktrees') }, CARD, { items: [file] }, 'claude').part!.text).not.toContain('rbxassetid');
  expect(part!.shorter!(1).text).toContain('(1 more did not fit here.');
  expect(part!.shorter!(1).text).not.toContain('same folder');
});

it('keeps only a number that can be one, also from a team server', () => {
  const f = fixture(), keep = (change: object) => changeCreations(f.store, f.scope.projectId, { action: 'keepCreation', creationId: randomUUID(), kind: 'sound', name: 'Explosion', roblox: '9112854440', ...change } as never);
  for (const wrong of [{ roblox: 'x' }, { roblox: 9112854440 }, { roblox: '12' }, { kind: 'picture' }, { roblox: undefined }]) expect(() => keep(wrong)).toThrow('Ungültige Sammlung.');
  expect(() => keep({ kind: 'icon' })).toThrow('is no SVG');
  keep({});
  expect(projectCreations(f.store, f.scope.projectId)).toMatchObject([{ kind: 'sound', roblox: '9112854440' }]);
  const item = { id: CARD, kind: 'sound', name: 'Explosion', roblox: '9112854440', cards: [], mine: true }, server = (more: object) => checkedCreations({ may: true, items: [{ ...item, ...more }], pictures: [], needs: [] });
  expect(server({}).items).toEqual([item]);
  for (const wrong of [{ roblox: '../x' }, { kind: 'model' }]) expect(() => server(wrong)).toThrow('Ungültige Sammlung.');
});
