import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { cardNeeds, changeNeeds, waitedNeeds } from '../../src/main/card-needs';
import { startCardCreations } from '../../src/main/creation-files';
import { cardCreations, changeCreations, creationPictures, projectCreations } from '../../src/main/creations';
import { MODEL_LENGTH, PARTS_MOST } from '../../src/shared/block-model';
import { checkedCreations, CREATIONS_AT_ONCE, fitsNeed, kindOfFile, madeKind, NEED_OTHER } from '../../src/shared/creations';
import { teamCardFixture } from './team-card-fixture';

const model = '[["Kai","block",[20,1,16],[0,0,0],[0,0,0],"#aa3322","plain",0]]';
const file = { file: 'port.glb', size: 12, sha256: 'a'.repeat(64) };

it('tells a built map from a single model and only accepts checked parts as a map', () => {
  const id = randomUUID(), name = 'Hafen', item = { id, kind: 'map', name, cards: [], mine: true, built: true };
  expect(madeKind({ id, name, model })).toBe('model');
  expect(madeKind({ id, name, model, map: true })).toBe('map');
  expect([fitsNeed('map', 'model'), fitsNeed('model', 'map')]).toEqual([false, false]);
  expect(kindOfFile(file.file)).toBe('model');
  for (const ending of ['rbxl', 'rbxlx', 'lua', 'luau']) expect(kindOfFile('port.' + ending)).toBeUndefined();
  const read = (more: object, pictures: object[] = []) => checkedCreations({ may: true, items: [{ ...item, ...more }], pictures });
  expect(read({}, [{ id, model }])).toEqual({ may: true, items: [item], pictures: [{ id, model }] });
  for (const wrong of [{ built: undefined }, { built: false }, { file }, { roblox: '9112854440' }, { waits: 'true' }]) expect(() => read(wrong)).toThrow();
  for (const wrong of [{ id, model: '[]' }, { id, model: model.replace('block', 'script') }, { id, svg: '<svg viewBox="0 0 64 64"><path d="M8 8 L56 56 Z"/></svg>' }]) expect(() => read({}, [wrong])).toThrow();
});

it('holds a map back across a restart and only gives its two files to the chosen card after approval', async () => {
  const f = await teamCardFixture(), { projectId } = f, cardId = f.card.id, creationId = randomUUID(), needId = randomUUID();
  const editor = { ...f.scope, expectedMemberId: f.admin.member.id }, reader = { ...f.scope, expectedMemberId: f.viewer.member.id };
  const owner = (change: object) => f.client().teamCreations(f.scope, { ...f.scope, ...change } as never);
  const put = (change: object) => f.client(f.admin).teamCreations(editor, { ...editor, ...change } as never);
  const keep = { action: 'keepCreation', kind: 'map', creationId, name: 'Hafen', model } as const;
  const start = () => startCardCreations(f.store, { id: cardId, projectId }, 'claude');
  await owner({ action: 'setChecks', kinds: ['map'], people: [] });
  await expect(f.client(f.viewer).teamCreations(reader, { ...reader, ...keep })).rejects.toThrow('not permitted');
  await put({ action: 'addNeed', needId, cardId, kind: 'map', name: 'Hafen', wait: true });
  await put(keep);
  await put({ action: 'hangCreation', creationId, cardId, on: true });
  await f.restart();
  expect(await owner({ action: 'creations', pictures: [creationId] })).toMatchObject({
    items: [{ id: creationId, kind: 'map', built: true, waits: true, cards: [cardId] }], pictures: [{ id: creationId, model }], checks: { kinds: ['map'] },
  });
  await expect(owner({ action: 'creations', pictures: Array(CREATIONS_AT_ONCE + 1).fill(creationId) })).rejects.toThrow();
  await expect(put({ action: 'passCreation', creationId })).rejects.toThrow('not permitted');
  const single = randomUUID();
  expect((await put({ ...keep, creationId: single, kind: 'model' })).items[1]).not.toHaveProperty('waits');
  await owner({ action: 'passCreation', creationId: single });
  expect(waitedNeeds(f.store.db, [cardId]).get(cardId)).toEqual(['Hafen']);
  const waiting = start();
  expect(waiting).toMatchObject({ args: [], built: [] });
  expect(waiting.part!.text).toContain('people make all maps themselves');
  expect(waiting.part!.text).not.toContain('.glb');
  expect(waiting.part).not.toHaveProperty('folder');
  await owner({ action: 'returnCreation', creationId });
  const next = randomUUID();
  await expect(put({ ...keep, instead: creationId, creationId: next, kind: 'model' })).rejects.toThrow();
  expect(cardCreations(f.store, cardId)).toMatchObject([{ id: creationId, waits: true }]);
  await put({ ...keep, instead: creationId, creationId: next });
  expect(start().built).toEqual([]);
  await owner({ action: 'passCreation', creationId: next });
  expect(waitedNeeds(f.store.db, [cardId]).size).toBe(0);
  const { part, built } = start(), folder = part!.folder!;
  expect(built).toEqual([{ needId, creationId: next }]);
  expect(part!.text).toContain('map “Hafen”');
  expect(readdirSync(folder).sort()).toEqual(['hafen.glb', 'hafen.rbxmx']);
  expect(readFileSync(join(folder, 'hafen.glb')).toString('ascii', 0, 4)).toBe('glTF');
  const xml = readFileSync(join(folder, 'hafen.rbxmx'), 'utf8');
  expect(xml).toContain('<Item class="Part"');
  expect(xml).not.toContain('Script');
  expect(startCardCreations(f.store, f.create('Andere Aufgabe'), 'claude').args).toEqual([]);
  expect(creationPictures(f.store, randomUUID(), [next])).toEqual([]);
});

