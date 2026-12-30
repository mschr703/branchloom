// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { TeamStartArea } from '../../src/renderer/components/TeamStartArea';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { linkedTeamReview } from '../../src/renderer/team-card-focus';
import { memberAgentPreferenceKey } from '../../src/renderer/member-agent-preference';
import { pressStartElsewhere } from '../../src/renderer/start-asker';
import { rememberSentResult } from '../../src/renderer/sent-results';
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

const transferId = uuid(81);
const handedOver = { transferId, runId: uuid(82), memberId: mia, receivedAt: '2026-12-22T09:00:00.000Z', decision: 'adopted' };
const prior = { manifest: { transferId, runId: handedOver.runId, memberId: mia, cardId: shop, workspaceId, projectId },
  decision: 'adopted', receivedAt: handedOver.receivedAt, state: 'quarantined', correction: true };
const toResult = (requestId = transferId) => ({ teamReviewFocus: linkedTeamReview(shop, requestId, 1) });
function correctionStudio(project: object = {}, role = 'owner') {
  return {
    teamWorkspace: async () => ({ member: member(memberId, 'Sam', role), resultPickup: true, memberCorrections: true,
      projects: [{ id: projectId, name: 'Shop', canReadCode: true, canStartAgent: true, ...project }] }),
    teamMemberRunForCard: async () => memberRun(),
    teamResults: vi.fn(async () => [prior]),
    openTeamResult: vi.fn(async (_input: unknown) => { throw Error('The run belongs to another project folder.'); }),
  };
}

it.each(['table', 'decisions'] as const)('opens the proposal from %s without hiding the member’s waiting delivery', async origin => {
  const studio = { ...correctionStudio({ canManageTask: true, canAcceptPlan: true }),
    pendingCardPlanningDecisions: async () => ({ items: [{ requestId: asked, cardId: shop, cardTitle: 'Shop',
      authorName: 'Mia', createdAt: observedAt, hasSource: false }], truncated: false }) };
  const lastResult = { ...handedOver, decision: null };
  const props = origin === 'table' ? {} : { teamReviewFocus: linkedTeamReview(shop, { proposalId: asked }, 7) };
  const f = await open({ layout: 'table', cards: [{ ...card(shop, 'Shop'), lastResult }], studio, props });
  if (origin === 'table') await f.click(f.find('1 Vorschlag prüfen', f.host));
  expect(f.active()).toContain('Prüfung');
  expect(f.tabs().map(item => item.textContent)).toContain('Änderungen');
  const notice = f.find('Ergebnis von Mia', f.sheet());
  expect(notice).toBeDefined();
  expect(studio.teamResults).not.toHaveBeenCalled();
  await f.click(notice);
  expect(f.active()).toBe('Änderungen');
  expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ cardId: shop, transferId }));
});

it('keeps the author’s own changes visible on a linked proposal without looking up an old transfer', async () => {
  const studio = correctionStudio();
  const f = await open({ cards: [{ ...card(shop, 'Shop'), lastMemberRun: { runId: run, actorId: memberId, actorName: 'Sam',
    state: 'succeeded', exitCode: 0, updatedAt: observedAt } }], studio,
    props: { teamReviewFocus: linkedTeamReview(shop, { proposalId: asked }, 3) } });
  expect(f.active()).toContain('Prüfung');
  expect(studio.teamResults).not.toHaveBeenCalled();
  await f.click(f.tabs().find(item => item.textContent === 'Änderungen'));
  expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ cardId: shop, runId: run }));
});

