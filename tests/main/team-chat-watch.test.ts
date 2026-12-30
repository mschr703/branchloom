import { randomUUID } from 'node:crypto';
import { expect, it, onTestFinished, vi } from 'vitest';
import { noticeSources } from '../../src/main/event-notice-source';
import { StudioStore } from '../../src/main/store';
import { TeamChatManager, type TeamChatDevice } from '../../src/main/team-chat-manager';
import type { ChatTurn } from '../../src/main/team-chat-prompt';
import { agentAnswer, agentPost, type AgentPostKind, troubleText } from '../../src/shared/agent-post';
import { deviceManagerErrors } from '../../src/shared/device-manager';
import { managerPost, readCards, readManagerPost, withCards } from '../../src/shared/manager-post';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

const HOUR = 3_600_000;
type Card = { id: string; title: string; columnId: string; revision: number; completedAt?: string | null; memberRun?: object | null; runningSince?: string; phase?: object; coordination?: object; runGate?: object };

function fixture() {
  let now = Date.parse('2026-12-24T10:00:00.000Z');
  const iso = (ago = 0) => new Date(now - ago).toISOString();
  const store = new StudioStore(':memory:');
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), memberId: randomUUID() }, colleague = randomUUID();
  const columns = [{ id: randomUUID(), name: 'To Do', startsAgent: false }, { id: randomUUID(), name: 'Executing', startsAgent: true }, { id: randomUUID(), name: 'Done', startsAgent: false }];
  const board = { projectPauseState: 'active', queueState: 'off', truncated: false, observedAt: iso(), columns, recentMemberRuns: [] as object[], cards: [] as Card[] };
  const messages: TeamProjectMessage[] = [], events: { kind: string; runId: string; cardId: string; actorId: string; actorName: string; occurredAt: string }[] = [];
  const sent = new Map<string, unknown>();
  const say = (authorId: string, body: string, more: Partial<TeamProjectMessage> = {}) => {
    now += 1_000;
    const message: TeamProjectMessage = { id: randomUUID(), projectId: scope.projectId, mutationId: randomUUID(), authorId, authorName: authorId === colleague ? 'Nino' : 'Mara', body, topicCardId: null, createdAt: iso(), ...more };
    messages.push(message);
    return message;
  };
  const remote = {
    board: vi.fn(async () => structuredClone({ ...board, observedAt: iso() })),
    memberRunEvents: vi.fn(async () => ({ events: structuredClone(events), hasMore: false })),
    projectMembers: vi.fn(async () => [scope.memberId, colleague].map(id => ({ id, role: 'owner', projectAccess: 'edit', canManageTask: true, canStartAgent: true }))),
    discussionPage: vi.fn(async () => ({ messages: structuredClone(messages), activity: { people: [], manager: false } })),
    createCard: vi.fn(),
    postProjectMessage: vi.fn(async ({ body, mutationId }: { body: string; mutationId: string }) => {
      if (!sent.has(mutationId)) sent.set(mutationId, say(scope.memberId, body, { mutationId }));
      return { message: sent.get(mutationId), repeated: false };
    }),
    listManagerQuestions: vi.fn(async () => ({ items: [] })), answerManagerQuestion: vi.fn(),
    agentRules: vi.fn(async () => ({ revision: 0, rules: [] })), setAgentRules: vi.fn(),
  };
  const agent = store.agents().find(item => item.kind === 'claude')!, asked: string[] = [];
  const silence: ChatTurn = { reply: '', basis: 'talk', citedCards: [], newCards: [] };
  let paused = false, allowed = true, answer = () => silence;
  const device = {
    lead: vi.fn(async () => { if (!allowed) throw Error('This member does not own this team workspace.'); return { agentId: agent.id, proof: 'p' }; }), chosen: async () => agent.id, choose: async () => undefined, agent: () => agent,
    ask: async (_scope: unknown, _agent: unknown, _check: unknown, prompts: (ask: (prompt: string) => Promise<ChatTurn>) => Promise<ChatTurn | null>) => prompts(async prompt => { asked.push(prompt); return answer(); }),
    paused: () => paused, cancel: () => undefined, deputy: undefined,
  } as unknown as TeamChatDevice;
  const start = () => new TeamChatManager(store, remote as never, device, () => now);
  let chat = start();
  onTestFinished(() => store.close());
  const card = (title: string, more: Partial<Card> = {}) => { const item: Card = { id: randomUUID(), title, columnId: columns[0]!.id, revision: 1, ...more }; board.cards.push(item); return item; };
  const ended = ({ id }: Card, state: 'succeeded' | 'failed', ago = 0) => { const runId = randomUUID(); board.recentMemberRuns.unshift({ runId, cardId: id, actorId: colleague, actorName: 'Nino', state, updatedAt: iso(ago), exitCode: 0 }); return runId; };
  return { scope, colleague, store, columns, board, messages, events, remote, asked, card, ended, say, iso, device,
    on: (everyHours?: number) => chat.handle({ ...scope, action: 'on', agentId: agent.id, language: 'de', ...(everyHours && { everyHours }) }), off: () => chat.handle({ ...scope, action: 'off' }),
    status: (seen?: true) => chat.handle({ ...scope, action: 'status', ...(seen && { seen }) }), every: (everyHours: number | null) => chat.handle({ ...scope, action: 'watch', everyHours }),
    look: async (times = 3) => { for (let i = 0; i < times; i++) { await chat.tick(); now += 2_500; } }, wait: (ms: number) => { now += ms; },
    replies: (turn: Partial<ChatTurn> | (() => Partial<ChatTurn>)) => { answer = () => ({ ...silence, ...(typeof turn === 'function' ? turn() : turn) }); }, pause: (on: boolean) => { paused = on; }, allow: (on: boolean) => { allowed = on; }, restart: () => { chat = start(); },
    speaks: (item: Card, kind: AgentPostKind, text = '') => say(colleague, withCards(agentPost('Codex', kind, text), [item])),
    posts: () => messages.flatMap(message => { const post = readManagerPost(message.body); if (!post) return []; const { text, cards } = readCards(post.text); return [{ text, cards: cards.map(({ title }) => title) }]; }) };
}

