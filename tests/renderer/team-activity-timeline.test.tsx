// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { TeamMemberRunEvent } from '../../src/main/team-workspace';
import type { TeamCoordinationMessage, TeamCoordinationSnapshot } from '../../src/shared/team-coordination';
import { activityTargets, activityTimeline, type ActivityCard } from '../../src/renderer/team-activity-timeline';
import { TeamManagerActivity } from '../../src/renderer/components/TeamManagerActivity';

const now = Date.parse('2026-01-08T11:07:00.000Z');
const at = (seconds: number) => new Date(now + seconds * 1_000).toISOString();
const cards: ActivityCard[] = ['cart', 'catalog'].map(id => ({ id, coordination: { id: 'group', openQuestions: 1 } }));
const event = (sequence: number, cardId: string, kind: TeamMemberRunEvent['kind'], seconds: number): TeamMemberRunEvent => ({
  sequence, cardId, projectId: 'project', cardTitle: cardId === 'cart' ? 'Warenkorb' : 'Katalog', runId: 'run-' + cardId,
  actorId: 'member-' + cardId, actorName: cardId === 'cart' ? 'Ada' : 'Sam', kind, occurredAt: at(seconds),
});
const events = [event(1, 'cart', 'running', -95), event(2, 'catalog', 'running', -84)];
const question: TeamCoordinationMessage = { id: 'request', runId: 'run-cart', cardId: 'cart',
  kind: 'question', replyTo: null, text: 'Welches Feld enthält die Stückzahl?', createdAt: at(-80) };
const answer: TeamCoordinationMessage = { id: 'reply', runId: 'run-catalog', cardId: 'catalog',
  kind: 'answer', replyTo: question.id, text: 'Verwende quantity.', createdAt: at(-40), fetchedAt: null };
const snapshot = (messages: TeamCoordinationMessage[]): TeamCoordinationSnapshot => ({
  workspaceId: 'workspace', projectId: 'project', cardId: 'cart', canManage: false,
  group: { id: 'group', agreement: 'Private fixture agreement', revision: 1, updatedAt: at(-120), stale: false,
    cards: events.map(row => ({ id: row.cardId, title: row.cardTitle, changed: false, active: true })), messages },
});
const running = { runId: 'run-cart', actorId: 'member-cart', actorName: 'Ada', cardId: 'cart',
  cardTitle: 'Warenkorb', state: 'running', updatedAt: at(-42), stopRequestedAt: null };
const activePage = { observedAt: at(0), runs: [running], truncated: false };
const previousStudio = window.studio;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval', 'performance'] });
  vi.setSystemTime(now);
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  vi.useRealTimers();
  Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

function setup() {
  const teamManagerSettings = vi.fn().mockResolvedValue({ workspaceId: 'workspace', agentId: null,
    initiative: 'attentive', repliesSupported: false, revision: 1 });
  const teamMemberRunEvents = vi.fn().mockResolvedValue({ events, hasMore: false });
  const teamActiveMemberRuns = vi.fn().mockResolvedValue(activePage);
  const teamCoordination = vi.fn().mockResolvedValue(snapshot([question]));
  const studio = { teamMemberRunEvents, teamActiveMemberRuns, teamCoordination, teamManagerSettings };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  const onOpenRun = vi.fn(), onOpenCard = vi.fn();
  const render = async (board = cards, member = 'reader') => act(async () =>
    root.render(<TeamManagerActivity workspaceId="workspace" expectedMemberId={member} projectId="project" isOwner={false}
      visibleCards={board.map(card => card.id)} coordinationCards={board} onOpenRun={onOpenRun} onOpenCard={onOpenCard} />));
  return { ...studio, render, onOpenRun, onOpenCard };
}
const poll = async (ms = 5_000) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });

it('reads each agreement once, prioritizing open questions, live work and recent runs within the bound', () => {
  const linked = ['a', 'b', 'c', 'd', 'e'].map(id => ({
    id, runningSince: id === 'd' ? at(-5) : null, coordination: { id, openQuestions: 0 },
  }));
  const { targets, total } = activityTargets([...linked, ...cards], [event(3, 'e', 'failed', -1)]);
  expect(total).toBe(6);
  expect(targets.map(target => target.groupId)).toEqual(['group', 'd', 'e', 'a']);
});

