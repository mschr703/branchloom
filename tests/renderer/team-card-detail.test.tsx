// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamStartArea } from '../../src/renderer/components/TeamStartArea';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import { pressStartElsewhere } from '../../src/renderer/start-asker';
import { TeamNewsContext } from '../../src/renderer/team-news';
import type { SharedDraftState } from '../../src/renderer/components/TeamCardDraftEditor';
import { filterChoice } from './filter-choice';

let write: (state: SharedDraftState) => void;
vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({
  TeamCardDraftEditor: ({ onState }: { onState: typeof write }) => { write = onState; return null; },
}));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [projectId, workspaceId, memberId, mia, todo, done, price, shop, asked, run, mail] =
  [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(uuid) as [string, string, string, string, string, string, string, string, string, string, string];
const observedAt = '2026-12-22T10:00:00.000Z';
const card = (id: string, title: string) => ({ id, columnId: todo, title, priority: 'none', runningSince: null, revision: 2, assigneeMemberId: null });
const board = { projectName: 'Shop', observedAt, queueState: 'off', projectPauseState: 'active', truncated: false, supportsBoardChanges: true,
  supportsCardArchive: true, supportsDescriptionReview: true,
  columns: [{ id: todo, name: 'To Do', startsAgent: false }, { id: done, name: 'Fertig', startsAgent: false }],
  cards: [{ ...card(price, 'Price'), assigneeMemberId: mia, coordination: { id: uuid(20), openQuestions: 2, stale: false } }, card(shop, 'Shop'), card(mail, 'Mail')] };
const member = (id: string, displayName: string, role: string) => ({ id, displayName, role, roleRevision: 0, projectAccess: 'edit',
  canEditDraft: true, canManageTask: role === 'owner', canStartAgent: role === 'owner' });

async function open({ role = 'owner', layout = 'kanban', cards = board.cards as object[], presence = [] as object[], props = {}, studio = {}, news = {} } = {}) {
  const owner = role === 'owner';
  const none = vi.fn().mockResolvedValue(null);
  const moveTeamCard = vi.fn(async () => ({}));
  const teamCardDescription = vi.fn(async () => ({ revision: 2, draftRevision: 1, current: '', proposed: '', authors: [], locked: false,
    mayAccept: owner, versions: [{ id: uuid(30), actorName: 'Mia', createdAt: observedAt }] }));
  const agent = { id: uuid(12), name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true };
  const onOpenHistory = vi.fn(), onOpenChat = vi.fn(), onOpenDesignProofs = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  localStorage.setItem('branchloom:board-layout:v1:' + encodeURIComponent(`team:${workspaceId}:${projectId}:${memberId}`), layout);
  vi.stubGlobal('studio', { moveTeamCard, changeTeamBoard: vi.fn(), teamCardDescription, acceptTeamCardDescription: vi.fn(),
    teamCardReferences: async () => ({ projectId, items: [{ id: shop, title: 'Shop', columnName: 'To Do', stamp: 'x' }] }),
    teamCardBrief: async (input: { cardId: string; expectedRevision: number }) => {
      if (!owner) throw Error('Team action is not permitted');
      return { workspaceId, projectId, memberId, cardId: input.cardId, revision: input.expectedRevision, description: 'Approved text' };
    },
    teamBoard: async () => structuredClone({ ...board, cards }), teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
    teamWorkspace: async () => ({ member: { id: memberId, displayName: 'Sam', role }, projects: [{ id: projectId, name: 'Shop',
      canEditDraft: true, canManageTask: owner, canStartAgent: owner, canShareResult: false, canProposePlan: true, canAcceptPlan: owner }] }),
    teamProjectMembers: async () => [member(memberId, 'Sam', role), member(mia, 'Mia', 'developer')],
    teamMemberCheckout: async () => 'C:\\synthetic', agents: async () => [agent],
    pendingCardPlanningDecisions: async () => ({ items: [], truncated: false }), teamCardPlanningRequests: async () => [],
    teamWhiteboard: async () => ({ projectId, revision: 0, nodes: [], edges: [] }), localTeamMemberActivity: async () => ({}),
    teamMemberRunForCard: none, pendingTeamMemberReportForCard: none, teamMemberRunCollisions: none, pendingTeamCardCreate: none,
    pendingTeamMemberResultShare: none, teamConnections: async () => [], onTeamMemberWorkerEvent: () => () => undefined, ...studio });
  const show = HTMLDialogElement.prototype.showModal, close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
    HTMLDialogElement.prototype.showModal = show; HTMLDialogElement.prototype.close = close;
  });
  const render = (next: object = {}) => act(async () => root.render(<TeamNewsContext.Provider value={news}><RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
    projectName="Shop" onTeam={() => undefined} onOpenHistory={onOpenHistory} onOpenChat={onOpenChat} onOpenDesignProofs={onOpenDesignProofs}
    teamPresence={presence as never} {...props} {...next} /></TeamNewsContext.Provider>));
  await render();
  const sheet = () => host.querySelector('.remote-team-card-detail')!;
  const buttons = (scope: ParentNode) => [...scope.querySelectorAll<HTMLButtonElement>('button')];
  return { host, render, sheet, moveTeamCard, teamCardDescription, onOpenHistory, onOpenChat, onOpenDesignProofs,
    find: (label: string, scope: ParentNode = document) => buttons(scope).find(item => item.textContent?.trim().startsWith(label)),
    click: (target: Element | null | undefined) => act(async () => { (target as HTMLElement).click(); }),
    openCard: (id: string) => act(async () => { host.querySelector<HTMLButtonElement>(layout === 'table'
      ? `tr[data-card-id="${id}"] .team-planner-table-task > button` : `[data-card-id="${id}"] .task-card`)!.click(); }),
    tabs: () => [...sheet().querySelectorAll<HTMLButtonElement>('[role="tab"]')],
    active: () => sheet().querySelector('[role="tab"][aria-selected="true"]')?.textContent,
    panel: () => sheet().querySelector<HTMLElement>('[role="tabpanel"]:not([hidden])')! };
}