it.each(['handover', 'own run'] as const)('opens exactly the linked %s even when the ordinary priority differs', async kind => {
  const studio = correctionStudio(), onTeam = vi.fn();
  const receipt = kind === 'handover' ? handedOver : { ...handedOver, decision: null };
  const f = await open({ cards: [{ ...card(shop, 'Shop'), lastResult: receipt,
    lastMemberRun: { runId: run, actorId: memberId, actorName: 'Sam', state: 'succeeded', exitCode: 0, updatedAt: observedAt } }],
    studio, props: { ...toResult(kind === 'handover' ? transferId : run), onTeam } });
  const target = kind === 'handover' ? { transferId } : { runId: run };
  expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ workspaceId, projectId, cardId: shop, expectedMemberId: memberId, ...target }));
  for (const [input] of studio.openTeamResult.mock.calls) expect(input).toMatchObject(target);
  expect(onTeam).not.toHaveBeenCalled();
  await f.click(f.find('Team öffnen', f.panel()));
  expect(onTeam).toHaveBeenCalledExactlyOnceWith();
  expect(f.sheet()).toBeNull();
});

it('asks before sending the owner’s changes and opens only the returned transfer for a separate approval', async () => {
  const studio = correctionStudio({ canShareResult: true });
  const baseCommit = 'a'.repeat(40), headCommit = 'b'.repeat(40);
  const manifest = { protocolVersion: 1, workspaceId, projectId, transferId, memberId, deviceId: uuid(41),
    runId: run, cardId: shop, baseCommit, headCommit, bundleSha256: 'e'.repeat(64), changedPaths: ['src/shop.ts'],
    bundleBytes: 1200, createdAt: observedAt };
  const prepare = vi.fn(async () => manifest), adoptTeamResult = vi.fn(), testTeamResult = vi.fn();
  const send = vi.fn(async () => ({ manifest, state: 'quarantined', receivedAt: observedAt }));
  const f = await open({ studio: { ...studio,
    teamBoard: async () => ({ ...board, cards: [{ ...card(shop, 'Shop'),
      ...(send.mock.calls.length && { lastResult: { ...handedOver, runId: run, memberId, decision: null, receivedAt: observedAt } }) }] }),
    teamMemberRunForCard: async () => memberRun({ baseCommit, ownerCorrection: 'ready' }),
    previewTeamMemberResult: async () => ({ runId: run, cardId: shop, ownerCorrection: 'ready', baseCommit, headCommit,
      eligibleForContentReview: true, blockers: [] }),
    previewOwnResultDiff: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, from: baseCommit, open: null, fingerprint: 'one',
      scope: 'base', ignoreWhitespace: false, head: { commit: headCommit, subject: 'Shop', at: observedAt },
      files: [{ path: 'src/shop.ts', lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] }),
    prepareTeamMemberResultShare: prepare, sendTeamMemberResultShare: send, adoptTeamResult, testTeamResult,
  } });
  await f.openCard(shop);
  await f.click(f.find('Eigene Änderungen für das Team prüfen', f.sheet()));
  expect(studio.openTeamResult).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  await f.click(f.find('Zur Prüfung übertragen', f.panel()));
  expect(prepare).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId: shop, runId: run, confirmedHeadCommit: headCommit });
  expect(send).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId: shop, runId: run, transferId });
  expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ expectedMemberId: memberId, transferId }));
  for (const [input] of studio.openTeamResult.mock.calls) expect(input).not.toHaveProperty('runId');
  expect(adoptTeamResult).not.toHaveBeenCalled();
  expect(testTeamResult).not.toHaveBeenCalled();
});

