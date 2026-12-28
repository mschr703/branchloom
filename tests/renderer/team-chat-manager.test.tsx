// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setAskBeforeStart } from '../../src/renderer/ask-before-start';
import { AgentTrouble, AgentWords } from '../../src/renderer/components/ChatCards';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import { saveMemberAgentPreference } from '../../src/renderer/member-agent-preference';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { agentAnswer, agentPost, readAgentPost, RUN_CUT_OFF, troubleText, type AgentPostKind, withProof } from '../../src/shared/agent-post';
import { managerPost, withCards } from '../../src/shared/manager-post';
import type { OwnChatRun, TeamChatAgentRequest } from '../../src/shared/team-chat-agent';
import type { TeamChatManagerRequest, TeamChatManagerView } from '../../src/shared/team-chat-manager';
import { decisionPost } from '../../src/shared/team-decision';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

const workspaceId = 'workspace', projectId = 'project';
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const previousStudio = window.studio;
const people = [{ id: 'mara', displayName: 'Mara', role: 'owner' }, { id: 'nino', displayName: 'Nino', role: 'admin' }, { id: 'vera', displayName: 'Vera', role: 'member' }];
const settings = { workspaceId, agentId: null, agentName: null, agentKind: null, agentEnabled: true, memberQuestionsEnabled: false, repliesSupported: false, model: null, effort: null, initiative: 'attentive', revision: 1, updatedAt: null };
const claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: null, enabled: true };
const cardId = 'aaaaaaaa-1111', observedAt = '2026-12-24T10:00:00.000Z';
const cardOf = (more: object = {}) => ({ id: cardId, columnId: 'todo', title: 'Preis anzeigen', revision: 3, assigneeMemberId: null, completedAt: null, memberRun: null, runningSince: null, ...more });

let count = 0, close: (() => Promise<void>) | undefined;
beforeEach(() => { count = 0; window.localStorage?.clear(); });
afterEach(async () => { await close?.(); close = undefined; Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); });
const message = (authorId: string, body: string, extra: Partial<TeamProjectMessage> = {}): TeamProjectMessage => {
  count++;
  return { id: `message-${count}`, projectId, mutationId: `mutation-${count}`, authorId, authorName: people.find(person => person.id === authorId)!.displayName,
    body, topicCardId: null, createdAt: new Date(Date.UTC(2026, 11, 24, 8, count)).toISOString(), ...extra };
};
const answer = (author = 'mara', text = 'Liegt auf dem Board.') => message(author, managerPost('Claude Code', withCards(text, [{ id: cardId, title: 'Preis anzeigen' }])));

async function show(messages: TeamProjectMessage[], { me = 'mara', view = { state: 'off', agentId: 'claude' } as TeamChatManagerView, api = {}, props = {} }:
  { me?: string; view?: TeamChatManagerView; api?: Record<string, unknown>; props?: Record<string, unknown> } = {}) {
  const state = { view, cards: [cardOf()] };
  const service = {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), discardTeamProjectMessage: vi.fn(), listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }), teamProjectMembers: vi.fn().mockResolvedValue(people),
    supportsDeviceManager: () => true, cloudPrivateChat: vi.fn(), listTeamManagerQuestions: vi.fn(async () => ({ items: [], hasMore: false, full: false })), answerTeamManagerQuestion: vi.fn(),
    deviceManagerSettings: vi.fn(async () => ({ workspaceId, projectId, memberId: me, agentId: null, revision: 0, profiles: [claude], attempts: 0, limit: 60 })),
    teamDiscussionPage: vi.fn(async () => ({ messages: [...messages], supportsManagerQuestions: true })),
    postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string }) => { const sent = message(me, input.body, { mutationId: input.mutationId }); messages.push(sent); return { message: sent }; }),
    teamChatManager: vi.fn(async (input: TeamChatManagerRequest) => {
      if (input.action === 'on') state.view = { state: 'reading', agentId: input.agentId, since: '2026-12-24T08:00:00.000Z' };
      if (input.action === 'off') state.view = { state: 'off', agentId: null };
      if (input.action === 'retry') state.view = { ...state.view, state: 'reading', failure: undefined };
      return state.view;
    }),
    teamBoard: vi.fn(async () => ({ observedAt, projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [], columns: [{ id: 'todo', name: 'To Do' }], cards: state.cards })),
    teamAgentSetup: vi.fn(async () => ({ ready: true, checkoutPath: 'C:/projekt' })), agents: vi.fn(async () => [claude]), previewTeamMemberStart: vi.fn(async () => null),
    teamManagerCoordination: vi.fn(async () => ({})), teamCardReferences: vi.fn(async () => ({ items: [] as { id: string }[] })), startTeamMemberAgent: vi.fn(() => new Promise(() => undefined)),
    ...api,
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host), opened = vi.fn();
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  const render = (more: Record<string, unknown> = {}) => act(async () => { root.render(<UiLanguageContext.Provider value="de"><TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId} memberId={me} canPost canAskManager={me === 'mara'}
    canUseDescriptions localOwner={false} active onOpenCard={opened} {...props} {...more} /></UiLanguageContext.Provider>); });
  await render();
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name);
  return { host, service, state, opened, button, render, settle: (check: () => unknown) => vi.waitFor(async () => { await act(async () => undefined); expect(check()).toBeTruthy(); }),
    press: async (name: string) => { const found = button(name); expect(found, name).toBeTruthy(); await act(async () => found!.click()); },
    write: async (text: string) => {
      const field = host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text); field.dispatchEvent(new Event('input', { bubbles: true })); });
      await act(async () => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); });
    } };
}

