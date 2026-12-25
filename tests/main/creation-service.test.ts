import { existsSync, mkdtempSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { conversationAgent } from '../../src/main/conversation-agent';
import { startCardCreations } from '../../src/main/creation-files';
import { CreationService, type CreationParts } from '../../src/main/creation-service';
import { SessionRunner } from '../../src/main/cli';
import { decideDesignGuide } from '../../src/main/design-guide';
import { setProjectRunPause } from '../../src/main/project-pause';
import { decideProjectStyle } from '../../src/main/project-style';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import type { CardNeed, Creation, CreationScope, CreationsView, SharedCreations } from '../../src/shared/creations';
import { readIcon } from '../../src/shared/icon-svg';
import { emptyStyle } from '../../src/shared/project-style';

const TEAM = '11111111-1111-4111-8111-111111111111', CLOUD = '22222222-2222-4222-8222-222222222222', MEMBER = '33333333-3333-4333-8333-333333333333', CARD = '44444444-4444-4444-8444-444444444444';
const drawing = (radius: number) => `<svg viewBox="0 0 512 512"><circle cx="256" cy="256" r="${radius}" fill="#e8b04a"/></svg>`;
const answer = (...radii: number[]) => ({ icons: radii.map(radius => ({ name: `Münze ${radius}`, svg: drawing(radius) })) });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-creation-service-')), file = join(root, 'studio.sqlite');
  let store = new StudioStore(file);
  onTestFinished(() => { store.close(); removeFolder(root); });
  const projectId = store.createProject({ name: 'Beispielprojekt', path: root }).id;
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: 'synthetic', effort: null });
  writeFileSync(join(root, '.env'), 'NEVER_USE_THIS');
  const asked: PlannerInvocation[] = [], answers: (object | string | Error | (() => Promise<object>))[] = [];
  const cloud: CreationScope = { projectId: CLOUD, team: { workspaceId: TEAM, expectedMemberId: MEMBER } };
  const server = { known: true, may: true, paused: false, items: [] as Creation[], svgs: new Map<string, string>(), needs: [] as CardNeed[] | undefined, broken: false };
  const teamStyle = vi.fn<CreationParts['remote']['teamStyle']>(async scope => ({ ...scope, workspaceId: TEAM, memberId: MEMBER, projectName: 'Cloudprojekt', paused: server.paused, approved: null,
    style: { revision: 1, card: { ...emptyStyle(), summary: 'Weicher Hafen', revision: 1 }, off: [] }, ...(server.known && { creations: true as const }) }));
  const teamCreations = vi.fn<CreationParts['remote']['teamCreations']>(async (_, change): Promise<SharedCreations> => {
    if (change.action === 'keepCreation') { server.items.push({ id: change.creationId, kind: change.kind, name: change.name, ...(change.kind !== 'icon' && { file: change.file }), cards: [], mine: true, by: 'Nora' }); if (change.kind === 'icon') server.svgs.set(change.creationId, change.svg); }
    if (change.action === 'removeCreation') server.items = server.items.filter(({ id }) => id !== change.creationId);
    if (change.action === 'addNeed') server.needs!.push({ id: change.needId, cardId: change.cardId, kind: change.kind, name: change.name, wait: change.wait });
    if (change.action === 'hangCreation' && change.needId) server.needs = server.needs!.map(need => need.id === change.needId ? { ...need, creationId: change.creationId } : need);
    if (change.action === 'hangCreation') server.items = server.items.map(item => item.id === change.creationId ? { ...item, cards: change.on ? [change.cardId] : [] } : item);
    if (change.action === 'creations' && change.pictures.length && server.broken) throw new Error('Offline');
    return { may: server.may, items: server.items.map(item => ({ ...item })), pictures: change.action === 'creations' ? change.pictures.map(id => ({ id, svg: server.svgs.get(id)! })) : [], ...(server.needs && { needs: [...server.needs] }) };
  });
  const raster = vi.fn<CreationParts['raster']>(async (svg, side) => Buffer.from(`png ${side} ${svg.length}`)), owner = vi.fn(async () => null), changed = vi.fn();
  const make = () => new CreationService({ store, remote: { teamStyle, teamCreations }, owner, raster, changed, execute: async call => {
    asked.push(call);
    const next = answers.shift();
    if (next === undefined) throw new Error('Unexpected model call');
    if (next instanceof Error) throw next;
    const value = typeof next === 'function' ? await next() : next;
    writeFileSync(call.outputPath, typeof value === 'string' ? value : JSON.stringify(value));
  } });
  let service = make();
  const own: CreationScope = { projectId };
  const call = (input: object, scope = own): Promise<CreationsView> => service.handle({ ...scope, ...input } as never);
  return { root, get store() { return store; }, own, cloud, asked, answers, server, teamStyle, teamCreations, raster, owner, changed, agent, call,
    get service() { return service; },
    card: (title: string) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title }).id,
    async settled(scope = own) {
      await vi.waitFor(async () => { if ((await call({ action: 'read' }, scope)).asking) throw new Error('Still asking'); });
      return call({ action: 'read' }, scope);
    },
    async draw(words: string, scope = own, more: object = {}) { await call({ action: 'draw', words, language: 'de', ...more }, scope); return this.settled(scope); },
    restart() { store.close(); store = new StudioStore(file); service = make(); } };
}

