import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { cardPictures, startPictures } from '../../src/main/card-feedback';
import { DeviceExtensions } from '../../src/main/extensions';
import { descriptors, type ExtensionChange } from '../../src/shared/extensions';
import { feedbackFolder, type Shot } from '../../src/main/feedback-rounds';
import { FeedbackService, type FeedbackServiceParts } from '../../src/main/feedback-service';
import { removeFolder } from '../../src/main/remove-folder';
import { setProjectStudio, type PlayTest } from '../../src/main/roblox-studio';
import { StudioStore } from '../../src/main/store';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import type { FeedbackScope } from '../../src/shared/feedback-round';

const shot: Shot = { bytes: Buffer.from('synthetic picture'), type: 'png', width: 1_280, height: 720 };
const picture = Buffer.alloc(40);
picture.write('\x89PNG\r\n\x1a\n', 'latin1'); picture.write('IHDR', 12, 'latin1'); picture.writeUInt32BE(800, 16); picture.writeUInt32BE(600, 20);
const TEAM = '11111111-1111-4111-8111-111111111111', CLOUD = '22222222-2222-4222-8222-222222222222', MEMBER = '33333333-3333-4333-8333-333333333333', COLUMN = '44444444-4444-4444-8444-444444444444';
const error = (script: string, line: number, message: string) => `ServerScriptService.${script}:${line}: ${message}\nStack Begin\nScript 'ServerScriptService.${script}', Line ${line}\nStack End`;
const korb = error('Ernte', 3, 'Kein Korb da'), beet = error('Beete', 5, "attempt to index nil with 'Wasser'");