async function olderContribution(options: { deferred?: boolean; owner?: boolean; pending?: boolean; card?: object; run?: object } = {}) {
  vi.useFakeTimers();
  onTestFinished(() => { vi.useRealTimers(); });
  const baseCommit = 'a'.repeat(40), headCommit = 'b'.repeat(40), commit = 'c'.repeat(40);
  const old = memberRun({ workspaceId, baseCommit, ...(options.owner ? { ownerCorrection: 'stale' } : { earlierCorrection: true }), ...options.run });
  const latest = { ...handedOver, runId: run, memberId, decision: null, outdated: true };
  const path = 'src/shop.ts';
  const ask = vi.fn(async (_input: unknown) => ({ text: 'Shop', characters: 4, missingCode: [], left: [], surplus: 0, attachments: 0, parts: [{ id: 'title', characters: 4 }],
    memberTask: 'checked-copy', replay: { status: 'ready', files: [{ path, before: 'team()', after: 'team(); mine()', combined: true }] } }));
  const start = vi.fn(async (_input: unknown) => ({ runId: uuid(95), state: 'succeeded', reportConfirmed: true }));
  const send = vi.fn(), adopt = vi.fn();
  const role = options.owner ? 'owner' : 'developer';
  const api = correctionStudio({ canShareResult: true }, role);
  localStorage.setItem(memberAgentPreferenceKey(workspaceId, projectId, memberId), uuid(12));
  const f = await open({ role, studio: { ...api,
    teamProjectMembers: async () => [{ ...member(memberId, 'Sam', role), canStartAgent: true }, member(mia, 'Mia', options.owner ? 'developer' : 'owner')],
    teamBoard: async () => ({ ...board, cards: [{ ...card(shop, 'Shop'), ...(options.deferred && { lastResult: latest }), ...options.card }, card(mail, 'Mail')] }),
    teamCardReferences: async () => ({ projectId, items: [] }),
    teamAgentSetup: async () => ({ kind: 'commit', revision: 3, canManage: !!options.owner, ready: true, checkoutPath: '/current', localCommit: commit, commit }),
    teamMemberRunForCard: async () => old,
    previewTeamMemberResult: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, changedPaths: [path], eligibleForContentReview: true, blockers: [] }),
    previewOwnResultDiff: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, from: baseCommit, open: null, fingerprint: 'one',
      scope: 'base', ignoreWhitespace: false, head: { commit: headCommit, subject: 'Shop', at: observedAt },
      files: [{ path, lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] }),
    pendingTeamMemberResultShare: async () => options.pending ? { ...latest, workspaceId, projectId, cardId: shop, deviceId: uuid(41) } : null,
    previewTeamMemberStart: ask, startTeamMemberAgent: start, sendTeamMemberResultShare: send, adoptTeamResult: adopt,
  } });
  await f.openCard(shop);
  const tab = f.tabs().find(item => item.textContent === 'Änderungen');
  if (tab) await f.click(tab);
  return { ...f, ask, start, send, adopt, compare: () => f.find('Auf neuem Stand vergleichen', f.panel()) };
}

it.each([{ owner: true }, { deferred: true }])('compares an older contribution from the card and starts only the separately confirmed copy %o', async options => {
  const f = await olderContribution(options);
  expect(f.compare()).toBeDefined();
  await f.click(f.compare());
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(f.panel().textContent).toContain('Mit Teamänderungen zusammengeführt');
  const request = { workspaceId, projectId, cardId: shop, expectedRevision: 2, expectedMemberId: memberId, agentId: uuid(12), replayRunId: run, replayOnly: true };
  expect(f.ask).toHaveBeenLastCalledWith(expect.objectContaining(request));
  expect(f.start).not.toHaveBeenCalled();
  expect(f.find('Ohne Agent auf aktuellen Stand bringen', f.panel())!.disabled).toBe(true);
  expect(f.panel().textContent).not.toContain('Der Agent bekommt');
  await f.click(f.panel().querySelector('.team-replay-start > label input'));
  await f.click(f.find('Ohne Agent auf aktuellen Stand bringen', f.panel()));
  expect(f.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ ...request, expectedMemberTask: 'checked-copy' }));
  expect(f.send).not.toHaveBeenCalled();
  expect(f.adopt).not.toHaveBeenCalled();
});

