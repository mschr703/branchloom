import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardCreations, changeCreations, creationPictures, projectCreations } from '../../src/main/creations';
import { changeFolders, projectFolders } from '../../src/main/creation-folders';
import { checkedCreations, FOLDER_LEVELS } from '../../src/shared/creations';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { readIcon } from '../../src/shared/icon-svg';

const coin = '<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#e8b04a"/></svg>', star = '<svg viewBox="0 0 64 64"><path d="M8 8 L56 56 Z"/></svg>';
function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creations-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  const project = (name: string) => { const path = join(root, name); mkdirSync(path); return store.createProject({ name, path }).id; };
  const projectId = project('Beispielprojekt');
  const card = (title: string, to = projectId) => store.createCard({ projectId: to, columnId: store.snapshot(to).columns[0]!.id, title }).id;
  const keep = (svg = coin, name = 'Goldmünze', creationId: string = randomUUID()) => { changeCreations(store, projectId, { action: 'keepCreation', creationId, kind: 'icon', name, svg }); return creationId; };
  return { store, projectId, project, card, keep, change: (input: object) => changeCreations(store, projectId, input as never) };
}

it('files one of three models independently and leaves the project, other cards and source files alone', () => {
  const f = fixture(), other = f.project('Anderes Projekt'), cardId = f.card('Waggon'), folderId = randomUUID();
  const ids = ['Tresen', 'Maschine', 'Tasse'].map(name => {
    const creationId = randomUUID();
    f.change({ action: 'keepCreation', creationId, kind: 'model', name, file: { file: name + '.glb', size: 15, sha256: 'b'.repeat(64) } });
    return creationId;
  });
  const creationId = ids[1]!;
  f.change({ action: 'hangCreation', creationId, cardId, on: true });
  const items = projectCreations(f.store, f.projectId);
  const add = { action: 'addCreationFolder', parentId: null, folderId, name: 'Küche' } as const;
  const move = { action: 'moveCreation', creationId, from: null, folderId, expectedRevision: 0 } as const;
  const remove = { action: 'removeCreationFolder', folderId, previous: add.name } as const;
  changeFolders(f.store, f.projectId, add);
  changeFolders(f.store, f.projectId, add);
  changeFolders(f.store, f.projectId, move);
  expect(projectCreations(f.store, f.projectId)).toEqual(items.map(item => item.id === creationId ? { ...item, locationRevision: 1 } : item));
  expect(projectFolders(f.store, f.projectId)[0]!.creationIds).toEqual([creationId]);
  expect(() => changeFolders(f.store, f.projectId, remove)).toThrow('Sammlung hat sich geändert');
  const foreign = randomUUID();
  changeFolders(f.store, other, { ...add, folderId: foreign });
  expect(() => changeFolders(f.store, other, { ...move, folderId: foreign })).toThrow();
  expect(() => changeFolders(f.store, f.projectId, { ...move, from: folderId, folderId: foreign, expectedRevision: 1 })).toThrow();
  expect(() => changeFolders(f.store, other, { ...add, folderId: randomUUID(), parentId: folderId })).toThrow();
  expect(projectFolders(f.store, f.projectId)[0]!.creationIds).toEqual([creationId]);
  expect(projectFolders(f.store, other)[0]!.creationIds).toEqual([]);
  f.change({ action: 'removeCreation', creationId });
  changeFolders(f.store, f.projectId, remove);
  expect(projectFolders(f.store, f.projectId)).toEqual([]);
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(other);
  expect(projectFolders(f.store, other)).toEqual([]);
});

it('limits depth, refuses duplicate names, secrets and deletion of a parent with children', () => {
  const f = fixture(), add = (name: string, parentId: string | null = null) => {
    const folderId = randomUUID();
    changeFolders(f.store, f.projectId, { action: 'addCreationFolder', folderId, parentId, name });
    return folderId;
  };
  const id = add('Zug');
  expect(() => add('  zug ')).toThrow('Ordnernamen');
  for (const bad of ['', 'x'.repeat(41), 'ghp_' + 'a1B2'.repeat(9)]) expect(() => add(bad)).toThrow();
  let next = id;
  for (let i = 1; i < FOLDER_LEVELS; i++) next = add('Zug', next);
  expect(() => add('Zug', next)).toThrow('weiteren Ordner');
  expect(() => changeFolders(f.store, f.projectId, { action: 'removeCreationFolder', folderId: id, previous: 'Zug' })).toThrow();
  expect(projectFolders(f.store, f.projectId)).toHaveLength(FOLDER_LEVELS);
});