it('keeps all activity reads in the selected membership and ignores a late answer from the previous account', async () => {
  const view = setup();
  let release!: (response: TeamCoordinationSnapshot) => void;
  view.teamCoordination.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
  await view.render();
  await view.render(cards, 'next');
  const scope = { workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'next' };
  expect(view.teamManagerSettings).toHaveBeenLastCalledWith('workspace', 'next');
  expect(view.teamMemberRunEvents).toHaveBeenLastCalledWith(scope);
  expect(view.teamActiveMemberRuns).toHaveBeenLastCalledWith(scope);
  expect(view.teamCoordination).toHaveBeenLastCalledWith({ ...scope, cardId: 'cart' });
  await act(async () => release(snapshot([question, answer])));
  expect(host.textContent).toContain(question.text);
  expect(host.textContent).not.toContain(answer.text);
});

it('keeps one dated exchange on reconnect and opens the exact source cards and runs for a cloud reader', async () => {
  const view = setup();
  await view.render();
  expect(view.teamCoordination).toHaveBeenCalledWith({ workspaceId: 'workspace', projectId: 'project', expectedMemberId: 'reader', cardId: 'cart' });
  await view.render([...cards].reverse());
  expect(view.teamCoordination).toHaveBeenCalledTimes(1);
  const feed = () => host.querySelector('.team-activity-recent')!;
  expect(feed().textContent).toContain('Agent von Ada');
  expect(feed().textContent).toContain('Offene Frage');
  expect(feed().querySelector('time')?.dateTime).toBe(question.createdAt);
  view.teamCoordination.mockResolvedValue(snapshot([question, answer, { ...answer, kind: 'note', text: 'Unrelated note' }]));
  await poll();
  await poll();
  expect(feed().querySelectorAll('li')).toHaveLength(1);
  expect(feed().querySelector('li > time')?.dateTime).toBe(answer.createdAt);
  expect(feed().textContent).toContain('Agent von Sam');
  expect(feed().textContent).toContain(answer.text);
  expect(feed().textContent).toContain('Abruf durch den fragenden Lauf offen');
  expect(feed().textContent).not.toMatch(/Offene Frage|Unrelated note|Private fixture agreement/);
  const details = feed().querySelector('details')!;
  details.querySelector('summary')!.click();
  expect(details.open).toBe(true);
  expect(details.textContent).toContain(question.text);
  expect(details.querySelector('time')?.dateTime).toBe(question.createdAt);
  for (const selector of ['.team-activity-entry > button', '.team-activity-reference button',
    'details button[aria-label^="Karte"]', 'details button[aria-label^="Lauf"]']) {
    const button = feed().querySelector<HTMLButtonElement>(selector)!;
    button.focus(); expect(document.activeElement).toBe(button);
    button.click();
  }
  expect(view.onOpenCard.mock.calls).toEqual([['catalog'], ['cart']]);
  expect(view.onOpenRun.mock.calls).toEqual([['catalog', 'run-catalog'], ['cart', 'run-cart']]);
  view.teamCoordination.mockResolvedValue(snapshot([question, { ...answer, fetchedAt: at(-30) }]));
  await poll();
  expect(feed().textContent).toContain('Vom fragenden Lauf abgerufen');
  expect(feed().textContent).not.toMatch(/umgesetzt|integriert|bestätigt/i);
});