it('requests a fresh comparison before separately launching an agent for an older contribution', async () => {
  const f = await olderContribution({ deferred: true });
  await f.click(f.compare());
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  await f.click(f.panel().querySelector('.team-replay-start > label input'));
  await f.click(f.panel().querySelector('.team-replay-start > div > label input'));
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(f.ask.mock.lastCall?.[0]).not.toHaveProperty('replayOnly');
  expect(f.find('Agent in neuer Kopie starten', f.panel())!.disabled).toBe(true);
  await f.click(f.panel().querySelector('.team-replay-start > label input'));
  await f.click(f.find('Agent in neuer Kopie starten', f.panel()));
  expect(f.start).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ replayRunId: run, expectedMemberTask: 'checked-copy' }));
  expect(f.start.mock.lastCall?.[0]).not.toHaveProperty('replayOnly');
  expect(f.send).not.toHaveBeenCalled();
  expect(f.adopt).not.toHaveBeenCalled();
});

const priorRun = { runId: uuid(98), baseCommit: 'a'.repeat(40), changedPaths: ['src/shop.ts'], state: 'succeeded', exitCode: 0 };
it.each(['failed', 'cancelled', 'expired'])('reopens the previous contribution for a fresh comparison after a %s attempt', async state => {
  const f = await olderContribution({ owner: state === 'cancelled', run: { state, exitCode: null, changedPaths: [],
    ownerCorrection: undefined, earlierCorrection: undefined, replaySource: priorRun } });
  const retry = () => f.find('Vorherigen Beitrag erneut vergleichen', f.panel());
  expect(retry()).toBeDefined();
  await f.click(retry());
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(f.ask).toHaveBeenLastCalledWith(expect.objectContaining({ replayRunId: priorRun.runId, replayOnly: true }));
  await f.click(f.panel().querySelector('.team-replay-start > label input'));
  await f.click(f.find('Vergleich abbrechen', f.panel()));
  await f.click(retry());
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  expect(f.find('Ohne Agent auf aktuellen Stand bringen', f.panel())!.disabled).toBe(true);
  expect(f.start).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
  expect(f.adopt).not.toHaveBeenCalled();
});

it.each([{ actorId: mia }, { readOnly: true }, { exitCode: 1 }, { replaySource: { ...priorRun, runId: run } }])(
  'hides retry for an invalid previous contribution %o', async invalid => {
    const f = await olderContribution({ run: { state: 'failed', exitCode: null, changedPaths: [], replaySource: priorRun, ...invalid } });
    expect(f.find('Vorherigen Beitrag erneut vergleichen', f.panel())).toBeUndefined();
    expect(f.start).not.toHaveBeenCalled();
  });

it('labels a local contribution without attributing it to a model', async () => {
  const f = await olderContribution({ run: { replayOnly: true } });
  const summary = f.sheet().querySelector('.team-member-run-summary');
  expect(summary?.textContent).toContain('Ohne KI auf den Teamstand gebracht');
  expect(summary?.textContent).not.toContain('Der Agent');
});

it('can leave an older contribution untouched and return to Changes', async () => {
  const f = await olderContribution({});
  await f.click(f.compare());
  await f.click(f.find('Vergleich abbrechen', f.panel()));
  expect(f.active()).toBe('Änderungen');
  expect(f.start).not.toHaveBeenCalled();
  expect(f.send).not.toHaveBeenCalled();
  expect(f.adopt).not.toHaveBeenCalled();
});

it.each([{ pending: true }, { run: { readOnly: true } }, { card: { workflowBound: true } },
  { run: { actorId: mia } }, { card: { base: { branch: 'other', commit: 'a'.repeat(40), by: memberId, at: observedAt } } }])(
  'hides replay for a protected older contribution %o', async options => {
    const f = await olderContribution(options);
    expect(f.compare()).toBeUndefined();
    expect(f.start).not.toHaveBeenCalled();
  });

