// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import type { KnowledgeCard, KnowledgeRequest } from '../../src/shared/card-knowledge';
import { RUN_KNOWLEDGE_STALE, type RunKnowledge, type RunKnowledgeItem, type RunKnowledgeRequest } from '../../src/shared/run-knowledge';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const uuid = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
const [projectId, workspaceId, memberId, todo, rules, coin, shop, codex, till] = [1, 2, 3, 4, 5, 6, 7, 9, 10].map(uuid) as [string, string, string, string, string, string, string, string, string];
const stamp = '2026-01-01T12:00:00.000Z';
const card = (id: string, title: string) => ({ id, columnId: todo, title, priority: 'none', runningSince: null, revision: 0, assigneeMemberId: null });
const board = { projectName: 'Automatenstadt', observedAt: stamp, queueState: 'off', projectPauseState: 'active', truncated: false, supportsBoardChanges: true,
  columns: [{ id: todo, name: 'To Do', startsAgent: false }, { id: uuid(8), name: 'Später', startsAgent: false }],
  cards: [card(rules, 'Regeln'), card(coin, 'Münze'), card(shop, 'Shop'), card(till, 'Kasse')] };
const offer = (id: string, title: string, more: Partial<RunKnowledgeItem> = {}): RunKnowledgeItem =>
  ({ id, stamp: 'release-' + id, title, text: 'Text zu ' + title, truncated: false, releasedAt: stamp, reason: 'words', ...more });

