// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { chatGoalStates, type GoalVoice } from '../../src/renderer/chat-goal-state';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { goalAgreement, goalAnswer, readGoalDraft, readGoalStep, withGoalDraft, withGoalStep } from '../../src/shared/goal-post';
import { managerPost, readCards, readManagerPost, withCards, withChoices } from '../../src/shared/manager-post';
import type { GoalPart, GoalProposal } from '../../src/shared/project-goal';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
const workspaceId = 'workspace', projectId = 'project', previousStudio = window.studio;
const people = [{ id: 'mara', displayName: 'Mara', role: 'owner' }, { id: 'nino', displayName: 'Nino', role: 'admin' }, { id: 'vera', displayName: 'Vera', role: 'member' }];
const settings = { workspaceId, agentId: null, agentName: null, agentKind: null, agentEnabled: true, memberQuestionsEnabled: false, repliesSupported: false, model: null, effort: null, initiative: 'attentive', revision: 1, updatedAt: null };
const claude = { id: 'claude', name: 'Claude Code', kind: 'claude', model: null, enabled: true };
const part = (key: string, title: string, after: string[] = []): GoalPart => ({ key, title, description: `${title} auf der Seite. Der ganze Rest.`, points: [], after, signs: [0] });
const proposal: GoalProposal = { title: 'Termine buchen', text: '', signs: ['Im Kalender stehen freie Zeiten.'], parts: [part('a', 'Zeiten'), part('b', 'Buchen', ['a']), part('c', 'Anzeige', ['b'])] };
const goal = { id: 'a1b2c3d4', draft: 1, title: 'Termine buchen' }, cardIds = ['aaaaaaaa-1', 'bbbbbbbb-1'];

let count = 0, close: (() => Promise<void>) | undefined;
beforeEach(() => { count = 0; window.localStorage?.clear(); });
afterEach(async () => { await close?.(); close = undefined; Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio }); });
const message = (authorId: string, body: string, extra: Partial<TeamProjectMessage> = {}): TeamProjectMessage => {
  count++;
  return { id: `message-${count}`, projectId, mutationId: `mutation-${count}`, authorId, authorName: people.find(person => person.id === authorId)!.displayName, body, topicCardId: null, createdAt: new Date(Date.now() - 600_000 + count * 1_000).toISOString(), ...extra };
};
const draft = (author = 'mara', ref = goal, words = 'Ich fange mit den Zeiten an.') => message(author, managerPost('Claude Code', withGoalDraft(words, ref, proposal), true));
const step = (kind: 'made' | 'dropped' | 'reached' | 'failed', cards: { id: string; title: string }[] = []) => message('mara', managerPost('Claude Code', withCards(withGoalStep('Dazu sage ich das.', goal, kind), cards), true));

