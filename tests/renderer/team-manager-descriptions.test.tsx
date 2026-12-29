// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { TeamCardPlanningRequests } from '../../src/renderer/components/TeamCardPlanningRequests';
import { TeamManagerDecisionOverview } from '../../src/renderer/components/TeamManagerDecisionOverview';
import { TeamProjectChatPane } from '../../src/renderer/components/TeamProjectChatPane';
import { TeamProjectDiscussion } from '../../src/renderer/components/TeamProjectDiscussion';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { TeamManagerReply } from '../../src/main/team-manager-replies';
import type { TeamProjectMessage } from '../../src/shared/team-project-discussion';

const scope = { workspaceId: 'team', projectId: 'project' };
const message: TeamProjectMessage = { id: 'question', projectId: 'project', mutationId: 'sent', authorId: 'peer', authorName: 'Alex',
  body: 'Wie zeigt der Automat den Preis?', topicCardId: null, createdAt: '2026-11-29T05:00:00.000Z' };
const manager = { workspaceId: 'team', agentId: 'agent', agentName: 'Mira', agentKind: 'codex', agentEnabled: true,
  memberQuestionsEnabled: true, repliesSupported: true, descriptionsSupported: true, model: null, effort: null,
  initiative: 'attentive', revision: 3, updatedAt: null };
const saved = (change: Partial<TeamManagerReply> = {}): TeamManagerReply => ({ id: 'reply', projectId: 'project', mutationId: 'asked',
  sourceMessageId: 'question', sourceCreatedAt: message.createdAt, topicCardId: null, question: message.body,
  body: 'Der Preis leuchtet neben dem Münzeinwurf.', citedMessageIds: ['question'], citedCards: [], agentId: 'agent', agentName: 'Mira',
  createdAt: '2026-11-29T05:01:00.000Z', usesDescriptions: true, ...change });
const twins = [
  { id: 'aaaaaaaa-0000-4000-8000-000000000001', title: 'Getränkeautomat', column: 'Geplant', updatedAt: '2026-11-28T10:00:00.000Z',
    quote: 'Der Preis leuchtet neben dem Münzeinwurf' },
  { id: 'bbbbbbbb-0000-4000-8000-000000000002', title: 'Getränkeautomat', column: 'Prüfung', updatedAt: '2026-11-28T11:00:00.000Z' },
];

let host: HTMLElement;
let root: Root;
const previousStudio = window.studio;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  host = document.createElement('div');
  document.body.append(host);
  root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
  Object.defineProperty(window, 'studio', { configurable: true, value: previousStudio });
});

function connect(api: Record<string, unknown> = {}) {
  const studio = { pendingTeamProjectMessages: vi.fn().mockResolvedValue([]), listTeamTopicMutes: vi.fn().mockResolvedValue([]),
    listTeamProjectMessages: vi.fn().mockResolvedValue([message]), listTeamManagerReplies: vi.fn().mockResolvedValue([]),
    teamManagerSettings: vi.fn().mockResolvedValue(manager), teamBoard: vi.fn().mockResolvedValue({ cards: [] }),
    postTeamProjectMessage: vi.fn(async (input: { body: string; mutationId: string }) => ({ repeated: false,
      message: { ...message, id: 'posted', authorId: 'member', body: input.body, mutationId: input.mutationId } })),
    requestTeamManagerReply: vi.fn(async (input: { mutationId: string; sourceMessageId: string }) => ({ repeated: false,
      reply: saved({ mutationId: input.mutationId, sourceMessageId: input.sourceMessageId }) })), ...api };
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  return studio;
}

const discussion = (props: Partial<ComponentProps<typeof TeamProjectDiscussion>> = {}, language: LanguagePreference = 'de') =>
  act(async () => root.render(<UiLanguageContext.Provider value={language}><TeamProjectDiscussion {...scope} memberId="member" active
    canPost canPropose canUseDescriptions {...props} /></UiLanguageContext.Provider>));
const choice = () => [...host.querySelectorAll<HTMLInputElement>('input[type=checkbox]')]
  .find(input => input.closest('label')?.textContent === 'Manager nutzt Kartenbeschreibungen');