const typeTitle = (field: HTMLInputElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

it('names column and person in the head and sorts everything else into one bar', async () => {
  const f = await open();
  await f.openCard(price);
  expect(f.sheet().querySelector('header')!.textContent).toMatch(/To Do · Mia/);
  expect(f.tabs().map(tab => tab.textContent)).toEqual(['Details', 'Gespräch22 offen', 'Prüfung', 'Verlauf']);
  expect(f.active()).toBe('Details');
  expect(f.panel().textContent).toContain('Approved text');
  const execution = f.panel().querySelector('.remote-card-execution')!;
  expect(execution.querySelector('h4')!.textContent).toBe('Auf meinem Gerät ausführen');
  expect(execution.textContent).toContain('Der Agent bekommt die bestätigte Beschreibung.');
  expect(execution.querySelector('.remote-member-worker')).not.toBeNull();
  await f.click(f.tabs()[1]);
  await f.click(f.find('Im Team besprechen', f.panel()));
  expect(f.onOpenChat).toHaveBeenCalledExactlyOnceWith(price, undefined);
  await f.click(f.tabs()[2]);
  await f.click(f.panel().querySelector('.remote-card-proofs'));
  expect(f.onOpenDesignProofs).toHaveBeenCalledExactlyOnceWith(price, memberId);
});

it.each(['kanban', 'table'])('shows new messages on the card in the %s and the conversation inside it', async layout => {
  const talk = vi.fn((cardId: string, active: boolean, _openChat?: unknown) => <p className="talk">{cardId + active}</p>);
  const f = await open({ layout, props: { talk }, news: { [price]: 3, '': 2 } });
  const chips = [...f.host.querySelectorAll('.card-talk-news')];
  expect(chips.map(chip => chip.closest('[data-card-id]')!.getAttribute('data-card-id'))).toEqual([price]);
  expect(chips[0]!.closest('button')!.getAttribute('aria-describedby')).toContain(chips[0]!.id);
  expect(chips[0]!.getAttribute('aria-label')).toBe('Neue Teamnachrichten · 3');
  await f.openCard(price);
  const tab = f.tabs()[1]!;
  expect(tab.querySelector('.chat-unread')!.textContent).toBe('3');
  // The conversation asks the server only while someone looks at it.
  expect(talk.mock.lastCall!.slice(0, 2)).toEqual([price, false]);
  await f.click(tab);
  expect(talk.mock.lastCall!.slice(0, 2)).toEqual([price, true]);
  expect(f.panel().querySelector('.talk')).not.toBeNull();
  expect(f.find('Im Team besprechen', f.panel())).toBeUndefined();
});

const shared = (runId: string, cardId: string) => ({ runId, cardId });
const local = (sessionId: string, cardId: string, image: string | null = 'data:image/png;base64,AA') => ({ sessionId, cardId, image });
it.each([
  ['counts a capture once when it is on this device and in the team', [shared('a', price), shared('b', shop)], [local('a', price), local('c', price)], 'Designaufnahmen (2)'],
  ['offers nothing without a capture for this card', [shared('b', shop)], [local('c', price, null)], undefined],
  ['keeps the way open without a number when one source does not answer', Error('x'), [local('c', price)], 'Designaufnahmen'],
])('%s', async (_, team, device, label) => {
  const answer = (value: unknown) => vi.fn(async () => { if (value instanceof Error) throw value; return value; });
  const sharedProofs = answer(team instanceof Error ? team : { items: team }), teamDesignProofs = answer(device);
  const f = await open({ studio: { sharedProofs, teamDesignProofs } });
  await f.openCard(price);
  // Reading a card must not load pictures. Only its review part needs them.
  expect(teamDesignProofs).not.toHaveBeenCalled();
  await f.click(f.tabs()[2]);
  expect(sharedProofs).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId });
  const link = f.panel().querySelector('.remote-card-proofs');
  expect(link?.textContent?.trim()).toBe(label);
  if (!label) return;
  await f.click(link);
  expect(f.onOpenDesignProofs).toHaveBeenCalledExactlyOnceWith(price, memberId);
});