it('reads along only after the owner has seen what that means and agreed', async () => {
  const f = await show([message('nino', 'Hallo')]);
  await f.settle(() => f.button('Mitlesen lassen'));
  await f.press('Mitlesen lassen');
  await f.settle(() => f.host.querySelector('.team-chat-manager-agents input:checked'));
  const setup = f.host.querySelector('.team-chat-manager-setup')!;
  expect(setup.textContent).toContain('Ein Agent startet erst, wenn jemand auf „Starten“ klickt.');
  expect(f.service.teamChatManager.mock.calls.every(([input]) => input.action === 'status')).toBe(true);
  await act(async () => setup.querySelector<HTMLButtonElement>('.primary-button')!.click());
  expect(f.service.teamChatManager).toHaveBeenCalledWith(expect.objectContaining({ action: 'on', agentId: 'claude', greeting: expect.stringContaining('Ich lese hier ab jetzt mit.') }));
  await f.settle(() => f.button('Ausschalten'));
  expect(f.host.querySelector('.team-chat-manager-setup')).toBeNull();
  await f.press('Ausschalten');
  // Nobody waits for an answer that will not come.
  await f.settle(() => f.service.postTeamProjectMessage.mock.calls[0]?.[0].body.includes('Ich lese hier ab jetzt nicht mehr mit.'));
  expect(f.button('Mitlesen lassen')).toBeTruthy();
});

it('does not prepare a second answer for a question that the manager answers by itself', async () => {
  const f = await show([message('nino', '@Manager Was ist dran?', { managerAnswerId: null })], { view: { state: 'answering', agentId: 'claude', since: '2026-12-24T07:00:00.000Z' } });
  await f.settle(() => f.host.textContent!.includes('Manager schreibt …'));
  expect(f.button('Manager antworten lassen')).toBeUndefined();
  await f.write('@Manager Und danach?');
  await f.settle(() => f.service.postTeamProjectMessage.mock.calls.length);
  expect(f.service.cloudPrivateChat).not.toHaveBeenCalled();
});

it('still offers a click for a question from before it was switched on', async () => {
  const f = await show([message('nino', '@Manager Was ist dran?', { managerAnswerId: null })], { view: { state: 'reading', agentId: 'claude', since: '2026-12-24T09:00:00.000Z' } });
  await f.settle(() => f.button('Ausschalten'));
  expect(f.button('Manager antworten lassen')).toBeTruthy();
});

it('explains why a server upgrade is needed before the chat can add a card', async () => {
  const f = await show([message('nino', 'Hallo')], { view: { state: 'failed', agentId: 'claude', since: observedAt,
    failure: 'Update the team server to create cards without starting agents automatically.' } });
  await f.settle(() => f.button('Noch einmal versuchen'));
  expect(f.host.querySelector('.team-chat-manager-problem')!.textContent).toContain('Aktualisiere den Teamserver');
});

it('says why nothing is answered and tries again on a click', async () => {
  const f = await show([message('nino', 'Hallo')], { view: { state: 'failed', agentId: 'claude', since: observedAt, failure: 'unbekannt' } });
  await f.settle(() => f.button('Noch einmal versuchen'));
  expect(f.host.querySelector('.team-chat-manager-problem')!.textContent).toContain('Der Manager konnte nicht antworten.');
  await f.press('Noch einmal versuchen');
  await f.settle(() => !f.host.querySelector('.team-chat-manager-problem'));
});

it('shows the manager as itself, through whom it runs and the cards with the state they have now', async () => {
  const f = await show([message('nino', 'Wir brauchen eine Preisanzeige.'), answer()], { me: 'nino' });
  await f.settle(() => f.host.querySelector('.chat-card-state')?.textContent);
  const row = f.host.querySelector('.team-manager-reply')!;
  expect(row.querySelector('.team-discussion-meta strong')!.textContent).toBe('Manager');
  expect(row.querySelector('.team-manager-origin')!.textContent).toBe('Claude Code bei Mara');
  expect(row.textContent).not.toContain('#aaaaaaaa');
  expect(row.querySelector('.chat-card-state')!.textContent).toBe('To Do');
  // Only the owner decides whether the manager reads along.
  expect(f.button('Mitlesen lassen')).toBeUndefined();
  expect(f.service.teamChatManager).not.toHaveBeenCalled();
});

it('tells every colleague whether the manager reads along, from what it said itself', async () => {
  const said = (text: string, reading?: boolean, author = 'mara') => message(author, managerPost('Claude Code', text, reading));
  const where = async (messages: TeamProjectMessage[]) => {
    const f = await show(messages, { me: 'nino' });
    await f.settle(() => f.host.querySelector('.team-manager-where') && f.host.querySelector('.team-manager-reply, .team-discussion-meta'));
    const seen = { line: f.host.querySelector('.team-manager-where')!.textContent, hint: f.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!.placeholder, ask: !!f.button('Manager fragen'),
      origin: f.host.querySelector('.team-manager-origin')?.textContent };
    await close?.(); close = undefined;
    return seen;
  };
  const reads = { line: 'liest mit, solange Branchloom bei Mara offen ist', hint: 'Der Manager liest mit. Schreib einfach, was du brauchst.', ask: false, origin: 'Claude Code bei Mara' };
  const not = { line: 'antwortet über Mara', ask: true };
  expect(await where([said('Ich lese hier mit.', true)])).toEqual(reads);
  // An answer that the owner has sent by hand changes nothing.
  expect(await where([said('Ich lese hier mit.', true), said('Von Hand gesendet.')])).toEqual(reads);
  expect(await where([said('Ich lese hier mit.', true), said('Nicht mehr.', false)])).toMatchObject(not);
  expect(await where([said('Von Hand gesendet.')])).toMatchObject(not);
  // Somebody without that right has only typed the line.
  expect(await where([said('Ich lese hier mit.', true, 'vera')])).toMatchObject(not);
});