async function open({ role = 'owner', offers = [offer(coin, 'Münze'), offer(rules, 'Regeln', { reason: 'label', truncated: true })] as RunKnowledgeItem[] | null,
  readable = true, accept = true, old = false, released = false, blocked = 0, limited = false } = {}) {
  let items = offers, fail = false, startError = '', offline = false, revision = 0, run: unknown = null;
  let hold: Promise<void> | undefined;
  const manager = role !== 'developer', states: Record<string, Partial<KnowledgeCard>> = {};
  const finds: RunKnowledgeRequest[] = [], changes: KnowledgeRequest[] = [];
  const teamRunKnowledge = vi.fn(async ({ request }: { request: RunKnowledgeRequest }): Promise<RunKnowledge | undefined> => {
    finds.push(request);
    if (fail) throw Error('offline');
    if (!items) return undefined;
    if (hold) await hold;
    const kept = items.filter(item => request.keep.includes(item.id)).map(item => ({ ...item, reason: 'chosen' as const }));
    return { projectId, cardId: request.cardId, total: items.length, blocked, limited,
      items: [...kept, ...items.filter(item => !request.keep.includes(item.id) && item.title.includes(request.query))] };
  });
  const cardKnowledge = vi.fn(async ({ request }: { request: KnowledgeRequest }) => {
    if (old) return undefined;
    if (request.action !== 'knowledge') { changes.push(request);
      for (const { id } of request.cards) states[id] = request.action === 'release' ? { state: 'released', releasedAt: stamp } : {}; }
    return { projectId, cards: (request.action === 'knowledge' ? request.cardIds : request.cards.map(item => item.id)).map((id): KnowledgeCard => ({ id, stamp: 'state-' + id,
      title: board.cards.find(item => item.id === id)!.title, state: 'open', releasedAt: null, text: readable ? 'Text' : null, truncated: false, ...(released && { state: 'released', releasedAt: stamp }), ...states[id] })) };
  });
  const startTeamMemberAgent = vi.fn(async (_: Record<string, unknown>) => {
    if (startError) throw Error(startError);
    if (hold) await hold;
    return { runId: uuid(99), state: 'succeeded', reportConfirmed: true };
  });
  const none = vi.fn().mockResolvedValue(null);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { teamRunKnowledge, cardKnowledge, startTeamMemberAgent, moveTeamCard: vi.fn(), changeTeamBoard: vi.fn(),
    teamCardReferences: async () => ({ projectId, items: [rules, coin].map(id => ({ id, title: id, columnName: 'To Do', stamp: 'marker-' + id })) }),
    teamBoard: async () => { if (offline) throw Error('Coordinator is unavailable.'); return { ...structuredClone(board), cards: board.cards.map(item => ({ ...item, revision })) }; }, teamMemberRunEvents: async () => ({ events: [], hasMore: false }),
    teamWorkspace: async () => ({ member: { id: memberId, displayName: 'Sam', role }, projects: [{ id: projectId, name: 'Automatenstadt',
      canEditDraft: false, canManageTask: manager, canStartAgent: true, canShareResult: false, canProposePlan: manager, canAcceptPlan: manager && accept }] }),
    teamProjectMembers: async () => [], teamMemberCheckout: async () => 'C:\\synthetic',
    agents: async () => [{ id: codex, name: 'Local Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
    pendingCardPlanningDecisions: async () => ({ items: [], truncated: false }), teamCardPlanningRequests: async () => [],
    teamWhiteboard: async () => ({ projectId, revision: 0, nodes: [], edges: [] }), localTeamMemberActivity: async () => ({}),
    teamMemberRunForCard: async () => run, pendingTeamMemberReportForCard: none, teamMemberRunCollisions: none, pendingTeamCardCreate: none,
    pendingTeamMemberResultShare: none, teamConnections: async () => [], onTeamMemberWorkerEvent: () => () => undefined });
  const show = HTMLDialogElement.prototype.showModal, close = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; this.dispatchEvent(new Event('close')); };
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove(); localStorage.clear(); vi.unstubAllGlobals();
    HTMLDialogElement.prototype.showModal = show; HTMLDialogElement.prototype.close = close;
  });
  await act(async () => { root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Automatenstadt"
    onTeam={() => undefined} language="de" />); });
  const find = (label: string, scope: ParentNode = document) =>
    [...scope.querySelectorAll<HTMLButtonElement>('button')].find(item => item.textContent?.trim() === label);
  const picker = () => host.querySelector<HTMLDetailsElement>('.card-memory-picker');
  return { host, find, picker, finds, changes, startTeamMemberAgent, cardKnowledge,
    refresh: async (next: { offline?: boolean; revision?: number }) => {
      ({ offline = offline, revision = revision } = next);
      await act(async () => { find('Aktualisieren', host)!.click(); });
    },
    setRun(next: unknown) { run = next; },
    pass() { hold = undefined; },
    wait() { let go!: () => void; hold = new Promise(resolve => { go = resolve; }); return () => act(async () => { hold = undefined; go(); }); },
    set(next: RunKnowledgeItem[] | null) { items = next; }, setFail(next: boolean) { fail = next; }, setStartError(next: string) { startError = next; },
    dialog: () => document.querySelector<HTMLDialogElement>('dialog.card-reference')!,
    click: (label: string, scope?: ParentNode) => act(async () => { find(label, scope)!.click(); }),
    card: async (id: string) => {
      await act(async () => { host.querySelector<HTMLButtonElement>(`.board-card-wrap[data-card-id="${id}"] .task-card`)!.click(); });
      const agents = host.querySelector<HTMLSelectElement>('.remote-member-worker-agent select');
      if (agents) await act(async () => { agents.value = codex; agents.dispatchEvent(new Event('change', { bubbles: true })); });
    },
    box: (title: string) => [...picker()!.querySelectorAll('label')].find(item => item.textContent!.includes('Text zu ' + title))?.querySelector('input'),
    choose: (title: string) => act(async () => { [...picker()!.querySelectorAll('label')].find(item => item.textContent!.includes('Text zu ' + title))!.querySelector('input')!.click(); }),
    search: async (text: string) => {
      const input = picker()!.querySelector<HTMLInputElement>('input[type=search]')!;
      await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text); input.dispatchEvent(new Event('input', { bubbles: true })); });
      await act(async () => { input.form!.requestSubmit(); });
    },
    start: () => act(async () => { host.querySelector<HTMLButtonElement>('.remote-member-worker-actions .primary-button')!.click(); }),
    sent: () => startTeamMemberAgent.mock.calls.at(-1)![0].knowledge };
}