it('shows readers the priority as a fact instead of a field', async () => {
  const f = await open({ role: 'viewer', cards: [{ ...card(price, 'Price'), priority: 'high' }, card(shop, 'Shop')] });
  await f.openCard(price);
  const facts = () => [...f.panel().querySelectorAll('.team-card-fact')].map(item => item.textContent);
  expect(facts()).toEqual(['PrioritätHoch']);
  expect(f.panel().querySelector('.team-card-priority')).toBeNull();
  await f.click(f.sheet().querySelector('header .icon-button:last-child'));
  await f.openCard(shop);
  expect(facts()).toEqual([]);
});

it('asks for the agent once, right above the start', async () => {
  const f = await open();
  const choice = () => f.panel().querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!;
  await f.openCard(price);
  // Nothing was chosen on this device. The first profile in the list is not a choice.
  expect(choice().selectedOptions[0]!.textContent).toBe('Agent wählen…');
  await act(async () => { choice().value = uuid(12); choice().dispatchEvent(new Event('change', { bubbles: true })); });
  expect(choice().selectedOptions[0]!.textContent).toContain('Local Codex');
  expect(f.panel().textContent!.split('Agent für diesen Lauf')).toHaveLength(2);
});

it('starts with the agent saved for this project and shows none without the right to start', async () => {
  localStorage.setItem(memberAgentPreferenceKey(workspaceId, projectId, memberId), uuid(12));
  const owner = await open();
  await owner.openCard(price);
  expect(owner.panel().querySelector<HTMLSelectElement>('.remote-member-worker-agent select')!.value).toBe(uuid(12));
  const other = await open({ role: 'developer' });
  await other.openCard(price);
  expect(other.panel().querySelector('.remote-member-worker-agent')).toBeNull();
  expect(other.panel().textContent).toContain('Um hier eigene Agenten zu starten, brauchst du eine Freigabe.');
  expect(other.find('Freigabe anfragen', other.panel())?.disabled).toBe(false);
  expect(other.panel().textContent).not.toContain('darfst du keinen Agenten starten');
  expect(other.panel().textContent).not.toContain('Start vorbereiten');
});

