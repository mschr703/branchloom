import { randomUUID } from 'node:crypto';
import { chmodSync } from 'node:fs';
import { join } from 'node:path';
import { createCoordinatorDatabaseBackup, restoreCoordinatorDatabaseBackup } from '../../src/main/team-coordinator-backup';
import { expect, it } from 'vitest';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { readIcon } from '../../src/shared/icon-svg';
import { teamCardFixture } from './team-card-fixture';

const coin = readIcon('<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#e8b04a"/></svg>');
async function fixture() {
  const f = await teamCardFixture();
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', true);
  const boss = { member: f.owner.owner, credential: f.owner.credential } as unknown as typeof f.editor;
  const scope = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id });
  const ask = (who: typeof f.editor, change: object = { action: 'creations', pictures: [] }) => f.client(who).teamCreations(scope(who), { ...scope(who), ...change } as never);
  const keep = async (who: typeof f.editor, name = 'Goldmünze', creationId: string = randomUUID()) => { await ask(who, { action: 'keepCreation', creationId, kind: 'icon', name, svg: coin }); return creationId; };
  return { ...f, get store() { return f.store; }, boss, scopeOf: scope, ask, keep };
}

it('shares nested folders but checks ownership, current permissions and destination at each write', async () => {
  const f = await fixture(), folderId = randomUUID(), parentId = randomUUID(), creationId = await f.keep(f.editor);
  const parent = { action: 'addCreationFolder', folderId: parentId, parentId: null, name: 'Zug' };
  const child = { action: 'addCreationFolder', folderId, parentId, name: 'Speisewagen' };
  const move = { action: 'moveCreation', creationId, folderId, from: null, expectedRevision: 0 };
  const rename = { action: 'renameCreationFolder', folderId, previous: child.name, name: 'Bistro' };
  await expect(f.ask(f.viewer, parent)).rejects.toThrow('not permitted');
  await f.ask(f.editor, parent);
  await f.ask(f.editor, child);
  await f.ask(f.editor, { action: 'hangCreation', creationId, cardId: f.card.id, on: true });
  for (const change of [move, rename, { action: 'removeCreationFolder', folderId, previous: child.name }])
    await expect(f.ask(f.admin, change)).rejects.toThrow('not permitted');
  await f.ask(f.editor, move);
  await f.ask(f.editor, move);
  await f.ask(f.boss, rename);
  await expect(f.ask(f.editor, { ...move, folderId: parentId })).rejects.toThrow('Sammlung hat sich geändert');
  await expect(f.ask(f.editor, { ...rename, name: 'Bar' })).rejects.toThrow('Sammlung hat sich geändert');
  await f.restart();
  const view = await f.ask(f.viewer);
  expect(view.folders).toEqual([{ id: parentId, name: 'Zug', parentId: null, mine: false, creationIds: [] },
    { id: folderId, name: 'Bistro', parentId, mine: false, creationIds: [creationId] }]);
  expect(view.items[0]!.cards).toEqual([f.card.id]);
  if (process.platform !== 'win32') chmodSync(join(f.root, 'team.sqlite'), 0o600);
  const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.root, backupDirectory: join(f.root, 'backups') });
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  const back = { ...move, folderId: null, from: folderId, expectedRevision: view.items[0]!.locationRevision };
  await expect(f.ask(f.editor, back)).rejects.toThrow('not permitted');
  expect((await f.ask(f.editor)).folders![1]!.mine).toBe(false);
  expect((await f.ask(f.boss, back)).folders![1]!.creationIds).toEqual([]);
  await expect(f.ask(f.boss, move)).rejects.toThrow('Sammlung hat sich geändert');
  expect((await f.ask(f.boss)).items[0]!.locationRevision).toBe(2);
  const restored = await restoreCoordinatorDatabaseBackup({ backupFile: backup.file, targetDirectory: join(f.root, 'restored') });
  await f.restart(restored.file);
  expect(await f.ask(f.viewer)).toEqual(view);
});