it('preserves a stale owner run without taking it into the new folder', async () => {
  const studio = correctionStudio({ canShareResult: true }), onTeam = vi.fn(), openTeamMemberWorktree = vi.fn(async () => '/old');
  const prepare = vi.fn(), send = vi.fn();
  const f = await open({ props: { ...toResult(run), onTeam }, studio: { ...studio,
    teamMemberRunForCard: async () => memberRun({ ownerCorrection: 'stale' }),
    previewTeamMemberResult: async () => { throw Error('The run belongs to another project folder.'); },
    prepareTeamMemberResultShare: prepare, sendTeamMemberResultShare: send, openTeamMemberWorktree,
  } });
  expect(f.panel().textContent).toContain('Starte die Karte dann erneut');
  await f.click(f.find('Ordner dieses Laufs öffnen', f.panel()));
  expect(openTeamMemberWorktree).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, cardId: shop, runId: run });
  await f.click(f.find('Team öffnen', f.panel()));
  expect(onTeam).toHaveBeenCalledTimes(1);
  expect(studio.openTeamResult).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it.each(['stale', 'newer transfer', 'archived'] as const)('opens the exact own receipt from decisions after a restart (%s)', async kind => {
  const studio = correctionStudio({ canShareResult: true });
  const receipt = { ...handedOver, memberId, runId: run, decision: null };
  const cards = kind === 'archived' ? [] : [{ ...card(shop, 'Shop'), lastResult: kind === 'stale' ? receipt : { ...handedOver, transferId: uuid(84) } }];
  const teamResults = vi.fn(async () => [{ ...prior, manifest: { ...prior.manifest, memberId, runId: run } }]);
  const previewTeamMemberResult = vi.fn(), sendTeamMemberResultShare = vi.fn();
  await open({ cards, props: toResult(), studio: { ...studio, teamResults,
    teamMemberRunForCard: async () => memberRun({ ownerCorrection: 'stale' }),
    previewTeamMemberResult, sendTeamMemberResultShare,
  } });
  expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ cardId: shop, expectedMemberId: memberId, transferId }));
  for (const [input] of studio.openTeamResult.mock.calls) expect(input).not.toHaveProperty('runId');
  expect(previewTeamMemberResult).not.toHaveBeenCalled();
  expect(sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it('shows the received older version on its author’s card without offering another send', async () => {
  const prepareTeamMemberResultShare = vi.fn(), sendTeamMemberResultShare = vi.fn();
  const lastResult = { ...handedOver, runId: run, memberId, decision: null, outdated: true };
  const f = await open({ role: 'developer', cards: [{ ...card(shop, 'Shop'), lastResult }], studio: {
    ...correctionStudio({ canShareResult: true }, 'developer'),
    teamProjectMembers: async () => [member(memberId, 'Sam', 'developer'), member(mia, 'Mia', 'owner')],
    previewTeamMemberResult: async () => { throw Error('This member result is unavailable on this device.'); },
    prepareTeamMemberResultShare, sendTeamMemberResultShare,
  } });
  await f.openCard(shop);
  expect(f.sheet().querySelector('.own-result-notice')?.textContent).toContain('älteren Teamstand');
  await f.click(f.find('Ergebnis ansehen', f.sheet()));
  expect(f.panel().textContent).toContain('Team → Mitglieder');
  expect(f.find('An Mia senden', f.panel())).toBeUndefined();
  expect(f.find('Nicht übernehmen', f.panel())).toBeUndefined();
  expect(prepareTeamMemberResultShare).not.toHaveBeenCalled();
  expect(sendTeamMemberResultShare).not.toHaveBeenCalled();
});

it.each(['current', 'behind a newer result'] as const)('shows a deferred transfer for exactly the linked version (%s)', async kind => {
  const studio = correctionStudio();
  const earlier = { ...prior, decision: null, outdated: true };
  const lastResult = kind === 'current' ? { ...handedOver, decision: null, outdated: true }
    : { ...handedOver, transferId: uuid(84), runId: uuid(85), decision: null };
  const teamResults = vi.fn(async () => [earlier]);
  const declineTeamResult = vi.fn(), adoptTeamResult = vi.fn();
  const f = await open({ cards: [{ ...card(shop, 'Shop'), lastResult }], props: toResult(),
    studio: { ...studio, teamResults, declineTeamResult, adoptTeamResult } });
  expect(f.panel().textContent).toContain('Klärt im Kartengespräch');
  expect(f.sheet().querySelector('.own-result-notice')?.textContent).toContain('Abgleich nötig');
  if (kind === 'current') {
    const tile = f.host.querySelector('[data-card-id="' + shop + '"] .task-card');
    expect(tile?.textContent).toContain('auf älterem Stand');
    expect(tile?.textContent).not.toContain('wartet auf dich');
    expect(tile?.querySelector('[data-waits-for-you]')).toBeNull();
    expect(teamResults).not.toHaveBeenCalled();
  } else expect(teamResults).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId });
  await f.click(f.find('Nicht übernehmen', f.panel()));
  expect(f.find('Ablehnung bestätigen', f.panel())?.disabled).toBe(true);
  await f.click(f.find('Abbrechen', f.panel()));
  expect(declineTeamResult).not.toHaveBeenCalled();
  expect(studio.openTeamResult).not.toHaveBeenCalled();
  expect(adoptTeamResult).not.toHaveBeenCalled();
});

