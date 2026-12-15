// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import type { TeamManagerCoordinationOverview, TeamManagerProposal } from '../../src/shared/team-manager-coordination';
import type { TeamCoordinationSave, TeamCoordinationTarget } from '../../src/shared/team-coordination';
import { TeamManagerAttention } from '../../src/renderer/components/TeamManagerAttention';
import { TeamMemoryView } from '../../src/renderer/components/TeamMemoryView';

const scope = { workspaceId: 'workspace', projectId: 'project' };
const memberId = 'manager';
const pinned = { ...scope, expectedMemberId: memberId };
const proposal: TeamManagerProposal = { source: 'evidence', cardIds: ['api', 'view'], expectedCards: { api: 2, view: 2 },
  reason: 'Gemeinsamer Plan', agreement: 'Feldnamen abstimmen.' };
const report: TeamManagerCoordinationOverview = { ...scope, canManage: true, canAnalyze: false,
  proposals: [proposal], groups: [], truncated: false };
const receipt = (input: TeamCoordinationSave) => ({ ...scope, cardId: input.cardId, canManage: true, group: {
  id: 'pair', revision: 1, agreement: input.agreement, stale: false, messages: [], updatedAt: '2026-03-01T10:00:00Z',
  cards: input.cardIds.map(id => ({ id, title: id, active: true, changed: false, revision: 2 })),
} });
const board: CollaborativeTeamBoard = { projectName: 'Katalog', projectPauseState: 'active', queueState: 'off',
  columns: [{ id: 'todo', name: 'Offen' }], recentMemberRuns: [], observedAt: '2026-03-01T10:00:00Z', truncated: false,
  cards: proposal.cardIds.map(id => ({ id, title: id, columnId: 'todo', nextStep: null, priority: 'none',
    planningArea: null, plannedDueDate: null, runningSince: null, revision: 2, completedAt: null, assigneeMemberId: null, memberRun: null })) };
const find = (selector: string) => document.querySelector<HTMLButtonElement>(selector);
const click = (selector: string) => act(async () => find(selector)!.click());
const tick = (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
const editor = '.manager-agreement textarea';
const submit = '.manager-agreement button[type=submit]';
const change = (selector: string, value: string) => act(async () => {
  const field = document.querySelector<HTMLTextAreaElement>(selector)!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const oldShow = HTMLDialogElement.prototype.showModal;
  const oldClose = HTMLDialogElement.prototype.close;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const open = vi.fn();
  const member = { workspaceId: scope.workspaceId, id: memberId, role: 'admin', revokedAt: null };
  const project = { id: scope.projectId, canAcceptPlan: true, canManageTask: true };
  const api = {
    teamBoard: vi.fn(async () => board),
    teamWorkspace: vi.fn(async () => ({ member, projects: [project] })),
    teamManagerCoordination: vi.fn(async () => report),
    teamCoordination: vi.fn(async (input: TeamCoordinationTarget) => ({ ...input, canManage: true, group: null })),
    saveTeamCoordination: vi.fn(async (input: TeamCoordinationSave) => receipt(input)),
  };
  vi.stubGlobal('studio', api);
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    HTMLDialogElement.prototype.showModal = oldShow;
    HTMLDialogElement.prototype.close = oldClose;
    vi.useRealTimers(); vi.unstubAllGlobals();
  });
  const show = (props: Partial<ComponentProps<typeof TeamManagerAttention>> = {}) => act(async () => root.render(
    <TeamManagerAttention {...scope} board={board} memberId={memberId} offline={false} onOpenCard={open}
      roleRevision={2} canManage overview={report} {...props} />));
  const memory = () => act(async () => root.render(<TeamMemoryView {...scope} />));
  const review = async () => {
    await click('.manager-signal-summary');
    await click('.manager-signal-review');
    expect(api.teamManagerCoordination).toHaveBeenLastCalledWith(pinned);
    expect(find(submit)?.disabled).toBe(false);
    await change(editor, 'Privater Entwurf');
  };
  return { api, show, memory, review, member, project, open };
}