it('has several icons drawn that fit the project and keeps them as suggestions on this device', async () => {
  const f = fixture();
  expect(await f.call({ action: 'read' })).toEqual({ projectId: f.own.projectId, may: true, paused: false, collection: [], needs: [], rounds: [] });
  decideDesignGuide(f.store, { ...f.own, workspaceId: null, expectedRevision: 0, action: 'save', draft: { text: 'Klare Kanten.', requestScreenshot: false } });
  decideDesignGuide(f.store, { ...f.own, workspaceId: null, expectedRevision: 1, action: 'approve' });
  decideProjectStyle(f.store, { ...f.own, action: 'useStyle', expectedRevision: 0, card: { ...emptyStyle(), summary: 'Warmer Spielzeughafen', colours: [{ hex: '#e8b04a', name: 'Laterne' }] } });
  f.answers.push(answer(200, 180, 160, 140));
  const asking = await f.call({ action: 'draw', words: ' Münze, \n golden ', language: 'fr' });
  expect(asking).toMatchObject({ asking: { wish: 'Münze, golden' }, rounds: [] });
  const { rounds, collection } = await f.settled();
  expect(rounds).toEqual([{ id: expect.any(String), wish: 'Münze, golden', icons: [200, 180, 160, 140].map(radius => ({ id: expect.any(String), name: `Münze ${radius}`, svg: readIcon(drawing(radius)) })), usage: { name: 'Nora', kind: 'codex', role: 'design' } }]);
  // Nothing is part of the project before the person chose it.
  expect(collection).toEqual([]);
  const { stdin, args, cwd, patient } = f.asked[0]!;
  for (const words of ['Münze, golden', 'Warmer Spielzeughafen', '#e8b04a', 'Klare Kanten.', 'Beispielprojekt', 'in French', 'exactly 4', 'Never copy']) expect(stdin).toContain(words);
  expect(stdin).not.toContain('NEVER_USE_THIS');
  expect(args).toEqual(expect.arrayContaining(['read-only', '--model', 'synthetic']));
  expect(cwd).not.toContain(f.root);
  expect(patient).toBe(true);
  f.restart();
  expect((await f.call({ action: 'read' })).rounds).toEqual(rounds);
});