it('shows the restriction without an agent request to a read-only viewer', async () => {
  const role = 'viewer';
  const reader = await open({ role, studio: {
    teamWorkspace: async () => ({ member: { id: memberId, displayName: 'Sam', role }, projects: [{ id: projectId, name: 'Shop',
      canEditDraft: false, canManageTask: false, canStartAgent: false, canShareResult: false, canProposePlan: false, canAcceptPlan: false }] }),
    teamProjectMembers: async () => [{ ...member(memberId, 'Sam', role), projectAccess: 'read', canEditDraft: false }, member(mia, 'Mia', 'developer')],
  } });
  await reader.openCard(price);
  const panel = reader.panel();
  expect(panel.textContent).toContain('darfst du keinen Agenten starten');
  expect(reader.find('Freigabe anfragen', panel)).toBeUndefined();
  expect(panel.querySelector('.remote-member-worker-agent')).toBeNull();
  expect(panel.textContent).not.toContain('Start vorbereiten');
});

it('shows a team card’s real Studio target and prevents an unapproved profile from starting there', async () => {
  localStorage.setItem(memberAgentPreferenceKey(workspaceId, projectId, memberId), uuid(12));
  const startTeamMemberAgent = vi.fn();
  const f = await open({ studio: { startTeamMemberAgent, cardStudio: async (card: object) => ({ ...card, uses: true }),
    projectStudio: async () => ({ projectId, shared: true, place: { key: 'island', name: 'Island' }, state: 'ready', open: [] }) } });
  await f.openCard(price);
  expect(f.panel().textContent).toContain('Start vorbereiten');
  expect(f.panel().textContent).toContain('Island');
  expect(f.panel().textContent).toContain('Freigabe von Codex');
  const start = f.panel().querySelector<HTMLButtonElement>('.remote-member-worker-actions button.primary-button')!;
  expect(start.disabled).toBe(true);
  await act(async () => start.click());
  expect(startTeamMemberAgent).not.toHaveBeenCalled();
});

it('keeps person, priority and column on top and folds the rare fields', async () => {
  const f = await open();
  await f.openCard(price);
  expect([...f.panel().querySelectorAll('.team-card-fields label')].map(label => label.firstChild!.textContent!.trim())).toEqual(['Zuständig', 'Priorität', 'Spalte']);
  const more = f.panel().querySelector<HTMLDetailsElement>('.team-card-more')!;
  expect(more.open).toBe(false);
  expect(more.querySelector('summary')!.textContent).toBe('Titel, Planung, Agent und Branch');
  expect(more.querySelector('.team-card-title-control')).not.toBeNull();
  expect(more.compareDocumentPosition(f.panel().querySelector('.remote-card-execution')!)).toBe(Node.DOCUMENT_POSITION_PRECEDING);
});

it('marks only the planning area as such on a board card', async () => {
  const f = await open({ cards: [{ ...card(price, 'Price'), nextStep: 'Compare' }, { ...card(shop, 'Shop'), planningArea: 'Sales', nextStep: 'Open' }] });
  expect([...f.host.querySelectorAll('.remote-card-plan .card-plan-area')].map(item => item.textContent)).toEqual(['Sales']);
});

