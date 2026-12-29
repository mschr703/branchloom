import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService, type CreationParts } from '../../src/main/creation-service';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { VERSION_CHANGED, type CreationFormat, type CreationScope, type CreationsView, type TeamCreationsRequest } from '../../src/shared/creations';
import { teamOutage } from '../../src/shared/team-outage';
import { teamCardFixture } from './team-card-fixture';

/** What an agent answers, one drawing for each radius. */
const icons = (...radii: number[]) => ({ icons: radii.map(radius => ({ name: `Münze ${radius}`, svg: `<svg viewBox="0 0 64 64"><circle cx="32" cy="32" r="${radius}" fill="#e8b04a"/></svg>` })) });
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
  const asked: string[] = [], stopped: string[] = [], answers: (object | Promise<object>)[] = [], paintings: string[][] = [];
  const open = () => new CreationService({ store, remote, owner: async () => null, raster: async svg => Buffer.from(`png ${svg.length}`),
    // Like the real program it ends as soon as nobody wants the answer any more.
    execute: async ({ stdin, outputPath, signal }) => {
      asked.push(stdin!);
      const ended = new Promise<never>((_, reject) => { signal?.addEventListener('abort', () => { stopped.push(stdin!); reject(new Error('Ended')); }); });
      writeFileSync(outputPath, JSON.stringify(await Promise.race([answers.shift() ?? Promise.reject(new Error('Unexpected model call')), ended])));
    },
    paint: async () => {
      const names = paintings.shift() ?? [], thread = randomUUID(), folder = join(process.env.CODEX_HOME!, 'generated_images', thread);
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
    /** Asks, waits for the answer and gives back what came. */
    async draw(words: string, more: object = {}) {
      await call({ action: 'draw', words, language: 'de', ...more });
      const view = await vi.waitFor(async () => { const now = await read(); if (now.asking) throw new Error('Still asking'); return now; });
      expect(view.failure).toBeUndefined();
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
const LOST = 'Coordinator is unavailable.';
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
  const { asking, ...before } = await f.read();
  expect(asking).toEqual({ kind: 'icon', wish: 'Münze', change: 'dickerer Rand' });
  f.restart();
  expect(await f.read()).toEqual({ ...before, failure: 'Branchloom wurde geschlossen, bevor der Agent fertig war.', unanswered: { kind: 'icon', words: 'dickerer Rand', basis: first!.id } });
  // The answer to the old question changes nothing any more.
  slow.give(icons(9, 8));
  await new Promise(resolve => setTimeout(resolve, 20));
  f.answers.push(icons(16, 15));
  const [next] = await f.draw('dickerer Rand', { basis: first!.id }), view = await f.keep(next!.id);
  expect(both(view)).toEqual([[next!.id], [first!.id]]);
  expect(view.rounds.map(({ icons: made }) => made.map(({ name }) => name))).toEqual([['Münze 20', other!.name], ['Münze 16', 'Münze 15']]);
  expect([view.failure, view.unanswered]).toEqual([undefined, undefined]);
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
  await f.call({ action: 'draw', words: 'Münze', language: 'de' });
  await vi.waitFor(() => { if (!f.asked.length) throw new Error('Not asked yet'); });
  expect((await f.call({ action: 'cancel' })).asking).toBeUndefined();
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

it('still knows the wish after the app closed in the middle of a round', async () => {
  const f = computer(), slow = later<object>();
  f.answers.push(slow.come);
  await f.call({ action: 'draw', words: 'Leuchtturm bei Nacht', language: 'de' });
  f.restart();
  slow.give(icons(20, 18));
  const told = { failure: 'Branchloom wurde geschlossen, bevor der Agent fertig war.', unanswered: { kind: 'icon', words: 'Leuchtturm bei Nacht' } };
  for (let look = 0; look < 2; look++) expect(await f.read()).toMatchObject(told);
  // Nobody has to hear that again every day.
  f.restart();
  expect(await f.read()).not.toHaveProperty('unanswered');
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

it('gives the words back after a failure, but not after somebody called it off', async () => {
  const f = computer(), slow = later<object>(), ask = (words: string, more: object = {}) => f.call({ action: 'draw', words, language: 'de', ...more });
  const settled = () => vi.waitFor(async () => { const view = await f.read(); if (view.asking) throw new Error('Still asking'); return view; });
  f.answers.push(icons(20, 18), { icons: [] }, { icons: [] }, slow.come);
  const [first] = await f.draw('Münze');
  await ask('mit Loch', { basis: first!.id });
  expect(await settled()).toMatchObject({ failure: expect.any(String), unanswered: { kind: 'icon', words: 'mit Loch', basis: first!.id } });
  await ask('Schlüssel');
  expect(await f.read()).not.toHaveProperty('failure');
  // Whoever calls it off gets the words back right then, and only once.
  const after = await f.call({ action: 'cancel' });
  expect([after.failure, after.unanswered]).toEqual([undefined, { kind: 'icon', words: 'Schlüssel' }]);
  expect(await f.read()).not.toHaveProperty('unanswered');
  expect((await f.call({ action: 'cancel' })).unanswered).toBeUndefined();
  f.restart();
  expect(await f.read()).not.toHaveProperty('unanswered');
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