async function show(messages: TeamProjectMessage[], { me = 'mara', language = 'de', on = me === 'mara', props = {} }: { me?: string; language?: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru'; on?: boolean; props?: Record<string, unknown> } = {}) {
  const service = {
    pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), discardTeamProjectMessage: vi.fn(), listTeamTopicMutes: vi.fn().mockResolvedValue([]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue(settings), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [] }), teamProjectMembers: vi.fn().mockResolvedValue(people),
    supportsDeviceManager: () => true, cloudPrivateChat: vi.fn(), listTeamManagerQuestions: vi.fn(async () => ({ items: [], hasMore: false, full: false })), answerTeamManagerQuestion: vi.fn(),
    deviceManagerSettings: vi.fn(async () => ({ workspaceId, projectId, memberId: me, agentId: null, revision: 0, profiles: [claude], attempts: 0, limit: 60 })),
    teamDiscussionPage: vi.fn(async () => ({ messages: [...messages], supportsManagerQuestions: true })),
    postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string }) => { const sent = message(me, input.body, { mutationId: input.mutationId }); messages.push(sent); return { message: sent }; }),
    teamChatManager: vi.fn(async () => on ? { state: 'reading', agentId: 'claude', since: '2026-12-24T08:00:00.000Z' } : { state: 'off', agentId: 'claude' }),
    teamChatGoalDrafts: vi.fn(async () => [{ id: goal.id, draft: 1, parts: proposal.parts.map(({ description }) => ({ description, points: ['Es klappt.'] })) }]),
    teamBoard: vi.fn(async () => ({ observedAt: new Date().toISOString(), projectPauseState: 'active', queueState: 'off', truncated: false, recentMemberRuns: [], columns: [{ id: 'todo', name: 'To Do' }],
      cards: cardIds.map((id, index) => ({ id, columnId: 'todo', title: ['Zeiten', 'Buchen'][index], revision: 1, assigneeMemberId: null, completedAt: null, memberRun: null, runningSince: null })) })),
    teamAgentSetup: vi.fn(async () => ({ ready: true, checkoutPath: 'C:/projekt' })), agents: vi.fn(async () => [claude]), previewTeamMemberStart: vi.fn(async () => null), teamManagerCoordination: vi.fn(async () => ({})), teamCardReferences: vi.fn(async () => ({ items: [] })),
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: service });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  close = async () => { await act(async () => root.unmount()); host.remove(); };
  await act(async () => { root.render(<UiLanguageContext.Provider value={language}><TeamProjectDiscussion workspaceId={workspaceId} projectId={projectId} memberId={me} canPost canAskManager={me === 'mara'} canPropose
    canAddCards={me !== 'vera'} canUseDescriptions localOwner={false} active onOpenCard={vi.fn()} {...props} /></UiLanguageContext.Provider>); });
  const button = (name: string) => [...host.querySelectorAll<HTMLButtonElement>('button')].find(item => (item.getAttribute('aria-label') ?? item.textContent) === name);
  const goals = () => [...host.querySelectorAll<HTMLElement>('.chat-goal')];
  const settle = (check: () => unknown) => vi.waitFor(async () => { await act(async () => undefined); expect(check()).toBeTruthy(); });
  await settle(() => goals().length || host.textContent!.includes('Ziel #'));
  return { host, service, button, goals, settle, press: async (name: string) => { const found = button(name); expect(found, name).toBeTruthy(); await act(async () => found!.click()); } };
}

it('shows the draft below the words of the manager and sends a yes without the cards that were left out', async () => {
  const f = await show([draft()]);
  await f.settle(() => f.button('3 Karten anlegen') && !f.button('3 Karten anlegen')!.disabled);
  const [shown] = f.goals();
  expect(f.host.textContent).not.toContain('Ziel #');
  expect(shown!.querySelector('h4')!.textContent).toBe('Ziel: Termine buchen');
  expect([...shown!.querySelectorAll('.chat-goal-cards > li')].map(item => item.querySelector('small')?.textContent)).toEqual([undefined, 'Wartet auf 1', 'Wartet auf 2'].map(text => text ?? 'Fertig, wenn'));
  await act(async () => shown!.querySelector<HTMLInputElement>('input[aria-label="„Buchen“ mitnehmen"]')!.click());
  // Whoever waited for the card in the middle now waits for what came before it.
  expect(shown!.querySelectorAll('.chat-goal-cards > li')[2]!.textContent).toContain('Wartet auf 1');
  await f.press('2 Karten anlegen');
  expect(f.service.postTeamProjectMessage).toHaveBeenCalledWith(expect.objectContaining({ body: goalAgreement(goal, [2]), topicCardId: null }));
  await f.settle(() => f.goals()[0]!.dataset.state === 'asked');
  expect(f.goals()[0]!.textContent).toContain('Du hast zugestimmt. Der Manager legt die Karten an.');
  expect(f.button('2 Karten anlegen')).toBeUndefined();
  expect(f.host.textContent).toContain('Karten für das Ziel „Termine buchen“ anlegenOhne „Buchen“');
  expect(f.host.textContent).not.toContain('Ja, leg die Karten an.');
});