it('starts without project knowledge until a member chooses it, and then sends only the choice', async () => {
  const f = await open({ role: 'developer' });
  await f.card(shop);
  expect(f.finds).toEqual([{ projectId, action: 'find', cardId: shop, query: '', keep: [] }]);
  expect(f.picker()!.open).toBe(false);
  expect(f.picker()!.querySelector('summary')!.textContent).toContain('Vorschläge: 2');
  expect(f.picker()!.textContent).toContain('Gemeinsames Schlagwort');
  expect(f.picker()!.textContent).toContain('Gekürzt. Ein Agent bekommt nur diesen Teil.');
  await f.start();
  expect(f.startTeamMemberAgent.mock.calls[0]![0]).not.toHaveProperty('knowledge');
  await f.choose('Münze');
  expect(f.picker()!.querySelector('summary')!.textContent).toContain('Ausgewählt: 1');
  await f.start();
  expect(f.sent()).toEqual([{ id: coin, stamp: 'release-' + coin }]);
});

it('keeps a choice while searching on and stops at three', async () => {
  const names = ['Eins', 'Zwei', 'Drei', 'Vier'], f = await open({ offers: names.map((name, index) => offer(uuid(20 + index), name)) });
  await f.card(shop);
  await f.choose('Eins');
  await f.search('Zwei');
  expect(f.finds.at(-1)).toMatchObject({ query: 'Zwei', keep: [uuid(20)] });
  expect(f.box('Eins')!.checked).toBe(true);
  expect(f.box('Drei')).toBeUndefined();
  await f.choose('Zwei');
  await f.click('Zurück zu Vorschlägen');
  await f.choose('Drei');
  expect(f.box('Vier')!.disabled).toBe(true);
  expect(f.picker()!.textContent).toContain('Mehr als drei gehen nicht.');
  await f.choose('Eins');
  expect(f.box('Vier')!.disabled).toBe(false);
  await f.start();
  expect(f.sent()).toEqual([uuid(21), uuid(22)].map(id => ({ id, stamp: 'release-' + id })));
});

it('keeps the keyboard in the search and ignores an answer to an earlier search', async () => {
  const names = ['Eins', 'Zwei'], f = await open({ offers: names.map((name, index) => offer(uuid(20 + index), name)) });
  await f.card(shop);
  const go = f.wait();
  await f.search('Zwei');
  const late = f.finds.length;
  f.pass();
  await f.click('Zurück zu Vorschlägen');
  expect(document.activeElement).toBe(f.picker()!.querySelector('input[type=search]'));
  expect(f.finds).toHaveLength(late + 1);
  await go();
  expect(f.box('Eins')).toBeTruthy();
  f.setFail(true);
  await f.search('Eins');
  f.setFail(false);
  f.find('Erneut versuchen', f.picker()!)!.focus();
  await f.click('Erneut versuchen', f.picker()!);
  expect(document.activeElement).toBe(f.picker()!.querySelector('input[type=search]'));
});

it('asks again after the task changed, locks the choice during a start and hides it without a connection', async () => {
  const f = await open();
  await f.card(shop);
  await f.choose('Münze');
  await f.refresh({ revision: 1 });
  expect(f.finds.at(-1)).toMatchObject({ keep: [coin] });
  expect(f.finds).toHaveLength(2);
  const go = f.wait();
  await f.start();
  expect(f.box('Münze')!.disabled).toBe(true);
  f.setRun({ id: uuid(99), workspaceId, projectId, cardId: shop, actorId: memberId, deviceId: uuid(98), mutationId: uuid(97), cardRevision: 1, baseCommit: 'a'.repeat(40),
    cardTitle: 'Shop', state: 'succeeded', createdAt: stamp, expiresAt: stamp, updatedAt: stamp, exitCode: 0, stopRequestedAt: null, changedPaths: [] });
  await go();
  // The choice was for this run. The next one starts empty.
  expect(f.box('Münze')).toMatchObject({ checked: false, disabled: false });
  await f.refresh({ offline: true });
  expect(f.host.querySelector('.remote-member-worker')).not.toBeNull();
  expect(f.picker()).toBeNull();
});

it('keeps the choice for a run while the team server does not answer for a moment', async () => {
  const f = await open();
  await f.card(shop);
  await f.choose('Münze');
  const asked = f.finds.length;
  await f.refresh({ offline: true });
  expect(f.picker()).toBeNull();
  expect(f.finds).toHaveLength(asked);
  await f.refresh({ offline: false });
  expect(f.finds.slice(asked)).toEqual([{ projectId, action: 'find', cardId: shop, query: '', keep: [coin] }]);
  expect(f.picker()!.querySelector('summary')!.textContent).toContain('Ausgewählt: 1');
  expect(f.box('Münze')!.checked).toBe(true);
  await f.start();
  expect(f.sent()).toEqual([{ id: coin, stamp: 'release-' + coin }]);
});