it('keeps the card, folder and review requirement when a returned creation is replaced', async () => {
  const f = await fixture(), folderId = randomUUID(), creationId = randomUUID();
  await f.ask(f.boss, { action: 'setChecks', kinds: ['icon'], people: [] });
  await f.ask(f.editor, { action: 'addCreationFolder', folderId, parentId: null, name: 'Symbole' });
  const id = await f.keep(f.editor);
  await f.ask(f.editor, { action: 'hangCreation', creationId: id, cardId: f.card.id, on: true });
  const filed = await f.ask(f.editor, { action: 'moveCreation', creationId: id, from: null, folderId, expectedRevision: 0 });
  expect(filed.items[0]!.waits).toBe(true);
  await f.ask(f.boss, { action: 'returnCreation', creationId: id });
  const updated = await f.ask(f.editor, { action: 'keepCreation', creationId, kind: 'icon', name: 'Münze', svg: coin, instead: id });
  expect(updated.folders![0]!.creationIds).toEqual([creationId]);
  expect(updated.items).toMatchObject([{ id: creationId, waits: true, cards: [f.card.id] }]);
});

it('accepts a targeted keep only once and rejects a different folder on replay', async () => {
  const f = await fixture(), folderId = randomUUID(), other = randomUUID(), creationId = randomUUID();
  for (const [id, name] of [[folderId, 'Zug'], [other, 'Bus']]) await f.ask(f.editor, { action: 'addCreationFolder', folderId: id, parentId: null, name });
  const put = { action: 'keepCreationInFolder', folderId, creationId, kind: 'icon', name: 'Münze', svg: coin };
  await expect(f.ask(f.editor, { ...put, folderId: undefined })).rejects.toThrow();
  const result = await f.ask(f.editor, put);
  expect(result.folders![0]!.creationIds).toEqual([creationId]);
  expect(await f.ask(f.editor, put)).toEqual(result);
  await expect(f.ask(f.editor, { ...put, folderId: other })).rejects.toThrow('Sammlung hat sich geändert');
  expect(await f.ask(f.editor)).toEqual(result);
});

it('serializes competing versions, keeps an approved card pinned and protects prior versions after restart', async () => {
  const f = await fixture(), first = await f.keep(f.editor);
  await f.ask(f.editor, { action: 'hangCreation', creationId: first, cardId: f.card.id, on: true });
  const put = (versionOf: string) => ({ action: 'keepCreationVersion', creationId: randomUUID(), kind: 'icon', name: 'Stern', versionOf, svg: coin });
  await expect(f.ask(f.admin, put(first))).rejects.toThrow('not permitted');
  const offers = [put(first), put(first)];
  const results = await Promise.allSettled(offers.map(change => f.ask(f.editor, change)));
  expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
  const win = offers[results.findIndex(result => result.status === 'fulfilled')]!, second = win.creationId;
  const again = await f.ask(f.editor, win);
  expect(again.items).toMatchObject([{ id: first, cards: [f.card.id], version: { number: 1 } }, { id: second, cards: [], version: { number: 2 } }]);
  expect(again.items[0]!.version!.seriesId).toBe(again.items[1]!.version!.seriesId);
  const third = put(second);
  await f.ask(f.editor, third);
  await f.restart();
  const view = await f.ask(f.viewer, { action: 'creations', pictures: [second] });
  expect(view.items.map(item => item.id)).toEqual([first, third.creationId]);
  expect(view.past).toMatchObject([{ id: second, mine: false, cards: [], version: { number: 2 } }]);
  expect(view.pictures).toEqual([{ id: second, svg: coin }]);
  await expect(f.ask(f.boss, { action: 'hangCreation', creationId: second, cardId: f.card.id, on: true })).rejects.toThrow();
  await f.ask(f.editor, { action: 'removeCreation', creationId: third.creationId });
  const next = put(first);
  expect((await f.ask(f.editor, next)).items[1]!.version!.number).toBeGreaterThan(2);
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  await expect(f.ask(f.editor, put(next.creationId))).rejects.toThrow('not permitted');
  expect((await f.ask(f.viewer)).items[0]!.cards).toEqual([f.card.id]);
});