it('does not make a deferred result actionable through an archive link', async () => {
  const studio = correctionStudio(), declineTeamResult = vi.fn();
  const teamResults = vi.fn(async () => [{ ...prior, decision: null, outdated: true }]);
  const f = await open({ cards: [], props: toResult(), studio: { ...studio, teamResults, declineTeamResult } });
  expect(f.host.textContent).not.toContain('Nicht übernehmen');
  expect(studio.openTeamResult).not.toHaveBeenCalled();
  expect(declineTeamResult).not.toHaveBeenCalled();
});

it.each(['archived', 'newer handover'] as const)('resolves an adopted correction by its exact decision when the card has a %s', async kind => {
  const studio = correctionStudio();
  const cards = kind === 'archived' ? [] : [{ ...card(shop, 'Shop'), lastResult: { ...handedOver, transferId: uuid(84), runId: uuid(85), decision: null } }];
  const f = await open({ cards, props: toResult(), studio });
  expect(studio.teamResults).toHaveBeenCalledExactlyOnceWith({ workspaceId, projectId, expectedMemberId: memberId });
  expect(studio.openTeamResult).toHaveBeenCalledWith(expect.objectContaining({ cardId: shop, expectedMemberId: memberId, transferId }));
  for (const [input] of studio.openTeamResult.mock.calls) expect(input).toMatchObject({ transferId });
  if (kind === 'archived') {
    expect(f.sheet().querySelector('[role="tab"]')).toBeNull();
    expect(f.sheet().querySelector('.remote-member-worker')).toBeNull();
    expect(f.teamCardDescription).not.toHaveBeenCalled();
    expect(f.moveTeamCard).not.toHaveBeenCalled();
  }
});

it.each(['disabled project', 'code locked', 'different owner', 'other card', 'undecided', 'no longer available'] as const)(
  'does not substitute any files for an unavailable result link (%s)', async kind => {
    const studio = correctionStudio({ archived: kind === 'disabled project', canReadCode: kind !== 'code locked' },
      kind === 'different owner' ? 'developer' : 'owner');
    const teamResults = vi.fn(async () => [{ ...prior, decision: kind === 'undecided' ? null : 'adopted', missing: kind === 'no longer available',
      manifest: { ...prior.manifest, cardId: kind === 'other card' ? price : shop } }]);
    const exact = ['disabled project', 'code locked', 'different owner'].includes(kind);
    const f = await open({ cards: [{ ...card(shop, 'Shop'), lastResult: exact ? handedOver : { ...handedOver, transferId: uuid(84) } }],
      studio: { ...studio, teamResults }, props: toResult() });
    expect(studio.openTeamResult).not.toHaveBeenCalled();
    if (exact) expect(teamResults).not.toHaveBeenCalled();
    else {
      expect(f.active()).toBe('Details');
      expect(f.sheet().textContent).toContain('Dieses Ergebnis ist nicht mehr verfügbar.');
    }
    expect(f.tabs().map(tab => tab.textContent)).not.toContain('Änderungen');
  });

