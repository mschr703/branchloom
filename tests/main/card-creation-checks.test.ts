import { randomUUID } from 'node:crypto';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { waitedNeeds } from '../../src/main/card-needs';
import { cardLinks } from '../../src/main/card-links';
import { leaveCardModels } from '../../src/main/card-models';
import { changeChecks, installCreationChecks } from '../../src/main/creation-checks';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService, type CreationParts } from '../../src/main/creation-service';
import { writeModel } from '../../src/shared/block-model';
import { checkedCreations, type CreationKind, type SharedCreations } from '../../src/shared/creations';
import { teamCardFixture } from './team-card-fixture';

const rule = (kind: CreationKind, on: boolean | null) => ({ action: 'setCardCheck' as const, kind, on });
const service = (store: CreationParts['store'], remote: CreationParts['remote']) =>
  new CreationService({ store, remote, owner: async () => null, raster: async () => Buffer.from('png') });

it('inherits the current project rules and keeps an explicit choice for just one card and kind across a restart', async () => {
  const f = await teamCardFixture(), { projectId } = f, first = f.card.id, second = f.create('Andere Aufgabe').id;
  const project = (kinds: CreationKind[]) => changeChecks(f.store, projectId, { action: 'setChecks', kinds, people: [] });
  const view = async (cardId: string, change?: ReturnType<typeof rule>) => (await service(f.store, f.client()).card({ projectId, cardId, change })).cardChecks;
  const text = (id: string) => startCardCreations(f.store, { id, projectId }, 'codex', { look: true }).part?.text;
  project(['sound']);
  f.store.db.exec('DROP TABLE card_creation_rules');
  installCreationChecks(f.store.db); installCreationChecks(f.store.db);
  expect(await view(first)).toEqual({ project: ['sound'], overrides: {}, editable: true });
  await view(first, rule('sound', false));
  expect(text(first)).toBeUndefined();
  await view(first, rule('map', true));
  await view(second, rule('model', true));
  // An instruction belongs to its card. It is not a dependency that prevents deletion.
  expect(cardLinks(f.store.db, projectId, first).other).toBe(false);
  expect(cardLinks(f.store.db, projectId, first, true).other).toBe(false);
  await f.restart();
  expect(await view(first)).toEqual({ project: ['sound'], overrides: { sound: false, map: true }, editable: true });
  expect(text(first)).toContain('people make all maps themselves');
  expect(text(first)).toContain('For a map, mark the playable area with a plain floor.');
  expect(text(first)).not.toContain('A 3D model gets');
  expect(text(first)).not.toContain('sounds');
  expect(text(second)).toContain('people make all sounds and 3D models themselves');
  expect(text(second)).not.toContain('For a map, mark');
  project(['icon', 'map', 'sound']);
  expect(text(first)).toContain('people make all icons and maps themselves');
  expect((await view(first, rule('sound', null)))!.overrides).toEqual({ map: true });
  project(['icon']);
  expect(text(first)).toContain('people make all icons and maps themselves');
  await view(first, rule('map', null));
  expect(text(first)).toContain('In this project people make all icons themselves');
  expect(text(first)).not.toContain('For a map, mark');
  expect(text(first)).not.toContain('A 3D model gets');
  project(['map']);
  expect(text(first)).toContain('For a map, mark');
  expect(text(first)).not.toContain('A 3D model gets');
  expect(text(first)).not.toContain('If this task needs an icon');
  project(['icon']);
  expect(await view(second)).toEqual({ project: ['icon'], overrides: { model: true }, editable: true });
  f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(second);
  expect(f.store.db.prepare('SELECT * FROM card_creation_rules').all()).toEqual([]);
});