const button = (label: string) => [...host.querySelectorAll('button')].find(item => item.textContent === label);
const click = (target: HTMLElement | undefined) => act(async () => target!.click());
const write = (text: string) => act(async () => {
  const field = host.querySelector<HTMLTextAreaElement>('#team-discussion-body')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, text);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

it('says before sending who reads an answer made from descriptions and asks with them', async () => {
  const { requestTeamManagerReply } = connect();
  await discussion();
  expect(choice()!.checked).toBe(true);
  const disclosure = host.querySelector('#team-manager-disclosure')!.textContent;
  expect(disclosure).toContain('Deine Frage sehen alle im Projekt.');
  expect(disclosure).toContain('Die Antwort sehen nur Mitglieder, die Agenten starten dürfen.');
  expect(disclosure).toContain('Beschreibungen');
  await write('Wo steht der Preis?');
  await click(button('Manager fragen'));
  expect(requestTeamManagerReply).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ sourceMessageId: 'posted',
    question: 'Wo steht der Preis?', includeDescriptions: true }));
});

it('keeps descriptions out of the request when the member wants everyone to read the answer', async () => {
  const { requestTeamManagerReply } = connect();
  await discussion();
  await click(choice());
  expect(choice()!.checked).toBe(false);
  expect(host.querySelector('#team-manager-disclosure')!.textContent).toContain('teilt Frage und Antwort im Team');
  expect(host.querySelector('#team-manager-disclosure')!.textContent).not.toContain('Agenten starten');
  await write('Wo steht der Preis?');
  await click(button('Manager fragen'));
  expect(requestTeamManagerReply).toHaveBeenCalledTimes(1);
  expect(requestTeamManagerReply.mock.calls[0]![0]).not.toHaveProperty('includeDescriptions');
});

it.each([
  ['without the right to open descriptions', { canUseDescriptions: false }, manager],
  ['on a host without this feature', { canUseDescriptions: true }, { ...manager, descriptionsSupported: undefined }],
])('offers no descriptions %s', async (_case, props, settings) => {
  const { requestTeamManagerReply } = connect({ teamManagerSettings: vi.fn().mockResolvedValue(settings) });
  await discussion(props);
  expect(choice()).toBeUndefined();
  expect(host.querySelector('#team-manager-disclosure')!.textContent).toContain('teilt Frage und Antwort im Team');
  await write('Wo steht der Preis?');
  await click(button('Manager fragen'));
  expect(requestTeamManagerReply).toHaveBeenCalledTimes(1);
  expect(requestTeamManagerReply.mock.calls[0]![0]).not.toHaveProperty('includeDescriptions');
});

it('offers the choice once, beside the question that is being asked', async () => {
  connect();
  await discussion();
  const choices = () => [...host.querySelectorAll<HTMLInputElement>('.team-manager-describe input')];
  expect(choices()).toHaveLength(1);
  await click(button('Manager zu dieser Nachricht fragen'));
  expect(choices()).toHaveLength(1);
  expect(choices()[0]!.closest('.team-manager-ask')).not.toBeNull();
  await click(choices()[0]);
  await click(button('Abbrechen'));
  expect(choices()).toHaveLength(1);
  expect(choices()[0]!.closest('.team-discussion-compose')).not.toBeNull();
  expect(choices()[0]!.checked).toBe(false);
});

it('repeats an uncertain request unchanged and starts a new one when the choice changes', async () => {
  const requestTeamManagerReply = vi.fn().mockRejectedValue(new Error('Network reply unavailable'));
  connect({ requestTeamManagerReply });
  await discussion();
  await click(button('Manager zu dieser Nachricht fragen'));
  const panel = host.querySelector<HTMLElement>('.team-manager-ask')!;
  expect(panel.textContent).toContain('Die AI-Antwort sehen nur Mitglieder, die Agenten starten dürfen.');
  await click(button('Antwort anfordern'));
  await click(button('Antwort anfordern'));
  await click(panel.querySelector<HTMLInputElement>('input[type=checkbox]')!);
  expect(panel.textContent).toContain('für alle Projektmitglieder sichtbar gespeichert');
  await click(button('Antwort anfordern'));
  const [first, repeated, changed] = requestTeamManagerReply.mock.calls.map(([input]) => input);
  expect(first.includeDescriptions).toBe(true);
  expect(repeated).toEqual(first);
  expect(changed).not.toHaveProperty('includeDescriptions');
  expect(changed.mutationId).not.toBe(first.mutationId);
});