it('distinguishes back from close and returns focus to the exact proposal that opened the review', async () => {
  const view = setup();
  const second = { ...proposal, cardIds: ['search', 'filter'], expectedCards: { search: 2, filter: 2 } };
  const overview = { ...report, proposals: [proposal, second] };
  view.api.teamManagerCoordination.mockResolvedValue(overview);
  const cards = [...board.cards, ...second.cardIds.map(id => ({ ...board.cards[0]!, id, title: id }))];
  await view.show({ board: { ...board, cards }, overview });
  const close = '[aria-label="Hinweise schließen"]';
  const back = '[aria-label="Zurück zu den Hinweisen"]';
  const secondReview = '.manager-signal-dialog li:nth-child(2) .manager-signal-review';
  await click('.manager-signal-summary');
  expect(find(close)).not.toBeNull();
  await click(secondReview);
  expect(find(close)).toBeNull();
  expect(find(back)?.querySelector('svg.lucide-arrow-left')).not.toBeNull();
  expect(document.activeElement).toBe(find(editor));
  await click(back);
  expect(find(back)).toBeNull();
  expect(document.activeElement).toBe(find(secondReview));
  await click(close);
  expect(find('.manager-signal-dialog')).toBeNull();
  expect(view.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('drops an open review when the board withdraws access, even if a cached report still permits it', async () => {
  const view = setup();
  await view.show(); await view.review();
  await view.show({ canManage: false });
  expect(find(editor)).toBeNull();
  await click('.manager-signal-summary');
  expect(find('.manager-signal-review')).toBeNull();
  expect(find('.manager-signal-cards button')).not.toBeNull();
  await view.show({ roleRevision: 3 });
  await click('.manager-signal-summary'); await click('.manager-signal-review');
  expect(find(editor)?.value).toBe(proposal.agreement);
  expect(view.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('invalidates an old timeline suggestion immediately and discards its draft on role loss', async () => {
  const view = setup();
  await view.show(); await view.review();
  await view.show({ overview: { ...report, proposals: [{ ...proposal, reason: 'Andere Schnittstelle' }] } });
  expect(find(submit)?.disabled).toBe(true);
  expect(find(editor)?.value).toBe('Privater Entwurf');
  await view.show({ overview: { ...report, canManage: false } });
  expect(find(editor)).toBeNull();
  expect(find('.manager-signal-review')).toBeNull();
  expect(view.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it.each([{ roleRevision: 3 }, { memberId: 'next' }, { projectId: 'other' }])(
  'does not apply a late save to another scope or role revision %j', async (props) => {
    const view = setup();
    let finish!: () => void;
    view.api.saveTeamCoordination.mockImplementationOnce(input => new Promise(resolve => {
      finish = () => resolve(receipt(input));
    }));
    await view.show(); await view.review(); await click(submit);
    expect(view.api.saveTeamCoordination).toHaveBeenCalledWith(expect.objectContaining(pinned));
    await view.show(props);
    await act(async () => finish());
    expect(find('.manager-signal-dialog')).toBeNull();
    expect(find('.manager-signal-saved')).toBeNull();
    expect(view.open).not.toHaveBeenCalled();
  });

it('closes the board review if its next authenticated overview is denied', async () => {
  const view = setup();
  await view.show({ overview: undefined }); await tick(205); await view.review();
  view.api.teamManagerCoordination.mockResolvedValueOnce(report)
    .mockRejectedValueOnce(new Error('Team action is not permitted for this project.'));
  await tick(20_000);
  expect(find('.manager-signal-dialog')).toBeNull();
  expect(view.api.saveTeamCoordination).not.toHaveBeenCalled();
});

it('pins manual Memory edits to the same member and clears stale controls after a role change', async () => {
  const view = setup();
  await view.memory();
  expect(view.api.teamBoard).toHaveBeenCalledWith(pinned);
  expect(view.api.teamManagerCoordination).toHaveBeenCalledWith(pinned);
  expect(view.api.teamCoordination).toHaveBeenCalledWith({ ...pinned, cardId: 'api' });
  await click('.team-coordination-actions .secondary-button');
  await click('.team-coordination-editor input[type=checkbox]:not(:disabled)');
  await change('.team-coordination-editor textarea', 'Gemeinsame Schnittstelle');
  await click('.team-coordination-editor button[type=submit]');
  expect(view.api.saveTeamCoordination).toHaveBeenCalledWith(expect.objectContaining({
    ...pinned, cardId: 'api', agreement: 'Gemeinsame Schnittstelle',
  }));
  view.api.teamWorkspace.mockResolvedValue({ member: { ...view.member, role: 'viewer' },
    projects: [{ ...view.project, canManageTask: false, canAcceptPlan: false }] });
  await click('[aria-label="Team-Memory aktualisieren"]');
  expect(find('.team-coordination-actions')).toBeNull();
  await click('.manager-toggle');
  expect(find('.manager-items')).not.toBeNull();
  expect(find('.manager-items .secondary-button')).toBeNull();
});