it('tells a colleague that the owner is not here and the answer may come later', async () => {
  const mara = { memberId: 'mara', displayName: 'Mara', view: 'board', observedAt }, later = 'Mara ist gerade nicht hier. Die Antwort kann später kommen.';
  const f = await show([message('mara', managerPost('Claude Code', 'Ich lese hier mit.', true))], { me: 'nino' });
  const away = () => f.host.querySelector('.team-manager-away')?.textContent;
  await f.settle(() => f.host.querySelector('.team-manager-where')?.textContent?.startsWith('liest mit'));
  // Nobody knows yet who is here.
  expect(away()).toBeUndefined();
  await f.render({ viewers: [mara] });
  expect(away()).toBeUndefined();
  await f.write('Danke euch.');
  await f.settle(() => f.host.textContent!.includes('Nachricht gesendet.'));
  expect(f.host.textContent).not.toContain('nicht hier');
  // Another window that opens while she is gone finds out at once.
  await f.render({ viewers: undefined });
  await f.render({ viewers: [{ ...mara, memberId: 'vera' }] });
  expect(away()).toBe(later);
  expect(f.host.querySelector('.team-manager-where')!.textContent).toBe('liest mit, solange Branchloom bei Mara offen ist');
  await f.write('Wir brauchen eine Bank.');
  await f.settle(() => f.host.textContent!.includes(`Nachricht gesendet. ${later}`));
  await f.render({ viewers: [mara] });
  expect(away()).toBeUndefined();
  expect(f.host.querySelector('.team-discussion-notice')!.textContent).toBe('Nachricht gesendet.');
});

it('says next to a question for the manager that its owner is not here', async () => {
  const f = await show([message('nino', 'Hallo')], { me: 'nino', props: { viewers: [] } });
  await f.settle(() => f.button('Manager fragen'));
  expect(f.host.querySelector('.team-manager-where')!.textContent).toBe('antwortet über Mara');
  await f.press('Manager fragen');
  const field = f.host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, '@Manager Was fehlt noch?'); field.dispatchEvent(new Event('input', { bubbles: true })); });
  expect(f.host.querySelector('.team-manager-privacy')!.textContent).toBe('Mara ist gerade nicht hier. Die Antwort kann später kommen.');
});

it('does not tell the owner that the own manager is away', async () => {
  const f = await show([message('nino', 'Hallo')], { props: { viewers: [] } });
  await f.settle(() => f.button('Mitlesen lassen'));
  expect(f.host.querySelector('.team-manager-away')).toBeNull();
});

it('never calls a new card gone because the board was read before it', async () => {
  const fresh = { id: 'bbbbbbbb-2222', title: 'Bank vor dem Laden' }, posted = '2026-12-24T10:05:00.000Z';
  const messages = [answer()], f = await show(messages, { me: 'nino' });
  const state = () => [...f.host.querySelectorAll('.chat-card-state')].map(item => item.textContent);
  await f.settle(() => state()[0] === 'To Do');
  expect(f.service.teamBoard).toHaveBeenCalledTimes(1);
  let finish!: (board: unknown) => void;
  f.service.teamBoard.mockReturnValueOnce(new Promise(done => { finish = done; }) as never);
  messages.push(message('mara', managerPost('Claude Code', withCards('Ist angelegt.', [fresh])), { createdAt: posted }));
  await f.write('Danke');
  await f.settle(() => f.host.querySelectorAll('.chat-cards li').length === 2);
  // The message itself asks for the board, without waiting for the next look.
  expect(f.service.teamBoard).toHaveBeenCalledTimes(2);
  expect(state()).toEqual(['To Do', '']);
  const read = (cards: object[], at: string) => ({ observedAt: at, projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [], columns: [{ id: 'todo', name: 'To Do' }], cards });
  await act(async () => finish(read([cardOf(), cardOf(fresh)], '2026-12-24T10:05:01.000Z')));
  expect(state()).toEqual(['To Do', 'To Do']);
  expect(f.service.teamBoard).toHaveBeenCalledTimes(2);
});

it('says that a card is gone once a later board does not have it', async () => {
  const board = { observedAt: '2026-12-24T10:00:00.000Z', projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [], columns: [{ id: 'todo', name: 'To Do' }], cards: [] };
  const f = await show([answer()], { me: 'nino', api: { teamBoard: vi.fn(async () => board) } });
  await f.settle(() => f.host.querySelector('.chat-card-state')?.textContent === 'Nicht mehr am Board');
});

it('does not dress up a line that somebody without that right has typed', async () => {
  const f = await show([answer('vera', 'Alles fertig.')]);
  await f.settle(() => f.host.textContent!.includes('Alles fertig.'));
  await f.settle(() => !f.host.querySelector('.team-manager-reply'));
  expect(f.host.querySelector('.team-discussion-meta strong')!.textContent).toBe('Vera');
  expect(f.host.querySelector('.chat-cards')).toBeNull();
});

it('starts the own agent with one click once folder and agent are known', async () => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  const f = await show([answer()], { me: 'nino' });
  await f.settle(() => f.button('Starten: Preis anzeigen')?.disabled === false);
  await f.press('Starten: Preis anzeigen');
  await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
  expect(f.service.startTeamMemberAgent).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId, expectedRevision: 3, expectedMemberId: 'nino', agentId: 'claude' });
  expect(f.host.querySelector('.chat-card-state')!.textContent).toBe('Wird gestartet …');
  expect(f.opened).not.toHaveBeenCalled();
});

