// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest';
import type { Card, ProjectSnapshot } from '../../src/shared/types';
import { boardSize, boardSizeDefaults, setBoardSize } from '../../src/renderer/board-size';
import { BoardView } from '../../src/renderer/components/BoardView';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';

vi.mock('../../src/renderer/components/CardPanel', () => ({ CardPanel: ({ card, focusSessionId }: { card: Card; focusSessionId?: string }) =>
  <aside data-card-panel>{card.title} {focusSessionId}</aside> }));
vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const stamp = '2026-01-01T00:00:00.000Z';
let host: HTMLElement, root: Root;
const saved = Object.getOwnPropertyDescriptor(window, 'studio');
const studio = (value: object) => Object.defineProperty(window, 'studio', { configurable: true, value });
beforeEach(() => {
  (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true;
  HTMLDialogElement.prototype.showModal ??= function () { this.open = true; };
  HTMLDialogElement.prototype.close ??= function () { this.open = false; };
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => { root.unmount(); setBoardSize(boardSizeDefaults); });
  host.remove(); localStorage.clear();
  if (saved) Object.defineProperty(window, 'studio', saved); else Reflect.deleteProperty(window, 'studio');
});
const lane = (id: string) => host.querySelector<HTMLElement>(`[data-column-id="${id}"]`)!;
const narrow = () => [...host.querySelectorAll<HTMLElement>('.board-column.is-narrow')].map(item => item.dataset.columnId);
const button = (label: string, within: ParentNode = host) => [...within.querySelectorAll<HTMLElement>('button')].find(item =>
  (item.getAttribute('aria-label') ?? item.textContent)!.trim() === label)!;
const click = (element: HTMLElement) => act(async () => element.click());
const search = (value: string) => act(async () => {
  const input = host.querySelector<HTMLInputElement>('.board-search input')!;
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
const drag = (element: Element, type: string, data: Map<string, string>) => act(async () => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  Object.assign(event, { clientX: 5, clientY: 5, dataTransfer: { types: [...data.keys()], dropEffect: '', effectAllowed: '',
    setData: (key: string, value: string) => data.set(key, value), getData: (key: string) => data.get(key) ?? '' } });
  element.dispatchEvent(event);
});

/** Lays every card 100 px below the one before and records what starts to move. */
function watchCards() {
  const moved: string[] = [];
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    const wrap = this.closest('.board-card-wrap'), column = this.closest('.board-column');
    if (!column) return new DOMRect(0, 0, 2000, 600);
    const index = wrap ? [...column.querySelectorAll('.board-card-wrap')].indexOf(wrap) : 0;
    return new DOMRect([...column.parentElement!.children].indexOf(column) * 300, index * 100, 276, wrap ? 90 : 600);
  });
  Object.defineProperty(Element.prototype, 'animate', { configurable: true, value(this: HTMLElement, _: Keyframe[], options: KeyframeAnimationOptions) {
    if (options.id === 'board-glide') moved.push(this.dataset.cardId!);
    return { cancel: () => {} };
  } });
  onTestFinished(() => { vi.restoreAllMocks(); Reflect.deleteProperty(Element.prototype, 'animate'); });
  return moved;
}