it('offers the team from an unset project on a card without choosing a directory or starting anything', async () => {
  const onTeam = vi.fn(), chooseTeamAgentFolder = vi.fn(), startTeamMemberAgent = vi.fn();
  const f = await open({ props: { onTeam }, studio: { chooseTeamAgentFolder, startTeamMemberAgent,
    teamAgentSetup: async () => ({ kind: 'unset', revision: 0, canManage: false, ready: false, checkoutPath: null }) } });
  await f.openCard(shop);
  expect(onTeam).not.toHaveBeenCalled();
  await f.click(f.find('Team öffnen', f.panel()));
  expect(onTeam).toHaveBeenCalledExactlyOnceWith();
  expect(f.sheet()).toBeNull();
  expect(chooseTeamAgentFolder).not.toHaveBeenCalled();
  expect(startTeamMemberAgent).not.toHaveBeenCalled();
});

it.each([
  ['standalone', 'Prüfe, welche Dateien du an Mia sendest.'],
  ['group', 'Prüft diese Änderung zusammen mit den anderen Karten der Gruppe.'],
  ['repository', 'Stimmt diese Änderung im verknüpften Repository ab.'],
  ['branch', 'Diese Karte hat einen eigenen Branch. Prüft die Änderungen dort.'],
  ['read-only', 'Dieser Lauf durfte nur lesen. Teile seine Hinweise im Kartengespräch.'],
  ['legacy', 'Passt alles? Dann geht das Ergebnis jetzt an Mia.'],
] as const)('uses the right result handover for a %s card', async (kind, message) => {
  const grouped = kind === 'group', connected = kind === 'repository';
  const baseCommit = 'a'.repeat(40), headCommit = 'b'.repeat(40);
  const prepare = vi.fn(), send = vi.fn();
  const f = await open({ role: 'developer', studio: {
    teamBoard: async () => ({ ...board, repositoryBases: connected, cards: [{ ...card(shop, 'Shop'),
      workflowBound: true, ...(grouped && { coordination: { id: uuid(20), openQuestions: 0, stale: false } }) }] }),
    teamWorkspace: async () => ({ member: member(memberId, 'Sam', 'developer'), resultPickup: true,
      ...(kind !== 'legacy' && { memberCorrections: true }),
      projects: [{ id: projectId, name: 'Shop', canEditDraft: true, canStartAgent: true, canShareResult: true }] }),
    teamProjectMembers: async () => [member(memberId, 'Sam', 'developer'), member(mia, 'Mia', 'owner')],
    teamMemberRunForCard: async () => memberRun({ baseCommit, ...(kind === 'branch' && { baseBranch: 'design' }),
      ...(kind === 'read-only' && { readOnly: true }) }),
    previewTeamMemberResult: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, eligibleForContentReview: true, blockers: [] }),
    previewOwnResultDiff: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, from: baseCommit, fingerprint: 'one',
      scope: 'base', ignoreWhitespace: false, head: { commit: headCommit, subject: 'Shop', at: observedAt },
      files: [{ path: 'src/shop.ts', lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] }),
    prepareTeamMemberResultShare: prepare, sendTeamMemberResultShare: send,
  } });
  await f.openCard(shop);
  await f.click(f.find('Ergebnis ansehen', f.sheet()));
  expect(f.panel().textContent).toContain(message);
  expect(Boolean(f.find('An Mia senden', f.panel()))).toBe(kind === 'standalone' || kind === 'legacy');
  if (grouped) {
    await f.click(f.find('Zur gemeinsamen Prüfung', f.panel()));
    expect(f.panel().querySelector('.remote-card-evidence')).not.toBeNull();
  }
  expect(prepare).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
});

