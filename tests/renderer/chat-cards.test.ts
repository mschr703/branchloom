import { expect, it } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { chatCardState } from '../../src/renderer/chat-card-state';
import { asksForCommands, chatStartAgent } from '../../src/renderer/chat-card-start';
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
  expect(chatCardState(board([item], more), item, 'me', t)).toEqual({ kind, label, open });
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
it('trusts the newer of board and chat', () => {
  const item = card(), later = { recentMemberRuns: [ended('failed', '2026-12-24T09:45:00.000Z')] };
  expect(chatCardState(board([item], later), item, 'mara', t, { voice: voice('question') }).label).toBe('Lauf von Nino ist fehlgeschlagen');
  // The board forgets older runs, the chat does not.
  expect(chatCardState(board([item]), item, 'mara', t, { voice: voice('done') })).toEqual({ kind: 'ended', label: 'Agent von Nino ist fertig', open: false });
  expect(chatCardState(board([item]), item, 'nino', t, { voice: voice('failed') })).toEqual({ kind: 'failed', label: 'Dein Lauf ist fehlgeschlagen', open: false });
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

it('keeps the cards of a message as plain lines that older versions can show', () => {
  const body = managerPost('Claude Code', withCards('Liegt auf dem Board.', [{ id: 'aaaaaaaa-1111', title: 'Preis\nanzeigen' }]));
  expect(body).toBe('Manager (Claude Code):\nLiegt auf dem Board.\n\n#aaaaaaaa Preis anzeigen');
  expect(readCards(readManagerPost(body)!.text)).toEqual({ text: 'Liegt auf dem Board.', cards: [{ id: 'aaaaaaaa', title: 'Preis anzeigen' }] });
});
