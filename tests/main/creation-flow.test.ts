import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService, type CreationParts } from '../../src/main/creation-service';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { setProjectRunPause } from '../../src/main/project-pause';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { CREATIONS_UNDERWAY, VERSION_CHANGED, type CreationFormat, type CreationScope, type CreationsView, type TeamCreationsRequest } from '../../src/shared/creations';
import { teamOutage } from '../../src/shared/team-outage';
import { teamCardFixture } from './team-card-fixture';

/** What an agent answers, one drawing for each radius. */
const icons = (...radii: number[]) => ({ icons: radii.map(radius => ({ name: `Münze ${radius}`, svg: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${radius}" fill="#e8b04a"/></svg>` })) });
/** Rough models, one for each height. */
const stands = (...heights: number[]) => ({ models: heights.map(height => ({ name: `Stand ${height}`, parts: [['Boden', [4, 1, 4], [0, 0.5, 0]], ['Theke', [3, height, 1], [0, 1 + height / 2, 1]]].map(([name, size, at]) => ({ name, shape: 'block', size, at, turn: [0, 0, 0], color: '#8b5a2b', look: 'plain', mirror: false })) })) });
const png = (name: string) => Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.from(name)]);
/** Something that comes when the test says so. */
function later<Value = void>() { let give!: (value: Value) => void; const come = new Promise<Value>(resolve => { give = resolve; }); return { come, give }; }

/** One person at one computer. `answers` stand in for the agent that draws, `paintings` for the pictures of Codex. */
function computer(remote = {} as CreationParts['remote'], cloud?: CreationScope) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-flow-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  vi.stubEnv('CODEX_HOME', join(root, 'codex'));
  onTestFinished(() => { vi.unstubAllEnvs(); store.close(); removeFolder(root); });
  const scope = cloud ?? { projectId: store.createProject({ name: 'Beispielprojekt', path: root }).id };
  store.saveWorkflowAgentSettings({ agentId: store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true }).id, model: 'synthetic', effort: null });
  const asked: string[] = [], stopped: string[] = [], answers: (object | Promise<object>)[] = [], paintings: (string[] | Promise<string[]>)[] = [];
  const open = () => new CreationService({ store, remote, owner: async () => null, raster: async svg => Buffer.from(`png ${svg.length}`),
    // Like the real program it ends as soon as nobody wants the answer any more.
    execute: async ({ stdin, outputPath, signal }) => {
      asked.push(stdin!);
      const ended = new Promise<never>((_, reject) => { signal?.addEventListener('abort', () => { stopped.push(stdin!); reject(new Error('Ended')); }); });
      writeFileSync(outputPath, JSON.stringify(await Promise.race([answers.shift() ?? Promise.reject(new Error('Unexpected model call')), ended])));
    },
    paint: async () => {
      const names = await paintings.shift() ?? [], thread = randomUUID(), folder = join(process.env.CODEX_HOME!, 'generated_images', thread);
      mkdirSync(folder, { recursive: true });
      for (const [index, name] of names.entries()) writeFileSync(join(folder, `ig_${index}.png`), png(name));
      return { thread, said: JSON.stringify({ names, problem: null }), trouble: null };
    } });
  let service = open();
  const call = (input: object): Promise<CreationsView> => service.handle({ ...scope, ...input } as never), read = () => call({ action: 'read' });
  const lies = (name: string) => { try { return readdirSync(join(root, 'creations', name)).sort(); } catch { return []; } };
  return { root, scope, asked, stopped, answers, paintings, call, read, get store() { return store; }, get service() { return service; },
    keep: (creationId: string) => call({ action: 'keep', creationId }),
    hang: (creationId: string, cardId: string, on = true) => call({ action: 'hangCreation', creationId, cardId, on }),
    save: (creationId: string, format: CreationFormat) => service.file({ ...scope, creationId, format }),
    drafts: () => lies('drafts'), files: () => lies('files'),
    card: (title: string) => store.createCard({ projectId: scope.projectId, columnId: store.snapshot(scope.projectId).columns[0]!.id, title }).id,
    /** Asks without waiting for the answer. */
    async order(words: string, more: object = {}) { return (await call({ action: 'draw', words, language: 'de', ...more })).asking!.at(-1)!; },
    /** Waits until only so many are still on their way. */
    left: (count = 0) => vi.waitFor(async () => { const now = await read(); if ((now.asking?.length ?? 0) > count) throw new Error('Still asking'); return now; }),
    /** Asks, waits for the answer and gives back what came. */
    async draw(words: string, more: object = {}) {
      await this.order(words, more);
      const view = await this.left();
      expect(view.failed).toBeUndefined();
      return view.rounds.at(-1)!.icons;
    },
    restart() { service.dispose(); store.close(); store = new StudioStore(file); service = open(); } };
}

