import { randomUUID } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { projectNeeds, waitedNeeds } from '../../src/main/card-needs';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService } from '../../src/main/creation-service';
import { cardCreations, projectCreations } from '../../src/main/creations';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { checkedCreations, type CreationKind, type CreationsView } from '../../src/shared/creations';
import { readIcon } from '../../src/shared/icon-svg';
import { teamCardFixture } from './team-card-fixture';

const coin = readIcon('<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#e8b04a"/></svg>');
function alone() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-checks-')), store = new StudioStore(join(root, 'studio.sqlite')), changed = vi.fn();
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id, service = new CreationService({ store, remote: {} as never, owner: async () => null, raster: async () => Buffer.from('png'), changed });
  const cardId = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Tor bauen' }).id;
  return { store, projectId, cardId, service, changed, call: (input: object): Promise<CreationsView> => service.handle({ projectId, ...input } as never),
    start: (report: 'message' | null = 'message') => startCardCreations(store, { id: cardId, projectId }, 'codex', { report }) };
}

it('tells agents on cards what people make themselves', async () => {
  const f = alone();
  expect((await f.call({ action: 'read' })).checks).toEqual({ kinds: [], may: true, people: [] });
  expect(f.start().part).toBeNull();
  expect((await f.call({ action: 'setChecks', kinds: ['model', 'sound', 'model'], people: [randomUUID()] })).checks).toEqual({ kinds: ['model', 'sound'], may: true, people: [] });
  const { text } = f.start().part!;
  expect(text).toContain('In this project people make all 3D models and sounds themselves and look at each one first. Do not make, generate, download or change any');
  for (const words of ['one simple placeholder of your own', 'Missing: icon, picture, sound or model']) expect(text).toContain(words);
  // An agent that cannot report anything still has to leave these to people.
  expect(f.start(null).part!.text).toContain('one simple placeholder of your own');
  expect(f.start(null).part!.text).not.toContain('Missing:');
  await f.call({ action: 'setChecks', kinds: ['icon', 'picture', 'sound'], people: [] });
  expect(f.start().part!.text).toContain('all icons, pictures and sounds themselves');
  await f.call({ action: 'setChecks', kinds: [], people: [] });
  expect(f.start().part).toBeNull();
});

it('takes what the person at this device brings in as seen', async () => {
  const f = alone();
  await f.call({ action: 'setChecks', kinds: ['sound'], people: [] });
  const { collection } = await f.call({ action: 'addSound', link: '9112854440', cardId: f.cardId });
  expect(collection[0]).not.toHaveProperty('waits');
  expect(await f.service.card({ projectId: f.projectId, cardId: f.cardId })).toMatchObject({ may: true, passes: true });
  expect(f.start().part!.text).toContain('rbxassetid://9112854440');
});