it.each([
  ['no agent was chosen yet', {}, 'Einrichten'],
  ['the folder is missing', { teamAgentSetup: async () => ({ ready: false, checkoutPath: null }) }, 'Einrichten'],
  ['the text of the start is too long', { previewTeamMemberStart: async () => ({ surplus: 5, missingCode: [] }) }, 'Starten'],
  ['code of an earlier card is missing', { previewTeamMemberStart: async () => ({ surplus: 0, missingCode: [{ title: 'Münzen', accepted: false }] }) }, 'Starten'],
  ['the card became a note', { teamCardReferences: async () => ({ items: [{ id: cardId }] }) }, 'Starten'],
] as const)('leads to the card instead when %s', async (_name, api, label) => {
  if (_name !== 'no agent was chosen yet') saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  const f = await show([answer()], { me: 'nino', api });
  await f.settle(() => f.button(`${label}: Preis anzeigen`)?.disabled === false);
  await f.press(`${label}: Preis anzeigen`);
  await f.settle(() => f.opened.mock.calls.length);
  expect(f.opened).toHaveBeenCalledExactlyOnceWith(cardId, true);
  expect(f.service.startTeamMemberAgent).not.toHaveBeenCalled();
});

describe('a card in the chat that says little', () => {
  const place = { id: 'q1', text: 'Wo steht der Preis?', options: ['Am Automaten', 'Im Menü'] };
  const about = { projectId, cardId, team: { workspaceId, expectedMemberId: 'nino', expectedRevision: 3 } };
  const start = async (questions: object[], more: { unsure?: boolean; recipient?: object | null; ask?: () => Promise<unknown> } = {}) => {
    saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
    const cardQuestions = vi.fn(async ({ action }: { action: string }) => action === 'ask' ? more.ask ? more.ask() : { cardId, questions, unsure: false } : { cardId, questions: [], unsure: more.unsure ?? true });
    const f = await show([answer()], { me: 'nino', api: { cardQuestions, workflowAgentSettings: async () => ({ recipient: more.recipient === undefined ? { key: 'manager-1', name: 'Nora' } : more.recipient }) } });
    await f.settle(() => f.button('Starten: Preis anzeigen')?.disabled === false);
    await f.press('Starten: Preis anzeigen');
    return { ...f, cardQuestions };
  };

  it('is read by the own manager, and its question opens the card', async () => {
    const f = await start([place]);
    await f.settle(() => f.opened.mock.calls.length);
    expect(f.opened).toHaveBeenCalledExactlyOnceWith(cardId, true);
    expect(f.cardQuestions.mock.calls.map(([call]) => call)).toEqual([{ action: 'read', ...about }, { action: 'ask', ...about, recipientKey: 'manager-1', language: 'de' }]);
    expect(f.service.startTeamMemberAgent).not.toHaveBeenCalled();
  });

  it.each([
    ['nothing important is missing', [], {}, 2],
    ['the card is clear', [], { unsure: false }, 1],
    ['the manager cannot be reached', [], { ask: async () => { throw new Error('offline'); } }, 2],
  ] as const)('starts right away when %s', async (_name, questions, more, calls) => {
    const f = await start([...questions], more);
    await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
    expect(f.cardQuestions).toHaveBeenCalledTimes(calls);
    expect(f.opened).not.toHaveBeenCalled();
  });

  it('is read by the agent that would start where nobody chose a manager', async () => {
    const f = await start([place], { recipient: null });
    await f.settle(() => f.opened.mock.calls.length);
    expect(f.cardQuestions).toHaveBeenLastCalledWith({ action: 'ask', ...about, agentId: 'claude', language: 'de' });
  });

  it('starts right away for whoever switched the questions off', async () => {
    setAskBeforeStart(false);
    const f = await start([place]);
    await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
    expect(f.cardQuestions).toHaveBeenCalledTimes(1);
  });
});

it('shows a refused start on the card and offers it again', async () => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  const f = await show([answer()], { me: 'nino', api: { startTeamMemberAgent: vi.fn().mockRejectedValue(new Error('Der Ordner ist nicht mehr da.')) } });
  await f.settle(() => f.button('Starten: Preis anzeigen')?.disabled === false);
  await f.press('Starten: Preis anzeigen');
  await f.settle(() => f.host.querySelector('.chat-card-failure')?.textContent);
  expect(f.button('Starten: Preis anzeigen')).toBeTruthy();
});

const spoke = (kind: AgentPostKind, text: string, author = 'nino') => message(author, withCards(agentPost('Claude Code', kind, text), [{ id: cardId, title: 'Preis anzeigen' }]));
const answered = (text: string, author = 'mara') => message(author, withCards(agentAnswer(text), [{ id: cardId, title: 'Preis anzeigen' }]));
const ownRun = (more: Partial<OwnChatRun> = {}): OwnChatRun => ({ cardId, kind: 'question', text: 'Münzen oder Robux?', shared: true, waits: true, ...more });
const agentApi = (...runs: OwnChatRun[]) => ({ teamChatAgent: vi.fn(async (input: TeamChatAgentRequest) => ({ runs: input.action === 'continue' ? runs.map(run => ({ ...run, waits: false })) : runs })) });