it('says next to the start that open draft changes are not part of the task', async () => {
  const f = await open();
  await f.openCard(price);
  const execution = () => f.sheet().querySelector('.remote-card-execution')!.textContent;
  expect(execution()).not.toContain('offenen Änderungen im Entwurf');
  await act(async () => write({ text: 'Another text', ready: true, saved: true }));
  expect(execution()).toContain('Die offenen Änderungen im Entwurf gehören nicht dazu.');
});

it('keeps an unsent title across the tabs and starts the next card at its details', async () => {
  const f = await open();
  await f.openCard(price);
  const title = f.sheet().querySelector<HTMLInputElement>('.team-card-title-control input')!;
  await typeTitle(title, 'Unsent');
  await f.click(f.tabs()[2]);
  expect(f.active()).toBe('Prüfung');
  await f.click(f.tabs()[0]);
  expect(title.isConnected && title.value).toBe('Unsent');
  await f.click(f.tabs()[2]);
  vi.spyOn(window, 'confirm').mockReturnValueOnce(true);
  await f.click(f.sheet().querySelector('header [aria-label="Karte schließen"]'));
  await f.openCard(shop);
  expect(f.active()).toBe('Details');
});

it('tells the conversation of a card whether the person stays for an unsent title', async () => {
  let answer: unknown;
  const talk = (cardId: string, _active: boolean, openChat?: (cardId: string, draft: string) => unknown) =>
    <button type="button" className="to-chat" onClick={() => { answer = openChat!(cardId, 'Started'); }}>Chat</button>;
  const f = await open({ props: { talk } });
  await f.openCard(price);
  await typeTitle(f.sheet().querySelector<HTMLInputElement>('.team-card-title-control input')!, 'Unsent');
  await f.click(f.tabs()[1]);
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  await f.click(f.panel().querySelector('.to-chat'));
  expect(f.onOpenChat).not.toHaveBeenCalled();
  expect(answer).toBe(false);
  await f.click(f.panel().querySelector('.to-chat'));
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(f.onOpenChat).toHaveBeenCalledExactlyOnceWith(price, 'Started');
  expect(answer).not.toBe(false);
});

it('opens a linked request directly in the review part', async () => {
  const f = await open({ props: { teamReviewFocus: { cardId: price, requestId: asked, token: 1 } } });
  expect(f.active()).toBe('Prüfung');
  await f.click(f.tabs()[0]);
  await f.render({ teamReviewFocus: { cardId: price, requestId: asked, token: 1 } });
  expect(f.active()).toBe('Details');
  await f.render({ teamReviewFocus: { cardId: price, requestId: asked, token: 2 } });
  expect(f.active()).toBe('Prüfung');
});

it('reads earlier descriptions only in the history and links to the results', async () => {
  const f = await open();
  await f.openCard(price);
  expect(f.teamCardDescription).not.toHaveBeenCalled();
  await f.click(f.tabs()[3]);
  expect(f.teamCardDescription).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId, cardId: price });
  expect(f.panel().textContent).toContain('Mia hat die Beschreibung übernommen');
  await f.click(f.find('Ergebnisse und Änderungen', f.panel()));
  expect(f.onOpenHistory).toHaveBeenCalledExactlyOnceWith(price);
});

it('tells a member without the right why the approved description is missing', async () => {
  const f = await open({ role: 'developer' });
  await f.openCard(price);
  expect(f.panel().textContent).toContain('sehen nur Mitglieder, die Agenten starten dürfen');
  expect(f.sheet().querySelector('.remote-member-worker')).toBeNull();
  await f.click(f.tabs()[3]);
  expect(f.find('Ergebnisse und Änderungen', f.panel())).toBeDefined();
});

