import { randomUUID } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { projectNeeds, waitedNeeds } from '../../src/main/card-needs';
import { installCreationChecks } from '../../src/main/creation-checks';
import { CreationDesk, installCreationDesk } from '../../src/main/creation-desk';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService } from '../../src/main/creation-service';
import { cardCreations, changeCreations, projectCreations } from '../../src/main/creations';
import { removeFolder } from '../../src/main/remove-folder';
import { globalInboxItems } from '../../src/main/global-inbox';
import { reviewInboxItems } from '../../src/main/review-inbox';
import { StudioStore } from '../../src/main/store';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { checkedCreations, type CreationKind, type CreationsView } from '../../src/shared/creations';
import { readIcon } from '../../src/shared/icon-svg';
import { teamCardFixture } from './team-card-fixture';

const extensions = { studioGame: () => ({ key: 'place:1', name: 'Garden' }) };
const coin = readIcon('<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="28" fill="#e8b04a"/></svg>');
function alone() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-checks-')), store = new StudioStore(join(root, 'studio.sqlite')), changed = vi.fn();
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id, service = new CreationService({ store, extensions, remote: {} as never, owner: async () => null, raster: async () => Buffer.from('png'), changed });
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
  for (const words of ['one simple placeholder of your own', 'Missing: icon, picture, sound, model or map']) expect(text).toContain(words);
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
  const member = (who: typeof f.editor) => { const service = new CreationService({ store, extensions, remote: f.client(who), owner: async () => null, raster: async () => Buffer.from('png') }), { projectId, workspaceId, expectedMemberId } = f.scopeOf(who), scope = { projectId, team: { workspaceId, expectedMemberId } };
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

it('reads what a team server says about a thing that was given back strictly', () => {
  const read = (more: object) => checkedCreations({ may: true, items: [{ id: randomUUID(), kind: 'icon', name: 'Tor', cards: [], mine: false, ...more }], pictures: [] }).items[0]!;
  expect([read({ waits: true, notYet: 'Das  Dach' }).notYet, read({ waits: true, notYet: '' }).notYet, read({ waits: true })]).toEqual(['Das Dach', '', expect.not.objectContaining({ notYet: expect.anything() })]);
  // Whatever fits is no longer given back.
  expect(read({ notYet: 'Höher' })).not.toHaveProperty('notYet');
  for (const notYet of [7, null, 'x'.repeat(301)]) expect(() => read({ waits: true, notYet })).toThrow('Ungültige Sammlung.');
});

it('reads what a team server says about it strictly', () => {
  const read = (checks: unknown) => checkedCreations({ may: true, items: [], pictures: [], needs: [], ...(checks !== undefined && { checks }) }).checks, good = { kinds: ['model'], may: false, people: [{ id: 'm', name: 'Mira', on: true }] };
  expect([read(undefined), read(good), read({ kinds: [], may: true })]).toEqual([undefined, good, { kinds: [], may: true }]);
  for (const wrong of [null, { ...good, kinds: ['video'] }, { ...good, may: 1 }, { ...good, people: [{ id: 'm', name: 7, on: true }] }, { ...good, people: [{ id: 'm', name: 'x', on: 1 }] }, { ...good, people: {} }]) expect(() => read(wrong)).toThrow('Ungültige Sammlung.');
});

it('gives something back with a few words and still lets it fit later', async () => {
  const f = await team(), needId = randomUUID();
  await f.rules(['icon'], [f.editor.member.id]);
  await f.ask(f.admin, { action: 'addNeed', needId, cardId: f.cardId, kind: 'icon', name: 'Tor', wait: true });
  const id = await f.keep(f.admin), other = await f.keep(f.admin);
  await f.ask(f.admin, { action: 'hangCreation', creationId: id, cardId: f.cardId, on: true, needId });
  const item = async (who = f.admin, creationId = id) => (await f.ask(who)).items.find(each => each.id === creationId)!, start = () => startCardCreations(f.store, { id: f.cardId, projectId: f.projectId }, 'codex', { report: 'message' });
  expect(await item()).not.toHaveProperty('notYet');

  for (const who of [f.admin, f.viewer]) await expect(f.ask(who, { action: 'returnCreation', creationId: id })).rejects.toThrow('not permitted');
  await expect(f.ask(f.editor, { action: 'returnCreation', creationId: randomUUID() })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  await f.ask(f.editor, { action: 'returnCreation', creationId: id, say: '  Das Dach\n höher  ' });
  await f.ask(f.boss, { action: 'returnCreation', creationId: other });
  expect([await item(f.viewer), await item(f.admin, other)]).toMatchObject([{ waits: true, notYet: 'Das Dach höher' }, { waits: true, notYet: '' }]);
  expect(cardCreations(f.store, f.cardId)[0]).toMatchObject({ waits: true, notYet: 'Das Dach höher' });
  // For the agent nothing changes. It neither gets the thing nor what was said about it.
  expect(waitedNeeds(f.store.db, [f.cardId]).get(f.cardId)).toEqual(['Tor']);
  expect(start().built).toEqual([]);
  expect(start().part!.text).not.toContain('Dach');

  // Somebody may think again, first about the words and then about the whole thing.
  await f.ask(f.boss, { action: 'returnCreation', creationId: id, say: 'Doch nur breiter' });
  expect((await item()).notYet).toBe('Doch nur breiter');
  await f.ask(f.boss, { action: 'passCreation', creationId: id });
  expect(await item()).not.toHaveProperty('notYet');
  expect(start()).toMatchObject({ built: [{ needId, creationId: id }] });
  await expect(f.ask(f.editor, { action: 'returnCreation', creationId: id })).rejects.toThrow('Dazu hat schon jemand „Passt“ gesagt.');
});

it('gives nothing back that makes no sense or names a secret', async () => {
  const f = await team();
  await f.rules(['icon']);
  const id = await f.keep(f.admin), secret = `sk-${'a1B2'.repeat(12)}`, say = (words: unknown, creationId: unknown = id) => f.ask(f.boss, { action: 'returnCreation', creationId, say: words });
  for (const wrong of [7, null, 'x'.repeat(301)]) await expect(say(wrong)).rejects.toThrow('Der Teamserver hat den Eintrag abgelehnt');
  await expect(say('Höher', 'x')).rejects.toThrow('Der Teamserver hat den Eintrag abgelehnt');
  await expect(say(`Nimm ${secret}`)).rejects.toThrow('Zugangsdaten aus dem Text entfernen.');
  expect(projectCreations(f.store, f.projectId)[0]).not.toHaveProperty('notYet');
  await say('x'.repeat(300));
  expect(projectCreations(f.store, f.projectId)[0]!.notYet).toHaveLength(300);
  await say('   ');
  expect(projectCreations(f.store, f.projectId)[0]!.notYet).toBe('');
});

it('knows an earlier database that only had what waits', async () => {
  const f = await team();
  await f.rules(['icon']);
  const id = await f.keep(f.admin);
  f.store.db.exec('ALTER TABLE creation_checks DROP COLUMN not_yet');
  installCreationChecks(f.store.db); installCreationChecks(f.store.db);
  expect(f.waits(id)).toBe(true);
  await f.ask(f.boss, { action: 'returnCreation', creationId: id, say: 'Höher' });
  expect(projectCreations(f.store, f.projectId)[0]!.notYet).toBe('Höher');

  // The same for the suggestions on this device.
  const desk = new CreationDesk(f.store), scope = { projectId: f.projectId }, round = (wish: string, instead?: string, more: object = {}) => ({ id: randomUUID(), wish, ...(instead && { instead }), icons: [], ...more });
  desk.add(scope, round('Tor'));
  f.store.db.exec('ALTER TABLE creation_rounds DROP COLUMN instead');
  installCreationDesk(f.store.db); installCreationDesk(f.store.db);
  desk.add(scope, round('Turm', id));
  expect(desk.rounds(scope).map(({ wish, instead }) => [wish, instead])).toEqual([['Tor', undefined], ['Turm', id]]);

  // Rounds from before belong together when they changed the same wish.
  desk.add(scope, round('Tor', undefined, { change: 'Breiter' })); desk.add(scope, round('Turm', undefined, { change: 'Höher' }));
  f.store.db.exec('ALTER TABLE creation_rounds DROP COLUMN work');
  installCreationDesk(f.store.db); installCreationDesk(f.store.db);
  const [gate, tower, ...changed] = desk.rounds(scope);
  expect([gate, tower, ...changed].map(entry => entry!.of)).toEqual([undefined, undefined, gate!.id, tower!.id]);
});

it('gives it back from the device of the owner and from the one of a member', async () => {
  const f = await team(), root = mkdtempSync(join(tmpdir(), 'branchloom-creation-back-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  await f.rules(['icon'], [f.editor.member.id]);
  const [first, second] = [await f.keep(f.admin), await f.keep(f.admin)], { projectId, workspaceId, expectedMemberId } = f.scopeOf(f.editor);
  const away = new CreationService({ store, remote: f.client(f.editor), owner: async () => null, raster: async () => Buffer.from('png') }), here = new CreationService({ store: f.store, remote: {} as never, owner: async () => null, raster: async () => Buffer.from('png') });
  await away.handle({ projectId, team: { workspaceId, expectedMemberId }, action: 'returnCreation', creationId: first, say: 'Höher' });
  const { collection } = await here.handle({ projectId, action: 'returnCreation', creationId: second });
  expect(collection.map(({ id, notYet }) => [id, notYet])).toEqual([[first, 'Höher'], [second, '']]);
  expect((await away.handle({ projectId, team: { workspaceId, expectedMemberId }, action: 'read' })).collection.map(({ notYet }) => notYet)).toEqual(['Höher', '']);
  await expect(here.handle({ projectId, action: 'returnCreation', creationId: first, say: 5 } as never)).rejects.toThrow('Ungültige Sammlung.');
});

it('counts for the page of decisions what nobody has looked at', async () => {
  const f = await team(), page = (projectId = f.projectId) => reviewInboxItems(f.store, { projectId }), folder = mkdtempSync(join(tmpdir(), 'branchloom-creation-count-'));
  onTestFinished(() => removeFolder(folder));
  const other = f.store.createProject({ name: 'Zweites Beispiel', path: folder }).id;
  await f.rules(['icon']);
  expect(page()).not.toHaveProperty('creations');
  const [first] = [await f.keep(f.admin), await f.keep(f.admin), await f.keep(f.boss), await f.keep(f.admin, 'sound')];
  expect([page().creations, page(other).creations, page().items]).toEqual([2, undefined, []]);
  // Whoever said "not yet" has decided. The maker is next.
  await f.ask(f.boss, { action: 'returnCreation', creationId: first });
  expect(page().creations).toBe(1);
});

it('lists across all projects what nobody has looked at', async () => {
  const f = await team(), listed = (input = {}) => globalInboxItems(f.store, input).items.filter(({ kind }) => kind === 'creation');
  await f.rules(['icon', 'sound']);
  const icon = await f.keep(f.admin), sound = await f.keep(f.admin, 'sound'), own = await f.keep(f.boss);
  expect(listed().map(({ sourceId }) => sourceId).sort()).toEqual([icon, sound].sort());
  expect(listed().map(({ sourceId }) => sourceId)).not.toContain(own);
  expect(listed().find(({ sourceId }) => sourceId === icon)).toMatchObject({ id: 'creation:' + icon, category: 'approval', projectId: f.projectId, title: 'Tor', detail: 'Passt dieses Icon?' });
  expect(listed().find(({ sourceId }) => sourceId === sound)!.detail).toBe('Passt dieser Sound?');
  expect([listed({ query: 'tor' }).length, listed({ category: 'approval' }).length, listed({ category: 'review' }).length]).toEqual([2, 2, 0]);
  await f.ask(f.boss, { action: 'passCreation', creationId: icon });
  await f.ask(f.boss, { action: 'returnCreation', creationId: sound });
  expect(listed()).toEqual([]);
});

it('puts a new version in the place of the one that was given back', async () => {
  const f = await team(), needId = randomUUID(), second = f.store.createCard({ projectId: f.projectId, columnId: f.store.snapshot(f.projectId).columns[0]!.id, title: 'Hafen' }).id;
  await f.rules(['icon']);
  await f.ask(f.admin, { action: 'addNeed', needId, cardId: f.cardId, kind: 'icon', name: 'Tor', wait: true });
  const old = await f.keep(f.admin), star = readIcon('<svg viewBox="0 0 64 64"><path d="M8 8 L56 56 Z"/></svg>');
  await f.ask(f.admin, { action: 'hangCreation', creationId: old, cardId: f.cardId, on: true, needId });
  await f.ask(f.admin, { action: 'hangCreation', creationId: old, cardId: second, on: true });
  const renew = (who = f.admin, instead: unknown = old, creationId = randomUUID()) => f.ask(who, { action: 'keepCreation', creationId, kind: 'icon', name: 'Tor mit Dach', svg: star, instead }).then(() => creationId), ids = () => projectCreations(f.store, f.projectId).map(({ id }) => id);

  // As long as nobody has said "not yet", both stay side by side.
  const beside = await renew();
  expect([ids(), projectNeeds(f.store, f.projectId)[0]!.creationId]).toEqual([[old, beside], old]);
  await f.ask(f.boss, { action: 'returnCreation', creationId: old, say: 'Ein Dach' });
  // It belongs to somebody else, so it does not go away by the hand of another member.
  await expect(renew(f.editor)).rejects.toThrow('not permitted');
  await expect(renew(f.admin, 'x')).rejects.toThrow('Der Teamserver hat den Eintrag abgelehnt');
  expect(ids()).toEqual([old, beside]);
  const next = await renew();
  expect(projectCreations(f.store, f.projectId)).toMatchObject([{ id: beside, cards: [] }, { id: next, name: 'Tor mit Dach', waits: true, cards: [f.cardId, second] }]);
  expect(projectCreations(f.store, f.projectId)[1]).not.toHaveProperty('notYet');
  expect(projectNeeds(f.store, f.projectId)[0]!.creationId).toBe(next);
  // The card goes on waiting, now for the look at the new one.
  expect(waitedNeeds(f.store.db, [f.cardId]).get(f.cardId)).toEqual(['Tor']);
  await f.ask(f.boss, { action: 'passCreation', creationId: next });
  expect(startCardCreations(f.store, { id: f.cardId, projectId: f.projectId }, 'codex', { report: 'message' })).toMatchObject({ built: [{ needId, creationId: next }] });
  // The answer got lost and is asked for once more, or the old one is long gone.
  await renew(f.admin, old, next);
  await renew(f.admin, randomUUID());
  expect(ids()).toHaveLength(3);
  // Nothing of another project goes away, not even by the hand of the owner.
  const folder = mkdtempSync(join(tmpdir(), 'branchloom-creation-other-')); onTestFinished(() => removeFolder(folder));
  const other = f.store.createProject({ name: 'Zweites Beispiel', path: folder }).id, foreign = randomUUID();
  changeCreations(f.store, other, { action: 'keepCreation', creationId: foreign, kind: 'icon', name: 'Turm', svg: coin }, null);
  f.store.db.prepare("INSERT INTO creation_checks (creation_id, not_yet) VALUES (?, '')").run(foreign);
  for (const who of [f.admin, f.boss]) await renew(who, foreign);
  expect(projectCreations(f.store, other)).toMatchObject([{ id: foreign, notYet: '' }]);
});

it('remembers over several rounds what a suggestion is meant to replace', async () => {
  const f = await team(), root = mkdtempSync(join(tmpdir(), 'branchloom-creation-rounds-')), store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { store.close(); removeFolder(root); });
  let made = 0;
  const icon = () => ({ name: `Tor ${++made}`, svg: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${10 + made}"/></svg>` });
  const open = () => new CreationService({ store, remote: f.client(f.admin), owner: async () => null, raster: async () => Buffer.from('png'), execute: async ({ outputPath }) => writeFileSync(outputPath, JSON.stringify({ icons: [icon(), icon(), icon(), icon()] })) }), { projectId, workspaceId, expectedMemberId } = f.scopeOf(f.admin), scope = { projectId, team: { workspaceId, expectedMemberId } };
  let service = open();
  const call = (input: object): Promise<CreationsView> => service.handle({ ...scope, ...input } as never), draw = async (basis: string | undefined, words: string) => { const { rounds } = await call({ action: 'read' }); await call({ action: 'draw', words, language: 'de', ...(basis && { basis }) }); return vi.waitFor(async () => { const view = await call({ action: 'read' }); expect(view.failed).toBeUndefined(); expect(view.rounds.length).toBe(rounds.length + 1); return view.rounds.at(-1)!; }); };
  store.saveWorkflowAgentSettings({ agentId: store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true }).id, model: 'synthetic', effort: null });
  await f.rules(['icon']);
  const other = await f.keep(f.editor), first = (await draw(undefined, 'Ein Tor')).icons[0]!.id;
  await call({ action: 'keep', creationId: first });
  expect((await draw(first, 'Breiter')).instead).toBeUndefined();
  await f.ask(f.boss, { action: 'returnCreation', creationId: first, say: 'Ein Dach' });
  const round = await draw(first, 'Ein Dach'), later = await draw(round.icons[0]!.id, 'Dickerer Rand');
  service = open();
  expect((await call({ action: 'read' })).rounds.map(({ instead }) => instead)).toEqual([undefined, undefined, first, first]);
  // Whoever improves the thing of somebody else leaves that one alone.
  await f.ask(f.boss, { action: 'returnCreation', creationId: other, say: 'Runder' });
  const mine = (await draw(other, 'Runder')).icons[0]!.id;
  expect((await call({ action: 'keep', creationId: mine })).collection.map(({ id }) => id)).toEqual([other, first, mine]);
  await f.ask(f.boss, { action: 'removeCreation', creationId: other }); await f.ask(f.boss, { action: 'removeCreation', creationId: mine });
  const { collection } = await call({ action: 'keep', creationId: later.icons[0]!.id });
  expect(collection.map(({ id, waits, notYet }) => [id, waits, notYet])).toEqual([[later.icons[0]!.id, true, undefined]]);
});