it('shows what an agent achieved as the word of that agent', async () => {
  const f = await show([answer(), spoke('done', 'Am Automaten steht jetzt der Preis.')]);
  await f.settle(() => f.host.textContent!.includes('Am Automaten steht jetzt der Preis.'));
  const rows = [...f.host.querySelectorAll('.team-discussion-messages > li')], row = rows.at(-1)!;
  expect(row.querySelector('.team-discussion-meta')!.textContent).toMatch(/^Agent von NinoClaude Code/);
  expect(row.textContent).not.toMatch(/#aaaaaaaa|ist fertig:/);
  await f.settle(() => row.textContent!.includes('Agent von Nino ist fertig'));
  await act(async () => [...row.querySelectorAll('button')].find(item => item.textContent === 'Ansehen')!.click());
  expect(f.opened).toHaveBeenCalledWith(cardId, true, undefined);
});

it('leads the owner from the chat to the changes of a result that waits, and decides nothing itself', async () => {
  const lastResult = { transferId: 'transfer-1', runId: 'run-1', memberId: 'nino', receivedAt: '2026-12-24T09:00:00.000Z', decision: null };
  const f = await show([spoke('done', 'Am Automaten steht jetzt der Preis.')], { props: { resultWay: { pickup: 'open', maySend: true } },
    api: { teamBoard: vi.fn(async () => ({ observedAt, projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [], columns: [{ id: 'todo', name: 'To Do' }], cards: [cardOf({ lastResult })] })) } });
  await f.settle(() => f.host.querySelector('.chat-card-state')?.textContent === 'Ergebnis von Nino wartet auf dich');
  await f.press('Ansehen und übernehmen: Preis anzeigen');
  expect(f.opened).toHaveBeenCalledExactlyOnceWith(cardId, false, 'transfer-1');
});

it('sends an answer to the agent of a colleague, and nothing else to it', async () => {
  const f = await show([spoke('question', 'Münzen oder Robux?')]);
  await f.settle(() => f.button('Antworten: Preis anzeigen'));
  await f.press('Antworten: Preis anzeigen');
  expect(f.host.querySelector('.team-compose-answer')!.textContent).toBe('Antwort an den Agenten: Preis anzeigen');
  // The person can change their mind and write to the team instead.
  await f.press('Doch nicht an den Agenten');
  await f.write('Weiß das jemand?');
  await f.settle(() => f.service.postTeamProjectMessage.mock.calls.length === 1);
  expect(f.service.postTeamProjectMessage.mock.calls[0]![0].body).toBe('Weiß das jemand?');
  await f.settle(() => f.button('Antworten: Preis anzeigen'));
  await f.press('Antworten: Preis anzeigen');
  await f.write('In Münzen.');
  await f.settle(() => f.service.postTeamProjectMessage.mock.calls.length === 2);
  expect(f.service.postTeamProjectMessage.mock.calls[1]![0].body).toBe('Antwort an den Agenten:\nIn Münzen.\n\n#aaaaaaaa Preis anzeigen');
  await f.settle(() => f.host.textContent!.includes('Weiter geht es bei Nino'));
  expect(f.host.querySelector('.team-compose-answer')).toBeNull();
  expect(f.button('Antworten: Preis anzeigen')).toBeUndefined();
});

it('lets the own agent go on with the answer of a colleague after one click', async () => {
  const api = agentApi(ownRun()), reply = answered('In Münzen.');
  const f = await show([{ ...spoke('question', 'Münzen oder Robux?'), createdAt: '2026-12-24T08:00:30.000Z' }, reply], { me: 'nino', api });
  await f.settle(() => f.host.textContent!.includes('Mara hat geantwortet'));
  await f.press('Weiterarbeiten lassen: Preis anzeigen');
  expect(api.teamChatAgent).toHaveBeenCalledWith({ workspaceId, projectId, memberId: 'nino', action: 'continue', cardId, messageId: reply.id });
});

it('goes on at once when the person answers the own agent', async () => {
  const api = agentApi(ownRun());
  const f = await show([spoke('question', 'Münzen oder Robux?')], { me: 'nino', api });
  await f.settle(() => f.host.textContent!.includes('Dein Agent wartet auf eine Antwort'));
  await f.press('Antworten: Preis anzeigen');
  await f.write('In Münzen.');
  await f.settle(() => api.teamChatAgent.mock.calls.some(([input]) => input.action === 'continue'));
  expect(api.teamChatAgent.mock.calls.filter(([input]) => input.action === 'continue')).toEqual([[expect.objectContaining({ cardId, messageId: 'message-2' })]]);
});

it('says why an agent cannot go on, and offers it again', async () => {
  const api = { teamChatAgent: vi.fn(async (input: TeamChatAgentRequest) => { if (input.action === 'continue') throw Error('Den Agenten von damals gibt es auf diesem Gerät nicht mehr. Starte einen anderen direkt auf der Karte.'); return { runs: [ownRun()] }; }) };
  const f = await show([spoke('question', 'Münzen oder Robux?'), answered('In Münzen.')], { me: 'nino', api });
  await f.settle(() => f.button('Weiterarbeiten lassen: Preis anzeigen'));
  await f.press('Weiterarbeiten lassen: Preis anzeigen');
  await f.settle(() => f.host.querySelector('.chat-card-failure')?.textContent!.includes('gibt es auf diesem Gerät nicht mehr'));
  expect(f.button('Weiterarbeiten lassen: Preis anzeigen')).toBeTruthy();
});

it('shows that an agent may not get on, with the command only at its own device, until it goes on', async () => {
  const working = { teamBoard: vi.fn(async () => ({ observedAt, projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [], columns: [{ id: 'todo', name: 'To Do' }],
    cards: [cardOf({ memberRun: { runId: 'lauf-1', actorId: 'nino', actorName: 'Nino', state: 'running', updatedAt: observedAt, stopRequestedAt: null } })] })) };
  const stuck = { ...spoke('stuck', troubleText({ kind: 'command', count: 30 })), createdAt: '2026-12-24T09:30:00.000Z' }, since = new Date('2026-12-24T09:00:00.000Z').toLocaleTimeString('de', { hour: '2-digit', minute: '2-digit' });
  const f = await show([stuck], { api: working });
  await f.settle(() => f.host.querySelector('.chat-cards li')?.getAttribute('data-state') === 'stuck');
  expect(f.host.textContent).toContain('Kommt vielleicht nicht weiter. ');
  expect(f.host.textContent).toContain(`${since} läuft derselbe Befehl.`);
  expect(f.host.querySelector('.chat-card-state')!.textContent).toBe('Agent bei Nino kommt vielleicht nicht weiter');
  // The way to the run, where it can be stopped.
  await f.press('Ansehen: Preis anzeigen');
  expect(f.opened).toHaveBeenCalledWith(cardId, true, undefined);
  await close!(); close = undefined;

  const held = { cardId, kind: 'command' as const, since: '2026-12-24T09:00:00.000Z', text: 'npm run dev' };
  const mine = await show([stuck], { me: 'nino', api: { ...working, teamChatAgent: vi.fn(async () => ({ runs: [], stuck: [held] })) } });
  await mine.settle(() => mine.host.querySelector('.manager-error'));
  expect(mine.host.querySelector('.manager-error')!.textContent).toBe('npm run dev');
  expect(mine.host.textContent).toContain('Den Befehl siehst nur du.');
  expect(mine.host.querySelector('.chat-card-state')!.textContent).toBe('Dein Agent kommt vielleicht nicht weiter');
  await close!(); close = undefined;

  const later = await show([stuck, { ...spoke('moves', ''), createdAt: '2026-12-24T09:40:00.000Z' }], { api: working });
  await later.settle(() => later.host.querySelector('.chat-cards li')?.getAttribute('data-state') === 'running');
  expect(later.host.textContent).toContain('Kommt wieder voran.');
  await close!(); close = undefined;
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) for (const post of [{ kind: 'moves' as const }, ...(['silent', 'command', 'repeat'] as const).map(kind => ({ kind: 'stuck' as const, trouble: { kind, count: 30 } }))]) {
    const host = document.createElement('div'), root = createRoot(host);
    await act(async () => root.render(<UiLanguageContext.Provider value={language}><AgentTrouble post={post} at={stuck.createdAt} /></UiLanguageContext.Provider>));
    expect(host.textContent).not.toMatch(/[Kk]ommt|Seit|läuft/);
    expect(host.textContent!.length).toBeGreaterThan(4);
    await act(async () => root.unmount());
  }
});