describe('on the local board', () => {
  const column = (id: string, position: number) => ({ id, projectId: 'project', name: id, position, autoStart: false, agentId: null, model: null, effort: null });
  const card = (id: string, columnId: string) => ({ id, projectId: 'project', columnId, title: 'Karte ' + id, description: 'Beispieltext',
    priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null }) as unknown as Card;
  const session = (id: string, cardId: string) => ({ id, cardId, projectId: 'project', agentId: 'agent', state: 'running', output: '', startedAt: stamp, endedAt: null, exitCode: null });
  const navigate = vi.fn();
  function Local({ start = [card('a', 'todo'), card('b', 'todo'), card('c', 'pruefung')], ...props }: { start?: Card[] } & Partial<React.ComponentProps<typeof BoardView>>) {
    const [cards, setCards] = useState(start);
    studio({ cardRunGate: vi.fn().mockResolvedValue({ dependencies: [] }), moveCard: async ({ id, columnId }: { id: string; columnId: string }) => {
      setCards(all => all.map(item => item.id === id ? { ...item, columnId } : item)); return {}; } });
    return <BoardView snapshot={{ project: { id: 'project', name: 'Beispielprojekt', path: 'synthetic', createdAt: stamp },
      columns: [column('todo', 0), column('arbeit', 1), column('pruefung', 2), column('fertig', 3)], cards,
      agents: [{ id: 'agent', name: 'Codex', kind: 'codex', enabled: true }], sessions: [session('s1', 'a'), session('s2', 'b'), session('s3', 'c')],
      workflows: [], notes: [] } as unknown as ProjectSnapshot} decisionCount={4} onNavigate={navigate}
      mutate={async action => { const value = await action(); await Promise.resolve(); return value; }} {...props} />;
  }
  const show = (props: Partial<React.ComponentProps<typeof Local>> = {}) => act(async () => root.render(<Local {...props} />));

  it('looks as before until someone changes the size', async () => {
    await show();
    expect(narrow()).toEqual([]);
    // Beside the card count: a row above the filters would push the board down with every run.
    expect(host.querySelector('.board-live-strip')!.parentElement!.className).toBe('board-project-identity');
    expect(host.querySelector('.board-session-dock')).not.toBeNull();
    expect(host.querySelector('.board-status-tools')).toBeNull();
  });

  it('narrows only columns without any card and not the ones a search empties', async () => {
    setBoardSize({ narrowEmpty: true });
    await show();
    expect(narrow()).toEqual(['arbeit', 'fertig']);
    await search('Karte a');
    expect(lane('pruefung').textContent).toContain('0');
    expect(narrow()).toEqual(['arbeit', 'fertig']);
  });

  it('keeps the way to the first card open on an empty board', async () => {
    setBoardSize({ narrowEmpty: true });
    await show({ start: [] });
    expect(narrow()).toEqual(['arbeit', 'pruefung', 'fertig']);
    expect(button('Karte in todo hinzufügen', lane('todo'))).toBeDefined();
  });

  it('opens a narrow column under a dragged card and takes the card', async () => {
    setBoardSize({ narrowEmpty: true });
    await show();
    const data = new Map<string, string>();
    await drag(document.getElementById('board-card-a')!, 'dragstart', data);
    expect(narrow()).toContain('arbeit');
    await drag(lane('arbeit'), 'dragover', data);
    expect(narrow()).toEqual(['fertig']);
    await drag(lane('arbeit'), 'drop', data);
    expect(lane('arbeit').textContent).toContain('Karte a');
    expect(narrow()).toEqual(['fertig']);
  });

  it('lets the other cards close the gap after a drop', async () => {
    await show();
    const moved = watchCards(), data = new Map<string, string>();
    await drag(document.getElementById('board-card-a')!, 'dragstart', data);
    await drag(lane('arbeit'), 'dragover', data);
    await drag(lane('arbeit'), 'drop', data);
    expect(lane('arbeit').textContent).toContain('Karte a');
    expect(moved).toEqual(['b']);
  });

  it('lists every running agent and the open decisions when the bar is hidden', async () => {
    setBoardSize({ statusBar: false });
    await show();
    expect(host.querySelector('.board-live-strip')).toBeNull();
    const menu = host.querySelector<HTMLElement>('.board-status-tools')!;
    expect(menu.querySelector('summary')!.textContent).toContain('3 Agenten aktiv');
    expect(menu.querySelectorAll('button')).toHaveLength(4);
    await click(button('Codex · Karte c', menu));
    expect(host.querySelector('[data-card-panel]')!.textContent).toBe('Karte c s3');
    await click([...menu.querySelectorAll('button')].at(-1)!);
    expect(navigate).toHaveBeenLastCalledWith('decisions');
  });

  it('brings hidden agent runs back for this visit only', async () => {
    setBoardSize({ runs: false });
    await show();
    expect(host.querySelector('.board-session-dock')).toBeNull();
    await click(button('Agentenläufe zeigen'));
    expect(host.querySelector('.board-session-dock')).not.toBeNull();
    expect(document.activeElement!.className).toContain('board-session-toggle');
    expect(boardSize().runs).toBe(false);
  });

  it('offers the size in the board menu', async () => {
    await show();
    await click(button('Boardgröße'));
    await click([...document.querySelectorAll<HTMLInputElement>('.board-size-dialog input[type="checkbox"]')][0]!);
    expect(narrow()).toEqual(['arbeit', 'fertig']);
  });
});