it('is off until somebody switches it on, and then says once what happened', async () => {
  const f = fixture();
  await f.on();
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  f.ended(f.card('Automat aufstellen'), 'failed');
  f.card('Noch nichts passiert');
  await f.look();
  expect(f.posts()).toEqual([]);
  expect((await f.status()).watch).toBeUndefined();

  expect((await f.every(3)).watch).toMatchObject({ everyHours: 3 });
  await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 ohne Ergebnis beendet, 1 fertig.', cards: ['Automat aufstellen', 'Preise anzeigen'] }]);
  // Nobody was asked, and nothing on the board changed.
  expect(f.asked).toEqual([]);
  expect(f.remote.createCard).not.toHaveBeenCalled();
  f.wait(3 * HOUR);
  await f.look();
  expect(f.posts()).toHaveLength(1);
});

it('looks again only when the time has come, and speaks only about what is new', async () => {
  const f = fixture();
  await f.on(); await f.every(3);
  f.ended(f.card('Alt'), 'succeeded');
  await f.look();
  const calls = f.remote.board.mock.calls.length;
  f.ended(f.card('Neu'), 'succeeded');
  f.wait(2 * HOUR);
  await f.look();
  expect(f.remote.board.mock.calls).toHaveLength(calls);
  f.wait(HOUR);
  await f.look();
  expect(f.posts().at(-1)).toEqual({ text: 'Ich habe nachgeschaut: 1 fertig.', cards: ['Neu'] });
  expect(f.posts()).toHaveLength(2);
});

it('does not repeat what an agent or the manager already said about a run, but tells the next one', async () => {
  const f = fixture();
  await f.on(); await f.every(1);
  const told = f.card('Vom Agenten gemeldet'), named = f.card('Vom Manager genannt');
  f.ended(told, 'succeeded'); f.speaks(told, 'done', 'Fertig.');
  f.ended(named, 'failed'); f.say(f.scope.memberId, managerPost('Codex', withCards('Eine Karte ist gescheitert.', [named])));
  await f.look();
  expect(f.posts()).toHaveLength(1);
  f.wait(HOUR);
  f.ended(told, 'failed');
  await f.look();
  expect(f.posts().at(-1)).toEqual({ text: 'Ich habe nachgeschaut: 1 ohne Ergebnis beendet.', cards: ['Vom Agenten gemeldet'] });
});