/** The owner and a member who may start agents, each at a computer of their own, with a real team server between them. */
async function together() {
  const server = await teamCardFixture(), { projectId, owner, editor } = server, { workspaceId } = server.scope;
  setTeamCapabilityGrant(server.store.db, owner.credential, projectId, editor.member.id, 'start_agent', true);
  const at = (who: Pick<typeof editor, 'credential'> & { member: { id: string } }) => {
    const client = server.client(who as never), way: { back?: (request: TeamCreationsRequest) => unknown; down?: true } = {}, gone = () => new Error(teamOutage(server.address()));
    const reach = () => { if (way.down) throw gone(); };
    // The server has done its part by then. `way.back` decides what becomes of its answer.
    const teamCreations: CreationParts['remote']['teamCreations'] = async (place, request) => { reach(); const answer = await client.teamCreations(place, request); await way.back?.(request); return answer; };
    return Object.assign(computer({ teamStyle: async place => { reach(); return client.teamStyle(place); }, teamCreations }, { projectId, team: { workspaceId, expectedMemberId: who.member.id } }), { way,
      /** The answer to the next request of this kind gets lost. */
      lose(action: TeamCreationsRequest['action']) { way.back = request => { if (request.action === action) { way.back = undefined; throw gone(); } }; } });
  };
  return { server, cardId: server.card.id, boss: at({ member: owner.owner, credential: owner.credential }), mika: at(editor) };
}
const LOST = 'Coordinator is unavailable.', CLOSED = 'Branchloom wurde geschlossen, bevor der Agent fertig war.';
/** What stands in the collection and what is kept as an earlier version, by id. */
const both = ({ collection, past }: CreationsView) => [collection, past!].map(items => items.map(({ id }) => id));

it('improves one of several pictures and leaves the drafts, the earlier version and its card alone', async () => {
  const f = computer(), cardId = f.card('Hafen bauen');
  f.paintings.push(['Hafen', 'Boot'], ['Hafen mit Nebel']);
  const [first, other] = await f.draw('Hafen', { kind: 'picture' });
  await f.keep(first!.id);
  await f.hang(first!.id, cardId);
  const [next] = await f.draw('mehr Nebel', { basis: first!.id }), view = await f.keep(next!.id);
  // The card keeps the version that was chosen for it, and the collection says the same.
  expect(view.collection.map(({ id, version, cards }) => [id, version!.number, cards])).toEqual([[first!.id, 1, [cardId]], [next!.id, 2, []]]);
  expect((await f.service.card({ ...f.scope, cardId } as never)).items).toMatchObject([{ id: first!.id, version: { number: 1 } }]);
  // All suggestions are still there, and there is one file for each version, however often somebody presses.
  expect((await f.keep(next!.id)).collection).toEqual(view.collection);
  expect(view.rounds.map(({ icons: made }) => made.map(({ id }) => id))).toEqual([[first!.id, other!.id], [next!.id]]);
  expect([f.drafts().length, f.files()]).toEqual([3, [first!, next!].map(({ id }) => `${id}.png`).sort()]);
});

it('shows two people the same versions of a picture, and takes the file of an earlier one from another computer', async () => {
  const { boss, mika } = await together(), same = join(boss.root, 'Urlaub.png');
  mika.paintings.push(['Hafen', 'Boot'], ['Hafen mit Nebel']);
  const [first] = await mika.draw('Hafen', { kind: 'picture' });
  await mika.keep(first!.id);
  const [next] = await mika.draw('mehr Nebel', { basis: first!.id });
  await mika.keep(next!.id);
  for (const who of [mika, boss]) expect(both(await who.read())).toEqual([[next!.id], [first!.id]]);
  // Suggestions and files stay with whoever made them.
  expect([mika.files().length, boss.files(), (await boss.read()).rounds]).toEqual([2, [], []]);
  for (const { id } of [first!, next!]) await expect(boss.save(id, 'file')).rejects.toThrow('Die Datei liegt auf einem anderen Computer.');
  writeFileSync(same, png('Hafen'));
  await boss.service.addFile({ ...boss.scope, creationId: first!.id }, same);
  await expect(boss.service.addFile({ ...boss.scope, creationId: next!.id }, same)).rejects.toThrow('Das ist eine andere Datei als die in der Sammlung.');
  expect(await boss.save(first!.id, 'file')).toEqual({ name: 'hafen.png', bytes: png('Hafen') });
  expect(both(await boss.read())).toEqual([[next!.id], [first!.id]]);
});

