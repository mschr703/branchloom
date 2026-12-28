import { existsSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished, vi } from 'vitest';
import { cardLinks } from '../../src/main/card-links';
import { cardPictures, startPictures } from '../../src/main/card-feedback';
import { feedbackFolder, type Shot } from '../../src/main/feedback-rounds';
import { FeedbackService, type FeedbackServiceParts } from '../../src/main/feedback-service';
import { saveIdea } from '../../src/main/ideas';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import type { FeedbackDraft, FeedbackScope, FeedbackStart } from '../../src/shared/feedback-round';
import type { PlannerInvocation } from '../../src/main/workflow-planner';
import { claudeStandIn } from './claude-stand-in';

const shot: Shot = { bytes: Buffer.from('synthetic picture'), type: 'png', width: 1_280, height: 720 };
const TEAM = '11111111-1111-4111-8111-111111111111', CLOUD = '22222222-2222-4222-8222-222222222222', MEMBER = '33333333-3333-4333-8333-333333333333', COLUMN = '44444444-4444-4444-8444-444444444444';
type Answer = { cards?: object[]; planned?: object[]; aside?: string[] } | string | Error;

function fixture({ claude = undefined as string | undefined } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-feedback-cards-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  onTestFinished(() => { service.recorder.dispose(); store.close(); removeFolder(root); });
  const project = store.createProject({ name: 'Synthetic project', path: root }), columns = store.snapshot(project.id).columns, todo = columns.find(column => column.name === 'To Do')!;
  const agent = store.saveAgent({ name: 'Nora', kind: claude ? 'claude' : 'codex', command: claude ?? process.execPath, args: [], model: null, enabled: true });
  store.saveWorkflowAgentSettings({ agentId: agent.id, model: null, effort: null });
  const answers: Answer[] = [], asked: PlannerInvocation[] = [], texts: string[] = [], created: Parameters<FeedbackServiceParts['remote']['createCard']>[0][] = [];
  const remote = { board: vi.fn(async () => ({ workspaceId: TEAM, projectId: CLOUD, projectName: 'Synthetic cloud project', observedAt: '2026-12-25T00:00:00.000Z', truncated: false, columns: [{ id: COLUMN, name: 'To Do' }],
    cards: [{ id: '55555555-5555-4555-8555-555555555555', columnId: COLUMN, title: 'Musik leiser machen', priority: 'none' }], recentMemberRuns: [] })), teamIdeas: vi.fn(async () => undefined),
  createCard: vi.fn(async (input: typeof created[number]) => { created.push(input); return { cardId: `66666666-6666-4666-8666-${String(created.length).padStart(12, '0')}`, repeated: false }; }) };
  const readPng = vi.fn((_bytes: Buffer) => shot), prepare = vi.fn();
  const service: FeedbackService = new FeedbackService({ store, studio: { playTest: vi.fn() }, extensions: { studioGame: () => null }, remote: remote as unknown as FeedbackServiceParts['remote'], readPng,
    windows: () => ({ open: () => undefined, update: () => undefined, close: () => undefined, drawing: () => false, keepDrawing: async () => undefined, shoot: async () => shot, showPicture: () => undefined }),
    hear: async () => texts.shift() ?? '', prepare, keys: { register: () => true, unregister: () => undefined }, shrink: path => ({ bytes: readFileSync(path), type: 'png' }),
    changed: () => undefined, show: () => undefined, boardChanged: () => undefined, ...(!claude && { execute: async (call: PlannerInvocation) => {
      asked.push(call);
      const next = answers.shift();
      if (next === undefined) throw new Error('Unexpected model call');
      if (next instanceof Error) throw next;
      writeFileSync(call.outputPath, typeof next === 'string' ? next : JSON.stringify({ cards: [], planned: [], aside: [], ...next }));
    } }) });
  const own: FeedbackScope = { projectId: project.id }, cloud: FeedbackScope = { projectId: CLOUD, team: { workspaceId: TEAM, expectedMemberId: MEMBER } };
  const start = (readerId: string | null): FeedbackStart => ({ voice: { microphone: '', model: 'whisper-base', detect: false, language: 'de' }, look: {} as FeedbackStart['look'], language: 'de', keys: [], readerId });
  return { root, store, project, todo, agent, answers, asked, remote, created, service, own, cloud, readPng, prepare,
    view: (scope = own) => service.view(scope).round!,
    prompt: (index = 0) => asked[index]!.stdin!,
    /** Two sentences around one picture. */
    async round(said: string[], { scope = own, reader = agent.id as string | null, pictures = 1 } = {}) {
      texts.push(...said);
      await service.handle({ ...scope, action: 'start', ...start(reader) });
      service.recorder.microphone('open');
      for (let index = 0; index < pictures; index++) await service.recorder.photo();
      said.forEach((_, index) => service.recorder.piece(index * 40_000 + 1_000, index * 40_000 + 3_000, new Uint8Array([1])));
      const finish = service.handle({ ...scope, action: 'finish' });
      service.recorder.microphone('closed');
      await finish;
      await vi.waitFor(() => { const { round } = service.view(scope); if (!round || round.asking || !round.plan && !round.failure) throw new Error('Not ready'); });
      return service.view(scope).round!;
    } };
}