function fixture(output = korb, more: Partial<PlayTest> = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-feedback-errors-')), store = new StudioStore(join(root, 'studio.sqlite')), services: FeedbackService[] = [];
  onTestFinished(() => { for (const service of services) service.recorder.dispose(); store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Garden', path: root }), columns = store.snapshot(project.id).columns, todo = columns.find(({ name }) => name === 'To Do')!;
  const agent = store.saveAgent({ name: 'Nora', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  const game = { key: 'place:4711', name: 'Synthetic Garden' }, texts: string[] = [], asked: PlannerInvocation[] = [];
  setProjectStudio(store.db, { projectId: project.id, shared: false, place: game }); setProjectStudio(store.db, { projectId: CLOUD, shared: true, place: game });
  const catalog = { version: '1.0.0', withdrawn: [] as string[] };
  const extensions = new DeviceExtensions(store, () => catalog.withdrawn, () => [{ ...descriptors[0], version: catalog.version }]);
  const change = (action: ExtensionChange['action']) => extensions.change({ id: 'studio-models', version: catalog.version, action });
  change('install');
  const test: PlayTest = { place: game.name, playing: true, output, picture, ...more };
  const board = { workspaceId: TEAM, projectId: CLOUD, projectName: 'Garden', observedAt: '2026-12-25T00:00:00.000Z', truncated: false, columns: [{ id: COLUMN, name: 'To Do' }, { id: 'done', name: 'Done' }], recentMemberRuns: [],
    cards: [] as object[] };
  let created = 0;
  const remote = { board: vi.fn(async () => board), teamIdeas: vi.fn(async () => undefined), createCard: vi.fn(async (_: Parameters<FeedbackServiceParts['remote']['createCard']>[0]) => ({ cardId: `66666666-6666-4666-8666-${String(++created).padStart(12, '0')}`, repeated: false })) };
  const playTest = vi.fn(async () => test);
  const open = () => {
    const service = new FeedbackService({ store, extensions, remote: remote as unknown as FeedbackServiceParts['remote'], studio: { playTest }, readPng: () => shot,
      windows: () => ({ open: () => undefined, update: () => undefined, close: () => undefined, drawing: () => false, keepDrawing: async () => undefined, shoot: async () => shot, showPicture: () => undefined }),
      hear: async () => texts.shift() ?? '', prepare: () => undefined, keys: { register: () => true, unregister: () => undefined }, shrink: path => ({ bytes: readFileSync(path), type: 'png' }),
      changed: () => undefined, show: () => undefined, boardChanged: () => undefined, execute: async call => {
        asked.push(call);
        writeFileSync(call.outputPath, JSON.stringify({ cards: [{ title: 'Beete größer machen', description: '', said: ['S1'], pictures: ['P1'] }], planned: [], aside: [] }));
      } });
    services.push(service);
    return service;
  };
  const service = open(), own: FeedbackScope = { projectId: project.id }, cloud: FeedbackScope = { projectId: CLOUD, team: { workspaceId: TEAM, expectedMemberId: MEMBER } };
  return { root, store, project, catalog, change, columns, todo, agent, test, board, remote, playTest, service, open, own, cloud, asked,
    files: () => { const folder = join(feedbackFolder(store.worktreeBase), 'rounds'); return existsSync(folder) ? readdirSync(folder) : []; },
    collect: async (scope = own) => (await service.handle({ ...scope, action: 'errors', language: 'de' })).round!,
    async talk(said: string, readerId: string | null) {
      texts.push(said);
      await service.handle({ ...own, action: 'start', voice: { microphone: '', model: 'whisper-base', detect: false, language: 'de' }, look: {} as never, language: 'de', keys: [], readerId });
      service.recorder.microphone('open'); await service.recorder.photo(); service.recorder.piece(1_000, 3_000, new Uint8Array([1]));
      return async () => {
        const finish = service.handle({ ...own, action: 'finish' });
        service.recorder.microphone('closed'); await finish;
        return vi.waitFor(() => { const { round } = service.view(own); if (!round?.plan || round.asking) throw new Error('Not ready'); return round; });
      };
    } };
}

it('turns an error of the test game into a draft with its picture, and into a card only on request', async () => {
  const f = fixture(`${korb}\n${korb}`), round = await f.collect();
  expect(round).toMatchObject({ state: 'ended', pieces: [], pictures: [{ width: 800, height: 600, marked: false }], studio: { place: 'Synthetic Garden', only: true },
    plan: { by: null, planned: [], drafts: [{ title: 'Fehler in Ernte: Kein Korb da', pieces: [], pictures: [round.pictures[0]!.id] }] } });
  expect(round.studio).not.toHaveProperty('noPicture');
  expect(round.plan!.drafts[0]!.description).toContain('Im Testspiel „Synthetic Garden“ kam 2-mal dieser Fehler:\n\nServerScriptService.Ernte:3: Kein Korb da');
  expect(f.store.snapshot(f.project.id).cards).toHaveLength(0);
  const { cards } = await f.service.create({ ...f.own, roundId: round.id, columnId: f.todo.id, drafts: round.plan!.drafts });
  expect(f.store.card(cards[0]!.cardId)).toMatchObject({ title: 'Fehler in Ernte: Kein Korb da', columnId: f.todo.id });
  expect(cardPictures(f.store, { cardId: cards[0]!.cardId })).toMatchObject([{ said: '', marked: false }]);
  expect(startPictures(f.store, { cardId: cards[0]!.cardId }, 'codex').part!.text).toContain('The user took these pictures of the running app for this task.');
  expect(f.service.view(f.own).round).toBeNull(); expect(f.files()).toEqual([]);
});

it('makes no second card for an error that is planned already, but lets the person have one', async () => {
  const f = fixture(`${korb}\n${beet}`), first = await f.collect();
  await f.service.create({ ...f.own, roundId: first.id, columnId: f.todo.id, drafts: first.plan!.drafts.slice(0, 1).map(draft => ({ ...draft, title: 'Korb hinlegen' })) });
  f.test.output = `${beet}\n${korb.replaceAll('3', '14')}`;
  const { plan, pictures } = await f.collect();
  expect(plan!.drafts.map(({ title }) => title)).toEqual(["Fehler in Beete: attempt to index nil with 'Wasser'"]);
  expect(plan!.planned).toMatchObject([{ kind: 'card', title: 'Korb hinlegen', place: 'To Do', pieces: [], draft: { title: 'Fehler in Ernte: Kein Korb da', pictures: [pictures[0]!.id] } }]);
});

it('plans an error again that somebody had already fixed', async () => {
  const f = fixture(), first = await f.collect();
  const { cards } = await f.service.create({ ...f.own, roundId: first.id, columnId: f.todo.id, drafts: first.plan!.drafts });
  f.store.setCardCompleted({ id: cards[0]!.cardId, completed: true });
  expect((await f.collect()).plan).toMatchObject({ planned: [], drafts: [{ title: 'Fehler in Ernte: Kein Korb da' }] });
});

it('says so when there is no error and leaves nothing behind', async () => {
  const f = fixture('Ernte beginnt');
  for (const playing of [true, false]) {
    f.test.playing = playing;
    expect(await f.service.handle({ ...f.own, action: 'errors', language: 'de' })).toMatchObject({ notice: 'no-errors', round: null });
    expect(f.service.view(f.own)).not.toHaveProperty('notice');
  }
  expect(f.service.view(f.own).round).toBeNull(); expect(f.files()).toEqual([]);
});

it('keeps the errors when there is no picture and says why', async () => {
  const stopped = await fixture(korb, { playing: false, picture: null }).collect(), failed = await fixture(korb, { picture: null }).collect(), broken = await fixture(korb, { picture: Buffer.from('no picture at all, only some words') }).collect();
  expect([stopped, failed, broken].map(({ studio, pictures, plan }) => [studio!.noPicture, pictures.length, plan!.drafts.length, plan!.drafts[0]!.pictures])).toEqual([['stopped', 0, 1, []], ['failed', 0, 1, []], ['failed', 0, 1, []]]);
});

it('adds only new errors to those that wait already', async () => {
  const f = fixture(), first = await f.collect();
  expect(await f.service.handle({ ...f.own, action: 'errors', language: 'de' })).toMatchObject({ notice: 'no-new-errors' });
  expect(f.service.view(f.own).round).toEqual(first);
  f.test.output = `${korb}\n${beet}`;
  const { id, plan, pictures } = await f.collect();
  expect(id).toBe(first.id);
  expect(plan!.drafts.map(({ key, title, pictures }) => [key, title, pictures])).toEqual([['E1', 'Fehler in Ernte: Kein Korb da', [pictures[0]!.id]], ['E2', "Fehler in Beete: attempt to index nil with 'Wasser'", [pictures[1]!.id]]]);
});

it('takes a manageable number and gets the rest the next time', async () => {
  const f = fixture(Array.from({ length: 24 }, (_, index) => error(`Beet${String.fromCharCode(65 + index)}`, 1, 'kaputt')).join('\n')), round = await f.collect();
  expect(round.plan!.drafts).toHaveLength(20); expect(round.studio!.more).toBe(4);
  const next = await f.collect();
  expect(next.plan!.drafts).toHaveLength(24); expect(next.studio!.more).toBe(0);
});

it('joins what the person said, and stays when an agent reads that again', async () => {
  const f = fixture(), finish = await f.talk('Die Beete sind zu klein.', null);
  await expect(f.collect()).rejects.toThrow('Die Feedback-Runde läuft noch.');
  expect(f.playTest).not.toHaveBeenCalled();
  const spoken = await finish();
  const joined = await f.collect();
  expect(joined.id).toBe(spoken.id); expect(joined.studio!.only).toBe(false);
  expect(joined.plan!.drafts.map(({ title }) => title)).toEqual(['Die Beete sind zu klein', 'Fehler in Ernte: Kein Korb da']);
  await f.service.handle({ ...f.own, action: 'ask', roundId: joined.id, readerId: f.agent.id, language: 'de' });
  const read = await vi.waitFor(() => { const { round } = f.service.view(f.own); if (round?.plan?.by !== 'Nora') throw new Error('Not ready'); return round; });
  expect(read.plan!.drafts.map(({ title }) => title)).toEqual(['Beete größer machen', 'Fehler in Ernte: Kein Korb da']);
  expect(read.plan!.openPictures).toEqual([]);
  // Its picture belongs to the error, and nobody talked about it.
  expect(f.asked[0]!.stdin).toContain('"id":"P1"'); expect(f.asked[0]!.stdin).not.toContain('"id":"P2"');
  const more = await (await f.talk('Und die Musik ist zu laut.', null))();
  expect(more.id).toBe(joined.id);
  expect(more.pieces).toHaveLength(2);
  expect(more.plan!.drafts.filter(({ title }) => title === 'Fehler in Ernte: Kein Korb da')).toHaveLength(1);
});

it('is still there after the app was started again', async () => {
  const f = fixture(), round = await f.collect();
  expect(f.open().view(f.own).round).toEqual(round);
  await f.service.handle({ ...f.own, action: 'discard', roundId: round.id });
  expect(f.service.view(f.own).round).toBeNull(); expect(f.files()).toEqual([]);
});

it.each(['own', 'cloud'] as const)('checks the local extension and game again for each %s import, keeping saved drafts', async kind => {
  const f = fixture(), scope = f[kind];
  const unavailable = async () => {
    const calls = f.playTest.mock.calls.length, boards = f.remote.board.mock.calls.length;
    expect(f.service.view(scope)).not.toHaveProperty('studio');
    await expect(f.collect(scope)).rejects.toThrow('Studio Models');
    expect(f.playTest).toHaveBeenCalledTimes(calls);
    expect(f.remote.board).toHaveBeenCalledTimes(boards);
  };
  f.change('remove');
  await unavailable();
  f.change('install');
  expect(f.service.view(scope).studio).toBe('Synthetic Garden');
  expect(f.playTest).not.toHaveBeenCalled();
  f.change('disable');
  await unavailable();
  f.change('enable');
  const saved = await f.collect(scope);
  f.catalog.version = '1.1.0';
  await unavailable();
  f.change('install');
  expect(f.service.view(scope).studio).toBe('Synthetic Garden');
  f.catalog.withdrawn.push('studio-models@1.1.0');
  await unavailable();
  f.change('remove');
  await unavailable();
  const restarted = f.open();
  expect(restarted.view(scope).round).toEqual(saved);
  expect(Buffer.from(restarted.picture({ roundId: saved.id, pictureId: saved.pictures[0]!.id }))).toEqual(picture);
  expect(f.remote.createCard).not.toHaveBeenCalled();
});

it('refuses a local game under a team scope and an unassigned project even on a direct call', async () => {
  const f = fixture(), wrong = { ...f.cloud, projectId: f.own.projectId };
  setProjectStudio(f.store.db, { projectId: f.cloud.projectId, shared: true, place: null });
  for (const scope of [wrong, f.cloud]) {
    expect(f.service.view(scope)).not.toHaveProperty('studio');
    await expect(f.collect(scope)).rejects.toThrow('Studio Models');
  }
  expect(f.playTest).not.toHaveBeenCalled();
  expect(f.remote.board).not.toHaveBeenCalled();
});

it('drops in-flight data if access is lost or the game changes before import', async () => {
  const f = fixture();
  f.playTest.mockImplementationOnce(async () => { f.change('disable'); return f.test; });
  await expect(f.collect(f.cloud)).rejects.toThrow('geändert');
  expect(f.remote.board).not.toHaveBeenCalled();
  f.change('enable');
  f.remote.board.mockImplementationOnce(async () => {
    setProjectStudio(f.store.db, { projectId: f.cloud.projectId, shared: true, place: { key: 'other', name: 'Another game' } });
    return f.board;
  });
  await expect(f.collect(f.cloud)).rejects.toThrow('geändert');
  expect(f.remote.board).toHaveBeenCalledWith({ ...f.cloud.team, projectId: f.cloud.projectId, cards: 'all' });
  expect(f.service.view(f.cloud).round).toBeNull();
  expect(f.files()).toEqual([]);
});

it('offers it only where a game of Roblox Studio belongs to the project', async () => {
  const f = fixture();
  expect(f.service.view(f.own).studio).toBe('Synthetic Garden');
  setProjectStudio(f.store.db, { projectId: f.project.id, shared: false, place: null });
  expect(f.service.view(f.own)).not.toHaveProperty('studio');
});

it('knows cards of a team by their title and keeps the picture on this device', async () => {
  const f = fixture(`${korb}\n${beet}`);
  f.board.cards = [{ id: '55555555-5555-4555-8555-555555555555', columnId: COLUMN, title: 'Fehler in Ernte: Kein Korb da', priority: 'none' },
    { id: '77777777-7777-4777-8777-777777777777', columnId: 'done', title: "Fehler in Beete: attempt to index nil with 'Wasser'", priority: 'none', completedAt: '2026-12-24T00:00:00.000Z' }];
  const round = await f.collect(f.cloud);
  expect(round.plan).toMatchObject({ planned: [{ id: '55555555-5555-4555-8555-555555555555', place: 'To Do' }], drafts: [{ title: "Fehler in Beete: attempt to index nil with 'Wasser'" }] });
  const { cards } = await f.service.create({ ...f.cloud, roundId: round.id, columnId: COLUMN, drafts: round.plan!.drafts });
  expect(f.remote.createCard).toHaveBeenCalledOnce();
  expect(f.remote.createCard).toHaveBeenCalledWith(expect.objectContaining({ manualOnly: true }), false);
  expect(JSON.stringify(f.remote.createCard.mock.calls)).not.toContain('PNG');
  expect(cardPictures(f.store, { cardId: cards[0]!.cardId, workspaceId: TEAM })).toHaveLength(1);
});