it.each(['alone', 'in a team'])('has everything from before when the app closes in the middle of a round %s, and can ask again', async where => {
  const f = where === 'alone' ? computer() : (await together()).mika, slow = later<object>();
  f.answers.push(icons(20, 18), slow.come);
  const [first, other] = await f.draw('Münze');
  await f.keep(first!.id);
  await f.call({ action: 'draw', words: 'dickerer Rand', basis: first!.id, language: 'de' });
  const { asking, ...before } = await f.read(), [order] = asking!;
  expect(asking).toEqual([{ id: expect.any(String), kind: 'icon', wish: 'Münze', change: 'dickerer Rand', basis: first!.id, of: before.rounds[0]!.id, since: expect.any(String) }]);
  f.restart();
  expect(await f.read()).toEqual({ ...before, failed: [{ ...order, failure: CLOSED }] });
  // The answer to the old question changes nothing any more.
  slow.give(icons(9, 8));
  await new Promise(resolve => setTimeout(resolve, 20));
  f.answers.push(icons(16, 15));
  const [next] = await f.draw('dickerer Rand', { basis: first!.id, again: order!.id }), view = await f.keep(next!.id);
  expect(both(view)).toEqual([[next!.id], [first!.id]]);
  expect(view.rounds.map(({ icons: made }) => made.map(({ name }) => name))).toEqual([['Münze 20', other!.name], ['Münze 16', 'Münze 15']]);
});