it('opens exactly the cited one of two cards with the same title and shows its proven passage', async () => {
  const onOpenCard = vi.fn();
  connect({ listTeamManagerReplies: vi.fn().mockResolvedValue([saved({ citedCards: twins })]) });
  await discussion({ onOpenCard });
  const links = [...host.querySelectorAll<HTMLButtonElement>('.team-manager-card-sources button')];
  expect(links.map(link => link.textContent)).toEqual(['Getränkeautomat', 'Getränkeautomat']);
  expect(links.map(link => link.getAttribute('aria-label'))).toEqual([
    'Getränkeautomat öffnen, Geplant, #aaaaaaaa', 'Getränkeautomat öffnen, Prüfung, #bbbbbbbb']);
  const rows = [...host.querySelectorAll('.team-manager-card-sources li')].map(row => row.textContent);
  expect(rows[0]).toContain('Geplant · #aaaaaaaa');
  expect(rows[0]).toContain('Der Preis leuchtet neben dem Münzeinwurf');
  expect(rows[1]).toContain('Prüfung · #bbbbbbbb');
  expect(rows[1]).toContain('Ohne wörtlichen Beleg aus der Beschreibung');
  await click(links[1]);
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('bbbbbbbb-0000-4000-8000-000000000002');
  expect(host.querySelector('.team-manager-reply')!.textContent).toContain('Sichtbar nur für Mitglieder, die Agenten starten dürfen');
});

it('claims neither a missing passage nor a smaller audience for an answer without descriptions', async () => {
  const { usesDescriptions: _, ...open } = saved({ citedCards: [twins[1]!] });
  connect({ listTeamManagerReplies: vi.fn().mockResolvedValue([open]) });
  await discussion();
  const reply = host.querySelector('.team-manager-reply')!;
  expect(reply.textContent).toContain('Getränkeautomat');
  expect(reply.textContent).not.toContain('Beleg');
  expect(reply.textContent).not.toContain('Sichtbar nur');
  // Without a board behind the chat the title stays readable, but promises no navigation.
  expect(reply.querySelector('.team-manager-card-sources button')).toBeNull();
});

const restricted = saved({ body: 'Diese Antwort wurde mit Kartenbeschreibungen erstellt. Sichtbar ist sie nur für Mitglieder, die Beschreibungen öffnen dürfen.',
  restricted: true });

it('gives a reader without the right a plain explanation and nothing to plan from', async () => {
  connect({ listTeamManagerReplies: vi.fn().mockResolvedValue([restricted]) });
  await discussion({ canUseDescriptions: false }, 'en');
  const reply = host.querySelector('.team-manager-reply')!;
  expect(reply.textContent).toContain('You can read it once you may start agents in this project.');
  expect(reply.textContent).toContain(message.body);
  expect(reply.textContent).not.toContain('Beschreibungen');
  expect(reply.querySelector('.team-manager-card-sources')).toBeNull();
  expect(reply.querySelector('.team-manager-ask-link')).toBeNull();
});

it('removes the answer and the planning draft made from it as soon as the right is withdrawn', async () => {
  const listTeamManagerReplies = vi.fn().mockResolvedValueOnce([saved({ citedCards: twins })]).mockResolvedValue([restricted]);
  connect({ listTeamManagerReplies });
  await discussion();
  await click(button('Planung aus Antwort vorschlagen'));
  expect(host.querySelector('.team-chat-planning-draft')!.textContent).toContain('leuchtet neben dem Münzeinwurf');
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!);
  expect(host.textContent).not.toContain('leuchtet neben dem Münzeinwurf');
  expect(host.querySelector('.team-chat-planning-draft')).toBeNull();
});

