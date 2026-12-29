import { expect, it, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { chatCardState } from '../../src/renderer/chat-card-state';
import { asksForCommands, chatStartAgent, startFromChat } from '../../src/renderer/chat-card-start';
import { chatManagerText } from '../../src/renderer/components/team-chat-manager-language';
import { managerPost, readCards, readManagerPost, withCards } from '../../src/shared/manager-post';
import type { AgentPostKind, CardVoice } from '../../src/shared/agent-post';
import type { OwnChatRun } from '../../src/shared/team-chat-agent';
import type { AgentPreset } from '../../src/shared/types';

const observedAt = '2026-12-24T10:00:00.000Z', t = chatManagerText.speak('de');
type Card = CollaborativeTeamBoard['cards'][number];
const card = (more: object = {}) => ({ id: 'aaaaaaaa-1', columnId: 'todo', title: 'Preis anzeigen', revision: 1, assigneeMemberId: null, completedAt: null, memberRun: null, runningSince: null, ...more }) as unknown as Card;
const board = (cards: Card[], more: object = {}) => ({ observedAt, projectPauseState: 'active', queueState: 'off', recentMemberRuns: [], cards,
  columns: [{ id: 'todo', name: 'To Do' }, { id: 'read', name: 'Review', rules: { access: 'read-only' } }, { id: 'done', name: 'Done' }], ...more }) as unknown as CollaborativeTeamBoard;
const run = (state: string, updatedAt = observedAt, more = {}) => ({ memberRun: { runId: 'r', actorId: 'nino', actorName: 'Nino', state, updatedAt, stopRequestedAt: null, ...more } });
const ended = (state: string, updatedAt = '2026-12-24T09:00:00.000Z') => ({ runId: state, cardId: 'aaaaaaaa-1', actorId: 'nino', actorName: 'Nino', state, updatedAt, exitCode: 0 });
const blocked = { runGate: { cardId: 'aaaaaaaa-1', canStart: false, dependencies: [{ prerequisiteCardId: 'bbbbbbbb-1', status: 'blocked' }] } };

it.each([
  ['a card that nobody has touched', card(), {}, 'rests', 'To Do', true],
  ['a card of this person', card({ assigneeMemberId: 'me' }), {}, 'rests', 'To Do', true],
  ['a card of somebody else', card({ assigneeMemberId: 'nino' }), {}, 'rests', 'To Do', false],
  ['a paused project', card(), { projectPauseState: 'paused' }, 'rests', 'To Do', false],
  ['a finished card', card({ columnId: 'done' }), {}, 'done', 'Erledigt', false],
  ['a card that starts', card(run('dispatching')), {}, 'running', 'Agent startet bei Nino', false],
  ['a running card', card(run('running')), {}, 'running', 'Agent arbeitet bei Nino', false],
  ['a silent device', card(run('running', '2026-12-24T08:00:00.000Z')), {}, 'silent', 'Keine aktuelle Meldung von Nino', false],
  ['a requested stop', card(run('running', observedAt, { stopRequestedAt: observedAt })), {}, 'silent', 'Agent wird bei Nino gestoppt', false],
  ['a result', card(), { recentMemberRuns: [ended('succeeded')] }, 'ended', 'Agent von Nino ist fertig', false],
  ['the newest of two results', card(), { recentMemberRuns: [ended('succeeded'), ended('failed', '2026-12-24T09:30:00.000Z')] }, 'failed', 'Lauf von Nino ist fehlgeschlagen', false],
  ['a question', card({ coordination: { id: 'c', openQuestions: 1 } }), {}, 'needs', 'Eine Frage ist offen', false],
  ['an earlier card', card(blocked), {}, 'waits', 'Wartet auf eine andere Karte', false],
] as const)('says one fact about %s', (_name, item, more, kind, label, open) => {
  expect(chatCardState(board([item], more), item, 'me', t)).toEqual({ kind, label, open, ...(kind === 'failed' && { act: 'again' }) });
});

const voice = (kind: AgentPostKind, more: Partial<CardVoice['post']> = {}, answer?: CardVoice['answer']): CardVoice =>
  ({ post: { id: 'm1', agent: 'Claude Code', kind, text: 'Münzen oder Robux?', card: { id: 'aaaaaaaa', title: 'Preis anzeigen' }, by: 'Nino', byId: 'nino', at: '2026-12-24T09:30:00.000Z', ...more }, ...(answer && { answer }) });
const own = (waits = true): OwnChatRun => ({ cardId: 'aaaaaaaa-1', kind: 'question', text: 'Münzen oder Robux?', shared: true, waits });
const byMara = { id: 'm2', text: 'Münzen', by: 'Mara', byId: 'mara' }, ran = { recentMemberRuns: [ended('succeeded')] };
it.each([
  ['a colleague', 'mara', voice('question'), undefined, 'needs', 'Agent von Nino wartet auf eine Antwort', 'answer'],
  ['the person at the device', 'nino', voice('question'), own(), 'needs', 'Dein Agent wartet auf eine Antwort', 'answer'],
  ['somebody who may not read the question', 'mara', voice('question', { text: '' }), undefined, 'needs', 'Agent von Nino wartet auf eine Antwort', undefined],
  ['the device that got an answer', 'nino', voice('question', {}, byMara), own(), 'needs', 'Mara hat geantwortet', 'continue'],
  ['the device that answered itself', 'nino', voice('question', {}, { ...byMara, byId: 'nino' }), own(), 'needs', 'Deine Antwort ist da', 'continue'],
  ['a device that goes on already', 'nino', voice('question', {}, byMara), own(false), 'waits', 'Die Antwort ist da', undefined],
  ['a colleague after the answer', 'mara', voice('question', {}, byMara), undefined, 'waits', 'Die Antwort ist da. Weiter geht es bei Nino', undefined],
] as const)('leads %s to the next step of a question', (_name, me, said, mine, kind, label, act) => {
  const item = card(), state = chatCardState(board([item], ran), item, me, t, { voice: said, own: mine });
  expect(state).toEqual({ kind, label, open: false, ...(act && { act }) });
});
it('says that a running agent may not get on only as long as that is the last word about this run', () => {
  const trouble = { agent: 'Claude Code', id: 'm1', trouble: { kind: 'silent' as const, count: 15 }, at: '2026-12-24T09:30:00.000Z' }, running = card(run('running'));
  const say = (item: Card, me: string, more = {}) => chatCardState(board([item], more), item, me, t, { trouble });
  expect(say(running, 'mara')).toEqual({ kind: 'stuck', label: 'Agent bei Nino kommt vielleicht nicht weiter', open: false });
  expect(say(running, 'nino').label).toBe('Dein Agent kommt vielleicht nicht weiter');
  // Somebody stopped that run, and another one goes on.
  expect(say(running, 'mara', { recentMemberRuns: [ended('failed', '2026-12-24T09:45:00.000Z')] }).kind).toBe('running');
  expect(say(running, 'mara', { recentMemberRuns: [ended('failed')] }).kind).toBe('stuck');
  expect(say(card(run('running', '2026-12-24T08:00:00.000Z')), 'mara').kind).toBe('silent');
  expect(say(card(run('running', observedAt, { stopRequestedAt: observedAt })), 'mara').label).toBe('Agent wird bei Nino gestoppt');
  expect(say(card(), 'mara').kind).toBe('rests');
});

const people = [{ id: 'mara', name: 'Mara', owner: true }, { id: 'nino', name: 'Nino', owner: false }, { id: 'lea', name: 'Lea', owner: false }];
const handed = (decision: string | null, more = {}) => ({ lastResult: { transferId: 'transfer', runId: 'succeeded', memberId: 'nino', receivedAt: '2026-12-24T09:10:00.000Z', decision }, ...more });
const cloud = { pickup: 'open', maySend: true } as const, today = { pickup: 'closed', maySend: true } as const, nobody = 'In diesem Cloud-Projekt kann noch niemand Ergebnisse abholen.';
it.each([
  ['the owner to a result that waits', 'mara', handed(null), cloud, { kind: 'result', label: 'Ergebnis von Nino wartet auf dich', act: 'adopt', result: 'transfer' }],
  ['the owner to a result that waits on a finished card', 'mara', handed(null, { completedAt: observedAt }), cloud, { kind: 'result', label: 'Ergebnis von Nino wartet auf dich', act: 'adopt', result: 'transfer' }],
  ['the sender', 'nino', handed(null), cloud, { kind: 'waits', label: 'Dein Ergebnis wartet auf Mara', result: 'transfer' }],
  ['somebody else', 'lea', handed(null), cloud, { kind: 'waits', label: 'Ergebnis von Nino wartet auf Mara', result: 'transfer' }],
  ['the sender after a yes', 'nino', handed('adopted'), cloud, { kind: 'ended', label: 'Mara hat dein Ergebnis übernommen', result: 'transfer' }],
  ['everybody after a yes that finished the card', 'lea', handed('adopted', { completedAt: observedAt }), cloud, { kind: 'done', label: 'Übernommen und erledigt' }],
  ['the sender after a no', 'nino', handed('declined'), cloud, { kind: 'stopped', label: 'Mara hat dein Ergebnis nicht übernommen', result: 'transfer' }],
  ['the owner to a run whose result is still with its maker', 'mara', {}, cloud, { kind: 'ended', label: 'Agent von Nino ist fertig', note: 'Nino hat das Ergebnis noch nicht geschickt.' }],
  ['the maker to the owner', 'nino', {}, cloud, { kind: 'ended', label: 'Dein Agent ist fertig', note: 'Schick das Ergebnis an Mara.', act: 'send', result: 'succeeded' }],
  ['a maker without the right to send', 'nino', {}, { pickup: 'open', maySend: false }, { kind: 'ended', label: 'Dein Agent ist fertig', result: 'succeeded' }],
  // The team server of today takes no results. Nobody is told to do what cannot be done.
  ['the owner of a project whose server takes no results yet', 'mara', {}, today, { kind: 'ended', label: 'Agent von Nino ist fertig', note: nobody }],
  ['the maker there', 'nino', {}, today, { kind: 'ended', label: 'Dein Agent ist fertig', note: nobody, result: 'succeeded' }],
  ['a team on the device of its owner', 'mara', {}, {}, { kind: 'ended', label: 'Agent von Nino ist fertig' }],
] as const)('leads %s', (_name, me, more, way, expected) => {
  const item = card(more);
  expect(chatCardState(board([item], ran), item, me, t, { way: { people, ...way } })).toEqual({ open: false, ...expected });
});
it('lets the owner adopt an own run also where the server takes no results yet', () => {
  const item = card(), mine = { recentMemberRuns: [{ ...ended('succeeded'), actorId: 'mara', actorName: 'Mara' }] };
  expect(chatCardState(board([item], mine), item, 'mara', t, { way: { people, ...today } })).toEqual({ kind: 'ended', label: 'Dein Agent ist fertig', open: false, act: 'adopt', result: 'succeeded' });
  // Nobody hands anything over in that case, so nobody else hears that something is missing.
  expect(chatCardState(board([item], mine), item, 'nino', t, { way: { people, ...cloud } })).toEqual({ kind: 'ended', label: 'Agent von Mara ist fertig', open: false });
});
it('follows the card when it went on after a result, and a question until its result is there', () => {
  const later = card(handed('declined')), again = { recentMemberRuns: [ended('failed', '2026-12-24T09:45:00.000Z')] };
  expect(chatCardState(board([later], again), later, 'lea', t, { way: { people, ...cloud } }).label).toBe('Lauf von Nino ist fehlgeschlagen');
  const waits = card(handed(null)), at = (time: string) => voice('question', { at: `2026-12-24T${time}:00.000Z` });
  expect(chatCardState(board([waits], ran), waits, 'mara', t, { voice: at('09:30'), way: { people, ...cloud } }).act).toBe('answer');
  expect(chatCardState(board([waits], ran), waits, 'mara', t, { voice: at('09:05'), way: { people, ...cloud } }).act).toBe('adopt');
});
it('does not call a run that somebody stopped a failure', () => {
  const item = card(), stopped = { ...ended('failed'), stopRequestedAt: observedAt };
  expect(chatCardState(board([item], { recentMemberRuns: [stopped] }), item, 'nino', t)).toEqual({ kind: 'stopped', label: 'Dein Lauf wurde gestoppt', open: false, act: 'again' });
  // A newer team server says it at the card itself.
  const named = card({ lastMemberRun: stopped });
  expect(chatCardState(board([named]), named, 'mara', t)).toEqual({ kind: 'stopped', label: 'Lauf von Nino wurde gestoppt', open: false, act: 'again' });
});
it('offers another start after a failure only on a card that is free', () => {
  const failed = { recentMemberRuns: [ended('failed')] }, act = (item: Card, more: object = {}) => chatCardState(board([item], { ...failed, ...more }), item, 'mara', t).act;
  expect(act(card())).toBe('again');
  expect(act(card({ assigneeMemberId: 'mara' }))).toBe('again');
  expect(act(card({ assigneeMemberId: 'nino' }))).toBeUndefined();
  expect(act(card(), { projectPauseState: 'paused' })).toBeUndefined();
  expect(act(card(blocked))).toBeUndefined();
  expect(act(card(run('running')))).toBeUndefined();
});
it('trusts the newer of board and chat', () => {
  const item = card(), later = { recentMemberRuns: [ended('failed', '2026-12-24T09:45:00.000Z')] };
  expect(chatCardState(board([item], later), item, 'mara', t, { voice: voice('question') }).label).toBe('Lauf von Nino ist fehlgeschlagen');
  // The board forgets older runs, the chat does not.
  expect(chatCardState(board([item]), item, 'mara', t, { voice: voice('done') })).toEqual({ kind: 'ended', label: 'Agent von Nino ist fertig', open: false });
  expect(chatCardState(board([item]), item, 'nino', t, { voice: voice('failed') })).toEqual({ kind: 'failed', label: 'Dein Lauf ist fehlgeschlagen', open: false, act: 'again' });
  const running = card(run('running'));
  expect(chatCardState(board([running]), running, 'mara', t, { voice: voice('question', {}, byMara) }).label).toBe('Agent arbeitet bei Nino');
  expect(chatCardState(board([running]), running, 'nino', t).label).toBe('Dein Agent arbeitet');
});
it('asks about commands only where the answer changes something', () => {
  const scope = { workspaceId: 'w', projectId: 'p', memberId: 'm' }, agents = [{ id: 'claude', kind: 'claude', args: [] }, { id: 'reads', kind: 'claude', args: ['--permission-mode', 'plan'] }, { id: 'codex', kind: 'codex', args: [] }] as unknown as AgentPreset[];
  const asks = (agentId: string, commands: object | null = { projectId: 'p', shared: true, allowed: false }) => asksForCommands(scope, { agents, commands: commands as never }, agentId);
  expect(asks('claude')).toBe(true);
  expect(['reads', 'codex', 'gone'].map(id => asks(id))).toEqual([false, false, false]);
  expect(asks('claude', { projectId: 'p', shared: true, allowed: true })).toBe(false);
  expect(asks('claude', { projectId: 'p', shared: false, allowed: false })).toBe(false);
  expect(asks('claude', null)).toBe(false);
});

it('names the card that comes first, and a card that is gone', () => {
  const later = card(blocked), first = card({ id: 'bbbbbbbb-1', title: 'Münzen zählen' });
  expect(chatCardState(board([later, first]), later, 'me', t).label).toBe('Wartet auf „Münzen zählen“');
  expect(chatCardState(board([]), undefined, 'me', t)).toEqual({ kind: 'gone', label: 'Nicht mehr am Board', open: false });
});

it('starts without a look at the card only when nothing is left to choose', () => {
  const agents = [{ id: 'claude', kind: 'claude', enabled: true }, { id: 'codex', kind: 'codex', enabled: true }, { id: 'off', kind: 'claude', enabled: false }] as AgentPreset[];
  const plain = card();
  expect(chatStartAgent(board([plain]), plain, agents, 'claude')).toEqual({ agentId: 'claude' });
  // Nobody fills an empty choice by the order of a list, and a switched-off agent is no choice.
  expect(chatStartAgent(board([plain]), plain, agents, null)).toBeUndefined();
  expect(chatStartAgent(board([plain]), plain, agents, 'off')).toBeUndefined();
  const fixed = card({ agent: { kind: 'codex', model: 'gpt-5' } });
  expect(chatStartAgent(board([fixed]), fixed, agents, 'claude')).toEqual({ agentId: 'codex', model: 'gpt-5' });
  const missing = card({ agent: { kind: 'gemini' } }), reads = card({ columnId: 'read' }), step = card({ workflowStep: {} });
  for (const item of [missing, reads, step]) expect(chatStartAgent(board([item]), item, agents, 'claude')).toBeUndefined();
});

it('previews the effective model for a chat start and binds even the empty rule set to the local start', async () => {
  const item = card({ agent: { kind: 'codex', model: 'gpt-5' } });
  const previewTeamMemberStart = vi.fn(async (_input: object) => ({ parts: [], surplus: 0, missingCode: [], memberTask: 'checked-task', text: 'private brief' }));
  const startTeamMemberAgent = vi.fn(async (_input: object) => ({}));
  vi.stubGlobal('window', { localStorage: { getItem: () => null }, studio: {
    teamAgentSetup: async () => ({ ready: true, checkoutPath: 'selected' }), agents: async () => [{ id: 'local', kind: 'codex', enabled: true }],
    teamManagerCoordination: async () => ({}), teamCardReferences: async () => ({ items: [] }), previewTeamMemberStart, startTeamMemberAgent
  } });
  try {
    const scope = { workspaceId: 'w', projectId: 'p', memberId: 'me' };
    const request = { workspaceId: 'w', projectId: 'p', expectedMemberId: 'me', cardId: item.id, expectedRevision: item.revision, agentId: 'local', model: 'gpt-5' };
    expect(await startFromChat(scope, board([item]), item, 'de', true, vi.fn())).toBe('started');
    expect(previewTeamMemberStart).toHaveBeenCalledExactlyOnceWith(request);
    expect(startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith({ ...request, expectedRules: '[]', expectedMemberTask: 'checked-task' });
  } finally { vi.unstubAllGlobals(); }
});

it('says in the first line of the manager whether it reads along, within what older versions accept', () => {
  const on = managerPost('Claude Code · Sonnet', 'Hallo.', true), off = managerPost('Claude Code', 'Bis dann.', false), sent = managerPost('Claude Code', 'Gesendet.');
  expect(on).toBe('Manager (Claude Code · Sonnet, liest mit):\nHallo.');
  expect(readManagerPost(on)).toEqual({ agent: 'Claude Code · Sonnet', text: 'Hallo.', reading: true });
  expect(readManagerPost(off)).toEqual({ agent: 'Claude Code', text: 'Bis dann.', reading: false });
  expect(readManagerPost(sent)).toEqual({ agent: 'Claude Code', text: 'Gesendet.' });
  for (const reading of [true, false, undefined]) {
    const long = managerPost('Ein sehr langer Name '.repeat(6), 'Hallo.', reading);
    expect(/^Manager \(([^()\r\n]{1,60})\):\n/.test(long)).toBe(true);
    expect(readManagerPost(long)!.reading).toBe(reading);
  }
});

it('keeps the cards of a message as plain lines that older versions can show', () => {
  const body = managerPost('Claude Code', withCards('Liegt auf dem Board.', [{ id: 'aaaaaaaa-1111', title: 'Preis\nanzeigen' }]));
  expect(body).toBe('Manager (Claude Code):\nLiegt auf dem Board.\n\n#aaaaaaaa Preis anzeigen');
  expect(readCards(readManagerPost(body)!.text)).toEqual({ text: 'Liegt auf dem Board.', cards: [{ id: 'aaaaaaaa', title: 'Preis anzeigen' }] });
});