const asking: GoalProposal = { ...proposal, parts: proposal.parts.map((item, index) => index === 1 ? { ...item, questions: [{ text: 'Wer darf buchen?', options: ['Alle', 'Nur Mitglieder'] }] } : item) };
const asked = () => message('mara', managerPost('Claude Code', withGoalDraft('Eins fehlt mir noch.', goal, asking), true));

it('answers a question below the draft with a tap and lets everybody see the answer', async () => {
  const f = await show([asked()], { me: 'nino' });
  await f.settle(() => f.button('Alle') && !f.button('Alle')!.disabled);
  expect(f.goals()[0]!.textContent).toContain('Ohne Antwort nimmt der Agent den ersten Vorschlag');
  await f.press('Nur Mitglieder');
  expect(f.service.postTeamProjectMessage).toHaveBeenCalledWith(expect.objectContaining({ body: goalAnswer(goal, 1, 'Nur Mitglieder'), topicCardId: null }));
  await f.settle(() => f.button('Antwort auf „Wer darf buchen?“ ändern'));
  expect(f.goals()[0]!.textContent).not.toContain('Ohne Antwort nimmt der Agent');
  expect(f.host.textContent).not.toContain('Antwort auf Frage 1');
  expect([...f.host.querySelectorAll('.is-own p')].map(item => item.textContent)).toEqual(['Wer darf buchen?Nur Mitglieder']);
  // A card that nobody wants needs no answer.
  await act(async () => f.goals()[0]!.querySelector<HTMLInputElement>('input[aria-label="„Buchen“ mitnehmen"]')!.click());
  expect(f.goals()[0]!.querySelector('.card-question')).toBeNull();
});

it('shows a question to those who cannot decide, and counts no answer of theirs', async () => {
  const f = await show([asked(), message('vera', goalAnswer(goal, 1, 'Alle'))], { me: 'vera', on: true });
  expect(f.goals()[0]!.querySelector('.card-question')!.textContent).toBe('Wer darf buchen?Alle · Nur Mitglieder');
  expect(f.goals()[0]!.querySelector('.card-question button')).toBeNull();
});

it('offers short answers to a question of the manager until somebody goes on', async () => {
  const f = await show([draft(), message('mara', managerPost('Claude Code', withChoices('Womit bezahlt man?', ['Karte', 'Rechnung']), true)), message('nino', 'Gute Frage.')]);
  await f.settle(() => f.button('Rechnung') && !f.button('Rechnung')!.disabled);
  expect(f.host.textContent).not.toContain('Zum Antippen');
  await f.press('Rechnung');
  expect(f.service.postTeamProjectMessage).toHaveBeenCalledWith(expect.objectContaining({ body: 'Rechnung', topicCardId: null }));
  await f.settle(() => !f.button('Rechnung'));
});

it('leads from the draft to the cards and shows how they stand', async () => {
  const f = await show([draft(), message('nino', goalAgreement(goal)), step('made', cardIds.map((id, index) => ({ id, title: ['Zeiten', 'Buchen'][index]! })))]);
  expect(f.goals()[0]!.dataset.state).toBe('made');
  expect(f.goals()[0]!.textContent).toContain('Die Karten stehen am Board.');
  await f.settle(() => f.host.querySelectorAll('.chat-cards li').length === 2);
  expect(f.host.querySelector('.chat-goal-step')!.textContent).toBe('Ziel: Termine buchen');
  await f.press('Zu den Karten');
  expect(document.activeElement?.id).toContain('message-3');
});

it('lets members look but not create, and says who can', async () => {
  const f = await show([draft()], { me: 'vera' });
  expect(f.goals()[0]!.querySelector('input, .primary-button')).toBeNull();
  expect(f.goals()[0]!.textContent).toContain('Karten daraus machen können Owner und Admins.');
  // Only the device of the manager has the rest of the text.
  expect(f.goals()[0]!.textContent).toContain('Zeiten auf der Seite.');
  expect(f.goals()[0]!.textContent).not.toContain('Der ganze Rest.');
  expect(f.service.teamChatGoalDrafts).not.toHaveBeenCalled();
});