it('clears the cited answer and its plan when the workspace withdraws descriptions before the next page arrives', async () => {
  const full = saved({ citedCards: twins });
  let finishOld!: () => void, finishCurrent!: () => void;
  const replies = vi.fn().mockResolvedValueOnce([full])
    .mockImplementationOnce(() => new Promise(resolve => { finishOld = () => resolve([full]); }))
    .mockImplementationOnce(() => new Promise(resolve => { finishCurrent = () => resolve([restricted]); }))
    .mockResolvedValue([restricted]);
  const workspace = (canStartAgent: boolean) => ({ member: { id: 'member', role: 'developer' },
    projects: [{ id: 'project', canEditDraft: true, canProposePlan: true, canStartAgent }] });
  const teamWorkspace = vi.fn().mockResolvedValue(workspace(true));
  connect({ teamWorkspace, listTeamManagerReplies: replies });
  await act(async () => root.render(<TeamProjectChatPane projectId="project" remoteWorkspaceId="team" active onOpenCard={vi.fn()} />));
  await write('Mein eigener ungesendeter Text');
  await click(button('Planung aus Antwort vorschlagen'));
  expect(host.querySelector('.team-chat-planning-draft')!.textContent).toContain('leuchtet neben dem Münzeinwurf');
  expect(host.querySelector('.team-manager-card-source button')).not.toBeNull();
  await click(host.querySelector<HTMLButtonElement>('[aria-label="Teamgespräch aktualisieren"]')!);
  teamWorkspace.mockResolvedValue(workspace(false));
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(choice()).toBeUndefined();
  expect(host.textContent).not.toContain('Münzeinwurf');
  expect(host.querySelector('.team-chat-planning-draft, .team-manager-card-source')).toBeNull();
  await act(async () => finishOld());
  expect(host.textContent).not.toContain('Münzeinwurf');
  await act(async () => finishCurrent());
  expect(host.querySelector('.team-manager-reply')?.textContent).toContain('Du kannst sie lesen');
  expect(host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('Mein eigener ungesendeter Text');
});

it('ignores a delayed manager answer requested from the composer before loss of description access', async () => {
  let complete!: () => void;
  const request = vi.fn((input: { mutationId: string; sourceMessageId: string }) => new Promise(resolve => {
    complete = () => resolve({ repeated: false, reply: saved({ mutationId: input.mutationId, sourceMessageId: input.sourceMessageId }) });
  }));
  const api = connect({ requestTeamManagerReply: request });
  await discussion();
  await write('Wo steht der Preis?');
  await click(button('Manager fragen'));
  expect(request).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ includeDescriptions: true }));
  await discussion({ canUseDescriptions: false });
  const reads = api.listTeamManagerReplies.mock.calls.length;
  await act(async () => complete());
  expect(api.listTeamManagerReplies).toHaveBeenCalledTimes(reads);
  expect(host.querySelector('.team-manager-ask')).toBeNull();
  expect(host.querySelector<HTMLTextAreaElement>('#team-discussion-body')?.value).toBe('');
  expect(request).toHaveBeenCalledTimes(1);
});

it('passes the member’s current right from the project and withdraws the offer after a change', async () => {
  const project = { id: 'project', canEditDraft: true, canProposePlan: true, canStartAgent: true };
  const teamWorkspace = vi.fn().mockResolvedValue({ member: { id: 'member', role: 'developer' }, projects: [project] });
  connect({ teamWorkspace });
  await act(async () => root.render(<TeamProjectChatPane projectId="project" remoteWorkspaceId="team" active />));
  expect(choice()).toBeDefined();
  teamWorkspace.mockResolvedValue({ member: { id: 'member', role: 'developer' }, projects: [{ ...project, canStartAgent: false }] });
  await act(async () => { document.dispatchEvent(new Event('visibilitychange')); });
  expect(choice()).toBeUndefined();
  expect(host.querySelector('#team-manager-disclosure')).not.toBeNull();
});

const source = { requestId: 'request', sourceMessageId: 'question', sourceManagerReplyId: 'reply', available: true, message,
  managerReply: { id: 'reply', agentName: 'Mira', createdAt: restricted.createdAt, question: message.body, body: restricted.body, restricted: true } };