it('refuses a rule that makes no sense', async () => {
  const f = alone();
  for (const wrong of [{ kinds: ['video'] }, { kinds: 'all' }, { people: 'all' }, { people: [7] }, { people: Array.from({ length: 101 }, () => 'x') }]) await expect(f.call({ action: 'setChecks', kinds: ['sound'], people: [], ...wrong })).rejects.toThrow('Ungültige Sammlung.');
  await expect(f.call({ action: 'passCreation', creationId: 'x' })).rejects.toThrow('Ungültige Sammlung.');
  // Neither one that is gone nor one of another project.
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-creation-other-')); onTestFinished(() => removeFolder(folder));
  const other = f.store.createProject({ name: 'Zweites Beispiel', path: folder }).id, { collection: [sound] } = await f.call({ action: 'addSound', projectId: other, link: '9112854440' });
  for (const creationId of [randomUUID(), sound!.id]) await expect(f.call({ action: 'passCreation', creationId })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  expect((await f.call({ action: 'read' })).checks!.kinds).toEqual([]);
});

async function team() {
  const f = await teamCardFixture(), { store, projectId } = f, cardId = f.card.id;
  setTeamCapabilityGrant(store.db, f.owner.credential, projectId, f.editor.member.id, 'start_agent', true);
  const boss = { member: f.owner.owner, credential: f.owner.credential } as unknown as typeof f.editor, scopeOf = (who: typeof f.editor) => ({ ...f.scope, expectedMemberId: who.member.id });
  const ask = (who: typeof f.editor, change: object = { action: 'creations', pictures: [] }) => f.client(who).teamCreations(scopeOf(who), { ...scopeOf(who), ...change } as never);
  const keep = async (who: typeof f.editor, kind: CreationKind = 'icon') => { const creationId = randomUUID(); await ask(who, { action: 'keepCreation', creationId, name: 'Tor', ...(kind === 'icon' ? { kind, svg: coin } : { kind, roblox: '9112854440' }) }); return creationId; };
  const rules = (kinds: CreationKind[], people: string[] = []) => ask(boss, { action: 'setChecks', kinds, people });
  return { ...f, store, projectId, cardId, boss, scopeOf, ask, keep, rules, waits: (id: string) => projectCreations(store, projectId).find(item => item.id === id)!.waits ?? false };
}

it('lets only the owner choose what is checked, and who may say that it fits', async () => {
  const f = await team(), { editor, admin, viewer, boss } = f, names = [admin, editor].map(({ member }) => ({ id: member.id, name: member.displayName, on: false })).sort((a, b) => a.name.localeCompare(b.name));
  // Whoever can bring nothing in is not asked either.
  expect((await f.ask(boss)).checks).toEqual({ kinds: [], may: true, people: names });
  expect((await f.ask(editor)).checks).toEqual({ kinds: [], may: false });
  for (const who of [editor, admin, viewer]) await expect(f.ask(who, { action: 'setChecks', kinds: ['icon'], people: [who.member.id] })).rejects.toThrow('not permitted');
  expect((await f.rules(['icon'], [editor.member.id, viewer.member.id])).checks).toEqual({ kinds: ['icon'], may: true, people: names.map(item => ({ ...item, on: item.id === editor.member.id })) });
  expect((await f.ask(editor)).checks).toEqual({ kinds: ['icon'], may: true });
  // The owner sees the same at the device that holds the project.
  const here = new CreationService({ store: f.store, remote: {} as never, owner: async () => null, raster: async () => Buffer.from('png') });
  expect((await here.handle({ projectId: f.projectId, action: 'setChecks', kinds: ['icon'], people: [editor.member.id, randomUUID()] })).checks).toEqual({ kinds: ['icon'], may: true, people: names.map(item => ({ ...item, on: item.id === editor.member.id })) });
  expect(f.store.db.prepare('SELECT people FROM creation_rules').pluck().get()).toBe(JSON.stringify([editor.member.id]));
  // Being on the list is not enough without the right to change something here.
  expect((await f.ask(viewer)).checks).toEqual({ kinds: ['icon'], may: false });
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, editor.member.id, 'start_agent', false);
  expect((await f.ask(editor)).checks!.may).toBe(false);
});