it('names others once in one line and leads to a reported run', async () => {
  const person = (id: string, displayName: string, editing = false) => ({ displayName, memberId: id, view: 'board', cardId: price, observedAt, editing });
  const f = await open({ presence: [person(memberId, 'Sam', true), person(mia, 'Mia', true), person(uuid(13), 'Ben')],
    cards: [{ ...board.cards[0], memberRun: { runId: run, actorId: mia, actorName: 'Mia', state: 'running', updatedAt: observedAt, stopRequestedAt: null } }, ...board.cards.slice(1)] });
  await f.openCard(price);
  const activity = f.sheet().querySelector('.remote-open-card-activity')!;
  const visitors = f.sheet().querySelector('header .remote-card-visitors')!;
  expect(visitors.textContent).toContain('Mia bearbeitet den Entwurf');
  expect(visitors.textContent).toContain('Ben hat die Karte offen');
  expect(visitors.textContent).not.toContain('Sam');
  await f.click(f.tabs()[2]);
  await f.click(f.find('Zur Ausführung', activity));
  expect(f.active()).toBe('Details');
  expect(document.activeElement).toBe(f.panel().querySelector('.remote-card-execution h4'));
});

it.each(['kanban', 'table'] as const)('moves a card from the %s and from its details with the same command', async layout => {
  const f = await open({ layout });
  const choose = async () => {
    await f.click(f.find('Verschieben', document.querySelector('.card-quick-actions')!));
    const dialog = document.querySelector<HTMLDialogElement>('.team-move-choice')!;
    const select = dialog.querySelector('select')!;
    await act(async () => { select.value = done; select.dispatchEvent(new Event('change', { bubbles: true })); });
    await f.click(dialog.querySelector('[type="submit"]'));
  };
  await f.click(f.host.querySelector(`[data-card-id="${shop}"] .card-quick-trigger`));
  await choose();
  expect(f.moveTeamCard).toHaveBeenLastCalledWith(expect.objectContaining({ cardId: shop, expectedMemberId: memberId, columnId: done, expectedRevision: 2, expectedAutoStart: false }));
  await f.openCard(price);
  await f.click(f.sheet().querySelector('header .card-quick-trigger'));
  await choose();
  expect(f.moveTeamCard).toHaveBeenCalledTimes(2);
  expect(f.moveTeamCard).toHaveBeenLastCalledWith(expect.objectContaining({ cardId: price, columnId: done }));
});

it('filters shared references by status and resets them with the other filters', async () => {
  const f = await open();
  await filterChoice(f.host, 'Archivstatus filtern').choose('Referenzen (1)');
  const shown = () => [...f.host.querySelectorAll('.board-card-wrap')].map(item => item.getAttribute('data-card-id'));
  expect(shown()).toEqual([shop]);
  expect(f.host.querySelector('.board-active-filters')!.textContent).toContain('Referenzen');
  await f.click(f.host.querySelector('button[aria-label="Alle Filter zurücksetzen"]'));
  expect(shown()).toEqual([price, shop, mail]);
});

const memberRun = (change: object = {}) => ({ id: run, projectId, cardId: shop, actorId: memberId, state: 'succeeded', exitCode: 0, changedPaths: ['src/shop.ts'],
  updatedAt: observedAt, expiresAt: observedAt, startedAt: observedAt, stopRequestedAt: null, ...change });
const fold = (f: Awaited<ReturnType<typeof open>>) => f.panel().querySelector<HTMLDetailsElement>('.team-start')!;

it('names the part for the first start only once', async () => {
  const f = await open();
  await f.openCard(shop);
  expect(f.panel().querySelector('.remote-card-execution h4')!.textContent).toBe('Auf meinem Gerät ausführen');
  expect(f.panel().textContent!.match(/Auf meinem Gerät ausführen/g)).toHaveLength(1);
  expect(fold(f).open).toBe(true);
  expect(fold(f).querySelector('summary')!.hidden).toBe(true);
  const reader = await open({ role: 'viewer' });
  await reader.openCard(shop);
  expect(reader.panel().querySelector('.remote-card-execution h4')!.textContent).toBe('Ausführung');
});