it('still tells how a run ended whose agent did not get on before', async () => {
  const f = fixture();
  await f.on(); await f.every(1);
  const card = f.card('Musik im Hafen');
  f.ended(card, 'failed'); f.speaks(card, 'stuck', troubleText({ kind: 'silent', count: 15 })); f.speaks(card, 'moves');
  await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 ohne Ergebnis beendet.', cards: ['Musik im Hafen'] }]);
});

it('reminds once of a question that nobody answered, and of an answer that nobody passed on', async () => {
  const f = fixture();
  await f.on(); await f.every(1);
  const card = f.card('Farbe wählen');
  f.ended(card, 'succeeded'); f.speaks(card, 'question', 'Rot oder Blau?');
  await f.look();
  // It was asked just now.
  expect(f.posts()).toEqual([]);
  f.wait(HOUR); await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 wartet auf euch.', cards: ['Farbe wählen'] }]);
  f.wait(HOUR); await f.look();
  expect(f.posts()).toHaveLength(1);
  f.say(f.scope.memberId, withCards(agentAnswer('Rot.'), [card]));
  f.wait(HOUR); await f.look();
  expect(f.posts()).toHaveLength(2);
  f.wait(HOUR); await f.look();
  expect(f.posts()).toHaveLength(2);
});

it('names runs without a sign of life, open questions and approvals, but not what goes on well', async () => {
  const f = fixture(), run = (ago: number, more = {}) => ({ runId: randomUUID(), actorId: f.colleague, actorName: 'Nino', state: 'running', updatedAt: f.iso(ago), stopRequestedAt: null, ...more });
  await f.on();
  f.card('Hängt', { memberRun: run(20 * 60_000) });
  f.card('Kurz weg', { memberRun: run(2 * 60_000) });
  f.card('Läuft', { memberRun: run(5_000) });
  f.card('Wird gestoppt', { memberRun: run(20 * 60_000, { stopRequestedAt: f.iso() }) });
  f.card('Freigabe', { phase: { wait: 'leave', since: f.iso(), runId: null } });
  f.card('Absprache', { coordination: { id: randomUUID(), openQuestions: 1 } });
  await f.every(3); await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 meldet sich nicht mehr, 2 warten auf euch.', cards: ['Hängt', 'Freigabe', 'Absprache'] }]);
});

it('lets its own agents report first after this computer slept, and then names those that stay silent', async () => {
  const f = fixture(), run = (actorId: string) => ({ runId: randomUUID(), actorId, actorName: 'Mara', state: 'running', updatedAt: f.iso(), stopRequestedAt: null });
  await f.on(); await f.every(1); await f.look();
  const goesOn = f.card('Läuft weiter', { memberRun: run(f.scope.memberId) });
  f.card('Hängt hier', { memberRun: run(f.scope.memberId) });
  f.card('Hängt beim Kollegen', { memberRun: run(f.colleague) });
  f.wait(2 * HOUR); await f.look();
  // While it slept, nothing from here could report.
  expect(f.posts()).toEqual([]);
  f.wait(2 * 60_000); goesOn.memberRun = { ...goesOn.memberRun, updatedAt: f.iso() };
  await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 2 melden sich nicht mehr.', cards: ['Hängt hier', 'Hängt beim Kollegen'] }]);
});

it('names cards whose prerequisites are finished, unless something starts them anyway', async () => {
  const f = fixture(), gate = (canStart: boolean) => ({ cardId: 'x', canStart, dependencies: [{ prerequisiteCardId: randomUUID(), source: 'plan', status: canStart ? 'member' : 'blocked', detail: '', runId: null }] });
  await f.on();
  f.card('Frei', { runGate: gate(true) });
  f.card('Wartet noch', { runGate: gate(false) });
  f.card('Ohne Vorgänger', { runGate: { cardId: 'x', canStart: true, dependencies: [] } });
  f.card('Startet von selbst', { runGate: gate(true), columnId: f.columns[1]!.id });
  f.ended(f.card('Lief schon', { runGate: gate(true), completedAt: f.iso() }), 'succeeded');
  await f.every(3); await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 kann jetzt starten.', cards: ['Frei'] }]);
});

it('leaves out finished cards and runs that somebody stopped on purpose', async () => {
  const f = fixture();
  await f.on();
  f.ended(f.card('Abgehakt', { completedAt: f.iso() }), 'succeeded');
  f.ended(f.card('In Done', { columnId: f.columns[2]!.id }), 'succeeded');
  const stopped = f.card('Gestoppt'), runId = f.ended(stopped, 'failed');
  f.events.push({ kind: 'stop_requested', runId, cardId: stopped.id, actorId: f.colleague, actorName: 'Nino', occurredAt: f.iso() });
  await f.every(3); await f.look();
  expect(f.posts()).toEqual([]);
});