it('goes on from one of them with the words of the person', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180), answer(170, 150), answer(100, 90));
  const [first] = (await f.draw('Münze, golden')).rounds, basis = first!.icons[1]!;
  const { rounds } = await f.draw('dickerer Rand', f.own, { basis: basis.id });
  expect(rounds.map(({ wish, change, icons }) => [wish, change, icons.length])).toEqual([['Münze, golden', undefined, 2], ['Münze, golden', 'dickerer Rand', 2]]);
  const { stdin, args } = f.asked[1]!;
  for (const words of ['Münze, golden', 'dickerer Rand', JSON.stringify(basis.svg)]) expect(stdin).toContain(words);
  // The agent sees how it really looks, not only its code.
  expect(f.raster).toHaveBeenCalledWith(basis.svg, 512);
  expect(args).toEqual(expect.arrayContaining(['--image', 'icon.png']));
  // The same works for something from the collection.
  await f.call({ action: 'keep', creationId: rounds[1]!.icons[0]!.id });
  await f.call({ action: 'forget', roundId: rounds[1]!.id });
  const next = (await f.draw('ohne Glanz', f.own, { basis: rounds[1]!.icons[0]!.id })).rounds;
  expect(next.map(({ wish, change }) => [wish, change])).toEqual([['Münze, golden', undefined], ['Münze 170', 'ohne Glanz']]);
  // The icon it is about comes once, all others of the collection show what it has to go with.
  const kept = JSON.stringify(rounds[1]!.icons[0]!.svg), times = (index: number) => f.asked[index]!.stdin.split(kept).length - 1;
  expect([times(2), f.asked[2]!.stdin.includes('already uses')]).toEqual([1, false]);
  f.answers.push(answer(80, 70));
  await f.draw('Stern');
  expect([times(3), f.asked[3]!.stdin.includes('already uses')]).toEqual([1, true]);
  await expect(f.call({ action: 'draw', words: 'x', language: 'de', basis: CARD })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('draws on without a picture of the icon if none can be made', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180), answer(170, 150));
  const [first] = (await f.draw('Münze')).rounds;
  f.raster.mockRejectedValue(new Error('No window'));
  expect((await f.draw('größer', f.own, { basis: first!.icons[0]!.id })).rounds).toHaveLength(2);
  expect(f.asked[1]!.args).not.toContain('--image');
});