it('rejects broken folder trees and ambiguous or foreign assignments on the return path', () => {
  const item = { id: randomUUID(), name: 'Münze', kind: 'icon', mine: true, cards: [] };
  const answer = { may: true, items: [item], pictures: [] };
  const parent = { id: randomUUID(), name: 'Zug', parentId: null, mine: true, creationIds: [] };
  const child = { ...parent, id: randomUUID(), name: 'Wagen', parentId: parent.id, creationIds: [item.id] };
  expect(checkedCreations(answer)).toEqual(answer);
  expect(checkedCreations({ ...answer, folders: [child, parent] }).folders).toEqual([child, parent]);
  for (const folders of [null, [child], [child, parent, child], [child, { ...parent, parentId: child.id }],
    [parent, { ...child, mine: 1 }], [parent, { ...child, creationIds: [randomUUID()] }],
    [{ ...parent, creationIds: [item.id] }, child], [{ ...parent, creationIds: [item.id, item.id] }]])
    expect(() => checkedCreations({ ...answer, folders })).toThrow();
});

it('accepts version previews only within one visible series and without rights or active links', () => {
  const seriesId = randomUUID(), item = { id: randomUUID(), kind: 'icon', name: 'Stern', version: { seriesId, number: 2 }, mine: true, cards: [] };
  const prior = { ...item, id: randomUUID(), name: 'Stern vorher', mine: false, version: { seriesId, number: 1 } };
  const answer = { may: true, items: [item], past: [prior], pictures: [{ id: prior.id, svg: readIcon(star) }] };
  expect(checkedCreations(answer)).toEqual(answer);
  for (const bad of [{ mine: true }, { cards: [randomUUID()] }, { waits: true }, { id: item.id }, { version: null },
    { version: { seriesId, number: 0 } }, { version: item.version }, { version: { seriesId: randomUUID(), number: 1 } },
    { kind: 'model', built: true }]) expect(() => checkedCreations({ ...answer, pictures: [], past: [{ ...prior, ...bad }] })).toThrow();
  expect(() => checkedCreations({ ...answer, past: [prior, prior] })).toThrow();
});

it('refuses another project or kind as version base and leaves both collections untouched', () => {
  const f = fixture(), other = f.project('Anderes Projekt'), versionOf = f.keep();
  const put = { action: 'keepCreation' as const, kind: 'icon' as const, versionOf, creationId: randomUUID(), name: 'Münze', svg: coin };
  expect(() => changeCreations(f.store, other, put)).toThrow('Entwurf hat sich geändert');
  expect(() => f.change({ action: 'keepCreation', kind: 'model', creationId: put.creationId, versionOf, name: 'Stern', file: { file: 'stern.glb', size: 15, sha256: 'b'.repeat(64) } })).toThrow();
  expect(projectCreations(f.store, other)).toEqual([]);
  expect(projectCreations(f.store, f.projectId)).toHaveLength(1);
  expect(projectCreations(f.store, f.projectId, true)).toEqual([]);
});