describe('on the team board', () => {
  const uuid = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
  const [workspaceId, projectId, me, todo, done] = [1, 2, 3, 4, 5].map(uuid) as [string, string, string, string, string];
  const later = '2026-12-22T10:00:00.000Z';
  const none = () => vi.fn().mockResolvedValue(null), list = () => vi.fn().mockResolvedValue([]);
  const show = async (change: object = {}, rights: object = {}) => {
    const board = { projectName: 'Beispielprojekt', observedAt: later, queueState: 'off', projectPauseState: 'active', truncated: false, totalCards: 1,
      columns: [{ id: todo, name: 'To do', startsAgent: false }, { id: done, name: 'Fertig', startsAgent: false }],
      cards: [{ id: uuid(10), columnId: todo, title: 'Karte eins', priority: 'none', runningSince: later, revision: 0, assigneeMemberId: null,
        memberRun: { actorName: 'Sam', state: 'running', updatedAt: later } }], ...change };
    studio({ teamBoard: vi.fn(async () => board), teamWorkspace: vi.fn().mockResolvedValue({ member: { id: me, displayName: 'Sam', role: 'member' },
      projects: [{ id: projectId, name: 'Beispielprojekt', canEditDraft: false, canManageTask: false, canStartAgent: false, canShareResult: false,
        canProposePlan: false, canAcceptPlan: false, ...rights }] }), teamProjectMembers: list(), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
      pendingTeamCardCreate: none(), localTeamMemberActivity: vi.fn().mockResolvedValue({}), pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
      teamCardPlanningRequests: list(), agents: list(), teamMemberCheckout: none(), teamMemberRunForCard: none(), pendingTeamMemberReportForCard: none(),
      teamMemberRunCollisions: none(), previewTeamMemberResult: none(), pendingTeamMemberResultShare: none(), checkTeamMemberResultShareReceipt: none(),
      teamConnections: list(), teamWhiteboard: vi.fn().mockResolvedValue({ projectId, revision: 0, nodes: [], edges: [] }), onTeamMemberWorkerEvent: vi.fn().mockReturnValue(() => undefined) });
    await act(async () => root.render(<RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Beispielprojekt" onTeam={() => undefined} />));
  };

  it('names a run in the header and leaves the board where it is', async () => {
    await show({ cards: [] });
    const around = () => [...host.querySelector('.board-page')!.children].map(part => part.className);
    const quiet = around();
    await show();
    await click(host.querySelector<HTMLElement>('.board-filters .text-button')!);
    expect(host.querySelector('.board-project-identity .board-live-strip')!.textContent).toBe('1 Agentenlauf gemeldetSam · Karte eins');
    expect(around()).toEqual(quiet);
  });

  it('narrows an empty column', async () => {
    setBoardSize({ narrowEmpty: true });
    await show();
    expect(narrow()).toEqual([done]);
    await search('nicht vorhanden');
    expect(narrow()).toEqual([done]);
    await search('');
    await click(button('Leere Spalte „Fertig“ öffnen'));
    expect(narrow()).toEqual([]);
  });

  it('shows from where a card comes that somebody else has moved', async () => {
    await show();
    const moved = watchCards(), board = await window.studio.teamBoard({ workspaceId, projectId } as never);
    window.studio.teamBoard = vi.fn(async () => ({ ...board, cards: board.cards.map(card => ({ ...card, columnId: done, revision: 1 })) })) as never;
    await click(host.querySelector<HTMLElement>('.board-filters .text-button')!);
    expect(lane(done).textContent).toContain('Karte eins');
    expect(moved).toEqual([uuid(10)]);
  });

  it('never calls a column empty while cards of the board are missing', async () => {
    setBoardSize({ narrowEmpty: true });
    await show({ truncated: true, totalCards: 900 });
    expect(narrow()).toEqual([]);
  });

  it('lets people without any planning right change the size and see who works', async () => {
    setBoardSize({ statusBar: false });
    await show();
    expect(host.querySelector('.board-live-strip')).toBeNull();
    expect(button('Boardgröße')).toBeDefined();
    await click(button('Sam · Karte eins', host.querySelector('.board-status-tools')!));
    expect(host.querySelector('.task-card')!.getAttribute('aria-pressed')).toBe('true');
    // The edge lies beside the scrolling content, but inside the dialog that keeps the focus.
    const edge = host.querySelector('dialog.remote-team-card-backdrop > [role="separator"]')!;
    await act(async () => { edge.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); });
    expect(boardSize().card).toBe(1200);
    expect(host.querySelector('dialog.remote-team-card-backdrop')).not.toBeNull();
  });
});