it('puts a suggestion into the collection, on a card and away again', async () => {
  const f = fixture(), cardId = f.card('Laden bauen');
  f.answers.push(answer(200, 180));
  const [{ icons }] = (await f.draw('Münze')).rounds as [CreationsView['rounds'][number]], { id } = icons[0]!;
  const kept = await f.call({ action: 'keep', creationId: id });
  expect(kept.collection).toEqual([{ id, kind: 'icon', name: 'Münze 200', svg: icons[0]!.svg, cards: [], mine: true }]);
  // A second click changes nothing.
  expect((await f.call({ action: 'keep', creationId: id })).collection).toHaveLength(1);
  expect((await f.call({ action: 'renameCreation', creationId: id, name: 'Goldmünze' })).collection[0]!.name).toBe('Goldmünze');
  expect((await f.call({ action: 'hangCreation', creationId: id, cardId, on: true })).collection[0]!.cards).toEqual([cardId]);
  expect(await f.service.card({ ...f.own, cardId })).toEqual({ may: true, items: [{ id, kind: 'icon', name: 'Goldmünze', svg: icons[0]!.svg }], needs: [] });
  expect(await f.service.card({ ...f.own, cardId, change: { action: 'hangCreation', creationId: id, on: false } })).toEqual({ may: true, items: [], needs: [] });
  expect((await f.call({ action: 'removeCreation', creationId: id })).collection).toEqual([]);
  // The suggestion is still there and can be taken once more.
  expect((await f.call({ action: 'keep', creationId: id })).collection).toHaveLength(1);
  await expect(f.call({ action: 'keep', creationId: CARD })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('has the files ready before an agent starts on the card, here and in a team', async () => {
  const f = fixture(), cardId = f.card('Laden bauen');
  f.answers.push(answer(200, 180), answer(170, 150));
  const ids = (await f.draw('Münze')).rounds[0]!.icons.map(({ id }) => id);
  for (const creationId of ids) await f.call({ action: 'keep', creationId });
  // Whoever starts the agent right after the click still gives it both files.
  f.raster.mockImplementationOnce(() => new Promise(resolve => { setTimeout(() => resolve(Buffer.from('slow')), 30); }));
  await f.call({ action: 'hangCreation', creationId: ids[0], cardId, on: true });
  expect(startCardCreations(f.store, { projectId: f.own.projectId, id: cardId }, 'codex', { look: true }).part!.text).toContain('muenze-200.png');
  f.raster.mockRejectedValueOnce(new Error('No window'));
  await f.call({ action: 'hangCreation', creationId: ids[1], cardId, on: true });
  const { part } = startCardCreations(f.store, { projectId: f.own.projectId, id: cardId }, 'codex');
  expect(part).toMatchObject({ id: 'creations', count: 2 });
  expect(readdirSync(part!.folder!).sort()).toEqual(['muenze-180.svg', 'muenze-200.png', 'muenze-200.svg']);
  expect(startCardCreations(f.store, { projectId: f.own.projectId, id: f.card('Ohne') }, 'codex')).toEqual({ part: null, args: [], built: [] });
  // The card tells its agent, and a look at the start writes nothing.
  removeFolder(part!.folder!);
  const claude = f.store.saveAgent({ ...f.agent, id: undefined, kind: 'claude', name: 'Claude' }), runner = new SessionRunner(f.store, () => undefined);
  const shown = runner.previewStart({ cardId, agentId: claude.id, mode: 'one-shot' });
  expect(shown.parts).toContainEqual(expect.objectContaining({ id: 'creations', count: 2 }));
  expect(shown.text).toContain(part!.text);
  expect(existsSync(part!.folder!)).toBe(false);
  // Whatever hangs there without a picture, for example because a colleague did it, gets one with the next look.
  await f.call({ action: 'read' });
  await vi.waitFor(() => { if (!startCardCreations(f.store, { projectId: f.own.projectId, id: cardId }, 'codex', { look: true }).part!.text.includes('muenze-180.png')) throw new Error('No picture yet'); });

  const { id } = (await f.draw('Stern', f.cloud)).rounds[0]!.icons[0]!, start = (look = false) => f.service.forStart({ ...f.cloud, cardId: CARD }, 'codex', { look });
  // What hangs on another card is none of its business.
  f.server.items.push({ id: MEMBER, kind: 'icon', name: 'Anker', cards: [TEAM], mine: false }); f.server.svgs.set(MEMBER, readIcon(drawing(30)));
  const before = await start();
  expect(before).toMatchObject({ args: [], built: [], waits: [], part: { text: expect.stringContaining('Missing: ') } });
  expect([before.part!.text.includes('Anker'), before.part!.count, before.part!.folder]).toEqual([false, undefined, undefined]);
  await f.call({ action: 'keep', creationId: id }, f.cloud);
  await f.call({ action: 'hangCreation', creationId: id, cardId: CARD, on: true }, f.cloud);
  expect((await start(true)).part).toMatchObject({ count: 1 });
  expect(existsSync((await start(true)).part!.folder!)).toBe(false);
  expect(readdirSync((await start()).part!.folder!).sort()).toEqual(['muenze-170.png', 'muenze-170.svg']);
  // One of a colleague that does not arrive is named as missing.
  f.server.items.push({ id: '70000000-0000-4000-8000-000000000000', kind: 'icon', name: 'Herz', cards: [CARD], mine: false }); f.server.broken = true;
  expect((await start(true)).part).toMatchObject({ count: 1, absent: 1 });
  // An older team server has none.
  f.teamCreations.mockRejectedValue(new Error('Old'));
  expect(await start()).toEqual({ part: null, args: [], built: [], waits: [] });
});

it('gives it out as a file', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180));
  const [{ icons }] = (await f.draw('Münze')).rounds as [CreationsView['rounds'][number]], { id, svg } = icons[0]!;
  await f.call({ action: 'keep', creationId: id });
  expect(await f.service.file({ ...f.own, creationId: id, format: 'svg' })).toEqual({ name: 'muenze-200.svg', bytes: Buffer.from(svg) });
  expect(await f.service.file({ ...f.own, creationId: id, format: 'png' })).toEqual({ name: 'muenze-200.png', bytes: Buffer.from(`png 512 ${svg.length}`) });
  await expect(f.service.file({ ...f.own, creationId: CARD, format: 'svg' })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
});

it('keeps the usable drawings, asks once more for the rest and then says that nothing came', async () => {
  const f = fixture(), bad = { name: 'Bild', svg: '<svg viewBox="0 0 9 9"><script/></svg>' };
  f.answers.push({ icons: [bad, ...answer(200, 180).icons, answer(200).icons[0]!] });
  expect((await f.draw('Münze')).rounds[0]!.icons.map(({ name }) => name)).toEqual(['Münze 200', 'Münze 180']);
  // One alone is no choice, so it asks once more. After that it is better than nothing.
  f.answers.push({ icons: [bad, answer(140).icons[0]!] }, { icons: [bad, answer(150).icons[0]!] });
  expect((await f.draw('Stern')).rounds.at(-1)).toMatchObject({ wish: 'Stern', icons: [{ name: 'Münze 150' }] });
  expect(f.asked[2]!.stdin).toContain('uses <script>');
  f.answers.push('no json', { icons: [] });
  expect(await f.draw('Herz')).toMatchObject({ failure: 'Es kam keine brauchbare Zeichnung zurück. Versuch es noch einmal oder beschreib es anders.' });
  f.answers.push(new Error('Workflow agent failed or timed out (1). Review its CLI login and model settings.'), answer(100, 90));
  expect((await f.draw('Herz')).failure).toContain('Workflow agent failed');
  const next = await f.draw('Herz');
  expect(next.failure).toBeUndefined();
  expect(next.rounds).toHaveLength(3);
});

it('asks one thing at a time and lets go of an answer that nobody waits for', async () => {
  const f = fixture();
  let finish!: (value: object) => void;
  f.answers.push(() => new Promise(resolve => { finish = resolve; }));
  await f.call({ action: 'draw', words: 'Münze', language: 'de' });
  await expect(f.call({ action: 'draw', words: 'Stern', language: 'de' })).rejects.toThrow('Der Agent zeichnet gerade.');
  await vi.waitFor(() => { if (!finish) throw new Error('Not asked yet'); });
  expect((await f.call({ action: 'cancel' })).asking).toBeUndefined();
  finish(answer(200, 180));
  await new Promise(resolve => setImmediate(resolve));
  expect((await f.call({ action: 'read' })).rounds).toEqual([]);
});

it('says at once what is missing before it asks', async () => {
  const f = fixture(), draw = (words: unknown, scope = f.own) => f.call({ action: 'draw', words, language: 'de' }, scope);
  for (const words of ['', ' \n ', 'x'.repeat(201), 7]) await expect(draw(words)).rejects.toThrow('Schreib zuerst, was du brauchst.');
  await expect(draw('ghp_' + 'a1B2'.repeat(9))).rejects.toThrow('Modellübergabe gesperrt: Wunsch');
  setProjectRunPause(f.store, { projectId: f.own.projectId, paused: true });
  await expect(draw('Münze')).rejects.toThrow('Projekt ist sicher angehalten');
  setProjectRunPause(f.store, { projectId: f.own.projectId, paused: false });
  f.store.saveAgent({ ...f.agent, enabled: false });
  await expect(draw('Münze')).rejects.toThrow('Wähle zuerst einen Agenten mit Codex oder Claude Code zum Zeichnen.');
  await expect(f.call({ action: 'read' }, { projectId: 'x' })).rejects.toThrow('Dieses Projekt gibt es nicht.');
  f.owner.mockRejectedValue(new Error('Other account'));
  await expect(f.call({ action: 'read' })).rejects.toThrow('Other account');
  expect(f.asked).toEqual([]);
});

it('uses the agent that was chosen for drawing', async () => {
  const f = fixture(), other = f.store.saveAgent({ name: 'Mika', kind: 'claude', command: process.execPath, args: [], model: 'sonnet', enabled: true });
  await conversationAgent(f.store, {} as never, { ...f.own, role: 'create' }, other.id);
  f.answers.push(answer(200, 180));
  expect((await f.draw('Münze')).rounds[0]!.usage).toEqual({ name: 'Mika', kind: 'claude', role: 'design' });
  expect(f.asked[0]!.claude).toBeDefined();
});

it('remembers the last twenty rounds and forgets them with the project', async () => {
  const f = fixture(), insert = f.store.db.prepare(`INSERT INTO creation_rounds (id, project_id, wish, icons_json) VALUES (?, ?, ?, '[]')`);
  for (let index = 0; index < 20; index++) insert.run(`round-${index}`, f.own.projectId, `Wunsch ${index}`);
  f.answers.push(answer(200, 180));
  const { rounds } = await f.draw('Münze');
  expect([rounds.length, rounds[0]!.wish, rounds.at(-1)!.wish]).toEqual([20, 'Wunsch 1', 'Münze']);
  expect((await f.call({ action: 'forget', roundId: 'round-5' })).rounds).toHaveLength(19);
  f.store.db.prepare('DELETE FROM projects WHERE id = ?').run(f.own.projectId);
  expect(f.store.db.prepare('SELECT count(*) FROM creation_rounds').pluck().get()).toBe(0);
});

it('gives a drawing to the team only when it is chosen, and reads every picture once', async () => {
  const f = fixture();
  f.answers.push(answer(200, 180));
  const [{ icons }] = (await f.draw('Münze', f.cloud)).rounds as [CreationsView['rounds'][number]], { id, svg } = icons[0]!;
  expect(f.asked[0]!.stdin).toContain('Weicher Hafen');
  expect(f.teamCreations.mock.calls.every(([, change]) => change.action === 'creations')).toBe(true);
  expect(f.server.items).toEqual([]);
  const kept = await f.call({ action: 'keep', creationId: id }, f.cloud);
  expect(kept.collection).toEqual([{ id, kind: 'icon', name: 'Münze 200', svg, cards: [], mine: true, by: 'Nora' }]);
  // Seven of a colleague come in two answers. After that they are here.
  for (let index = 0; index < 7; index++) { const other = `${index}0000000-0000-4000-8000-000000000000`; f.server.items.push({ id: other, kind: 'icon', name: `Icon ${index}`, cards: [], mine: false, by: 'Mika' }); f.server.svgs.set(other, readIcon(drawing(20 + index))); }
  const asked = () => f.teamCreations.mock.calls.flatMap(([, change]) => change.action === 'creations' && change.pictures.length ? [change.pictures.length] : []);
  expect((await f.call({ action: 'read' }, f.cloud)).collection.filter(item => item.svg)).toHaveLength(8);
  expect(asked()).toEqual([6, 1]);
  await f.call({ action: 'read' }, f.cloud);
  expect(asked()).toEqual([6, 1]);
  // What is gone there is gone here.
  f.server.items = f.server.items.slice(0, 1);
  await f.call({ action: 'read' }, f.cloud);
  expect(f.store.db.prepare('SELECT count(*) FROM creation_files').pluck().get()).toBe(1);
  // Alone on this device nothing of it can be seen.
  expect(await f.call({ action: 'read' })).toMatchObject({ collection: [], rounds: [] });
});

it('shows the names while a picture does not come, and still draws with an older team server', async () => {
  const f = fixture();
  f.server.items = [{ id: CARD, kind: 'icon', name: 'Stern', cards: [], mine: false }]; f.server.broken = true;
  expect((await f.call({ action: 'read' }, f.cloud)).collection).toEqual([{ id: CARD, kind: 'icon', name: 'Stern', cards: [], mine: false }]);
  f.server.known = false;
  f.answers.push(answer(200, 180));
  const view = await f.draw('Münze', f.cloud);
  expect(view).toMatchObject({ unsupported: true, may: false, collection: [] });
  expect(view.rounds).toHaveLength(1);
  await expect(f.call({ action: 'keep', creationId: view.rounds[0]!.icons[0]!.id }, f.cloud)).rejects.toThrow('Der Teamserver kennt diese Sammlung noch nicht. Speichere das Icon so lange als Datei.');
  f.server.known = true; f.server.may = false;
  await expect(f.call({ action: 'keep', creationId: view.rounds[0]!.icons[0]!.id }, f.cloud)).rejects.toThrow('Dafür fehlt dir das Recht in diesem Projekt.');
});

const OGG = Buffer.from('OggS and a bang');
it('takes a file somebody made for what was missing on a card, here and in a team', async () => {
  const f = fixture(), path = join(f.root, 'Bumm_laut 2.ogg'), here = f.card('Boss bauen');
  writeFileSync(path, OGG);
  for (const [scope, cardId] of [[f.own, here], [f.cloud, CARD]] as const) {
    const { needId, needs } = await f.service.card({ ...scope, cardId, change: { action: 'addNeed', kind: 'sound', name: 'Explosion', wait: true } });
    expect(needs).toEqual([{ id: needId, cardId, kind: 'sound', name: 'Explosion', wait: true }]);
    if (scope === f.cloud) expect((await f.service.forStart({ ...scope, cardId }, 'codex')).waits).toEqual(['Explosion']);
    const { creationId } = await f.service.addFile({ ...scope, kind: 'sound', cardId, needId }, path), card = await f.service.card({ ...scope, cardId });
    // It is there, so nobody waits any more.
    if (scope === f.cloud) expect((await f.service.forStart({ ...scope, cardId }, 'codex')).waits).toEqual([]);
    const file = { file: 'Bumm_laut 2.ogg', size: OGG.length, sha256: expect.any(String) };
    expect(card.items).toEqual([expect.objectContaining({ id: creationId, kind: 'sound', name: 'Bumm laut 2', file, here: true })]);
    expect(card.needs).toEqual([expect.objectContaining({ id: needId, creationId })]);
    expect(await f.service.content({ ...scope, creationId })).toEqual({ type: 'audio/ogg', bytes: OGG });
    expect(await f.service.file({ ...scope, creationId, format: 'file' })).toEqual({ name: 'bumm-laut-2.ogg', bytes: OGG });
    const start = scope === f.cloud ? await f.service.forStart({ ...scope, cardId }, 'codex') : startCardCreations(f.store, { projectId: scope.projectId, id: cardId }, 'codex', { report: 'message' });
    expect(start.built).toEqual([{ needId, creationId }]);
    expect(existsSync(join(start.part!.folder!, 'bumm-laut-2.ogg'))).toBe(true);
    expect(start.part!.text).toContain('Missing: icon');
  }
  // The queue of this device may go on with the card now.
  expect(f.changed).toHaveBeenCalledWith(f.own.projectId);
  // The file goes with its entry.
  const [{ id }] = (await f.call({ action: 'read' })).collection as [Creation];
  await f.call({ action: 'removeCreation', creationId: id });
  await expect(f.service.file({ ...f.own, creationId: id, format: 'file' })).rejects.toThrow('Das gibt es in der Sammlung nicht mehr.');
  expect(readdirSync(join(f.store.worktreeBase, '..', 'creations', 'files'))).toHaveLength(1);
});

it('leaves nothing behind when a file does not fit', async () => {
  const f = fixture(), cardId = f.card('Boss bauen'), sound = join(f.root, 'bumm.ogg'), svg = join(f.root, 'Münze.svg'), odd = join(f.root, 'odd.svg');
  writeFileSync(sound, OGG); writeFileSync(svg, drawing(200)); writeFileSync(odd, '<svg viewBox="0 0 9 9"><script/></svg>');
  const { needId } = await f.service.card({ ...f.own, cardId, change: { action: 'addNeed', kind: 'icon', name: 'Münze', wait: false } });
  await expect(f.service.addFile({ ...f.own, kind: 'icon' }, sound)).rejects.toThrow('Das passt nicht zu dem, was hier fehlt.');
  await expect(f.service.addFile({ ...f.own, cardId, needId }, sound)).rejects.toThrow('Das passt nicht zu dem, was hier fehlt.');
  await expect(f.service.addFile({ ...f.own, cardId: CARD }, sound)).rejects.toThrow('Diese Karte gibt es nicht mehr.');
  await expect(f.service.addFile(f.own, odd)).rejects.toThrow('Diese SVG-Datei enthält mehr als eine einfache Zeichnung. Speichere sie als PNG.');
  expect((await f.call({ action: 'read' })).collection).toEqual([]);
  // A drawing in a file is an icon like any other.
  const { creationId } = await f.service.addFile({ ...f.own, cardId, needId, name: 'Goldmünze' }, svg);
  expect(await f.service.card({ ...f.own, cardId })).toEqual({ may: true, items: [{ id: creationId, kind: 'icon', name: 'Goldmünze', svg: readIcon(drawing(200)) }], needs: [{ id: needId, cardId, kind: 'icon', name: 'Münze', wait: false, creationId }] });
  expect(await f.service.content({ ...f.own, creationId })).toBeNull();
});

it('says when the file lies on another device, and takes the same one here', async () => {
  const f = fixture(), path = join(f.root, 'bumm.ogg'), other = join(f.root, 'anders.ogg');
  writeFileSync(path, OGG); writeFileSync(other, 'OggS something else');
  const { creationId } = await f.service.addFile({ ...f.cloud, cardId: CARD }, path);
  f.store.db.prepare('DELETE FROM creation_own_files').run();
  expect((await f.service.card({ ...f.cloud, cardId: CARD })).items[0]).not.toHaveProperty('here');
  expect(await f.service.content({ ...f.cloud, creationId })).toBeNull();
  await expect(f.service.file({ ...f.cloud, creationId, format: 'file' })).rejects.toThrow('Die Datei liegt auf einem anderen Computer.');
  const { part, built } = await f.service.forStart({ ...f.cloud, cardId: CARD }, 'codex');
  expect([part!.absent, built, part!.text.includes('- sound “bumm”')]).toEqual([1, [], true]);
  await expect(f.service.addFile({ ...f.cloud, creationId }, other)).rejects.toThrow('Das ist eine andere Datei als die in der Sammlung.');
  await f.service.addFile({ ...f.cloud, creationId }, path);
  expect((await f.service.card({ ...f.cloud, cardId: CARD })).items[0]).toMatchObject({ here: true });
});

it('passes on what a run in a team found out, and does without where the server is older', async () => {
  const f = fixture(), found = [{ kind: 'sound' as const, name: 'Explosion' }];
  await f.service.ran({ ...f.cloud, cardId: CARD }, { found: [], built: [] });
  expect(f.teamCreations).not.toHaveBeenCalled();
  await f.service.ran({ ...f.cloud, cardId: CARD }, { found, built: [] });
  expect(f.teamCreations.mock.lastCall![1]).toMatchObject({ action: 'reportNeeds', cardId: CARD, found, built: [] });
  f.server.needs = undefined;
  f.server.items = [{ id: CARD, kind: 'icon', name: 'Stern', cards: [CARD], mine: false }]; f.server.svgs.set(CARD, readIcon(drawing(30)));
  expect(await f.service.card({ ...f.cloud, cardId: CARD })).toMatchObject({ unsupported: true, items: [{ name: 'Stern' }], needs: [] });
  expect((await f.service.forStart({ ...f.cloud, cardId: CARD }, 'codex')).part!.text).not.toContain('Missing:');
  f.teamCreations.mockRejectedValue(new Error('Offline'));
  await expect(f.service.ran({ ...f.cloud, cardId: CARD }, { found, built: [] })).resolves.toBeUndefined();
});