it.each(['available', 'received', 'revoked'])('checks the focused board and permission again before replacing a withdrawn handover (%s)', async (state) => {
  const priorAt = '2026-12-22T09:59:30.000Z', updatedAt = '2026-12-22T09:59:00.000Z';
  const baseCommit = 'a'.repeat(40), headCommit = 'b'.repeat(40), transferId = uuid(52);
  const manifest = { protocolVersion: 1, workspaceId, projectId, transferId, memberId, deviceId: uuid(41),
    runId: run, cardId: shop, baseCommit, headCommit, bundleSha256: 'e'.repeat(64), changedPaths: ['src/shop.ts'],
    bundleBytes: 1200, createdAt: '2026-12-22T10:00:30.000Z' };
  const prepare = vi.fn(async () => manifest);
  const send = vi.fn(async () => ({ manifest, state: 'quarantined', receivedAt: '2026-12-22T10:01:00.000Z' }));
  const earlier = { transferId: uuid(30), runId: uuid(31), memberId, receivedAt: '2026-12-22T09:55:00.000Z', decision: 'declined' };
  const replacement = { transferId: uuid(53), runId: run, memberId, receivedAt: '2026-12-22T09:59:45.000Z', decision: null };
  let confirming = false;
  const teamBoard = vi.fn(async () => ({ ...board, cards: [{ ...card(shop, 'Shop'),
    lastMemberRun: { runId: run, cardId: shop, actorId: memberId, actorName: 'Sam', updatedAt, state: 'succeeded', exitCode: 0 },
    lastResult: confirming && state === 'received' ? replacement : earlier }] }));
  rememberSentResult(run, priorAt);
  const f = await open({ role: 'developer', studio: {
    teamBoard, teamWorkspace: async () => ({ member: member(memberId, 'Sam', 'developer'), resultPickup: true, memberCorrections: true,
      projects: [{ id: projectId, name: 'Shop', canEditDraft: true, canStartAgent: true, canShareResult: !confirming || state !== 'revoked' }] }),
    teamProjectMembers: async () => [member(memberId, 'Sam', 'developer'), member(mia, 'Mia', 'owner')],
    teamMemberRunForCard: async () => memberRun({ baseCommit, updatedAt }),
    previewTeamMemberResult: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, eligibleForContentReview: true, blockers: [] }),
    previewOwnResultDiff: async () => ({ runId: run, cardId: shop, baseCommit, headCommit, from: baseCommit, fingerprint: 'one',
      scope: 'base', ignoreWhitespace: false, head: { commit: headCommit, subject: 'Shop', at: observedAt },
      files: [{ path: 'src/shop.ts', lines: [], status: 'added', added: 1, removed: 0, binary: false, hidden: 0 }] }),
    prepareTeamMemberResultShare: prepare, sendTeamMemberResultShare: send,
  } });
  await f.openCard(shop);
  expect(f.sheet().textContent).toContain('Die frühere Sendung ist nicht mehr verfügbar.');
  await f.click(f.find('Ergebnis ansehen', f.sheet()));
  await f.click(f.find('Erneut prüfen', f.panel()));
  expect(prepare).not.toHaveBeenCalled();
  teamBoard.mockClear();
  confirming = true;
  await f.click(f.find('Erneut an Mia senden', f.panel()));
  expect(teamBoard).toHaveBeenCalledWith({ workspaceId, projectId, focusCardId: shop, expectedMemberId: memberId });
  expect(prepare).toHaveBeenCalledTimes(state === 'available' ? 1 : 0);
  expect(send).toHaveBeenCalledTimes(state === 'available' ? 1 : 0);
  if (state === 'available') expect(send).toHaveBeenCalledWith({ workspaceId, projectId, cardId: shop, runId: run, transferId });
  if (state === 'revoked') expect(f.panel().textContent).toContain('Du darfst hier noch keine Ergebnisse senden.');
  else expect(f.panel().textContent).toContain('Ergebnis an Mia gesendet');
});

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