it('drops a choice whose release has ended and says so before the next start', async () => {
  const f = await open();
  await f.card(shop);
  await f.choose('Münze'); await f.choose('Regeln');
  f.set([offer(coin, 'Münze', { stamp: 'fresh' }), offer(rules, 'Regeln')]);
  f.setStartError(RUN_KNOWLEDGE_STALE);
  await f.start();
  expect(f.host.querySelector('.remote-member-worker')!.textContent).toContain('Das gewählte Projektwissen hat sich geändert. Es wurde nichts gestartet.');
  expect(f.finds.at(-1)).toMatchObject({ keep: [coin, rules] });
  expect(f.box('Münze')!.checked).toBe(false);
  expect(f.box('Regeln')!.checked).toBe(true);
  expect(f.picker()!.querySelector('[role=status][data-dropped]')?.textContent).toBe('Nicht mehr freigegeben oder geändert: Münze. Wähle neu.');
  f.setStartError('');
  await f.start();
  expect(f.sent()).toEqual([{ id: rules, stamp: 'release-' + rules }]);
  await f.choose('Münze');
  expect(f.picker()!.querySelector('[data-dropped]')).toBeNull();
});

it('forgets the choice with the card and stays out of the way without released knowledge', async () => {
  const f = await open();
  await f.card(shop);
  await f.choose('Münze');
  await f.card(till);
  expect(f.box('Münze')!.checked).toBe(false);
  await f.choose('Münze');
  await f.card(coin);
  // A reference is never started, so it is offered nothing.
  expect(f.picker()).toBeNull();
  await f.card(shop);
  expect(f.box('Münze')!.checked).toBe(false);
  await f.start();
  expect(f.startTeamMemberAgent.mock.calls.at(-1)![0]).not.toHaveProperty('knowledge');
  for (const nothing of [[], null]) {
    const empty = await open({ offers: nothing });
    await empty.card(shop);
    expect(empty.picker()).toBeNull();
    expect(empty.host.querySelector('.remote-member-worker-actions .primary-button')).not.toBeNull();
  }
});

it('offers no text that no longer fits and names what it leaves out', async () => {
  // Quotation marks take twice their room in the lines for the agent.
  const f = await open({ offers: ['Eins', 'Zwei', 'Drei'].map((name, index) => offer(uuid(20 + index), name, { text: 'Text zu ' + name + '"'.repeat(530) })), blocked: 2, limited: true });
  await f.card(shop);
  await f.choose('Eins');
  expect(f.picker()!.textContent).not.toContain('Mit der bisherigen Auswahl zu lang.');
  await f.choose('Zwei');
  expect(f.box('Drei')!.disabled).toBe(true);
  expect(f.picker()!.textContent).toContain('Mit der bisherigen Auswahl zu lang.');
  expect(f.picker()!.textContent).toContain('Wegen möglicher Zugangsdaten oder privater Pfade ausgelassen: 2');
  expect(f.picker()!.textContent).toContain('Es gibt weitere Treffer. Suche genauer.');
});

it('says when the suggestions cannot be read and still lets the agent start', async () => {
  const f = await open();
  f.setFail(true);
  await f.card(shop);
  expect(f.picker()!.querySelector('[role=alert]')?.textContent).toContain('Projektwissen konnte nicht geladen werden.');
  f.setFail(false);
  await f.click('Erneut versuchen', f.picker()!);
  expect(f.box('Münze')).toBeTruthy();
  await f.start();
  expect(f.startTeamMemberAgent).toHaveBeenCalledTimes(1);
});