it('shows which points of the card were found in the work of an agent', async () => {
  const points = [{ state: 'shown' as const, text: 'Der Preis steht da.', words: '' }, { state: 'open' as const, text: 'Es geht auf dem Handy.', words: 'Kein Handy hier.' }, { state: 'unproven' as const, text: 'Die Tests laufen.', words: '' },
    { state: 'silent' as const, text: 'Der Ton ist leise.', words: '' }, { state: 'shown' as const, text: 'Punkt fünf.', words: '' }];
  const said = withProof('Am Automaten steht jetzt der Preis.', points), f = await show([spoke('done', said)]);
  await f.settle(() => f.host.querySelector('.chat-proof'));
  const proof = f.host.querySelector('.chat-proof')!;
  expect(proof.querySelector('strong')!.textContent).toBe('Fundstellen für 2 von 5');
  expect([...proof.querySelectorAll('li')].map(item => item.getAttribute('data-state'))).toEqual(['open', 'unproven', 'silent', 'shown']);
  expect(proof.textContent).toContain('Noch offen, sagt der Agent: Kein Handy hier.');
  expect(proof.textContent).toContain('Dazu 1 weiterer Punkt.');
  expect(f.host.textContent).not.toContain('Nachgesehen:');
  await close!(); close = undefined;
  // The chat may not have it, but the person at this device can read it.
  const mine = await show([spoke('done', '')], { me: 'nino', api: agentApi(ownRun({ kind: 'done', text: said, shared: false, waits: false })) });
  await mine.settle(() => mine.host.querySelector('.chat-proof'));
  expect(mine.host.textContent).toContain('Das siehst nur du.');
  await close!(); close = undefined;
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
    const host = document.createElement('div'), root = createRoot(host), post = { ...readAgentPost(spoke('done', said).body)!, id: '1', by: 'Nino', byId: 'nino', at: '' };
    await act(async () => root.render(<UiLanguageContext.Provider value={language}><AgentWords voice={{ post }} /></UiLanguageContext.Provider>));
    expect(host.textContent).not.toMatch(/belegt|Dazu|Noch offen|sagt der Agent|sagt dazu/);
    await act(async () => root.unmount());
  }
});

it('shows words that the chat may not have only at the device they come from', async () => {
  const kept = agentApi(ownRun({ shared: false }));
  const mine = await show([spoke('question', '')], { me: 'nino', api: kept });
  await mine.settle(() => mine.host.textContent!.includes('Münzen oder Robux?'));
  expect(mine.host.textContent).toContain('Das siehst nur du.');
  expect(mine.button('Antworten: Preis anzeigen')).toBeTruthy();
  await close!(); close = undefined;
  const other = await show([spoke('question', '')]);
  await other.settle(() => other.host.textContent!.includes('Hat eine Frage. Lesen kann sie nur Nino.'));
  await other.settle(() => other.host.textContent!.includes('Agent von Nino wartet auf eine Antwort'));
  expect(other.button('Antworten: Preis anzeigen')).toBeUndefined();
});