it('never attributes an agent question to the admin who stopped the run or to a different run on that card', () => {
  const admin = { ...event(5, 'cart', 'stop_requested', -30), actorName: 'Admin' };
  const other = { ...event(6, 'cart', 'running', -20), runId: 'other' };
  const group = snapshot([question]).group!;
  const result = activityTimeline([admin, other], 'balanced', cards, [group], now);
  expect(result).toMatchObject([{ kind: 'stop_requested', actorName: 'Admin' },
    { kind: 'question', actorName: 'Agent', memberRun: false }]);
  const unsafe = [snapshot([{ ...question, createdAt: at(1) }]).group!,
    snapshot([{ ...question, createdAt: at(-86_401) }]).group!, { ...group, stale: true }];
  expect(activityTimeline(events, 'balanced', cards, unsafe, now)).toEqual([]);
  expect(activityTimeline(events, 'balanced', cards.slice(1), [group], now)).toEqual([]);
});

it('drops inaccessible group data immediately and ignores a late reply after a scope change', async () => {
  const view = setup();
  await view.render();
  expect(host.textContent).toContain(question.text);
  view.teamCoordination.mockResolvedValueOnce({ ...snapshot([question]), workspaceId: 'other' });
  await poll();
  expect(host.textContent).not.toContain(question.text);
  expect(host.textContent).toContain('nicht erreichbar');
  let resolve!: (value: TeamCoordinationSnapshot) => void;
  view.teamCoordination.mockReturnValueOnce(new Promise<TeamCoordinationSnapshot>(done => { resolve = done; }));
  await poll();
  await view.render([]);
  await act(async () => resolve(snapshot([question, answer])));
  expect(host.textContent).not.toContain(answer.text);
  expect(host.textContent).not.toContain(question.text);
});

it('rechecks conversations when the window returns, even if the run and board snapshots are unchanged', async () => {
  const view = setup();
  await view.render();
  expect(host.textContent).toContain(question.text);
  let resolve!: (value: TeamCoordinationSnapshot) => void;
  view.teamCoordination.mockReturnValueOnce(new Promise<TeamCoordinationSnapshot>(done => { resolve = done; }));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(view.teamCoordination).toHaveBeenCalledTimes(2);
  expect(host.textContent).not.toContain(question.text);
  await act(async () => resolve(snapshot([question, answer])));
  expect(host.textContent).toContain(answer.text);
  const stale = snapshot([question]);
  stale.group!.stale = true;
  view.teamCoordination.mockResolvedValue(stale);
  await poll();
  expect(host.textContent).not.toContain(question.text);
  expect(host.textContent).not.toContain(answer.text);
  expect(host.textContent).toContain('veralteten Absprachen');
});

it('distinguishes a stop requested by an admin from the member still awaiting confirmation', async () => {
  const view = setup();
  const stop = { ...event(3, 'cart', 'stop_requested', -10), actorName: 'Alex' };
  view.teamMemberRunEvents.mockResolvedValue({ events: [...events, stop], hasMore: false });
  await view.render();
  const active = host.querySelector('.team-active-run')!;
  expect(active.textContent).toContain('Ada');
  expect(active.textContent).toContain('Stopp angefordert · Bestätigung offen');
  expect(active.querySelector('time')?.dateTime).toBe(stop.occurredAt);
  expect(active.querySelector('[data-fresh="true"]')).toBeNull();
  const history = host.querySelector('.team-manager-update-list')!;
  expect(history.querySelector('[data-event-kind="stop_requested"] strong')?.textContent).toBe('Alex');
  expect(history.querySelector('[data-event-kind="question"] strong')?.textContent).toBe('Agent von Ada');
});

it('keeps an unresolved question discoverable below the three most recent notices', async () => {
  const view = setup();
  const results = [1, 2, 3].map(i => event(i + 2, 'other-' + i, 'failed', -i));
  view.teamMemberRunEvents.mockResolvedValue({ events: [...events, ...results], hasMore: false });
  await view.render();
  const more = host.querySelector<HTMLDetailsElement>('.team-activity-recent > details')!;
  expect(more.open).toBe(false);
  expect(more.querySelector('summary')?.textContent).toContain('1 offene Frage');
  more.querySelector('summary')!.click();
  expect(more.querySelector('li')?.textContent).toContain(question.text);
});