describe('cards from a feedback round', () => {
  it('saves written feedback for review without a microphone, agent or automatic card', async () => {
    const f = fixture(), text = 'Kasse höher setzen.\nDer Rand verdeckt die Zahl.';
    const call = { ...f.own, action: 'write' as const, language: 'de', text };
    const round = (await f.service.handle(call)).round!;
    expect(round).toMatchObject({ state: 'ended', pieces: [], pictures: [], plan: { written: true, by: null,
      drafts: [{ title: 'Kasse höher setzen', description: text, pieces: [], pictures: [] }] } });
    expect(f.service.recorder.current()).toBeNull();
    expect(f.prepare).not.toHaveBeenCalled();
    expect(f.asked).toEqual([]);
    expect(f.store.snapshot(f.project.id).cards).toHaveLength(0);
    await expect(f.service.handle(call)).rejects.toThrow('liegt noch eine Feedback-Runde');
    await expect(f.service.handle({ ...f.own, action: 'ask', readerId: f.agent.id, roundId: round.id, language: 'de' })).rejects.toThrow('hat sich geändert');
    expect(f.view().plan).toEqual(round.plan);
    const { cards } = await f.service.create({ ...f.own, roundId: round.id, columnId: f.todo.id, drafts: round.plan!.drafts });
    expect(f.store.card(cards[0]!.cardId).description).toBe(text);
  });

  it('keeps only the processed picture locally and sends the team only the reviewed text', async () => {
    const f = fixture(), call = { ...f.cloud, action: 'write' as const, language: 'de', text: 'Warenkorb schwer lesbar.' };
    await expect(f.service.handle({ ...call, text: ' ' })).rejects.toThrow('Text oder');
    await expect(f.service.handle({ ...call, png: new Uint8Array(4 * 1024 * 1024 + 1) })).rejects.toThrow('PNG');
    expect(f.readPng).not.toHaveBeenCalled();
    f.readPng.mockImplementationOnce(() => { throw new Error('bad image'); });
    await expect(f.service.handle({ ...call, png: new Uint8Array(40) })).rejects.toThrow('PNG');
    expect(f.view(f.cloud)).toBeNull();
    const round = (await f.service.handle({ ...call, png: new Uint8Array(40) })).round!;
    expect(f.service.picture({ roundId: round.id, pictureId: round.pictures[0]!.id })).toEqual(shot.bytes);
    expect(f.created).toEqual([]);
    const { cards } = await f.service.create({ ...f.cloud, roundId: round.id, columnId: COLUMN, drafts: round.plan!.drafts });
    expect(f.created[0]).toMatchObject({ manualOnly: true, details: { description: call.text, priority: 'none' } });
    expect(f.created[0]).not.toHaveProperty('pictures');
    expect(cardPictures(f.store, { cardId: cards[0]!.cardId, workspaceId: TEAM })).toMatchObject([{ said: '' }]);
    expect(f.asked).toEqual([]);
  });

  it('makes a card with the picture and the exact words, and its agent gets both', async () => {
    const f = fixture();
    f.answers.push({ cards: [{ title: 'Theke größer machen', description: 'Die Theke im Gastraum wirkt zu klein.', said: ['S1'], pictures: ['P1'] }], aside: ['S2'] });
    const round = await f.round(['Die soll größer sein.', 'Test, eins, zwei.']);
    expect(round.plan).toMatchObject({ by: 'Nora', planned: [], open: [], openPictures: [], aside: [round.pieces[1]!.id],
      drafts: [{ title: 'Theke größer machen', description: 'Die Theke im Gastraum wirkt zu klein.\n\nGesagt: „Die soll größer sein.“', pictures: [round.pictures[0]!.id] }] });
    expect(f.store.snapshot(f.project.id).cards).toHaveLength(0);
    const { cards } = await f.service.create({ ...f.own, roundId: round.id, columnId: f.todo.id, drafts: round.plan!.drafts });
    expect(f.store.card(cards[0]!.cardId)).toMatchObject({ title: 'Theke größer machen', columnId: f.todo.id });
    expect(f.service.view(f.own).round).toBeNull();
    expect(readdirSync(join(feedbackFolder(f.store.worktreeBase), 'rounds'))).toEqual([]);
    const { part, args } = startPictures(f.store, { cardId: cards[0]!.cardId }, 'claude');
    const path = /^- (.+\.png): “Die soll größer sein\.”$/mu.exec(part!.text)![1]!;
    expect(readFileSync(path, 'utf8')).toBe('synthetic picture');
    expect(args).toEqual([`--add-dir=${join(feedbackFolder(f.store.worktreeBase), 'cards', cards[0]!.cardId)}`, expect.stringMatching(/^--disallowedTools=Edit\(\/\/.+\/\*\*\)$/u)]);
    expect(startPictures(f.store, { cardId: cards[0]!.cardId }, 'codex').args).toEqual([]);
  });

  it('gives the agent the board, the ideas, the words in order and the pictures as files', async () => {
    const f = fixture();
    f.store.createCard({ projectId: f.project.id, columnId: f.todo.id, title: 'Musik leiser machen', description: 'Zu laut im Menü.' });
    saveIdea(f.store, { projectId: f.project.id, title: 'Tür quietscht', body: '', category: 'idea', turns: [] } as unknown as Parameters<typeof saveIdea>[1]);
    f.answers.push({ planned: [{ id: 'C1', said: ['S1'], pictures: [] }, { id: 'I1', said: ['S2'], pictures: [] }] });
    const round = await f.round(['Die Musik ist zu laut.', 'Die Tür quietscht.']);
    expect(round.plan).toMatchObject({ drafts: [], open: [], openPictures: [round.pictures[0]!.id],
      planned: [{ kind: 'card', title: 'Musik leiser machen', place: 'To Do' }, { kind: 'idea', title: 'Tür quietscht', place: '' }] });
    const [call] = f.asked;
    expect(call!.args.slice(call!.args.indexOf('--image'), call!.args.indexOf('--image') + 3)).toEqual(['--image', 'picture-1.png', '--sandbox']);
    expect(f.prompt()).toContain('{"id":"S1","second":1,"text":"Die Musik ist zu laut."}');
    expect(f.prompt()).toContain('"title":"Tür quietscht"');
    expect(existsSync(call!.cwd)).toBe(false);
  });

  it('shows Claude Code the pictures in the question itself, without a tool', async () => {
    const claude = claudeStandIn({ answer: { cards: [{ title: 'Theke größer machen', description: '', said: ['S1'], pictures: ['P1'] }], planned: [], aside: [] } }), f = fixture({ claude: claude.command });
    const round = await f.round(['Die soll größer sein.']);
    expect(round.plan!.drafts).toMatchObject([{ title: 'Theke größer machen', pictures: [round.pictures[0]!.id] }]);
    const [start] = claude.starts(), { content } = (JSON.parse(start!.stdin.trim()) as { message: { content: { type: string; text?: string; source?: { media_type: string; data: string } }[] } }).message;
    expect(content.map(({ type }) => type)).toEqual(['text', 'image', 'text']);
    expect(content[0]!.text).toBe('P1'); expect(content[1]!.source!.media_type).toBe('image/png');
    expect(Buffer.from(content[1]!.source!.data, 'base64').toString()).toBe('synthetic picture');
    expect(content[2]!.text).toContain('Die soll größer sein.');
    expect(start!.args[start!.args.indexOf('--tools') + 1]).toBe(''); expect(start!.args.join(' ')).not.toContain('Die soll');
  });

  it('loses nothing: forgotten words stay in sight and secrets never reach the agent', async () => {
    const f = fixture(), secret = `sk-${'proj-'}${'a1B2'.repeat(10)}`;
    f.answers.push({ cards: [{ title: 'Kasse beschriften', description: '', said: ['S1'], pictures: [] }] });
    const round = await f.round(['Die Kasse braucht ein Schild.', `Mein Schlüssel ist ${secret}.`, 'Und der Boden ist zu dunkel.']);
    expect(f.prompt()).not.toContain(secret.slice(0, 8));
    expect(round.plan).toMatchObject({ withheld: [round.pieces[1]!.id], open: [round.pieces[2]!.id], openPictures: [round.pictures[0]!.id] });
  });

  it('lets the agent correct one mistake and keeps the round after a second one', async () => {
    const f = fixture();
    f.answers.push({ cards: [{ title: 'X', description: '', said: ['S9'], pictures: [] }] }, { cards: [{ title: 'Boden heller', description: '', said: ['S1'], pictures: [] }] });
    expect((await f.round(['Der Boden ist zu dunkel.'])).plan!.drafts).toMatchObject([{ title: 'Boden heller' }]);
    expect(f.prompt(1)).toContain('named an id that was not supplied (\\"S9\\")'.replaceAll('\\', ''));

    const g = fixture();
    g.answers.push('no json', 'no json', new Error('Workflow agent failed or timed out (1).'));
    const broken = await g.round(['Der Boden ist zu dunkel.']);
    expect(broken).toMatchObject({ failure: 'The project agent returned an invalid answer', asking: false, pieces: [{ text: 'Der Boden ist zu dunkel.' }] });
    await g.service.handle({ ...g.own, action: 'ask', roundId: broken.id, readerId: null, language: 'de' });
    expect(g.view().plan).toMatchObject({ by: null, drafts: [{ title: 'Der Boden ist zu dunkel', description: 'Gesagt: „Der Boden ist zu dunkel.“', pictures: [broken.pictures[0]!.id] }] });
    expect(g.view().failure).toBeUndefined();
  });

  it('sorts without an agent by the time of the pictures', async () => {
    const f = fixture();
    const round = await f.round(['Die soll größer sein.', 'Und später noch etwas anderes.'], { reader: null });
    expect(f.asked).toHaveLength(0);
    expect(round.plan!.drafts).toMatchObject([{ title: 'Die soll größer sein', pictures: [round.pictures[0]!.id] }, { title: 'Und später noch etwas anderes', pictures: [] }]);
  });

  it('ignores a late answer after the person went on without the agent', async () => {
    const f = fixture();
    let release!: () => void;
    f.answers.push({ cards: [{ title: 'Zu spät', description: '', said: ['S1'], pictures: [] }] });
    const round = await f.round(['Der Boden ist zu dunkel.']);
    f.remote.board.mockClear();
    const slow = new Promise<void>(resolve => { release = resolve; });
    (f.service as unknown as { parts: FeedbackServiceParts }).parts.execute = async call => { await slow; writeFileSync(call.outputPath, JSON.stringify({ cards: [{ title: 'Zu spät', description: '', said: ['S1'], pictures: [] }], planned: [], aside: [] })); };
    await f.service.handle({ ...f.own, action: 'ask', roundId: round.id, readerId: f.agent.id, language: 'de' });
    expect(f.view().asking).toBe(true);
    await f.service.handle({ ...f.own, action: 'ask', roundId: round.id, readerId: null, language: 'de' });
    release();
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(f.view()).toMatchObject({ asking: false, plan: { by: null } });
  });

  it('creates all cards or none on this device', async () => {
    const f = fixture();
    const round = await f.round(['Eins.', 'Zwei.'], { reader: null }), drafts = round.plan!.drafts;
    await expect(f.service.create({ ...f.own, roundId: round.id, columnId: f.todo.id, drafts: [drafts[0]!, { ...drafts[1]!, title: ' ' }] })).rejects.toThrow('kurzen Titel');
    expect(f.store.snapshot(f.project.id).cards).toHaveLength(0);
    await expect(f.service.create({ ...f.own, roundId: round.id, columnId: COLUMN, drafts })).rejects.toThrow();
    expect(f.store.snapshot(f.project.id).cards).toHaveLength(0);
    expect((await f.service.create({ ...f.own, roundId: round.id, columnId: f.todo.id, drafts: [drafts[1]!] })).cards).toHaveLength(1);
  });

  it('shows the pictures at the card, removes them one by one and lets go of them with the card', async () => {
    const f = fixture();
    const round = await f.round(['Eins.'], { reader: null, pictures: 2 });
    const both: FeedbackDraft = { ...round.plan!.drafts.find(({ title }) => title === 'Eins')!, pictures: round.pictures.map(({ id }) => id) };
    const { cards: [card] } = await f.service.create({ ...f.own, roundId: round.id, columnId: f.todo.id, drafts: [both] }), place = { cardId: card!.cardId };
    const [first] = f.service.cardPictures(place);
    expect(Buffer.from(f.service.picture({ ...place, pictureId: first!.id })).toString()).toBe('synthetic picture');
    expect(f.service.removeCardPicture({ ...place, pictureId: first!.id })).toHaveLength(1);
    expect(cardLinks(f.store.db, f.project.id, place.cardId, true)).toMatchObject({ other: false });
    f.store.db.prepare('DELETE FROM cards WHERE id = ?').run(place.cardId);
    expect(cardPictures(f.store, place)).toEqual([]);
  });
});