it('lets one of two people win who hand in a new version at the same time, and leaves the other one their work', async () => {
  const { boss, mika } = await together(), same = join(boss.root, 'Hafen.png');
  mika.paintings.push(['Hafen'], ['Hafen mit Nebel']); boss.paintings.push(['Hafen mit Mond']);
  const [first] = await mika.draw('Hafen', { kind: 'picture' });
  await mika.keep(first!.id);
  writeFileSync(same, png('Hafen'));
  await boss.service.addFile({ ...boss.scope, creationId: first!.id }, same);
  const offers = [{ who: mika, made: (await mika.draw('mehr Nebel', { basis: first!.id }))[0]! }, { who: boss, made: (await boss.draw('mit Mond', { basis: first!.id }))[0]! }];
  const results = await Promise.allSettled(offers.map(({ who, made }) => who.keep(made.id)));
  expect(results.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
  const won = offers[results.findIndex(({ status }) => status === 'fulfilled')]!, lost = offers.find(offer => offer !== won)!;
  expect(results.find(result => result.status === 'rejected')!.reason.message).toBe('Der Entwurf hat sich geändert. Öffne die aktuelle Fassung.');
  for (const who of [mika, boss]) expect(both(await who.read())).toEqual([[won.made.id], [first!.id]]);
  // Whoever was slower still has the suggestion and can save it. Its file does not stay behind with the collection.
  expect((await lost.who.read()).rounds.at(-1)!.icons).toEqual([lost.made]);
  expect((await lost.who.save(lost.made.id, 'file')).bytes).toEqual(png(lost.made.name));
  expect([lost.who.files(), won.who.files().length]).toEqual([[`${first!.id}.png`], 2]);
});

it('keeps the version of a card that is put away, and the thing itself when the card is deleted', async () => {
  const f = computer(), cardId = f.card('Laden bauen');
  f.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await f.draw('Münze'), hung = ({ collection }: CreationsView) => collection.map(({ id, cards }) => [id, cards]);
  await f.keep(first!.id);
  await f.hang(first!.id, cardId);
  f.store.setCardArchived({ id: cardId, archived: true });
  const [next] = await f.draw('dickerer Rand', { basis: first!.id });
  expect(hung(await f.keep(next!.id))).toEqual([[first!.id, [cardId]], [next!.id, []]]);
  f.store.setCardArchived({ id: cardId, archived: false });
  expect(startCardCreations(f.store, { id: cardId, projectId: f.scope.projectId }, 'codex').part!.text).toContain('“Münze 20”');
  f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(cardId);
  expect(hung(await f.read())).toEqual([[first!.id, []], [next!.id, []]]);
});

it('gives the agent the files as they were chosen, whatever became of them since the last start', async () => {
  const f = computer(), cardId = f.card('Hafen bauen');
  const start = () => { const { folder } = startCardCreations(f.store, { id: cardId, projectId: f.scope.projectId }, 'codex').part!; return { folder: folder!, lies: Object.fromEntries(readdirSync(folder!).map(name => [name, readFileSync(join(folder!, name))])) }; };
  f.paintings.push(['Hafen'], ['Hafen!']);
  const [first] = await f.draw('Hafen', { kind: 'picture' });
  await f.keep(first!.id);
  await f.hang(first!.id, cardId);
  const { folder, lies } = start();
  expect(lies).toEqual({ 'hafen.png': png('Hafen') });
  // The agent painted over it and left something of its own.
  writeFileSync(join(folder, 'hafen.png'), 'painted over');
  writeFileSync(join(folder, 'notes.txt'), 'mine');
  expect((await f.save(first!.id, 'file')).bytes).toEqual(png('Hafen'));
  expect(start().lies).toEqual({ 'hafen.png': png('Hafen') });
  // Another version with the same file name takes its place on the card.
  const [next] = await f.draw('heller', { basis: first!.id });
  await f.keep(next!.id);
  await f.hang(first!.id, cardId, false);
  await f.hang(next!.id, cardId);
  expect(start().lies).toEqual({ 'hafen.png': png('Hafen!') });
});

it('saves a thing that waits, was given back or was replaced, under a name every system takes', async () => {
  const { boss, mika } = await together();
  await boss.call({ action: 'setChecks', kinds: ['icon'], people: [] });
  mika.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await mika.draw('Münze'), { rounds: [round], collection: [item] } = await mika.keep(first!.id);
  expect(item!.waits).toBe(true);
  await mika.call({ action: 'forget', roundId: round!.id });
  await mika.call({ action: 'renameCreation', creationId: first!.id, name: '../../Tor: „Größe“ *?' });
  const saves = async () => { for (const who of [mika, boss]) expect(await who.save(first!.id, 'svg')).toEqual({ name: 'tor-groesse.svg', bytes: Buffer.from(first!.svg!) }); };
  await saves();
  await boss.call({ action: 'returnCreation', creationId: first!.id, say: 'dicker' });
  await saves();
  const [next] = await mika.draw('dicker', { basis: first!.id });
  expect(both(await mika.keep(next!.id))).toEqual([[next!.id], [first!.id]]);
  await saves();
});

it('has a new version once and with its file when only the answer of the team server got lost', async () => {
  const { mika } = await together();
  mika.paintings.push(['Hafen'], ['Hafen mit Nebel']);
  const [first] = await mika.draw('Hafen', { kind: 'picture' });
  await mika.keep(first!.id);
  const [next] = await mika.draw('mehr Nebel', { basis: first!.id });
  mika.lose('keepCreationVersion');
  await expect(mika.keep(next!.id)).rejects.toThrow(LOST);
  expect(both(await mika.keep(next!.id))).toEqual([[next!.id], [first!.id]]);
  expect(mika.files()).toEqual([first!, next!].map(({ id }) => `${id}.png`).sort());
});

it('keeps the file of a painted picture when only the answer of the team server got lost', async () => {
  const { mika } = await together();
  mika.paintings.push(['Hafen']);
  const [first] = await mika.draw('Hafen', { kind: 'picture' });
  mika.lose('keepCreation');
  await expect(mika.keep(first!.id)).rejects.toThrow(LOST);
  const { collection, rounds } = await mika.keep(first!.id);
  expect(collection.map(({ id }) => id)).toEqual([first!.id]);
  await mika.call({ action: 'forget', roundId: rounds[0]!.id });
  expect((await mika.save(first!.id, 'file')).bytes).toEqual(png('Hafen'));
});

it('takes a second suggestion of the same round as well', async () => {
  const f = computer();
  f.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await f.draw('Münze');
  await f.keep(first!.id);
  const [one, two] = await f.draw('dickerer Rand', { basis: first!.id });
  expect(both(await f.keep(one!.id))).toEqual([[one!.id], [first!.id]]);
  expect(both(await f.keep(two!.id))).toEqual([[two!.id], [first!.id, one!.id]]);
});

it('takes an improved suggestion when somebody already removed the one it came from', async () => {
  const f = computer();
  f.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await f.draw('Münze');
  await f.keep(first!.id);
  const [next] = await f.draw('dickerer Rand', { basis: first!.id });
  await f.call({ action: 'removeCreation', creationId: first!.id });
  expect((await f.keep(next!.id)).collection.map(({ id }) => id)).toEqual([next!.id]);
});

it('lets whoever was slower hand in their version once they have seen the newer one', async () => {
  const { boss, mika } = await together();
  mika.answers.push(icons(20, 18), icons(16, 15)); boss.answers.push(icons(12, 11));
  const [first] = await mika.draw('Münze');
  await mika.keep(first!.id);
  const [mine] = await mika.draw('dickerer Rand', { basis: first!.id }), [theirs] = await boss.draw('dünnerer Rand', { basis: first!.id });
  await boss.keep(theirs!.id);
  expect(both(await mika.read())).toEqual([[theirs!.id], [first!.id]]);
  // The newer version belongs to somebody else, so this one stands for itself.
  expect(both(await mika.keep(mine!.id))).toEqual([[theirs!.id, mine!.id], [first!.id]]);
});

it('holds a card back when the team server does not answer for a moment', async () => {
  const { boss, mika, cardId } = await together(), start = () => mika.service.forStart({ ...mika.scope, cardId }, 'codex');
  await boss.service.card({ ...boss.scope, cardId, change: { action: 'addNeed', kind: 'icon', name: 'Münze', wait: true } } as never);
  expect((await start()).waits).toEqual(['Münze']);
  mika.lose('creations');
  const started = await start().then(({ waits }) => !waits.length, () => false);
  expect(started).toBe(false);
});

it('holds a card back when nothing of the team server can be reached for a moment', async () => {
  const { boss, mika, cardId } = await together();
  await boss.service.card({ ...boss.scope, cardId, change: { action: 'addNeed', kind: 'icon', name: 'Münze', wait: true } } as never);
  mika.way.down = true;
  await expect(mika.service.forStart({ ...mika.scope, cardId }, 'codex')).rejects.toThrow(LOST);
});

it('ends the agent when somebody calls the drawing off, and asks no other one', async () => {
  const f = computer(), slow = later<object>();
  f.answers.push(slow.come);
  const { id } = await f.order('Münze');
  await vi.waitFor(() => { if (!f.asked.length) throw new Error('Not asked yet'); });
  expect((await f.call({ action: 'cancel', orderId: id })).asking).toBeUndefined();
  // Nothing in this answer can be used. Usually that is worth a second question.
  slow.give({ icons: [] });
  await new Promise(resolve => setTimeout(resolve, 50));
  expect([f.asked.length, f.stopped.length]).toEqual([1, 1]);
});

it('keeps a file that came in while an older look at the collection was still on its way', async () => {
  const { mika } = await together(), path = join(mika.root, 'Hafen.png'), slow = later();
  writeFileSync(path, png('Hafen'));
  let answered = false;
  mika.way.back = () => { mika.way.back = undefined; answered = true; return slow.come; };
  const look = mika.read();
  await vi.waitFor(() => { if (!answered) throw new Error('Not answered yet'); });
  const { creationId } = await mika.service.addFile(mika.scope, path);
  slow.give();
  await look;
  expect((await mika.read()).collection).toMatchObject([{ id: creationId, here: true }]);
});

it('adds a file once when somebody tries again after a lost answer', async () => {
  const { mika, cardId } = await together(), path = join(mika.root, 'Hafen.png');
  writeFileSync(path, png('Hafen'));
  mika.lose('keepCreation');
  await expect(mika.service.addFile({ ...mika.scope, cardId }, path)).rejects.toThrow(LOST);
  await mika.service.addFile({ ...mika.scope, cardId }, path);
  expect((await mika.read()).collection.map(({ name, cards }) => [name, cards])).toEqual([['Hafen', [cardId]]]);
});

it('makes one new version of a file when somebody tries again after a lost answer', async () => {
  const { mika } = await together(), path = join(mika.root, 'Hafen.png'), add = (words: string, versionOf?: string) => { writeFileSync(path, png(words)); return mika.service.addFile({ ...mika.scope, ...(versionOf && { versionOf }) }, path); };
  const { creationId: first } = await add('Hafen');
  mika.lose('keepCreationVersion');
  await expect(add('Hafen mit Nebel', first)).rejects.toThrow(LOST);
  // By now the server has it, so the one that was open is an earlier version. The same file is still the same new version.
  const view = await mika.read(), [next] = view.collection;
  expect(both(view)).toEqual([[next!.id], [first]]);
  expect(await add('Hafen mit Nebel', first)).toEqual({ creationId: next!.id });
  expect(both(await mika.read())).toEqual([[next!.id], [first]]);
  expect((await mika.read()).collection).toMatchObject([{ here: true }]);
  // Another file would be one more, and for that somebody has to see the current one.
  await expect(add('Hafen im Schnee', first)).rejects.toThrow(VERSION_CHANGED);
});

it('shows one entry again once the new version was passed', async () => {
  const { boss, mika } = await together();
  await boss.call({ action: 'setChecks', kinds: ['icon'], people: [] });
  mika.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await mika.draw('Münze');
  await mika.keep(first!.id);
  await boss.call({ action: 'passCreation', creationId: first!.id });
  const [next] = await mika.draw('dickerer Rand', { basis: first!.id });
  // As long as nobody has looked at it, the one that was passed stays next to it.
  expect(both(await mika.keep(next!.id))).toEqual([[first!.id, next!.id], []]);
  expect(both(await boss.call({ action: 'passCreation', creationId: next!.id }))).toEqual([[next!.id], [first!.id]]);
});

it('saves a thing under the name it has in the collection', async () => {
  const f = computer();
  f.answers.push(icons(20, 18));
  const [first] = await f.draw('Münze');
  await f.keep(first!.id);
  await f.call({ action: 'renameCreation', creationId: first!.id, name: 'Goldstück' });
  expect((await f.save(first!.id, 'png')).name).toBe('goldstueck.png');
});

it('shows what changed on a card while the agent is still drawing', async () => {
  const f = computer(), slow = later<object>(), cardId = f.card('Laden bauen');
  f.answers.push(slow.come);
  await f.call({ action: 'draw', words: 'Münze', language: 'de' });
  await f.service.card({ ...f.scope, cardId, change: { action: 'addNeed', kind: 'sound', name: 'Glocke', wait: false } } as never);
  const { asking, needs } = await f.read();
  slow.give(icons(20, 18));
  expect(asking).toBeDefined();
  expect(needs.map(({ name }) => name)).toEqual(['Glocke']);
});

it('still knows everything that was on its way after the app closed', async () => {
  const f = computer(), slow = later<object>();
  f.answers.push(slow.come, slow.come);
  await f.order('Leuchtturm bei Nacht'); await f.order('Marktstand', { kind: 'model' });
  const { asking, ...before } = await f.read();
  f.restart();
  slow.give(icons(20, 18));
  for (let look = 0; look < 2; look++) expect(await f.read()).toEqual({ ...before, failed: asking!.map(order => ({ ...order, failure: CLOSED })) });
  // Nobody has to hear that again every day.
  f.restart();
  expect(await f.read()).toEqual(before);
});

it('still knows what an older Branchloom was asked for when it closed', async () => {
  const f = computer();
  f.store.db.exec("CREATE TABLE creation_questions (project_id TEXT NOT NULL, workspace_id TEXT NOT NULL DEFAULT '', member_id TEXT NOT NULL DEFAULT '', question_json TEXT NOT NULL, PRIMARY KEY (project_id, workspace_id, member_id))");
  const ask = f.store.db.prepare('INSERT INTO creation_questions VALUES (?, ?, ?, ?)');
  ask.run(f.scope.projectId, '', '', JSON.stringify({ kind: 'model', words: 'Leuchtturm' }));
  ask.run(f.scope.projectId, 'w', 'm', JSON.stringify({ kind: 'icon', words: 'dickerer Rand', basis: 'x' }));
  f.restart();
  expect((await f.read()).failed).toMatchObject([{ kind: 'model', wish: 'Leuchtturm', failure: CLOSED }]);
  f.restart();
  expect(await f.read()).not.toHaveProperty('failed');
});

it('makes several things at the same time and shows each of them as soon as it is there', async () => {
  const f = computer(), coin = later<object>(), stand = later<object>(), harbour = later<string[]>();
  f.answers.push(coin.come, stand.come); f.paintings.push(harbour.come);
  const first = await f.order('Münze');
  await vi.waitFor(() => { expect(f.asked).toHaveLength(1); });
  const second = await f.order('Marktstand', { kind: 'model' }), third = await f.order('Hafen', { kind: 'picture' });
  expect((await f.read()).asking).toEqual([['icon', 'Münze', first], ['model', 'Marktstand', second], ['picture', 'Hafen', third]].map(([kind, wish, { id }]: any) => ({ id, kind, wish, since: expect.any(String) })));
  // What was asked for later can be there first. It keeps its id, so that everybody sees what became of it.
  stand.give(stands(2, 3));
  const { asking, rounds } = await f.left(2);
  expect([asking!.map(({ id }) => id), rounds.map(({ id, wish }) => [id, wish])]).toEqual([[first.id, third.id], [[second.id, 'Marktstand']]]);
  coin.give(icons(20, 18)); harbour.give(['Hafen', 'Boot']);
  const view = await f.left();
  expect(new Set(view.rounds.map(({ id }) => id))).toEqual(new Set([first.id, second.id, third.id]));
  for (const { since, at } of view.rounds) expect(Date.parse(at!)).toBeGreaterThanOrEqual(Date.parse(since!));
  expect(view.failed).toBeUndefined();
});

it('calls off only the one that is meant, and ends only its agent', async () => {
  const f = computer(), coin = later<object>(), star = later<object>();
  f.answers.push(coin.come, star.come);
  const first = await f.order('Münze');
  await vi.waitFor(() => { expect(f.asked).toHaveLength(1); });
  const second = await f.order('Stern');
  await vi.waitFor(() => { expect(f.asked).toHaveLength(2); });
  const { asking, failed } = await f.call({ action: 'cancel', orderId: first.id });
  expect([asking!.map(({ id }) => id), failed, f.stopped]).toEqual([[second.id], undefined, [f.asked[0]]]);
  coin.give(icons(9, 8)); star.give(icons(20, 18));
  expect((await f.left()).rounds.map(({ wish }) => wish)).toEqual(['Stern']);
});

it('has no more than four on their way, all projects of this device together', async () => {
  const f = computer(), slow = later<object>(), path = join(f.root, 'zweites');
  mkdirSync(path);
  const other = f.store.createProject({ name: 'Zweites', path }).id;
  f.answers.push(...Array.from({ length: CREATIONS_UNDERWAY + 1 }, () => slow.come));
  const first = await f.order('Münze');
  for (const words of ['Stern', 'Herz']) await f.order(words);
  await f.order('Mond', { projectId: other });
  await expect(f.order('Boot')).rejects.toThrow('laufen schon vier Aufträge');
  // From one project nobody ends what belongs to another one.
  await f.call({ action: 'cancel', projectId: other, orderId: first.id });
  expect((await f.read()).asking).toHaveLength(3);
  await f.call({ action: 'cancel', orderId: first.id });
  expect((await f.order('Boot')).wish).toBe('Boot');
  slow.give(icons(20, 18));
  expect((await f.left()).rounds).toHaveLength(3);
});

it('keeps what nothing came of until somebody tries once more or puts it away', async () => {
  const f = computer(), pause = (paused: boolean) => setProjectRunPause(f.store, { projectId: f.scope.projectId, paused });
  f.answers.push(icons(20, 18), ...Array.from({ length: 4 }, () => ({ icons: [] })));
  const [coin] = await f.draw('Münze');
  await f.order('mit Loch', { basis: coin!.id }); await f.left();
  await f.order('Schlüssel');
  const [hole, key] = (await f.left()).failed!, failure = 'Es kam keine brauchbare Zeichnung zurück. Versuch es noch einmal oder beschreib es anders.';
  expect([hole, key]).toMatchObject([{ kind: 'icon', wish: 'Münze', change: 'mit Loch', basis: coin!.id, failure }, { kind: 'icon', wish: 'Schlüssel', failure }]);
  // When the next try cannot even start, it is still there.
  pause(true);
  await expect(f.order('mit Loch', { basis: coin!.id, again: hole!.id })).rejects.toThrow('angehalten');
  expect((await f.read()).failed).toHaveLength(2);
  pause(false);
  f.answers.push(icons(16, 15));
  await f.order('mit Loch', { basis: coin!.id, again: hole!.id });
  expect((await f.left()).failed!.map(({ id }) => id)).toEqual([key!.id]);
  expect((await f.call({ action: 'cancel', orderId: key!.id })).failed).toBeUndefined();
});

it('knows which rounds are one piece of work, also after its beginning is gone', async () => {
  const f = computer();
  f.answers.push(icons(20, 18), icons(16, 15), icons(12, 11), icons(9, 8), icons(7, 6));
  const [first] = await f.draw('Münze'), [second] = await f.draw('dickerer Rand', { basis: first!.id }), [star] = await f.draw('Stern');
  const { rounds: [begin, next, other] } = await f.read();
  expect([begin!.of, next!.of, other!.of]).toEqual([undefined, begin!.id, undefined]);
  await f.call({ action: 'forget', roundId: begin!.id });
  await f.draw('mit Loch', { basis: second!.id });
  expect((await f.read()).rounds.at(-1)).toMatchObject({ wish: 'Münze', change: 'mit Loch', of: begin!.id });
  // Something from the collection begins a new one once its suggestions are gone.
  await f.keep(star!.id);
  await f.call({ action: 'forget', roundId: other!.id });
  expect(await f.order('spitzer', { basis: star!.id })).not.toHaveProperty('of');
  await f.left();
});

it('remembers for which card something is made, also in everything that grows out of it', async () => {
  const f = computer(), { needId } = await f.service.card({ ...f.scope, cardId: f.card('Laden bauen'), change: { action: 'addNeed', kind: 'icon', name: 'Münze', wait: false } } as never);
  f.answers.push(icons(20, 18), icons(16, 15), icons(12, 11), { icons: [] });
  const [coin] = await f.draw('Münze', { needId });
  await f.draw('dickerer Rand', { basis: coin!.id });
  await f.draw('Stern', { needId: 'unbekannt' });
  await f.order('Kette', { needId });
  const { rounds, failed } = await f.left(), made = [['Münze', needId], ['Münze', needId], ['Stern', undefined]];
  expect([rounds.map(entry => [entry.wish, entry.needId]), failed![0]!.needId]).toEqual([made, needId]);
  f.restart();
  expect((await f.read()).rounds.map(entry => [entry.wish, entry.needId])).toEqual(made);
});

it('says how long such a thing takes only from what it measured here', async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  onTestFinished(() => { vi.useRealTimers(); });
  const f = computer();
  /** Asks, takes that long, and gives back what was known when it was asked. */
  const took = async (seconds: number, more: object = {}, answer: object = icons(20, 18)) => {
    const slow = later<object>();
    f.answers.push(slow.come, answer);
    const { usual } = await f.order('Münze', more);
    vi.setSystemTime(Date.now() + seconds * 1_000);
    slow.give(answer);
    await f.left();
    f.answers.length = 0;
    return usual;
  };
  expect(await took(60)).toBeUndefined();
  // One or two are no habit yet, so it is the last one that counts.
  expect(await took(240)).toEqual({ seconds: 60, runs: 1 });
  expect(await took(90)).toEqual({ seconds: 240, runs: 2 });
  // Nothing came of this one, so it says nothing about the others.
  expect(await took(900, {}, { icons: [] })).toEqual({ seconds: 90, runs: 3 });
  for (const seconds of [100, 110, 120]) await took(seconds);
  expect(await took(1)).toEqual({ seconds: 110, runs: 5 });
  // A change is something else, and so is another thing or another level.
  const basis = (await f.read()).rounds.at(-1)!.icons[0]!.id;
  expect([await took(5, { basis }), await took(5, { kind: 'model' }, stands(2, 3))]).toEqual([undefined, undefined]);
  f.store.saveWorkflowAgentSettings({ ...f.store.workflowAgentSettings(), effort: 'high' });
  expect(await took(5)).toBeUndefined();
});