it.each(['teamCoordination', 'teamActiveMemberRuns', 'teamMemberRunEvents'] as const)(
  'clears live reports and conversations together when %s reports revoked access', async source => {
    const view = setup();
    await view.render();
    expect(host.textContent).toContain(question.text);
    expect(host.querySelector('.team-active-run-identity')).not.toBeNull();
    view[source].mockRejectedValue(new Error('Team access was revoked'));
    await poll();
    expect(host.querySelector('[role="alert"]')?.textContent).toContain('Team access was revoked');
    expect(host.textContent).not.toMatch(/Ada|Warenkorb|Stückzahl/);
    expect(host.querySelector('.team-active-run-identity, .team-activity-recent')).toBeNull();
    view[source].mockResolvedValue(source === 'teamCoordination' ? snapshot([question])
      : source === 'teamActiveMemberRuns' ? activePage : { events, hasMore: false });
    await poll();
    expect(host.textContent).not.toContain(question.text);
    await act(async () => host.querySelector<HTMLButtonElement>('.team-manager-activity > button')!.click());
    expect(host.textContent).toContain(question.text);
  });

it('ages a previously fresh report during a stalled refresh and lets a confirmed completion retire it', async () => {
  const view = setup();
  await view.render([]);
  expect(host.querySelector('.team-active-run-state')?.textContent).toContain('laufend gemeldet');
  view.teamActiveMemberRuns.mockReturnValue(new Promise(() => {}));
  await poll();
  expect(host.querySelector('.team-active-run-state')?.textContent).toContain('keine aktuelle Meldung');
  expect(host.querySelector('[data-fresh="true"]')).toBeNull();
  view.teamMemberRunEvents.mockResolvedValue({ events: [...events, event(3, 'cart', 'failed', 6)], hasMore: false });
  await poll();
  expect(host.querySelector('.team-active-run-identity')).toBeNull();
  expect(host.querySelector('.team-manager-update-list')?.textContent).toContain('Fehler gemeldet');
});

it('updates an existing success only on evidence of a Review move, with a separate source time', async () => {
  const view = setup();
  const success = event(3, 'cart', 'succeeded', -10);
  const other = event(4, 'catalog', 'failed', -5);
  view.teamMemberRunEvents.mockResolvedValue({ events: [success, other], hasMore: false });
  await view.render(cards.map(card => ({ id: card.id })));
  expect(host.querySelector('.team-activity-review-move')).toBeNull();
  expect(host.querySelector('.team-manager-update-list li')?.textContent).toContain('Fehler gemeldet');
  const reviewMove = { movedAt: at(1), committedRevision: 7, afterGroupCheck: true };
  view.teamMemberRunEvents.mockResolvedValue({ events: [{ ...success, reviewMove }, other], hasMore: false });
  await poll();
  const rows = host.querySelectorAll('.team-manager-update-list li');
  expect(rows).toHaveLength(2);
  expect(rows[0]?.textContent).toContain('Erfolg gemeldet');
  expect(rows[0]?.querySelector(':scope > time')?.dateTime).toBe(success.occurredAt);
  expect(rows[0]?.querySelector('.team-activity-review-move')?.textContent).toContain('Nach Gruppenprüfung');
  expect(rows[0]?.querySelector('.team-activity-review-move time')?.dateTime).toBe(reviewMove.movedAt);
  expect(rows[1]?.querySelector('.team-activity-review-move')).toBeNull();
  expect(view.teamCoordination).not.toHaveBeenCalled();
});

it('sorts simultaneous reports by sequence and does not infer a review or reveal a muted success', () => {
  const success = event(9, 'cart', 'succeeded', -10);
  const failure = event(10, 'catalog', 'failed', -10);
  const future = { movedAt: at(1), committedRevision: 7, afterGroupCheck: false };
  const reports = [{ ...success, reviewMove: future }, failure];
  const timeline = activityTimeline(reports, 'balanced', cards, [], now);
  expect(timeline.map(row => row.kind)).toEqual(['failed', 'succeeded']);
  expect(timeline.every(row => !row.reviewMove)).toBe(true);
  expect(activityTimeline(reports, 'quiet', cards, [], now + 5_000).map(row => row.kind)).toEqual(['failed']);
});