it('finds a run that the board no longer names', async () => {
  const f = fixture(), old = f.card('Älter');
  await f.on();
  for (let i = 0; i < 5; i++) f.ended(f.card(`Fertig ${i}`, { completedAt: f.iso() }), 'succeeded');
  f.events.push({ kind: 'failed', runId: randomUUID(), cardId: old.id, actorId: f.colleague, actorName: 'Nino', occurredAt: f.iso(HOUR) });
  await f.every(3); await f.look();
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 ohne Ergebnis beendet.', cards: ['Älter'] }]);
});

it('names six cards at most and says how many there are', async () => {
  const f = fixture();
  await f.on();
  for (let i = 0; i < 8; i++) f.ended(f.card(`Fertig ${i}`), 'succeeded');
  f.ended(f.card('Gescheitert'), 'failed');
  await f.every(3); await f.look();
  const [post] = f.posts();
  expect(post!.text).toBe('Ich habe nachgeschaut: 1 ohne Ergebnis beendet, 8 fertig. Hier stehen die wichtigsten:');
  expect(post!.cards).toHaveLength(6);
  expect(post!.cards[0]).toBe('Gescheitert');
  f.wait(3 * HOUR); await f.look();
  expect(f.posts()).toHaveLength(1);
});

it('says nothing twice after a restart or a lost connection', async () => {
  const f = fixture();
  await f.on();
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  await f.every(3);
  // The message arrived, but its receipt got lost.
  const post = f.remote.postProjectMessage.getMockImplementation()!;
  f.remote.postProjectMessage.mockImplementationOnce(async input => { await post(input); throw Error('Coordinator request failed.'); });
  await f.look(1);
  f.restart();
  f.wait(60_000); await f.look();
  expect(f.posts()).toHaveLength(1);
  expect((await f.status()).watch).toMatchObject({ everyHours: 3 });
});

it('tries again soon while the team server is away, and the chat goes on', async () => {
  const f = fixture();
  await f.on();
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  f.remote.board.mockRejectedValueOnce(Error('The team coordinator is unavailable.'));
  await f.every(3); await f.look();
  expect(f.posts()).toEqual([]);
  expect(await f.status()).toMatchObject({ state: 'reading' });
  f.wait(5 * 60_000); await f.look();
  expect(f.posts()).toHaveLength(1);
});

it('rests while the project is paused, and looks as soon as it goes on', async () => {
  const f = fixture();
  await f.on(); await f.every(3);
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  f.pause(true); await f.look();
  f.pause(false); f.board.projectPauseState = 'paused'; await f.look();
  expect(f.posts()).toEqual([]);
  f.board.projectPauseState = 'active'; f.wait(5 * 60_000); await f.look();
  expect(f.posts()).toHaveLength(1);
});

it('can begin together with reading along', async () => {
  const f = fixture();
  await expect(f.on(5)).rejects.toThrow();
  expect(await f.on(6)).toMatchObject({ state: 'reading', watch: { everyHours: 6 } });
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  await f.look();
  expect(f.posts()).toHaveLength(1);
});

it('ends together with reading along, and needs the same right', async () => {
  const f = fixture();
  await expect(f.every(3)).rejects.toThrow();
  await f.on();
  await expect(f.every(5)).rejects.toThrow();
  f.allow(false);
  await expect(f.every(3)).rejects.toThrow();
  f.allow(true);
  await f.every(3); await f.off(); await f.on();
  expect((await f.status()).watch).toBeUndefined();
  await f.every(3); await f.every(null);
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  await f.look();
  expect(f.posts()).toEqual([]);
});

it('takes the order as a sentence in the chat, without asking the model', async () => {
  const f = fixture();
  await f.on();
  f.say(f.scope.memberId, '@Manager schau alle 3 Stunden nach, ob alles richtig gelaufen ist');
  await f.look(6);
  expect((await f.status()).watch).toMatchObject({ everyHours: 3 });
  expect(f.posts()).toMatchObject([{ text: expect.stringContaining('Ich schaue ab jetzt alle 3 Stunden nach') }]);
  f.say(f.scope.memberId, 'Du musst nicht mehr regelmäßig nachschauen.');
  await f.look(6);
  expect((await f.status()).watch).toBeUndefined();
  expect(f.posts().at(-1)!.text).toBe('Ich schaue nicht mehr regelmäßig nach.');
  expect(f.asked).toEqual([]);
});