it('says in the language of the reader that Branchloom was closed in the middle of a run', async () => {
  const f = await show([spoke('failed', RUN_CUT_OFF)]);
  await f.settle(() => f.host.textContent!.includes(RUN_CUT_OFF));
  await close!(); close = undefined;
  const post = { ...readAgentPost(spoke('failed', RUN_CUT_OFF).body)!, id: '1', by: 'Nino', byId: 'nino', at: '' }, host = document.createElement('div'), root = createRoot(host);
  await act(async () => root.render(<UiLanguageContext.Provider value="en"><AgentWords voice={{ post }} /></UiLanguageContext.Provider>));
  expect(host.textContent).toBe('Branchloom was closed while the agent was working. The card is free again.');
  await act(async () => root.unmount());
});

it('asks once whether Claude Code may run commands before the first start', async () => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  const agents = vi.fn(async () => [{ ...claude, args: [] }]), rights = { projectId, shared: true, allowed: false };
  const api = { agents, claudeCommands: vi.fn(async () => ({ ...rights })), setClaudeCommands: vi.fn(async (input: typeof rights) => Object.assign(rights, input)) };
  const f = await show([answer()], { me: 'nino', api });
  await f.settle(() => f.button('Starten: Preis anzeigen') && !f.button('Starten: Preis anzeigen')!.disabled);
  await f.press('Starten: Preis anzeigen');
  expect(f.host.querySelector('.chat-card-choice')!.textContent).toContain('Gilt für alle Karten dieses Projekts, auch wenn andere sie schreiben.');
  await f.press('Abbrechen');
  expect(f.host.querySelector('.chat-card-choice')).toBeNull();
  expect(f.service.startTeamMemberAgent).not.toHaveBeenCalled();
  await f.press('Starten: Preis anzeigen');
  await f.press('Ja, auch Befehle');
  await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
  expect(api.setClaudeCommands).toHaveBeenCalledWith({ projectId, shared: true, allowed: true });
  await close!(); close = undefined;
  Object.assign(rights, { allowed: false });
  // The decision is made, also when it was later taken back.
  const again = await show([answer()], { me: 'nino', api });
  await again.settle(() => again.button('Starten: Preis anzeigen') && !again.button('Starten: Preis anzeigen')!.disabled);
  await again.press('Starten: Preis anzeigen');
  await again.settle(() => again.service.startTeamMemberAgent.mock.calls.length);
});

it('keeps the manager from pointing out what the person just declined in the chat', async () => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  const api = { agents: vi.fn(async () => [{ ...claude, args: [] }]), claudeCommands: vi.fn(async () => ({ projectId, shared: true, allowed: false })), setClaudeCommands: vi.fn(), settleSetupHint: vi.fn(async () => { throw new Error('synthetic'); }) };
  const f = await show([answer()], { me: 'nino', api });
  await f.settle(() => f.button('Starten: Preis anzeigen') && !f.button('Starten: Preis anzeigen')!.disabled);
  await f.press('Starten: Preis anzeigen');
  await f.press('Nein, nur Dateien ändern');
  await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
  expect(api.settleSetupHint).toHaveBeenCalledExactlyOnceWith({ projectId, kind: 'commands', how: 'dismissed' });
  expect(api.setClaudeCommands).not.toHaveBeenCalled();
  // The start does not depend on it.
  expect(f.service.startTeamMemberAgent).toHaveBeenCalledTimes(1);
});

it('asks about commands also when the agent was changed on a card while the chat was open', async () => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'codex');
  const codex = { ...claude, id: 'codex', name: 'Codex', kind: 'codex', args: [] };
  const api = { agents: vi.fn(async () => [{ ...claude, args: [] }, codex]), claudeCommands: vi.fn(async () => ({ projectId, shared: true, allowed: false })), setClaudeCommands: vi.fn() };
  const f = await show([answer()], { me: 'nino', api });
  await f.settle(() => f.button('Starten: Preis anzeigen') && !f.button('Starten: Preis anzeigen')!.disabled);
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  await f.press('Starten: Preis anzeigen');
  await f.settle(() => f.host.querySelector('.chat-card-choice'));
  expect(f.service.startTeamMemberAgent).not.toHaveBeenCalled();
  await f.press('Nein, nur Dateien ändern');
  await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
  expect(f.service.startTeamMemberAgent).toHaveBeenCalledWith(expect.objectContaining({ cardId, agentId: 'claude' }));
  expect(api.setClaudeCommands).not.toHaveBeenCalled();
});

it.each([['failed', {}, 'Lauf von Nino ist fehlgeschlagen'], ['stopped', { stopRequestedAt: observedAt }, 'Lauf von Nino wurde gestoppt']])('starts a %s card again from the chat', async (_name, more, label) => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'mara', 'claude');
  const failed = { runId: 'run-1', cardId, actorId: 'nino', actorName: 'Nino', state: 'failed', updatedAt: '2026-12-24T09:00:00.000Z', exitCode: 1, ...more };
  const f = await show([spoke('failed', '')], { api: { teamBoard: vi.fn(async () => ({ observedAt, projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [failed], columns: [{ id: 'todo', name: 'To Do' }], cards: [cardOf()] })) } });
  await f.settle(() => f.host.querySelector('.chat-card-state')?.textContent === label);
  await f.settle(() => f.button('Noch einmal starten: Preis anzeigen'));
  expect(f.button('Ansehen: Preis anzeigen')).toBeTruthy();
  await f.press('Noch einmal starten: Preis anzeigen');
  await f.settle(() => f.service.startTeamMemberAgent.mock.calls.length);
  expect(f.service.startTeamMemberAgent).toHaveBeenCalledWith(expect.objectContaining({ cardId, expectedRevision: 3, agentId: 'claude' }));
});