it('stops a returned-version submission after another person approves the base', async () => {
  const f = await fixture();
  await f.ask(f.boss, { action: 'setChecks', kinds: ['icon'], people: [] });
  const versionOf = await f.keep(f.editor);
  await f.ask(f.boss, { action: 'returnCreation', creationId: versionOf });
  const change = { action: 'keepCreationVersion', creationId: randomUUID(), kind: 'icon', name: 'Tor', svg: coin, versionOf, instead: versionOf };
  await f.ask(f.boss, { action: 'passCreation', creationId: versionOf });
  await expect(f.ask(f.editor, change)).rejects.toThrow('Entwurf hat sich geändert');
  expect((await f.ask(f.boss)).items.map(item => item.id)).toEqual([versionOf]);
});

it('shows everybody in the project what one of them put into the collection', async () => {
  const f = await fixture(), id = await f.keep(f.editor), { by } = (await f.ask(f.boss)).items[0]!;
  expect((await f.client(f.viewer).teamStyle(f.scopeOf(f.viewer))).creations).toBe(true);
  expect(by).toBe(f.editor.member.displayName);
  expect(await f.ask(f.editor)).toEqual({ may: true, folders: [], past: [], items: [{ id, kind: 'icon', name: 'Goldmünze', cards: [], by, mine: true }], pictures: [], needs: [], checks: { kinds: [], may: false } });
  expect(await f.ask(f.viewer, { action: 'creations', pictures: [id, randomUUID()] })).toEqual({ may: false, folders: [], past: [], items: [{ id, kind: 'icon', name: 'Goldmünze', cards: [], by, mine: false }], pictures: [{ id, svg: coin }], needs: [], checks: { kinds: [], may: false } });
  // The owner may tidy up everywhere, the others only their own.
  expect((await f.ask(f.boss)).items[0]!.mine).toBe(true);
  expect((await f.ask(f.admin)).items[0]!.mine).toBe(false);
  // Without the right to change anything, not even their own.
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, f.editor.member.id, 'start_agent', false);
  expect(await f.ask(f.editor)).toMatchObject({ may: false, items: [{ mine: false }] });
});

it('lets whoever starts agents or manages cards keep things and hang them on cards', async () => {
  const f = await fixture(), id = await f.keep(f.editor), hang = (on: boolean, cardId = f.card.id) => ({ action: 'hangCreation', creationId: id, cardId, on });
  expect((await f.ask(f.admin, hang(true))).items[0]!.cards).toEqual([f.card.id]);
  expect((await f.ask(f.editor, hang(false))).items[0]!.cards).toEqual([]);
  for (const change of [hang(true), { action: 'keepCreation', creationId: randomUUID(), kind: 'icon', name: 'Stern', svg: coin }]) await expect(f.ask(f.viewer, change)).rejects.toThrow('not permitted');
  for (const change of [{ action: 'renameCreation', creationId: id, name: 'Meins' }, { action: 'removeCreation', creationId: id }]) await expect(f.ask(f.admin, change)).rejects.toThrow('not permitted');
  expect((await f.ask(f.editor, { action: 'renameCreation', creationId: id, name: 'Münze' })).items[0]!.name).toBe('Münze');
  expect((await f.ask(f.boss, { action: 'removeCreation', creationId: id })).items).toEqual([]);
});