it('explains a withheld answer in the card’s proposal and in the project’s open decisions', async () => {
  const request = { id: 'request', projectId: 'project', cardId: 'card', authorId: 'peer', authorName: 'Alex', planningArea: 'Halle',
    nextStep: 'Preis zeigen', plannedDueDate: null, updatesPlannedDueDate: false, rationale: 'Aus dem Gespräch', baseRevision: 1,
    sourceMessageId: 'question', sourceManagerReplyId: 'reply', status: 'pending', createdAt: message.createdAt, decidedAt: null,
    decidedBy: null, decisionReason: null, committedRevision: null };
  connect({ teamCardPlanningRequests: vi.fn().mockResolvedValue([request]), teamCardPlanningSource: vi.fn().mockResolvedValue(source),
    teamWorkspace: vi.fn().mockResolvedValue({ member: { role: 'admin' }, projects: [{ id: 'project', canAcceptPlan: true, canManageTask: true }] }),
    listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ truncated: false, items: [{ requestId: 'request', cardId: 'card',
      cardTitle: 'Getränkeautomat', authorName: 'Alex', createdAt: message.createdAt, hasSource: true }] }) });
  const card = { id: 'card', title: 'Getränkeautomat', revision: 1, planningArea: '', nextStep: '', plannedDueDate: null };
  await act(async () => root.render(<TeamCardPlanningRequests {...scope} card={card as never} canPropose={false} canDecide offline={false}
    onReload={async () => undefined} />));
  await click(button('Quelle prüfen'));
  expect(host.querySelector('.team-planning-source')!.textContent).toContain('wenn du in diesem Projekt Agenten starten darfst');
  await act(async () => root.render(<TeamManagerDecisionOverview {...scope} onOpenNode={vi.fn()} onOpenCard={vi.fn()} />));
  await click([...host.querySelectorAll<HTMLButtonElement>('li button')][1]);
  expect(host.querySelector('.team-manager-decision-source')!.textContent).toContain('wenn du in diesem Projekt Agenten starten darfst');
});

it.each<[LanguagePreference, string, string, string]>([
  ['en', 'Manager uses card descriptions', 'Only members who may start agents can read the reply.', 'Visible only to members who may start agents'],
  ['fr', 'Le gestionnaire utilise les descriptions des cartes', 'Seuls les membres autorisés à lancer des agents peuvent lire la réponse.',
    'Visible uniquement par les membres autorisés à lancer des agents'],
  ['zh-CN', '管理器使用卡片描述', '只有可以启动智能体的成员能看到回复。', '仅可以启动智能体的成员可见'],
  ['ru', 'Менеджер использует описания карточек', 'Ответ увидят только участники, которым разрешён запуск агентов.',
    'Видно только участникам, которым разрешён запуск агентов'],
])('explains the choice and its audience in %s', async (language, label, audience, marker) => {
  connect({ listTeamManagerReplies: vi.fn().mockResolvedValue([saved({ citedCards: twins })]) });
  await discussion({ onOpenCard: vi.fn() }, language);
  expect([...host.querySelectorAll('label')].map(item => item.textContent)).toContain(label);
  expect(host.querySelector('#team-manager-disclosure')!.textContent).toContain(audience);
  const reply = host.querySelector('.team-manager-reply')!.textContent!;
  expect(reply).toContain(marker);
  for (const german of ['Gefragt', 'AI-Vorschlag', 'Quellen', 'Nachricht', 'Stand ', 'Karten', 'Beleg', 'Planung']) expect(reply).not.toContain(german);
});

it('puts the proposed change below its answer and asks for the current state only then', async () => {
  const change = { cardIds: [twins[0]!.id], old: 'Der Preis leuchtet', body: 'Der Preis blinkt' };
  const teamCardChanges = vi.fn().mockResolvedValue({ ...scope, expectedMemberId: 'member', items: [], truncated: false, mayPropose: true, mayDecide: false, mayRead: true });
  const teamBoard = vi.fn().mockResolvedValue({ cards: [{ id: twins[0]!.id, title: 'Getränkeautomat', columnId: 'open', revision: 4 }], columns: [{ id: 'open', name: 'Geplant' }] });
  const listTeamManagerReplies = vi.fn().mockResolvedValue([saved()]);
  connect({ teamCardChanges, teamBoard, listTeamManagerReplies });
  await discussion();
  expect(teamCardChanges).not.toHaveBeenCalled();
  expect(host.querySelector('.team-manager-reply')!.textContent).toContain('Planung aus Antwort vorschlagen');
  await act(async () => root.render(null));
  listTeamManagerReplies.mockResolvedValue([saved({ change })]);
  await discussion();
  expect(teamCardChanges).toHaveBeenCalledWith({ ...scope, expectedMemberId: 'member' });
  const section = host.querySelector('.team-manager-reply .team-card-change')!;
  expect(section.querySelector('blockquote')!.textContent).toBe('Der Preis leuchtet');
  expect(section.querySelector('textarea')!.value).toBe('Der Preis blinkt');
  // The change is the proposal. A second one for a new card would only confuse.
  expect(host.querySelector('.team-manager-reply')!.textContent).not.toContain('Planung aus Antwort vorschlagen');
});