it('says so when somebody passes a version that was replaced in the meantime', async () => {
  const { boss, mika } = await together();
  await boss.call({ action: 'setChecks', kinds: ['icon'], people: [] });
  mika.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await mika.draw('Münze');
  await mika.keep(first!.id);
  await boss.call({ action: 'returnCreation', creationId: first!.id });
  const [next] = await mika.draw('dickerer Rand', { basis: first!.id });
  expect(both(await mika.keep(next!.id))).toEqual([[next!.id], [first!.id]]);
  await expect(boss.call({ action: 'passCreation', creationId: first!.id })).rejects.toThrow();
});

it('starts all the same when a folder or a link lies where a file belongs, and leaves alone what the link leads to', async () => {
  const f = computer(), cardId = f.card('Laden bauen'), start = () => startCardCreations(f.store, { id: cardId, projectId: f.scope.projectId }, 'codex').part!;
  f.answers.push(icons(20, 18));
  const [first] = await f.draw('Münze');
  await f.keep(first!.id);
  await f.hang(first!.id, cardId);
  const file = join(start().folder!, 'muenze-20.svg'), drawing = readFileSync(file, 'utf8'), elsewhere = join(f.root, 'woanders');
  mkdirSync(elsewhere);
  writeFileSync(join(elsewhere, 'notiz.txt'), 'bleibt');
  for (const put of [() => mkdirSync(file), () => symlinkSync(elsewhere, file, 'junction')]) {
    rmSync(file);
    put();
    expect(start().text).toContain('“Münze 20”');
    expect(readFileSync(file, 'utf8')).toBe(drawing);
  }
  expect(readdirSync(elsewhere)).toEqual(['notiz.txt']);
});