it('puts the result first after a finished run and folds the next start below it', async () => {
  const f = await open({ studio: { teamMemberRunForCard: async () => memberRun(),
    localTeamMemberActivity: async () => ({ [shop]: { actorId: memberId, runId: run, output: 'The shop page is ready.', state: '' } }) } });
  await f.openCard(shop);
  expect(f.panel().querySelector('.remote-card-execution h4')!.textContent).toBe('Ausführung');
  expect(fold(f).open).toBe(false);
  expect(fold(f).querySelector('summary')!.textContent).toBe('Neu anfangen');
  const output = f.panel().querySelector('.remote-member-worker-output')!;
  expect(output.compareDocumentPosition(fold(f)) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  const choice = fold(f).querySelector('.remote-member-worker-agent select');
  await f.click(fold(f).querySelector('summary'));
  expect(fold(f).open).toBe(true);
  expect(fold(f).querySelector('.remote-member-worker-agent select')).toBe(choice);
  await f.click(fold(f).querySelector('summary'));
  expect(fold(f).open).toBe(false);
});

it('keeps the start in view after a result that was not taken over', async () => {
  const project = { id: projectId, name: 'Shop', canEditDraft: true, canManageTask: true, canStartAgent: true, canShareResult: false, canProposePlan: true, canAcceptPlan: true };
  const at = async (decision: string) => {
    const f = await open({ cards: [{ ...card(shop, 'Shop'), lastResult: { transferId: uuid(41), runId: run, memberId: mia, receivedAt: observedAt, decision } }], studio: {
      teamMemberRunForCard: async () => memberRun({ actorId: mia }), teamWorkspace: async () => ({ member: { id: memberId, displayName: 'Sam', role: 'owner' }, resultPickup: true, projects: [project] }) } });
    await f.openCard(shop);
    return fold(f).open;
  };
  expect([await at('adopted'), await at('declined')]).toEqual([false, true]);
});

it('opens what the agent left and leaves the folder to whose agent it was', async () => {
  const left = { runId: run, startedAt: observedAt, endedAt: observedAt, finished: true, edited: false, notes: { new: 'The shop opens.', use: '', checked: '', open: '' }, git: null };
  const trees = (f: Awaited<ReturnType<typeof open>>) => [...f.panel().querySelectorAll('button')].filter(item => item.textContent === 'Worktree öffnen').length;
  const own = await open({ studio: { teamMemberRunForCard: async () => memberRun(), teamRunHandoff: async () => left } });
  await own.openCard(shop);
  await vi.waitFor(() => expect(own.panel().querySelector('.run-handoff')?.textContent).toContain('The shop opens.'));
  expect([own.panel().querySelector<HTMLDetailsElement>('.run-handoff')!.open, trees(own)]).toEqual([true, 1]);
  const other = await open({ studio: { teamMemberRunForCard: async () => memberRun({ actorId: mia }), teamRunHandoff: async () => left } });
  await other.openCard(shop);
  expect(trees(other)).toBe(0);
});

it('unfolds the start for whoever comes to start, and only then', async () => {
  const host = document.createElement('div'), root = createRoot(host);
  onTestFinished(() => act(async () => root.unmount()));
  const show = (asked: object | null, working = false) => act(async () => root.render(<TeamStartArea working={working} folded={!working} asked={asked} run="Result">Form</TeamStartArea>));
  await show(null);
  expect(host.querySelector('details')!.open).toBe(false);
  await show({});
  expect(host.querySelector('details')!.open).toBe(true);
  await act(async () => host.querySelector<HTMLElement>('summary')!.click());
  expect(host.querySelector('details')!.open).toBe(false);
  const again = {};
  await show(again);
  expect(host.querySelector('details')!.open).toBe(true);
  await show(again, true);
  await show(again);
  expect(host.querySelector('details')!.open).toBe(false);
});

it.each([
  ['a failed run', { state: 'failed', exitCode: 1 }, {}],
  ['a run after which the card went on to the next phase', { phaseMove: { column: 'Fertig', movedAt: observedAt } }, {}],
  ['a step of a workflow that waits for its start', {}, { workflowStep: { workflowId: uuid(40), index: 1, name: 'Review' } }],
])('keeps the start in view after %s', async (_, change, more) => {
  const f = await open({ cards: [{ ...card(shop, 'Shop'), ...more }], studio: { teamMemberRunForCard: async () => memberRun(change) } });
  await f.openCard(shop);
  expect(fold(f).open).toBe(true);
  expect(fold(f).querySelector('summary')!.hidden).toBe(true);
});

it('shows only what goes on while the agent works', async () => {
  let agent!: (event: object) => void;
  const f = await open({ cards: [{ ...card(shop, 'Shop'), memberRun: { runId: run, actorId: memberId, actorName: 'Sam', state: 'running', updatedAt: observedAt, stopRequestedAt: null } }], studio: {
    teamMemberRunForCard: async () => memberRun({ state: 'running', exitCode: null, changedPaths: [] }),
    localTeamMemberActivity: async () => ({ [shop]: { actorId: memberId, runId: run, output: 'Reading the shop page.', state: '' } }),
    onTeamMemberWorkerEvent: (listener: typeof agent) => { agent = listener; return () => undefined; } } });
  await f.openCard(shop);
  expect(fold(f).hidden).toBe(true);
  expect(f.panel().querySelector('.remote-member-worker-output')!.textContent).toBe('Reading the shop page.');
  expect(f.panel().querySelector('.remote-member-worker-output')!.closest('[hidden]')).toBeNull();
});

const payment = { id: 'q1', text: 'How does one pay?', options: ['By card', 'By invoice'] };
it.each([
  ['while the agent works', { state: 'running', exitCode: null, changedPaths: [] }],
  ['after its run', {}],
])('keeps what the agent was told before the start readable %s', async (_, change) => {
  const f = await open({ studio: { teamCardReferences: async () => ({ projectId, items: [] }), teamMemberRunForCard: async () => memberRun(change),
    cardQuestions: async () => ({ cardId: shop, questions: [{ ...payment, answer: 'By card', answeredAt: observedAt }], unsure: false }) } });
  await f.openCard(shop);
  const told = () => [...f.panel().querySelectorAll('.card-question-notes')].filter(item => !item.closest('details:not([open]), [hidden]'));
  await vi.waitFor(() => expect(told().map(item => item.textContent)).toEqual([expect.stringContaining('How does one pay?By card')]));
  expect(told()[0]!.querySelector('button')).toBeNull();
  if (change.state) return;
  // Whoever starts another run can change it there, and it does not stand twice.
  await f.click(fold(f).querySelector('summary'));
  expect(told()).toHaveLength(1);
  expect(told()[0]!.querySelector('button')).not.toBeNull();
});

it('unfolds the start for a question that somebody who pressed start in the chat still has to answer', async () => {
  pressStartElsewhere(shop);
  const f = await open({ studio: { teamCardReferences: async () => ({ projectId, items: [] }), teamMemberRunForCard: async () => memberRun(),
    cardQuestions: async () => ({ cardId: shop, questions: [payment], unsure: false }) } });
  await f.openCard(shop);
  await vi.waitFor(() => expect(fold(f).open).toBe(true));
  expect(fold(f).querySelector('.start-questions')!.textContent).toContain('Nach deiner Antwort startet der Agent.');
});

it('says nothing about waiting to somebody who can neither see nor change anything there', async () => {
  const waits = (f: Awaited<ReturnType<typeof open>>) => f.panel().querySelector('.card-waits');
  const studio = { teamCardWaits: async () => ({ waits: [] }) };
  const reader = await open({ role: 'viewer', studio });
  await reader.openCard(shop);
  expect(waits(reader)).toBeNull();
});