it('takes the order only from the person it runs for, and says so', async () => {
  const f = fixture();
  await f.on();
  f.say(f.colleague, 'Schau alle 3 Stunden nach, ob alles läuft');
  await f.look(6);
  expect((await f.status()).watch).toBeUndefined();
  expect(f.posts()).toEqual([{ text: 'Regelmäßiges Nachschauen kann nur einschalten, wer mich hier mitlesen lässt.', cards: [] }]);
  expect(f.asked).toEqual([]);
});

it('still answers the other wish in the same message', async () => {
  const f = fixture();
  await f.on();
  f.replies({ reply: 'Den Preis lege ich an.' });
  f.say(f.scope.memberId, 'Der Automat soll den Preis anzeigen. Und schau alle 6 Stunden nach.');
  await f.look(6);
  expect((await f.status()).watch).toMatchObject({ everyHours: 6 });
  expect(f.asked).toHaveLength(1);
  expect(f.asked[0]).toContain('"text":"Der Automat soll den Preis anzeigen."');
  expect(f.posts().map(({ text }) => text).sort()).toEqual([expect.stringContaining('Den Preis lege ich an.'), expect.stringContaining('alle 6 Stunden')]);
});

it('confirms the order before the model thinks about the rest, and takes that of its own person first', async () => {
  const f = fixture();
  await f.on();
  f.replies(() => { expect(f.posts()).toMatchObject([{ text: expect.stringContaining('alle 6 Stunden') }]); return { reply: 'Den Preis lege ich an.' }; });
  f.say(f.scope.memberId, 'Der Automat soll den Preis anzeigen. Und schau alle 6 Stunden nach.');
  f.say(f.colleague, 'Schau alle 2 Stunden nach.');
  await f.look(8);
  expect((await f.status()).watch).toMatchObject({ everyHours: 6 });
  expect(f.posts().map(({ text }) => text)).toEqual([expect.stringContaining('alle 6 Stunden'), 'Den Preis lege ich an.']);
  expect(f.asked).toHaveLength(1);
});

it('looks and takes orders even while the model gives no answer', async () => {
  const f = fixture();
  await f.on(); await f.every(3); await f.look();
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  f.replies(() => { throw Error(deviceManagerErrors.limit); });
  f.say(f.scope.memberId, 'Wie weit ist der Automat?');
  f.wait(3 * HOUR);
  await f.look(12);
  expect(f.posts()).toEqual([{ text: 'Ich habe nachgeschaut: 1 fertig.', cards: ['Preise anzeigen'] }]);
  expect(await f.status()).toMatchObject({ state: 'limit' });
  f.say(f.scope.memberId, 'Schau nur noch einmal am Tag nach.');
  f.wait(5 * 60_000); await f.look(6);
  expect((await f.status()).watch).toMatchObject({ everyHours: 24 });
  expect(f.posts().at(-1)!.text).toContain('einmal am Tag');
});

it('tells the person at this device about news until they have looked at the chat', async () => {
  const f = fixture(), news = (since = '') => noticeSources(f.store, 'report', since, new Date(), new Set(), []);
  await f.on(); await f.every(3); await f.look();
  expect(news()).toEqual([]);
  f.ended(f.card('Preise anzeigen'), 'succeeded');
  f.wait(3 * HOUR); await f.look();
  await f.status();
  // Names of cards never appear on a lock screen.
  expect(news()).toEqual([expect.objectContaining({ projectId: f.scope.projectId, projectName: '', title: '', cards: [],
    open: { kind: 'manager', id: `team-report:${f.scope.projectId}`, projectId: f.scope.projectId, sourceId: f.scope.projectId, team: { workspaceId: f.scope.workspaceId, expectedMemberId: f.scope.memberId } } })]);
  expect(news('2030-01-01T00:00:00.000Z')).toEqual([]);
  await f.status(true);
  expect(news()).toEqual([]);
});

it('needs no team for the notices of the own projects', () => {
  const store = new StudioStore(':memory:');
  onTestFinished(() => store.close());
  expect(noticeSources(store, 'report', '', new Date(), new Set(), [])).toEqual([]);
});