it('lets only the owner change the agent instructions and never releases a waiting item', async () => {
  const f = await teamCardFixture(), { projectId, workspaceId } = f.scope, cardId = f.card.id, other = f.create('Andere Aufgabe').id;
  const team = (expectedMemberId: string) => ({ projectId, cardId, team: { workspaceId, expectedMemberId } });
  const owner = service(f.store, f.client()), scope = team(f.owner.owner.id), reader = service(f.store, f.client(f.viewer));
  const editor = service(f.store, f.client(f.admin)), asEditor = team(f.admin.member.id), asReader = team(f.viewer.member.id);
  const change = rule('sound', false);
  await f.client().teamCreations(f.scope, { ...f.scope, action: 'setChecks', kinds: ['sound'], people: [f.admin.member.id] });
  expect((await editor.card(asEditor)).passes).toBe(true);
  for (const [member, place] of [[editor, asEditor], [reader, asReader]] as const) {
    expect((await member.card(place)).cardChecks).toEqual({ project: ['sound'], overrides: {}, editable: false });
    await expect(member.card({ ...place, change })).rejects.toThrow('not permitted');
  }
  await f.client().teamCreations(f.scope, { ...f.scope, action: 'setChecks', kinds: ['sound'], people: [] });
  await owner.card({ ...scope, change });
  await owner.card({ ...scope, change: rule('map', true) });
  expect((await owner.card({ ...scope, cardId: other })).cardChecks!.overrides).toEqual({});
  expect((await editor.forStart(asEditor, 'codex')).part!.text).toContain('people make all maps themselves');
  expect((await editor.forStart({ ...asEditor, cardId: other }, 'codex')).part!.text).toContain('people make all sounds themselves');
  // The same rule says whether an agent describes 3D models that it builds itself.
  const models = async () => (await editor.forStart(asEditor, 'codex')).models;
  expect(await models()).toBe('spoken');
  await owner.card({ ...scope, change: rule('model', true) });
  expect(await models()).toBe('never');
  await owner.card({ ...scope, change: rule('model', null) });
  leaveCardModels(f.store, asReader, other, [{ name: 'Brunnen', model: writeModel([{ name: 'Becken', shape: 'block', size: [3, 1, 3], at: [0, 0, 0], turn: [0, 0, 0], color: '#8899aa', look: 'plain', mirror: false }]) }]);
  expect([await models(), (await reader.forStart(asReader, 'codex')).models]).toEqual(['spoken', 'always']);
  const { needId } = await editor.card({ ...asEditor, change: { action: 'addNeed', name: 'Knall', kind: 'sound', wait: true } });
  const creationId = randomUUID(), place = { ...f.scope, expectedMemberId: f.admin.member.id };
  await f.client(f.admin).teamCreations(place, { ...place, action: 'keepCreation', creationId, kind: 'sound', name: 'Knall', roblox: '9112854440' });
  const hung = await editor.card({ ...asEditor, change: { action: 'hangCreation', creationId, needId, on: true } });
  expect(hung.cardChecks?.overrides).toEqual({ map: true, sound: false });
  await owner.card({ ...scope, change: rule('sound', true) });
  await owner.card({ ...scope, change });
  const start = await editor.forStart(asEditor, 'codex');
  expect(start).toMatchObject({ waits: ['Knall'], built: [] });
  expect(start.part!.text).not.toContain('rbxassetid://');
  expect(waitedNeeds(f.store.db, [cardId]).get(cardId)).toEqual(['Knall']);
  const unscoped = await f.client().teamCreations(f.scope, { ...f.scope, action: 'creations', pictures: [] });
  expect(unscoped).not.toHaveProperty('cardChecks');
  expect(unscoped.checks!.kinds).toEqual(['sound']);
  expect(unscoped.items[0]!.waits).toBe(true);
  await owner.card({ ...scope, change: { action: 'passCreation', creationId } });
  expect((await editor.forStart(asEditor, 'codex')).built).toEqual([{ needId, creationId }]);
});

it('refuses another project, an archived card, mismatched IDs and invalid changes without overwriting anything', async () => {
  const f = await teamCardFixture(), cardId = f.card.id, path = join(f.root, 'other');
  mkdirSync(path);
  const projectId = f.store.createProject({ name: 'Anderes Projekt', path }).id;
  const foreign = f.store.createCard({ projectId, columnId: f.store.snapshot(projectId).columns[0]!.id, title: 'Andere Karte' }).id;
  const archived = f.create('Archiv').id;
  f.store.db.prepare("UPDATE cards SET archived_at = '2026-12-25' WHERE id = ?").run(archived);
  const send = (change: object) => f.client().teamCreations(f.scope, { ...f.scope, ...change } as never);
  const set = { ...rule('map', true), cardId };
  for (const id of [foreign, archived, randomUUID(), 'x']) {
    await expect(send({ ...set, cardId: id })).rejects.toThrow();
    await expect(send({ action: 'creations', checksFor: id, pictures: [] })).rejects.toThrow();
  }
  for (const bad of [{ checksFor: f.create('Dritte Karte').id }, { kind: 'video' }, { on: undefined }, { on: 0 }, { on: 'true' }])
    await expect(send({ ...set, ...bad })).rejects.toThrow();
  expect(f.store.db.prepare('SELECT * FROM card_creation_rules').all()).toEqual([]);
  expect((await send(set)).cardChecks).toEqual({ cardId, overrides: { map: true }, editable: true });
});

it('uses only matching card replies, hides the setting on old servers and rejects an unconfirmed change', async () => {
  const f = await teamCardFixture(), { projectId, workspaceId, expectedMemberId } = f.scope, cardId = f.card.id;
  const scope = { projectId, cardId, team: { workspaceId, expectedMemberId } };
  const reply: SharedCreations = { may: true, checks: { kinds: ['icon'], may: true }, items: [], needs: [], pictures: [] };
  const teamCreations = vi.fn<CreationParts['remote']['teamCreations']>(), client = service(f.store, { teamCreations, teamStyle: vi.fn() });
  const cardChecks = { cardId, editable: true, overrides: { icon: false, map: true } };
  for (const body of [reply, { ...reply, cardChecks: { ...cardChecks, cardId: randomUUID() } }]) {
    teamCreations.mockResolvedValue(checkedCreations(body));
    expect(await client.card(scope)).not.toHaveProperty('cardChecks');
    expect((await client.forStart(scope, 'codex')).part!.text).toContain('people make all icons themselves');
    await expect(client.card({ ...scope, change: rule('map', true) })).rejects.toThrow('nicht bestätigt');
  }
  teamCreations.mockResolvedValue(checkedCreations({ ...reply, cardChecks }));
  await expect(client.card({ ...scope, change: rule('map', null) })).rejects.toThrow('nicht bestätigt');
  for (const bad of [{ cardId: 'x' }, { editable: 1 }, { overrides: [] }, { overrides: { icon: null } }, { overrides: { video: true } }])
    expect(() => checkedCreations({ ...reply, cardChecks: { ...cardChecks, ...bad } })).toThrow();
});