it('lets an owner release an opened reference of the team and shows others only the state', async () => {
  const f = await open();
  await f.card(rules);
  const notice = () => f.host.querySelector('.remote-team-card-detail .card-reference-notice')!;
  expect(notice().textContent).toContain('Noch nicht als Projektwissen freigegeben.');
  await f.click('Als Projektwissen freigeben …', notice());
  expect(f.dialog().textContent).toContain('Das gilt für alle im Projekt.');
  await f.click('Freigeben (1)', f.dialog());
  expect(f.changes).toEqual([{ action: 'release', projectId, confirmed: true, cards: [{ id: rules, stamp: 'state-' + rules }] }]);
  expect(notice().textContent).toContain('Freigegebenes Projektwissen seit 1. Jan. 2026.');
  await f.click('Freigabe zurücknehmen', notice());
  expect(notice().textContent).toContain('Noch nicht als Projektwissen freigegeben.');

  const guest = await open({ role: 'developer' });
  await guest.card(rules);
  expect(guest.host.querySelector('.card-reference-notice')!.textContent).toContain('Noch nicht als Projektwissen freigegeben.');
  expect(guest.find('Als Projektwissen freigeben …', guest.host)).toBeUndefined();
  for (const options of [{ role: 'developer', released: true }, { released: true, readable: false }]) {
    const f = await open(options);
    await f.card(rules);
    expect(f.host.querySelector('.card-reference-notice')!.textContent).toContain('Freigegebenes Projektwissen seit 1. Jan. 2026.');
    expect(f.find('Freigabe zurücknehmen', f.host)).toBeUndefined();
  }
});

it('reads the state again after the card changed and closes the release without a connection', async () => {
  const f = await open();
  await f.card(rules);
  const asked = f.cardKnowledge.mock.calls.length;
  await f.refresh({ revision: 1 });
  expect(f.cardKnowledge.mock.calls.length).toBe(asked + 1);
  await act(async () => { f.host.querySelector<HTMLButtonElement>('.icon-button[aria-label]')!.click(); });
  await f.click('Karten auswählen');
  await act(async () => { f.host.querySelector<HTMLInputElement>(`[data-card-id="${rules}"] input[type=checkbox]`)!.click(); });
  await f.click('Als Projektwissen freigeben …', f.host.querySelector('.team-selection-tools')!);
  expect(f.dialog()).not.toBeNull();
  await f.refresh({ offline: true });
  expect(f.dialog()).toBeNull();
});

it('releases a selection of references in the team board', async () => {
  const f = await open();
  await f.click('Karten auswählen');
  const tools = () => f.host.querySelector('.team-selection-tools')!;
  const pick = (id: string) => act(async () => { f.host.querySelector<HTMLInputElement>(`[data-card-id="${id}"] input[type=checkbox]`)!.click(); });
  await pick(shop);
  expect(f.find('Als Projektwissen freigeben …', tools())).toBeUndefined();
  await pick(shop); await pick(rules); await pick(coin);
  await f.click('Als Projektwissen freigeben …', tools());
  await f.click('Freigeben (2)', f.dialog());
  expect(f.changes).toMatchObject([{ action: 'release', cards: [{ id: rules }, { id: coin }] }]);
  expect(f.host.textContent).toContain('Als Projektwissen freigegeben: 2');
  expect(f.host.querySelector('.team-selection-tools')).toBeNull();

  const helper = await open({ role: 'admin', accept: false });
  await helper.click('Karten auswählen', helper.host);
  await act(async () => { helper.host.querySelector<HTMLInputElement>(`[data-card-id="${rules}"] input[type=checkbox]`)!.click(); });
  expect(helper.host.querySelector('.team-selection-tools')!.textContent).toContain('1 ausgewählt');
  expect(helper.find('Als Projektwissen freigeben …', helper.host)).toBeUndefined();
});

it('explains why an older team server or a missing right releases nothing', async () => {
  for (const [options, text] of [[{ old: true }, 'Dieser Teamserver kann Referenzen noch nicht freigeben.'],
    [{ readable: false }, 'Du darfst den Text dieser Karte nicht lesen.']] as const) {
    const f = await open(options);
    await f.click('Karten auswählen');
    await act(async () => { f.host.querySelector<HTMLInputElement>(`[data-card-id="${rules}"] input[type=checkbox]`)!.click(); });
    await f.click('Als Projektwissen freigeben …', f.host.querySelector('.team-selection-tools')!);
    expect(f.dialog().textContent).toContain(text);
    expect([...f.dialog().querySelectorAll<HTMLButtonElement>('.primary-button')].every(button => button.disabled)).toBe(true);
    await f.click('Abbrechen', f.dialog());
    await act(async () => { f.host.remove(); });
  }
});