it('keeps what was chosen for the project and gives it a name', () => {
  const f = fixture(), first = f.keep(), second = f.keep(star, '  Stern \n groß ');
  expect(projectCreations(f.store, f.projectId)).toEqual([{ id: first, kind: 'icon', name: 'Goldmünze', cards: [], memberId: null }, { id: second, kind: 'icon', name: 'Stern groß', cards: [], memberId: null }]);
  // The picture is stored in the one plain form, whatever came in.
  expect(creationPictures(f.store, f.projectId, [second, first, randomUUID()])).toEqual([{ id: second, svg: readIcon(star) }, { id: first, svg: readIcon(coin) }]);
  f.change({ action: 'renameCreation', creationId: first, name: 'Münze' });
  expect(projectCreations(f.store, f.projectId)[0]!.name).toBe('Münze');
  f.change({ action: 'removeCreation', creationId: first });
  expect(projectCreations(f.store, f.projectId).map(({ id }) => id)).toEqual([second]);
  expect(() => f.change({ action: 'renameCreation', creationId: first, name: 'Münze' })).toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('takes the same picture twice without a second entry, and refuses another one under its name', () => {
  const f = fixture(), id = f.keep();
  f.keep(coin, 'Goldmünze', id);
  expect(projectCreations(f.store, f.projectId)).toHaveLength(1);
  expect(() => f.keep(star, 'Stern', id)).toThrow('Ungültige Sammlung.');
});

it('refuses anything that is no clean drawing with a usable name', () => {
  const f = fixture();
  for (const [svg, name] of [['<svg viewBox="0 0 64 64"><script/></svg>', 'Münze'], [coin, ''], [coin, 'x'.repeat(41)], [coin, 'ghp_' + 'a1B2'.repeat(9)]]) expect(() => f.keep(svg, name)).toThrow();
  expect(() => f.change({ action: 'keepCreation', creationId: 'x', kind: 'icon', name: 'Münze', svg: coin })).toThrow('Ungültige Sammlung.');
  expect(() => f.change({ action: 'keepCreation', creationId: randomUUID(), kind: 'sound', name: 'Münze', svg: coin })).toThrow('Ungültige Sammlung.');
  expect(() => f.change({ action: 'somethingElse' })).toThrow('Ungültige Sammlung.');
  expect(projectCreations(f.store, f.projectId)).toEqual([]);
});

it('keeps what somebody made as a note about the file, not the file itself', () => {
  const f = fixture(), creationId = randomUUID(), file = { file: 'Bumm laut.ogg', size: 20, sha256: 'b'.repeat(64) }, keep = (change: object) => f.change({ action: 'keepCreation', creationId, kind: 'sound', name: 'Bumm', file, ...change });
  for (const wrong of [{ kind: 'picture' }, { kind: 'video' }, { file: undefined }, ...[{ file: '../bumm.ogg' }, { file: 'C:\\bumm.ogg' }, { file: 'bumm.exe' }, { file: 'ogg' }, { file: ' bumm.ogg' }, { size: 0 }, { size: 25 * 1024 * 1024 + 1 }, { size: 1.5 }, { sha256: 'B'.repeat(64) }].map(part => ({ file: { ...file, ...part } }))])
    expect(() => keep(wrong)).toThrow('Ungültige Sammlung.');
  keep({}); keep({});
  expect(projectCreations(f.store, f.projectId)).toEqual([{ id: creationId, kind: 'sound', name: 'Bumm', file, cards: [], memberId: null }]);
  expect(creationPictures(f.store, f.projectId, [creationId])).toEqual([]);
});

it('tells a model that was built here from one that came as a file', () => {
  const f = fixture(), cardId = f.card('Markt bauen'), file = { file: 'truhe.glb', size: 20, sha256: 'c'.repeat(64) }, model = '[["Kiste","block",[4,2,6],[0,1,0],[0,0,0],"#aa3322","plain",0]]';
  const [own, built] = [{ name: 'Truhe', file }, { name: 'Kiste', model }].map(change => { const creationId = randomUUID(); f.change({ action: 'keepCreation', creationId, kind: 'model', ...change }); f.change({ action: 'hangCreation', creationId, cardId, on: true }); return creationId; });
  expect(cardCreations(f.store, cardId)).toEqual([{ id: own, kind: 'model', name: 'Truhe', file }, { id: built, kind: 'model', name: 'Kiste', model }]);
  expect(projectCreations(f.store, f.projectId).map(({ file, built }) => [file?.file, built])).toEqual([['truhe.glb', undefined], [undefined, true]]);
  expect(creationPictures(f.store, f.projectId, [own!, built!])).toEqual([{ id: built, model }]);
});

it('hangs it on cards of the same project and takes it off again', () => {
  const f = fixture(), id = f.keep(), other = f.keep(star, 'Stern'), shop = f.card('Laden bauen'), map = f.card('Karte bauen');
  for (const cardId of [map, shop, shop]) f.change({ action: 'hangCreation', creationId: id, cardId, on: true });
  f.change({ action: 'hangCreation', creationId: other, cardId: shop, on: true });
  expect(projectCreations(f.store, f.projectId)[0]!.cards).toEqual([map, shop]);
  expect(cardCreations(f.store, shop)).toEqual([{ id, kind: 'icon', name: 'Goldmünze', svg: readIcon(coin) }, { id: other, kind: 'icon', name: 'Stern', svg: readIcon(star) }]);
  f.change({ action: 'hangCreation', creationId: id, cardId: shop, on: false });
  expect(cardCreations(f.store, shop).map(({ name }) => name)).toEqual(['Stern']);
  const foreign = f.card('Fremd', f.project('Anderes Beispiel'));
  for (const cardId of [foreign, randomUUID(), 'x']) expect(() => f.change({ action: 'hangCreation', creationId: id, cardId, on: true })).toThrow('Diese Karte gibt es nicht mehr.');
  f.store.db.prepare("UPDATE cards SET archived_at = '2026-12-25' WHERE id = ?").run(map);
  expect(() => f.change({ action: 'hangCreation', creationId: other, cardId: map, on: true })).toThrow('Diese Karte gibt es nicht mehr.');
  // Taken away from the project it is gone from its cards as well.
  f.change({ action: 'removeCreation', creationId: other });
  expect(cardCreations(f.store, shop)).toEqual([]);
});

it('has an end, for the collection and for what hangs on cards', () => {
  const f = fixture(), first = f.keep(), insert = f.store.db.prepare(`INSERT INTO project_creations (id, project_id, kind, name, content, created_at) VALUES (?, ?, 'icon', 'Icon', ?, '')`);
  for (let index = 0; index < 199; index++) insert.run(randomUUID(), f.projectId, coin);
  expect(() => f.keep(star, 'Stern')).toThrow('Mehr als 200 Stück passen nicht in die Sammlung. Entferne zuerst etwas.');
  const link = f.store.db.prepare('INSERT INTO creation_cards (creation_id, card_id) VALUES (?, ?)'), cards = Array.from({ length: 501 }, (_, index) => f.card(`Karte ${index}`));
  cards.slice(0, 500).forEach(cardId => link.run(first, cardId));
  expect(() => f.change({ action: 'hangCreation', creationId: first, cardId: cards[500], on: true })).toThrow('An den Karten hängt schon sehr viel. Nimm zuerst etwas ab.');
  f.change({ action: 'hangCreation', creationId: first, cardId: cards[0], on: true });
  // Everything goes with the project.
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(f.projectId);
  for (const table of ['project_creations', 'creation_cards']) expect(f.store.db.prepare(`SELECT count(*) FROM ${table}`).pluck().get()).toBe(0);
});
