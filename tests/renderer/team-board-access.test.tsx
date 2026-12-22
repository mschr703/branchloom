// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import type { LanguagePreference } from '../../src/renderer/language';

vi.mock('../../src/renderer/components/TeamCardDraftEditor', () => ({ TeamCardDraftEditor: () => null }));

const uuid = (end: number) => `00000000-0000-4000-8000-${String(end).padStart(12, '0')}`;
const workspaceId = uuid(1), projectId = uuid(2), me = uuid(3), todo = uuid(4), cardId = uuid(5);
const card = { id: cardId, columnId: todo, title: 'Preis anzeigen', priority: 'none', runningSince: null, revision: 3, archiveStamp: 's',
  assigneeMemberId: null, planningArea: null, nextStep: null };
const board = { projectName: 'Synthetic app', observedAt: '2026-12-22T10:00:00.000Z', queueState: 'off', projectPauseState: 'active',
  truncated: false, totalCards: 1, supportsCardArchive: true, supportsCardTrash: true, columns: [{ id: todo, name: 'To do', startsAgent: false }], cards: [card] };
const failure = (text: string) => new Error(`Error invoking remote method 'studio:teamBoard': Error: ${text}`);
let host: HTMLElement, root: Root, teamBoard: ReturnType<typeof vi.fn>;
const { showModal, close } = HTMLDialogElement.prototype, { focus } = HTMLElement.prototype;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  HTMLDialogElement.prototype.showModal = function () { this.open = true; (document.activeElement as HTMLElement | null)?.blur(); };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  // As in the browser, everything outside an open modal dialog ignores focus.
  HTMLElement.prototype.focus = function (options) {
    if ([...document.querySelectorAll('dialog[open]')].every(dialog => dialog.contains(this))) focus.call(this, options);
  };
  teamBoard = vi.fn(async () => board);
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    teamBoard, teamWorkspace: vi.fn().mockResolvedValue({ member: { id: me, workspaceId, displayName: 'Sam', role: 'admin' }, projects: [{ id: projectId,
      name: 'Synthetic app', canEditDraft: true, canManageTask: true, canStartAgent: false, canShareResult: false,
      canProposePlan: true, canAcceptPlan: true }] }),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    pendingTeamCardCreate: vi.fn().mockResolvedValue(null), localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    pendingCardPlanningDecisions: vi.fn().mockResolvedValue({ items: [], truncated: false }),
    teamCardPlanningRequests: vi.fn().mockResolvedValue([]), agents: vi.fn().mockResolvedValue([]),
    teamMemberCheckout: vi.fn().mockResolvedValue(null), teamMemberRunForCard: vi.fn().mockResolvedValue(null),
    pendingTeamMemberReportForCard: vi.fn().mockResolvedValue(null), teamMemberRunCollisions: vi.fn().mockResolvedValue(null),
    previewTeamMemberResult: vi.fn().mockResolvedValue(null), pendingTeamMemberResultShare: vi.fn().mockResolvedValue(null),
    checkTeamMemberResultShareReceipt: vi.fn().mockResolvedValue(null), teamConnections: vi.fn().mockResolvedValue([]),
    teamWhiteboard: vi.fn().mockResolvedValue({ projectId, revision: 0, nodes: [], edges: [] }),
    onTeamMemberWorkerEvent: vi.fn().mockReturnValue(() => undefined),
    teamCardArchive: vi.fn().mockResolvedValue({ cards: [], requests: [], canManage: true, more: false }), changeTeamCardArchive: vi.fn(), reviewTeamCardArchive: vi.fn(),
    teamCardTrash: vi.fn().mockResolvedValue({ cards: [], requests: [], canManage: true, more: false }), teamCardTrashEffects: vi.fn(), changeTeamCardTrash: vi.fn(),
  } });
  host = document.createElement('div'); document.body.append(host); root = createRoot(host);
});
afterEach(async () => {
  await act(async () => root.unmount()); host.remove(); localStorage.clear();
  Object.assign(HTMLDialogElement.prototype, { showModal, close }); HTMLElement.prototype.focus = focus;
  Reflect.deleteProperty(window, 'studio'); vi.unstubAllGlobals(); vi.useRealTimers();
});

const show = (language: LanguagePreference = 'de') => act(async () => root.render(
  <RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId} projectName="Synthetic app" onTeam={() => undefined} language={language} />));
const alert = () => host.querySelector('.remote-team-board-error')?.textContent ?? '';

it.each([
  ['Team action is not permitted for this project.', 'Du hast gerade keinen Zugriff auf dieses Projekt.'],
  ['Team access was revoked or is unavailable.', 'Dein Teamzugang ist nicht mehr gültig.'],
])('says plainly why the board is gone after "%s"', async (text, expected) => {
  teamBoard.mockRejectedValue(failure(text));
  await show();
  expect(alert()).toContain(expected);
  expect(host.textContent).not.toMatch(/Error|studio:|permitted|revoked|Verbindung wird geprüft/);
  // Nothing on the screen offers a command that needs the missing board.
  expect(host.querySelector('.board-search, .board-view-switch, .board-more-tools:not(.board-team-tools)')).toBeNull();
  expect([...host.querySelectorAll('button')].map(button => button.textContent)).toContain('Aktualisieren');
});

it('keeps an unknown reason but drops the technical wrapper', async () => {
  teamBoard.mockRejectedValue(failure('Synthetic failure.'));
  await show();
  expect(alert()).toBe('Gemeinsames Board nicht erreichbar: Synthetic failure.');
});

it('brings the board back by itself once access returns', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  teamBoard.mockRejectedValue(failure('Team action is not permitted for this project.'));
  await show();
  teamBoard.mockImplementation(async () => board);
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
  expect(alert()).toBe('');
  expect(host.textContent).toContain('Preis anzeigen');
  expect(host.querySelector('.board-search')).not.toBeNull();
});

it.each(['Archiv', 'Papierkorb'])('returns focus to the menu after closing the %s', async name => {
  await show();
  const menu = host.querySelector<HTMLDetailsElement>('.board-more-tools:not(.board-team-tools)')!;
  menu.open = true;
  const entry = [...menu.querySelectorAll('button')].find(button => button.textContent!.includes(name))!;
  await act(async () => { entry.focus(); entry.click(); });
  const dialog = document.querySelector<HTMLDialogElement>('dialog[open]')!;
  expect(menu.open).toBe(false);
  await act(async () => { dialog.dispatchEvent(new Event('cancel', { cancelable: true })); });
  expect(document.querySelector('dialog[open]')).toBeNull();
  expect(document.activeElement).toBe(menu.querySelector('summary'));
});

it('keeps an unsent priority while the board refreshes with someone else’s change', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  await show();
  await act(async () => { host.querySelector<HTMLElement>('.task-card')!.click(); });
  const field = () => document.querySelector<HTMLSelectElement>('select[aria-label="Teamkarten-Priorität"]')!;
  await act(async () => { const select = field(); select.value = 'high'; select.dispatchEvent(new Event('change', { bubbles: true })); });
  teamBoard.mockImplementation(async () => ({ ...board, cards: [{ ...card, revision: 4, nextStep: 'Neu vom Team' }] }));
  await act(async () => { await vi.advanceTimersByTimeAsync(4_000); });
  expect(document.body.textContent).toContain('Neu vom Team');
  expect(field().value).toBe('high');
});