it('keeps equally named model and map needs separate and refuses files, secrets and oversized builds', async () => {
  const { store, projectId, card } = await teamCardFixture(), cardId = card.id, creationId = randomUUID(), name = 'Hafen';
  const keep = (change: object) => changeCreations(store, projectId, { action: 'keepCreation', kind: 'map', creationId, name, ...change } as never);
  const tooMany = JSON.stringify(Array(PARTS_MOST + 1).fill(JSON.parse(model)[0]));
  for (const wrong of [{ file }, { built: true }, { model, file }, { model, roblox: '9112854440' }, { model: tooMany }, { model: ' '.repeat(MODEL_LENGTH) + model },
    { model: model.replace('Kai', 'ghp_' + 'a1B2'.repeat(9)) }]) expect(() => keep(wrong)).toThrow();
  expect(projectCreations(store, projectId)).toEqual([]);
  keep({ model }); keep({ model });
  expect(() => keep({ kind: 'model', model })).toThrow();
  changeNeeds(store, projectId, { action: 'reportNeeds', cardId, built: [], found: [{ kind: 'model', name, place: 'PortModel' }, { kind: 'map', name, place: 'PortMap' }] });
  const [single, map] = cardNeeds(store, cardId);
  expect(() => changeCreations(store, projectId, { action: 'hangCreation', creationId, cardId, on: true, needId: single!.id })).toThrow(NEED_OTHER);
  expect(cardCreations(store, cardId)).toEqual([]);
  changeCreations(store, projectId, { action: 'hangCreation', creationId, cardId, on: true });
  expect(cardNeeds(store, cardId).map(need => [need.kind, need.creationId])).toEqual([['model', undefined], ['map', creationId]]);
  const { built, part } = startCardCreations(store, card, 'codex', { look: true });
  expect(part!.text).toContain('placeholder in: PortMap');
  expect(part!.text).toContain('3D model “Hafen”, placeholder so far: PortModel');
  expect(built).toEqual([{ needId: map!.id, creationId }]);
  changeNeeds(store, projectId, { action: 'reportNeeds', cardId, found: [], built });
  expect(cardNeeds(store, cardId)).toEqual([single]);
});