it('keeps something back until one of them says that it fits', async () => {
  const f = await team(), needId = randomUUID();
  const before = await f.keep(f.admin);
  await f.rules(['icon'], [f.editor.member.id]);
  await f.ask(f.admin, { action: 'addNeed', needId, cardId: f.cardId, kind: 'icon', name: 'Tor', wait: true });
  const id = await f.keep(f.admin), sound = await f.keep(f.admin, 'sound');
  // What was there already, other kinds, and what comes from somebody who may say so.
  expect([before, id, sound, await f.keep(f.editor), await f.keep(f.boss)].map(f.waits)).toEqual([false, true, false, false, false]);
  await f.ask(f.admin, { action: 'hangCreation', creationId: id, cardId: f.cardId, on: true, needId });
  expect(cardCreations(f.store, f.cardId)[0]!.waits).toBe(true);
  expect((await f.ask(f.viewer)).items.find(item => item.id === id)!.waits).toBe(true);

  const start = () => startCardCreations(f.store, { id: f.cardId, projectId: f.projectId }, 'codex', { report: 'message' });
  expect(waitedNeeds(f.store.db, [f.cardId]).get(f.cardId)).toEqual(['Tor']);
  // It is no file that this device could not load.
  expect([start().built, start().part!.count, start().part!.absent]).toEqual([[], undefined, undefined]);
  expect(start().part!.text).toContain('Not there yet, a person takes care of it:\n- icon “Tor”');
  expect(start().part!.text).not.toContain('The user chose these');

  for (const who of [f.admin, f.viewer]) await expect(f.ask(who, { action: 'passCreation', creationId: id })).rejects.toThrow('not permitted');
  await expect(f.ask(f.editor, { action: 'passCreation', creationId: randomUUID() })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  expect((await f.ask(f.editor, { action: 'passCreation', creationId: id })).items.some(({ waits }) => waits)).toBe(false);
  expect(waitedNeeds(f.store.db, [f.cardId]).size).toBe(0);
  expect(start()).toMatchObject({ built: [{ needId, creationId: id }] });
  expect(start().part!.text).toContain('The user chose these');
});

it('waits no longer once nobody checks that kind, and asks for another one after a refusal', async () => {
  const f = await team(), needId = randomUUID();
  await f.rules(['icon', 'sound']);
  await f.ask(f.admin, { action: 'addNeed', needId, cardId: f.cardId, kind: 'icon', name: 'Tor', wait: false });
  const icon = await f.keep(f.admin), sound = await f.keep(f.admin, 'sound');
  await f.ask(f.admin, { action: 'hangCreation', creationId: icon, cardId: f.cardId, on: true, needId });
  await f.rules(['icon']);
  expect([icon, sound].map(f.waits)).toEqual([true, false]);
  await f.ask(f.boss, { action: 'removeCreation', creationId: icon });
  expect(projectNeeds(f.store, f.projectId)[0]).not.toHaveProperty('creationId');
  expect(f.store.db.prepare('SELECT count(*) FROM creation_checks').pluck().get()).toBe(0);
});

it('works the same on the device of a member', async () => {
  const f = await team(), root = mkdtempSync(join(tmpdir(), 'branchloom-creation-member-')), store = new StudioStore(join(root, 'studio.sqlite')), needId = randomUUID();
  onTestFinished(() => { store.close(); removeFolder(root); });
  const member = (who: typeof f.editor) => { const service = new CreationService({ store, remote: f.client(who), owner: async () => null, raster: async () => Buffer.from('png') }), { projectId, workspaceId, expectedMemberId } = f.scopeOf(who), scope = { projectId, team: { workspaceId, expectedMemberId } };
    return { service, scope, call: (input: object) => service.handle({ ...scope, ...input } as never) }; };
  const editor = member(f.editor), admin = member(f.admin);
  await f.rules(['sound'], [f.editor.member.id]);
  await admin.call({ action: 'read' });
  await f.ask(f.admin, { action: 'addNeed', needId, cardId: f.cardId, kind: 'sound', name: 'Bumm', wait: true });
  const { collection: [sound], checks } = await admin.call({ action: 'addSound', link: '9112854440', cardId: f.cardId, needId });
  expect([sound!.waits, checks]).toEqual([true, { kinds: ['sound'], may: false }]);
  const start = await editor.service.forStart({ ...editor.scope, cardId: f.cardId }, 'codex');
  expect(start).toMatchObject({ waits: ['Bumm'], built: [] });
  for (const words of ['people make all sounds themselves', 'Not there yet', '- sound “Bumm”']) expect(start.part!.text).toContain(words);
  expect(await admin.service.card({ ...admin.scope, cardId: f.cardId })).not.toHaveProperty('passes');
  const passed = await editor.service.card({ ...editor.scope, cardId: f.cardId, change: { action: 'passCreation', creationId: sound!.id } });
  expect([passed.passes, passed.items[0]!.waits]).toEqual([true, undefined]);
  expect((await editor.service.forStart({ ...editor.scope, cardId: f.cardId }, 'codex')).waits).toEqual([]);
  expect((await editor.call({ action: 'passCreation', creationId: sound!.id })).collection).toHaveLength(1);
});

it('reads what a team server says about it strictly', () => {
  const read = (checks: unknown) => checkedCreations({ may: true, items: [], pictures: [], needs: [], ...(checks !== undefined && { checks }) }).checks, good = { kinds: ['model'], may: false, people: [{ id: 'm', name: 'Mira', on: true }] };
  expect([read(undefined), read(good), read({ kinds: [], may: true })]).toEqual([undefined, good, { kinds: [], may: true }]);
  for (const wrong of [null, { ...good, kinds: ['video'] }, { ...good, may: 1 }, { ...good, people: [{ id: 'm', name: 7, on: true }] }, { ...good, people: [{ id: 'm', name: 'x', on: 1 }] }, { ...good, people: {} }]) expect(() => read(wrong)).toThrow('Ungültige Sammlung.');
});