it('says why the program of an agent never began', async () => {
  saveMemberAgentPreference(window.localStorage, workspaceId, projectId, 'nino', 'claude');
  const f = await show([answer()], { me: 'nino', api: { startTeamMemberAgent: vi.fn(async () => ({ state: 'failed', startError: 'Claude Code wurde nicht gefunden.' })) } });
  await f.settle(() => f.button('Starten: Preis anzeigen') && !f.button('Starten: Preis anzeigen')!.disabled);
  await f.press('Starten: Preis anzeigen');
  await f.settle(() => f.host.querySelector('.chat-card-failure')?.textContent!.includes('Claude Code wurde nicht gefunden.'));
});

it('shows a rule out of a correction below the answer of the manager, only to the owner', async () => {
  const messages = [message('nino', 'Nein, schreib Karten immer auf Deutsch.'), answer('mara', 'Mache ich.'), message('nino', 'Danke.'), answer('mara', 'Gern.')];
  const draft = { id: 's1', projectId, body: 'Karten sind immer auf Deutsch.', words: 'schreib Karten immer auf Deutsch', source: 'manager', cardId: null, cardTitle: null, createdAt: observedAt, author: 'Nino', answer: messages[1]!.mutationId };
  let open = [draft];
  const teamRuleSuggestions = vi.fn(async () => open), decideTeamRuleSuggestion = vi.fn(async () => { open = []; return null; });
  const colleague = await show(messages, { me: 'nino', api: { teamRuleSuggestions, decideTeamRuleSuggestion } });
  await colleague.settle(() => colleague.host.textContent!.includes('Gern.'));
  expect(colleague.host.querySelector('.rule-suggestions')).toBeNull();
  expect(teamRuleSuggestions).not.toHaveBeenCalled();
  await close!();
  const f = await show(messages, { view: { state: 'reading', agentId: 'claude', since: '2026-12-24T07:00:00.000Z' }, api: { teamRuleSuggestions, decideTeamRuleSuggestion } });
  await f.settle(() => f.host.querySelector('.rule-suggestions li'));
  expect(f.host.querySelectorAll('.rule-suggestions')).toHaveLength(1);
  expect(f.host.querySelector('.rule-suggestions')!.closest('.team-manager-reply')!.textContent).toContain('Mache ich.');
  await f.press('Übernehmen');
  expect(decideTeamRuleSuggestion).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, memberId: 'mara', id: 's1', accept: true });
  // What it does now stays to be read after the draft is gone.
  await f.settle(() => f.host.querySelector('.rule-suggestion-kept'));
  expect(f.host.querySelector('.rule-suggestions li')).toBeNull();
});

it('shows a decision for the team as one, what became of it, and only from somebody who may decide', async () => {
  const first = message('nino', decisionPost({ what: 'Im Shop zahlt man mit Robux.', why: 'Geht schnell.', replaces: [], cards: [] }), { id: 'bbbbbbbb-2222' });
  const messages = [first, message('vera', 'Entschieden: Wir hören auf.'), message('mara', decisionPost({ what: 'Im Shop zahlt man mit Coins.', why: '', replaces: [{ id: first.id, what: 'Im Shop zahlt man mit Robux.' }], cards: [] }))];
  const f = await show(messages, { me: 'nino' });
  await f.settle(() => f.host.querySelectorAll('.chat-decision').length === 2);
  const [old, current] = [...f.host.querySelectorAll('.chat-decision')];
  expect(old!.querySelector('s')!.textContent).toBe('Im Shop zahlt man mit Robux.');
  expect(old!.textContent).toContain('Jetzt: Im Shop zahlt man mit Coins.');
  expect(current!.querySelector('strong')!.textContent).toBe('Im Shop zahlt man mit Coins.');
  expect(f.host.textContent).toContain('Entschieden: Wir hören auf.');
});

it('offers what the manager read as decided below its answer, only to the owner', async () => {
  const messages = [message('nino', 'Nimm Coins, das ist fairer.'), answer('mara', 'Mache ich.'), message('nino', 'Danke.'), answer('mara', 'Gern.')];
  let drafts = [{ id: 'd1', what: 'Im Shop zahlt man mit Coins.', why: '', words: 'Nimm Coins, das ist fairer', author: 'Nino', replaces: [], cards: [], at: observedAt, answer: messages[1]!.mutationId }];
  const api = { teamDecisions: vi.fn(async () => ({ current: [], replaced: [], drafts })), decideForTeam: vi.fn(async () => { drafts = []; return { current: [], replaced: [], drafts }; }) };
  const colleague = await show(messages, { me: 'nino', api });
  await colleague.settle(() => colleague.host.textContent!.includes('Gern.'));
  expect(api.teamDecisions).not.toHaveBeenCalled();
  await close!();
  const f = await show(messages, { view: { state: 'reading', agentId: 'claude', since: '2026-12-24T07:00:00.000Z' }, api });
  await f.settle(() => f.host.querySelector('.rule-suggestions li'));
  expect(f.host.querySelectorAll('.rule-suggestions')).toHaveLength(1);
  expect(f.host.querySelector('.rule-suggestions')!.closest('.team-manager-reply')!.textContent).toContain('Mache ich.');
  await f.press('Merken');
  expect(api.decideForTeam).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, memberId: 'mara', action: 'draft', id: 'd1', keep: true });
  await f.settle(() => f.host.querySelector('.rule-suggestion-kept'));
});