it('shows the whole text of the cards on the device of the manager', async () => {
  const f = await show([draft()]);
  await f.settle(() => f.goals()[0]!.textContent!.includes('Der ganze Rest.'));
  expect(f.goals()[0]!.querySelector('details')!.textContent).toContain('Es klappt.');
});

it('does not take a yes that nobody would act on', async () => {
  const f = await show([draft(), message('mara', managerPost('Claude Code', 'Ich lese hier ab jetzt nicht mehr mit.', false))], { me: 'nino' });
  await f.settle(() => f.button('3 Karten anlegen'));
  expect(f.button('3 Karten anlegen')!.disabled).toBe(true);
  expect(f.goals()[0]!.textContent).toContain('Der Manager liest hier gerade nicht mit.');
});

it('blames a lost connection on nobody', async () => {
  const f = await show([draft()]);
  await f.settle(() => f.button('3 Karten anlegen') && !f.button('3 Karten anlegen')!.disabled);
  f.service.teamDiscussionPage.mockRejectedValue(new Error('Coordinator is unavailable.'));
  await f.press('Teamgespräch aktualisieren');
  await f.settle(() => f.button('3 Karten anlegen')!.disabled && f.host.querySelector('.team-discussion-error'));
  expect(f.goals()[0].textContent).not.toContain('liest hier gerade nicht mit');
});

it('keeps only the newest draft open and takes nothing from somebody who is not in charge', async () => {
  const f = await show([draft('vera'), draft(), draft('mara', { ...goal, draft: 2 }, 'Jetzt anders.')], { me: 'nino' });
  expect(f.goals().map(item => item.dataset.state)).toEqual(['replaced', 'open']);
  expect(f.goals()[0]!.textContent).toContain('Es gibt einen neueren Entwurf.');
  expect(f.host.textContent).toContain('Ziel #a1b2c3d4, Entwurf 1');
  await f.press('Zum neuen Entwurf');
  expect(document.activeElement?.id).toContain('message-3');
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('speaks the language of the reader (%s)', async language => {
  const f = await show([draft(), message('nino', goalAgreement(goal, [1])), draft('mara', { ...goal, draft: 2 })], { language, me: 'nino' });
  const text = f.goals().map(item => item.textContent).join(' ').replace(/Termine buchen|Zeiten auf der Seite\.|Buchen auf der Seite\.|Anzeige auf der Seite\.|Im Kalender stehen freie Zeiten\.|Zeiten|Buchen|Anzeige/g, '');
  expect(text).not.toMatch(/Karte|Ziel|Entwurf|Wartet|anlegen|Daran/);
  expect(f.host.textContent).not.toContain('Ja, leg die Karten an.');
});

it('reads the state of a draft from the messages below it', () => {
  const voice = (list: TeamProjectMessage[]) => (id: string): GoalVoice | undefined => {
    const post = readManagerPost(list.find(item => item.id === id)!.body);
    if (!post) return undefined;
    const { text } = readCards(post.text);
    return { goal: readGoalDraft(text).goal, step: readGoalStep(text).goal };
  };
  const kinds = (list: TeamProjectMessage[], now?: number) => [...chatGoalStates(list, voice(list), now).values()].map(state => state.kind);
  const first = draft(), yes = message('nino', goalAgreement(goal));
  expect(kinds([first, yes])).toEqual(['asked']);
  expect(kinds([first, yes, step('failed')])).toEqual(['open']);
  expect(kinds([first, yes, step('failed'), message('nino', goalAgreement(goal))])).toEqual(['asked']);
  // The manager does not act on a yes from yesterday any more.
  expect(kinds([first, yes], Date.now() + 86_400_000)).toEqual(['open']);
  expect(kinds([first, message('nino', goalAgreement({ ...goal, draft: 7 }))])).toEqual(['open']);
  expect(kinds([first, yes, step('made'), draft('mara', { ...goal, draft: 2 })])).toEqual(['made', 'open']);
  expect(kinds([first, step('dropped')])).toEqual(['dropped']);
  expect(kinds([first, yes, step('made'), step('reached')])).toEqual(['made']);
});