it('says in plain words why something does not work', async () => {
  const f = await fixture(), id = await f.keep(f.editor);
  await expect(f.ask(f.editor, { action: 'hangCreation', creationId: id, cardId: randomUUID(), on: true })).rejects.toThrow('Diese Karte gibt es nicht mehr.');
  await expect(f.ask(f.editor, { action: 'removeCreation', creationId: randomUUID() })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  await expect(f.ask(f.editor, { action: 'keepCreation', creationId: randomUUID(), kind: 'icon', name: 'Bild', svg: '<svg viewBox="0 0 9 9"><script/></svg>' })).rejects.toThrow('Der Teamserver hat den Eintrag abgelehnt.');
  for (const pictures of ['all', Array.from({ length: 7 }, () => id), [7]]) await expect(f.ask(f.editor, { action: 'creations', pictures })).rejects.toThrow('Der Teamserver hat den Eintrag abgelehnt.');
  // The body names the member it is meant for. Someone else's session does not get to use it.
  for (const wrong of [{ expectedMemberId: f.editor.member.id }, { workspaceId: randomUUID() }, { projectId: randomUUID() }]) expect((await f.raw('/design-guide', { ...f.scope, action: 'creations', pictures: [], ...wrong })).ok).toBe(false);
});

it('carries a drawing of the longest kind', async () => {
  const f = await fixture(), long = readIcon(`<svg viewBox="0 0 64 64"><path d="M0 0${' 1.25 1.25'.repeat(1_580)}"/></svg>`), creationId = randomUUID();
  expect(long.length).toBeGreaterThan(15_800);
  await f.ask(f.editor, { action: 'keepCreation', creationId, kind: 'icon', name: 'Lang', svg: long });
  expect((await f.ask(f.viewer, { action: 'creations', pictures: Array.from({ length: 6 }, () => creationId) })).pictures).toEqual(Array.from({ length: 6 }, () => ({ id: creationId, svg: long })));
});

it('shares what cards still need, and what a run found out about it', async () => {
  const f = await fixture(), cardId = f.card.id, needId = randomUUID(), creationId = randomUUID(), file = { file: 'bumm.ogg', size: 4, sha256: 'a'.repeat(64) }, by = f.editor.member.displayName;
  const add = { action: 'addNeed', needId, cardId, kind: 'sound', name: 'Explosion', wait: true };
  await expect(f.ask(f.viewer, add)).rejects.toThrow('not permitted');
  expect((await f.ask(f.editor, add)).needs).toEqual([{ id: needId, cardId, kind: 'sound', name: 'Explosion', wait: true, by }]);
  await f.ask(f.admin, { action: 'keepCreation', creationId, kind: 'sound', name: 'Bumm', file });
  const { items, needs } = await f.ask(f.admin, { action: 'hangCreation', creationId, cardId, on: true, needId });
  expect([items[0]!.file, needs![0]!.creationId]).toEqual([file, creationId]);
  expect((await f.ask(f.viewer)).needs).toEqual(needs);
  const after = await f.ask(f.editor, { action: 'reportNeeds', cardId, found: [{ kind: 'model', name: 'Truhe', place: 'Workspace.Chest' }], built: [{ needId, creationId }] });
  expect(after.needs).toEqual([{ id: expect.any(String), cardId, kind: 'model', name: 'Truhe', wait: false, reported: true, place: 'Workspace.Chest', by }]);
  await expect(f.ask(f.editor, { action: 'removeNeed', needId })).rejects.toThrow('Das fehlt an der Karte nicht mehr.');
  await expect(f.ask(f.editor, { action: 'reportNeeds', cardId, found: 'all', built: [] })).rejects.toThrow('Der Teamserver hat den Eintrag abgelehnt.');
});

it('shares a sound of Roblox by its number, so that every device has it', async () => {
  const f = await fixture(), creationId = randomUUID();
  await f.ask(f.editor, { action: 'keepCreation', creationId, kind: 'sound', name: 'Explosion', roblox: '9112854440' });
  expect((await f.ask(f.viewer)).items).toEqual([{ id: creationId, kind: 'sound', name: 'Explosion', roblox: '9112854440', cards: [], by: f.editor.member.displayName, mine: false }]);
});