it('says nothing more about what somebody called off, also after a restart', async () => {
  const f = computer(), slow = later<object>();
  f.answers.push(slow.come);
  const { id } = await f.order('Schlüssel');
  const { asking, failed } = await f.call({ action: 'cancel', orderId: id });
  expect([asking, failed]).toEqual([undefined, undefined]);
  f.restart();
  expect(await f.read()).not.toHaveProperty('failed');
});

it('goes on from an earlier version, and leaves a name alone that somebody chose', async () => {
  const f = computer();
  f.answers.push(icons(20, 18), icons(16, 15), icons(12, 11));
  const [first] = await f.draw('Münze');
  await f.keep(first!.id);
  const [second] = await f.draw('dickerer Rand', { basis: first!.id }), names = ({ collection }: CreationsView) => collection.map(({ id, name, version }) => [id, name, version?.number]);
  // The agent has a new word for it, and nobody had another one.
  expect(names(await f.keep(second!.id))).toEqual([[second!.id, 'Münze 16', 2]]);
  await f.call({ action: 'renameCreation', creationId: second!.id, name: 'Goldstück' });
  const [third] = await f.draw('wie am Anfang, nur blau', { basis: first!.id }), view = await f.keep(third!.id);
  expect([names(view), view.past!.map(({ id }) => id).sort()]).toEqual([[[third!.id, 'Goldstück', 3]], [first!, second!].map(({ id }) => id).sort()]);
});

it('hands in for something that was given back, even if it was still waiting when the agent began', async () => {
  const { boss, mika, cardId } = await together();
  await boss.call({ action: 'setChecks', kinds: ['icon'], people: [] });
  mika.answers.push(icons(20, 18), icons(16, 15));
  const [first] = await mika.draw('Münze');
  await mika.keep(first!.id); await mika.hang(first!.id, cardId);
  const [one, two] = await mika.draw('dickerer Rand', { basis: first!.id });
  // Nobody has looked at the first one yet, so nothing comes after it.
  expect(both(await mika.keep(one!.id))).toEqual([[first!.id, one!.id], []]);
  await boss.call({ action: 'returnCreation', creationId: first!.id, say: 'dicker' });
  const view = await mika.keep(two!.id);
  expect(both(view)).toEqual([[one!.id, two!.id], [first!.id]]);
  expect(view.collection.map(({ cards }) => cards)).toEqual([[], [cardId]]);
});