describe('cards from a feedback round in a cloud project', () => {
  it('asks with the shared board and creates each card once, also when the connection breaks', async () => {
    const f = fixture();
    f.answers.push({ cards: [{ title: 'Theke größer machen', description: '', said: ['S1'], pictures: ['P1'] }, { title: 'Boden heller', description: '', said: ['S2'], pictures: [] }],
      planned: [{ id: 'C1', said: ['S3'], pictures: [] }] });
    const round = await f.round(['Die soll größer sein.', 'Der Boden ist zu dunkel.', 'Die Musik ist zu laut.'], { scope: f.cloud });
    expect(round.plan!.planned).toMatchObject([{ kind: 'card', title: 'Musik leiser machen', place: 'To Do' }]);
    f.remote.createCard.mockImplementationOnce(f.remote.createCard.getMockImplementation()!).mockImplementationOnce(async () => { throw new Error('fetch failed'); });
    const input = { ...f.cloud, roundId: round.id, columnId: COLUMN, drafts: round.plan!.drafts };
    const broken = await f.service.create(input);
    expect(broken).toMatchObject({ cards: [{ title: 'Theke größer machen' }], failure: 'fetch failed' });
    expect(f.view(f.cloud).plan!.created).toHaveLength(1);
    const again = await f.service.create(input);
    expect(again.cards).toHaveLength(2); expect(again.failure).toBeUndefined();
    expect(f.remote.createCard.mock.calls.every(([call]) => call.manualOnly === true)).toBe(true);
    const sent = f.remote.createCard.mock.calls.map(([{ title, mutationId }]) => [title, mutationId]);
    expect(sent.map(([title]) => title)).toEqual(['Theke größer machen', 'Boden heller', 'Boden heller']);
    expect(sent[1]![1]).toBe(sent[2]![1]);
    expect(f.remote.createCard.mock.calls[0]![0]).toMatchObject({ workspaceId: TEAM, projectId: CLOUD, expectedMemberId: MEMBER, details: { description: 'Gesagt: „Die soll größer sein.“', priority: 'none' } });
    expect(f.service.view(f.cloud).round).toBeNull();
    expect(startPictures(f.store, { cardId: broken.cards[0]!.cardId, workspaceId: TEAM }, 'claude').part!.count).toBe(1);
    expect(startPictures(f.store, { cardId: broken.cards[0]!.cardId }, 'claude').part).toBeNull();
  });

  it('lets the person change what the server refuses', async () => {
    const f = fixture();
    const round = await f.round(['Eins.', 'Zwei.'], { scope: f.cloud, reader: null });
    f.remote.createCard.mockImplementationOnce(f.remote.createCard.getMockImplementation()!).mockImplementationOnce(async () => { throw new Error('Coordinator request failed (HTTP 400).'); });
    const input = { ...f.cloud, roundId: round.id, columnId: COLUMN, drafts: round.plan!.drafts };
    expect(await f.service.create(input)).toMatchObject({ cards: [{ title: 'Eins' }], failure: 'Coordinator request failed (HTTP 400).' });
    const { plan } = f.view(f.cloud);
    expect(plan!.drafts).toMatchObject([{ title: 'Zwei' }]); expect(plan!.created).toBeUndefined();
    expect((await f.service.create({ ...input, drafts: [{ ...plan!.drafts[0]!, title: 'Zwei, anders' }] })).cards).toMatchObject([{ title: 'Zwei, anders' }]);
  });

  it('keeps rounds of different places apart', async () => {
    const f = fixture();
    await f.round(['Eins.'], { reader: null });
    expect(f.service.view(f.cloud).round).toBeNull();
    await expect(f.service.create({ ...f.cloud, roundId: f.view().id, columnId: COLUMN, drafts: f.view().plan!.drafts })).rejects.toThrow('nicht mehr');
  });
});
