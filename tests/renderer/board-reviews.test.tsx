// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BoardReview, BoardReviewRequest, BoardReviewState } from '../../src/shared/board-reviews';
import type { TeamCardCheck } from '../../src/shared/team-card-check';
import type { ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';
import { RemoteTeamBoardView } from '../../src/renderer/components/RemoteTeamBoardView';
import { BoardReviews, ReviewCardLink } from '../../src/renderer/components/BoardReviews';
import { useBoardReviewData } from '../../src/renderer/components/useBoardReviewData';
import { filterChoice } from './filter-choice';

const stamp = '2026-03-01T10:00:00Z';
const projectId = '00000000-0000-4000-8000-000000000001';
const workspaceId = '00000000-0000-4000-8000-000000000002';
const memberId = '00000000-0000-4000-8000-000000000003';
const cards = ['Label color', 'API contract', 'Third card'].map((title, i) => ({
  id: 'card-' + i, title, projectId, columnId: 'col', description: 'Private description', priority: 'none',
  labels: [], position: i, createdAt: stamp, updatedAt: stamp, archivedAt: null, revision: i, runningSince: null,
  assigneeMemberId: null, completedAt: null,
}));
const columns = [{ id: 'col', projectId, name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const snapshot = {
  project: { id: projectId, name: 'Example', path: 'example', createdAt: stamp },
  cards, columns, agents: [], sessions: [], notes: [], workflows: [],
} as ProjectSnapshot;
const review = (cardId: string, role = 'qa'): BoardReview => ({
  cardId, role, id: cardId + '-' + role, status: 'planned', required: true,
  instruction: '', version: 'first', canSign: false,
});
const initial = (): BoardReviewState => ({
  revision: 1, canEdit: true, opinions: [],
  reviewers: [{ id: 'qa', name: 'Funktion', kind: 'qa', agentId: 'profile' }, { id: 'design', name: 'Design', kind: 'design' }],
  agents: [{ id: 'profile', name: 'Ada', model: null, kind: 'codex' }],
  reviews: [review('card-2')],
  suggestions: [{ cardId: 'card-0', role: 'design', reason: 'visual' }],
});
let root: Root;
let state: BoardReviewState;
const api = vi.fn(async (request: BoardReviewRequest): Promise<BoardReviewState> => {
  const { reviews, revision } = state;
  if (request.action === 'assign') state = { ...state, revision: revision + 1,
    reviews: [...reviews, ...request.cardIds.map(id => review(id, request.role))] };
  if (request.action === 'remove') state = { ...state, revision: revision + 1, reviews: reviews.filter(r => !request.ids.includes(r.id)) };
  if (request.action === 'update') state = { ...state, revision: revision + 1, reviews: reviews.map(r => request.id === r.id ?
    { ...r, required: request.required, instruction: request.instruction, status: 'planned', version: 'second' } : r) };
  if (request.action === 'sign') state = { ...state, revision: revision + 1,
    reviews: reviews.map(r => request.id === r.id ? { ...r, status: 'approved', canSign: false, approvedAt: stamp } : r) };
  if (request.action === 'profile') state = { ...state, reviewers: state.reviewers.map(r => request.role === r.id ?
    { ...r, agentId: request.agentId ?? undefined } : r) };
  return state;
});
function element<T extends HTMLElement = HTMLElement>(selector: string) {
  const found = document.querySelector<T>(selector);
  if (!found) throw new Error('Missing ' + selector);
  return found;
}
const click = (selector: string) => act(async () => element(selector).click());
const select = (selector: string, value: string) => act(async () => {
  const field = element<HTMLSelectElement>(selector);
  field.value = value;
  field.dispatchEvent(new Event('change', { bubbles: true }));
});
const mount = async (team = false, admin = true, pause = 'active', canStartAgent = false) => {
  const teamWorkspace = vi.fn().mockResolvedValue({
    member: { id: memberId, displayName: 'Alex', role: admin ? 'owner' : 'viewer' },
    projects: [{ id: projectId, name: 'Example', canEditDraft: false, canManageTask: admin,
      canStartAgent, canShareResult: false, canProposePlan: false, canAcceptPlan: false }],
  });
  const teamBoard = vi.fn().mockResolvedValue({ projectName: 'Example', observedAt: stamp, projectPauseState: pause,
    queueState: 'off', recentMemberRuns: [], truncated: false, columns, cards });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    boardReviews: api, teamWorkspace, teamBoard, teamMemberCheckout: vi.fn().mockResolvedValue(null),
    teamProjectMembers: vi.fn().mockResolvedValue([]), teamMemberRunEvents: vi.fn().mockResolvedValue({ events: [], hasMore: false }),
    teamConnections: vi.fn().mockResolvedValue([]), localTeamMemberActivity: vi.fn().mockResolvedValue({}),
    onTeamMemberWorkerEvent: vi.fn().mockReturnValue(() => undefined), agents: vi.fn().mockResolvedValue([]),
    teamCardCheck: vi.fn().mockResolvedValue({ settings: { mode: null, testReview: 'any', rework: 'once', perDay: 10 }, mode: 'suggest', reviewer: null, testReviewer: null }),
  } });
  await act(async () => root.render(team ? <RemoteTeamBoardView workspaceId={workspaceId} projectId={projectId}
    projectName="Example" onTeam={vi.fn()} /> : <BoardView snapshot={snapshot} mutate={vi.fn()} />));
  await click('.review-toggle');
};

let revealToast: (visible: boolean) => void;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(private callback: (entries: { isIntersecting: boolean }[]) => void) {}
    observe(node: Element) {
      if (node.matches('.review-toast')) revealToast = visible => this.callback([{ isIntersecting: visible }]);
    }
    disconnect() {}
  });
  state = initial();
  api.mockClear();
  root = createRoot(document.body.appendChild(document.createElement('div')));
});
afterEach(async () => {
  await act(async () => root.unmount());
  vi.useRealTimers();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(document, 'elementFromPoint');
  document.body.replaceChildren();
  localStorage.clear();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it.each([false, true])('says next to the filter what the button opens (team=%s)', async team => {
  await mount(team);
  expect(element('.review-toggle').textContent).toBe('Prüfer');
  expect(element('.review-toggle').querySelector('.sr-only')).toBeNull();
});

it.each([
  { name: 'a card without a reviewer', cardId: 'card-0', canEdit: true, row: ['Prüfer hinzufügen', 'Fachprüfung'] },
  { name: 'a card with a reviewer', cardId: 'card-2', canEdit: true, row: ['Funktion', 'Fachprüfung'] },
  { name: 'somebody who only reads', cardId: 'card-0', canEdit: false, row: ['Fachprüfung'] },
  { name: 'a card that the device of a member had reviewed', cardId: 'card-0', canEdit: true, row: ['Design2', 'Fachprüfung'],
    marks: [{ cardId: 'card-0', kind: 'design', state: 'done', verdict: 'improve', points: 2, member: true }] },
])('shows the other checks next to the reviewers for $name', async ({ cardId, canEdit, row, marks = [] }) => {
  state = { ...state, canEdit };
  const Host = () => {
    const model = useBoardReviewData({ projectId }, cards, 'de', false);
    return <BoardReviews model={model} cards={cards} visible={cards} columns={columns} preferenceId={projectId} blocked={false}>
      <dl><ReviewCardLink id={cardId} asFact><button type="button">Fachprüfung</button></ReviewCardLink></dl></BoardReviews>;
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: { boardReviews: api, designCheck: vi.fn().mockResolvedValue(marks) } });
  await act(async () => root.render(<Host />));
  expect(element('dl').querySelectorAll('.card-overview-reviewers > dt')).toHaveLength(1);
  expect([...element('dl').querySelectorAll('button')].map(button => button.textContent)).toEqual(row);
});

it.each([false, true])('selects across Kanban and table, prevents duplicates and undoes only new reviews (team=%s)', async team => {
  await mount(team);
  expect(element('.review-pick').textContent).toContain('Ada · Codex');
  await click('.review-pick');
  await click('[data-review-target="card-2"] .task-card');
  expect(element('.review-batch button')).toHaveProperty('disabled', true);
  await click('[data-review-target="card-0"] .task-card');
  await click('.board-layout-switch button:last-child');
  expect(element('tr[data-card-id="card-0"]').dataset.reviewPick).toBe('selected');
  await click('tr[data-card-id="card-1"] td:nth-child(2)');
  expect(element('.review-batch .primary-button').textContent).toContain('(2)');
  expect(document.querySelector('.card-drawer, .remote-team-card-detail')).toBeNull();
  await click('.review-batch .primary-button');
  const scope = team ? { projectId, team: { workspaceId, expectedMemberId: memberId } } : { projectId };
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'assign', required: true, revision: 1, role: 'qa', cardIds: ['card-0', 'card-1'] });
  expect(document.querySelectorAll('tr .review-mark')).toHaveLength(3);
  await click('.review-toast button:last-child');
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'remove', ids: ['card-0-qa', 'card-1-qa'], revision: 2 });
  expect(document.querySelectorAll('tr .review-mark')).toHaveLength(1);
});

it.each([[false, false], [true, false], [false, true], [true, true]])('ignores duplicate drops and trailing clicks, preserving undo (table=%s, team=%s)', async (table, team) => {
  await mount(team);
  if (table) await click('.board-layout-switch button:last-child');
  const source = element('.review-pick');
  const target = element('[data-card-id="card-0"]');
  source.setPointerCapture = vi.fn();
  Object.defineProperty(document, 'elementFromPoint', { configurable: true, value: () => target });
  const drop = (hover: string) => act(async () => {
    for (const [type, y] of [['pointerdown', 5], ['pointermove', 125], ['pointerup', 125]] as const) {
      const event = new MouseEvent(type, { bubbles: true, clientX: 20, clientY: y, button: 0 });
      Object.defineProperties(event, { pointerId: { value: 3 }, isPrimary: { value: true } });
      source.dispatchEvent(event);
      if (type === 'pointermove') expect(target.dataset.reviewHover).toBe(hover);
    }
    source.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }));
  });
  const scope = team ? { projectId, team: { workspaceId, expectedMemberId: memberId } } : { projectId };
  await drop('qa');
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'assign', role: 'qa', required: true, cardIds: ['card-0'], revision: 1 });
  await drop('taken');
  expect(api).toHaveBeenCalledTimes(2);
  expect(target.dataset.reviewHover).toBeUndefined();
  expect(document.querySelector('.review-batch')).toBeNull();
  await click('.review-toast button:first-of-type');
  expect(element('.review-drawer h2').textContent).toBe('Label color');
  await click('.review-top button');
  await click('.review-toast button:last-child');
  expect(api).toHaveBeenLastCalledWith({ ...scope, action: 'remove', ids: ['card-0-qa'], revision: 2 });
});

it.each([false, true])('gives the full undo interval after the card details stop hiding the toast (team=%s)', async team => {
  await mount(team);
  await click('.review-mark');
  await click('.review-drawer summary');
  await click('.review-add');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  await click('.review-top button');
  // jsdom has no layout. The card drawer keeps .review-toast at display: none until closed.
  revealToast(false);
  await act(async () => { vi.advanceTimersByTime(9_000); });
  expect(element('.review-toast button:last-child').textContent).toContain('Rückgängig');
  revealToast(true);
  await act(async () => { vi.advanceTimersByTime(1_000); });
  revealToast(false);
  await act(async () => { vi.advanceTimersByTime(9_000); });
  revealToast(true);
  await act(async () => { vi.advanceTimersByTime(7_999); });
  expect(document.querySelector('.review-toast')).toBeTruthy();
  await act(async () => { vi.advanceTimersByTime(1); });
  expect(document.querySelector('.review-toast')).toBeNull();
});

it('edits the gate and instructions, previews the exact context and stops a private text opinion without approval', async () => {
  await mount();
  await click('.review-mark');
  expect(document.querySelector('.review-record .secondary-button:last-child')?.textContent).toBe('Prüfer fragen');
  await click('.review-gate input');
  await act(async () => {
    const field = element<HTMLTextAreaElement>('.review-record textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'Verify keyboard focus.');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.review-record .primary-button');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'update', id: 'card-2-qa', revision: 1, required: false, instruction: 'Verify keyboard focus.' });
  await click('.review-record .secondary-button');
  expect(element('.review-send').textContent).toContain('Verify keyboard focus.');
  expect(element('.review-send').textContent).not.toContain('Private description');
  expect(api).toHaveBeenCalledTimes(2);
  api.mockImplementationOnce(() => new Promise(() => {}));
  await click('.review-send .primary-button');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'consult', agentId: 'profile', id: 'card-2-qa', version: 'second', revision: 2, confirmed: true });
  await click('.review-record .secondary-button');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'stop', id: 'card-2-qa' });
  expect(state.reviews[0]?.status).toBe('planned');
});

it('only signs the ready version after explicit approval and offers no required flag on a completed card', async () => {
  state.reviews = [{ ...review('card-2'), status: 'ready', canSign: true, canRequire: false, required: false }];
  await mount();
  await click('.review-mark');
  expect(document.querySelector('.review-gate')).toBeNull();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValue(true);
  await click('.review-record > button:last-child');
  expect(confirm).toHaveBeenCalledOnce();
  expect(api).toHaveBeenCalledTimes(1);
  await click('.review-record > button:last-child');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'sign', id: 'card-2-qa', revision: 1, version: 'first', confirmed: true });
  expect(element('.review-mark').title).toContain('Geprüft');
  expect(document.querySelector('.review-record textarea')).toBeNull();
  await click('.review-record .text-button');
  expect(element('.review-record').textContent).toContain('hebt die Freigabe auf');
  await act(async () => {
    const field = element<HTMLTextAreaElement>('.review-record textarea');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, 'Also check focus.');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click('.review-record .primary-button');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'update', id: 'card-2-qa', revision: 2, required: false, instruction: 'Also check focus.' });
  expect(element('.review-mark').title).toContain('Vorgemerkt');
});

it('sends an optional excerpt only on confirmation and never stores the excerpt in the card', async () => {
  await mount();
  await click('.review-mark');
  await click('.review-record .secondary-button');
  await act(async () => {
    const field = element<HTMLTextAreaElement>('.review-send textarea');
    expect(field.maxLength).toBe(1800);
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')?.set?.call(field, '  Test 2 failed.  ');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  expect(api).toHaveBeenCalledTimes(1);
  api.mockResolvedValueOnce({ ...state, opinions: [{ id: 'card-2-qa', text: 'Inspect the focus state.', at: stamp, agentName: 'Ada' }] });
  await click('.review-send .primary-button');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'consult', agentId: 'profile', id: 'card-2-qa', version: 'first', revision: 1,
    confirmed: true, evidence: 'Test 2 failed.' });
  expect(element('.review-opinion').textContent).toContain('Inspect the focus state.');
  expect(element('.review-mark').title).toContain('Vorgemerkt');
  expect(element<HTMLTextAreaElement>('.review-record textarea').value).toBe('');
});

it('shows only supplied suggestions with a reason, adds one explicitly and filters unassigned cards', async () => {
  await mount();
  await click('.review-tools .text-button');
  expect(element('.review-suggestion').textContent).toContain('visuelle Änderungen');
  expect(api).toHaveBeenCalledTimes(1);
  await click('.review-suggestion .secondary-button');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'assign', role: 'design', required: true, cardIds: ['card-0'], revision: 1 });
  expect(document.querySelectorAll('.review-suggestion')).toHaveLength(0);
  await click('.review-top button');
  await filterChoice(document, 'Prüfungen').choose('Ohne Prüfer');
  expect(document.querySelectorAll('.task-card')).toHaveLength(1);
  expect(element('.task-card').textContent).toContain('API contract');
});

it('shows the custom role model and level in the board profile without a second profile assignment', async () => {
  state.reviewers.push({ id:'custom-review', kind:'custom', name:'Meine Prüfung', agentId:'profile',
    level:{ model:'review-test', effort:'high' } });
  await mount();
  await click('.review-tools .icon-button');
  const profile = element('.review-profile[data-review-kind=custom]');
  expect(profile.textContent).toContain('review-test · High');
  expect(profile.querySelector('select')).toBeNull();
});

it('limits profile changes to the device and binds assignments to the returned state', async () => {
  await mount();
  await click('.review-tools .icon-button');
  await select('.review-profile select', '');
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'profile', role: 'qa', agentId: null });
  await click('.review-top button');
  expect(element('.review-pick').textContent).toContain('Nicht zugewiesen');
  await click('.review-mark');
  expect(element('.review-record').textContent).not.toContain('Prüfer fragen');
});

it.each([
  { who: 'a member with own agents', canStartAgent: true, marks: [] },
  { who: 'a member who starts no agents', canStartAgent: false, marks: [] },
  { who: 'a member of an older team server', canStartAgent: true, marks: undefined },
])('lets $who choose only who looks at the own finished work', async ({ canStartAgent, marks }) => {
  state = { ...state, canEdit: false, marks, reviewers: [...state.reviewers, { ...state.reviewers[0]!, id: 'security', kind: 'security', agentId: undefined }] };
  await mount(true, false, 'active', canStartAgent);
  if (!canStartAgent || !marks) { expect(document.querySelector('.review-tools .icon-button')).toBeNull(); return; }
  await click('.review-tools .icon-button');
  expect([...document.querySelectorAll('.review-profile')].map(row => row.querySelector('select')?.getAttribute('aria-label'))).toEqual(['Funktion · Profile auf diesem Gerät', 'Design · Profile auf diesem Gerät']);
  expect(element('.review-drawer .design-check-settings h3').textContent).toBe('Was von selbst startet');
  await select('.review-profile[data-review-kind=design] select', state.agents[0]!.id);
  expect(api).toHaveBeenLastCalledWith({ projectId, team: { workspaceId, expectedMemberId: memberId }, action: 'profile', role: 'design', agentId: state.agents[0]!.id });
});

it('shows the settings for own agents only to somebody who may start them', async () => {
  state = { ...state, marks: [] };
  await mount(true);
  await click('.review-tools .icon-button');
  expect(document.querySelectorAll('.review-profile')).toHaveLength(state.reviewers.length);
  expect(document.querySelector('.review-drawer .design-check-settings')).toBeNull();
});

it('keeps markers visible to team viewers but disables edits even if a previous response allowed them', async () => {
  await mount(true, false);
  expect(element('.review-pick')).toHaveProperty('disabled', true);
  await click('.review-mark');
  expect(element('.review-drawer').textContent).toContain('Nur Leserechte');
  expect(document.querySelector('.review-record button, .review-record textarea, .review-drawer summary')).toBeNull();
  expect(api).toHaveBeenCalledTimes(1);
});

// Loading the board again helps only when the board has changed. A reviewer who gave no answer has reasons of its own.
it.each([
  ['DEVICE_MANAGER_TIMEOUT', 'Der Prüfer hat zu lange gebraucht. Frag noch einmal oder wähle eine niedrigere Denkstufe.'],
  ['DEVICE_MANAGER_FAILED', 'Keine brauchbare Antwort vom Prüfer. Frag noch einmal oder prüfe die Anmeldung und das Modell seines Profils.'],
  ['Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.', 'Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.'],
  ['Coordinator is unavailable.', 'Der Teamserver ist gerade nicht erreichbar.'],
  ['DEVICE_MANAGER_CANCELLED', 'Prüfungen konnten nicht aktualisiert werden. Lade den Stand neu.'],
  ['Review context changed. Reload the card.', 'Prüfungen konnten nicht aktualisiert werden. Lade den Stand neu.'],
])('says why a reviewer gave no opinion (%s)', async (reason, shown) => {
  await mount();
  await click('.review-mark');
  await click('.review-record .secondary-button');
  api.mockRejectedValueOnce(new Error(`Error invoking remote method 'board-reviews': Error: ${reason}`));
  await click('.review-send .primary-button');
  expect(element('.review-error').textContent).toContain(shown);
  // The question is still there, so asking again takes one click.
  await click('.review-send .primary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'consult', id: 'card-2-qa' }));
  expect(document.querySelector('.review-error')).toBeNull();
});

it('keeps a failed assignment out of the board and allows explicit reload', async () => {
  await mount();
  api.mockRejectedValueOnce(new Error('stale'));
  await click('.review-pick');
  await click('.task-card');
  await click('.review-batch .primary-button');
  expect(element('.review-error')).toBeTruthy();
  expect(document.querySelectorAll('.review-mark')).toHaveLength(1);
  expect(document.querySelector('.review-toast')).toBeNull();
  await click('.review-error button');
  expect(document.querySelector('.review-error')).toBeNull();
});
// Keyboard selection follows the visible cards, including after a filter change.
it('drops hidden selections, preserves a visible choice across filtering and exits on Escape', async () => {
  await mount();
  await click('.review-pick');
  await click('[data-card-id="card-0"] .task-card');
  await click('[data-card-id="card-1"] .task-card');
  await act(async () => {
    const field = element<HTMLInputElement>('.board-search input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(field, 'API');
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', ctrlKey: true })); });
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'assign', role: 'qa', required: true, cardIds: ['card-1'], revision: 1 });
  await click('.review-pick');
  await act(async () => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
  expect(document.querySelector('.review-batch')).toBeNull();
  expect(document.activeElement).toBe(element('.review-toggle'));
});

it('cancels the local consultation when leaving the project and ignores late replies', async () => {
  await mount();
  await click('.review-mark');
  await click('.review-record .secondary-button');
  const response = Promise.withResolvers<BoardReviewState>();
  api.mockImplementationOnce(() => response.promise);
  await click('.review-send .primary-button');
  await act(async () => { root.render(null); });
  expect(api).toHaveBeenLastCalledWith({ projectId, action: 'stop', id: 'card-2-qa' });
  await act(async () => { response.resolve(state); });
  expect(document.querySelector('.review-feedback')).toBeNull();
});

it('keeps an unavailable team review service inside its own rail', async () => {
  api.mockRejectedValueOnce(new Error('unsupported'));
  await mount(true);
  expect(document.querySelector('.remote-team-board-error, .review-pick')).toBeNull();
  expect(document.querySelectorAll('.task-card')).toHaveLength(3);
  await click('.review-error button');
  expect(document.querySelectorAll('.review-pick')).toHaveLength(2);
});

it('shows on the board what the reviewer said, without the look of an approval', async () => {
  state = { ...state, reviews: [review('card-0', 'design'), review('card-0', 'qa'), { ...review('card-1', 'design'), status: 'approved', approvedAt: stamp }, review('card-2')] };
  let marks: unknown[] = [{ cardId: 'card-0', kind: 'test', cause: 'failed', state: 'done', verdict: 'fits', points: 0 }, { cardId: 'card-0', kind: 'design', state: 'done', verdict: 'improve', points: 3 }, { cardId: 'card-1', kind: 'design', state: 'done', verdict: 'fits', points: 0 }];
  const designCheck = vi.fn(async () => marks);
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  try {
    await mount();
    // The board was mounted without this service. Leaving and coming back reads it.
    await act(async () => { root.render(null); });
    Object.assign(window.studio, { designCheck });
    await act(async () => root.render(<BoardView snapshot={snapshot} mutate={vi.fn()} />));
    const mark = (index: number) => [...document.querySelectorAll<HTMLElement>('.board-card-wrap')][index]!.querySelector<HTMLElement>('.review-mark')!;
    expect(mark(0).title).toContain('Prüfer: Nachbessern, 3 Punkte');
    expect(mark(0).textContent).toBe('Design3');
    // Whoever looked at the tests stands at the reviewer for the function.
    expect(mark(0).parentElement!.querySelector<HTMLElement>('[data-review-kind=qa]')!.title).toContain('Prüfer: Liegt nicht an dieser Karte');
    // The person has decided already. The advice before does not matter any more.
    expect(mark(1).title).not.toContain('Prüfer:');
    marks = [{ cardId: 'card-0', kind: 'design', state: 'running', verdict: null, points: 0 }];
    await act(async () => { await vi.advanceTimersByTimeAsync(12_000); });
    expect(mark(0).title).toContain('Prüfer: wird geprüft');
    marks = [];
    // Closer together while a review runs.
    await act(async () => { await vi.advanceTimersByTimeAsync(3_000); });
    expect(mark(0).title).not.toContain('Prüfer:');
    expect(designCheck).toHaveBeenLastCalledWith({ action: 'reviews', projectId });
  } finally { vi.useRealTimers(); }
});

it('says on the card that its test has failed, with and without somebody who reads it', async () => {
  state = { ...state, reviews: [review('card-0', 'qa'), { ...review('card-1', 'qa'), status: 'approved', approvedAt: stamp }] };
  const failed = (cardId: string, more = {}) => ({ cardId, kind: 'test', state: 'failed', verdict: null, points: 0, testFailed: true, ...more });
  await mount();
  await act(async () => { root.render(null); });
  const show = async (marks: unknown[]) => {
    await act(async () => { root.render(null); });
    Object.assign(window.studio, { designCheck: vi.fn().mockResolvedValue(marks) });
    await act(async () => root.render(<BoardView snapshot={snapshot} mutate={vi.fn()} />));
  };
  const marks = () => [...document.querySelectorAll<HTMLElement>('.board-card-wrap')].map(card => [...card.querySelectorAll<HTMLElement>('.review-mark')]);
  await show([failed('card-0'), failed('card-1'), failed('card-2')]);
  const [planned, approved, open] = marks();
  expect(planned!.map(mark => [mark.textContent, mark.title])).toEqual([['Test fehlgeschlagen', 'Funktion · Test fehlgeschlagen · Ada · Vorgemerkt · Vor Abschluss erforderlich']]);
  // The person knew that when approving the card.
  expect(approved!.map(mark => mark.textContent)).toEqual(['Funktion']);
  expect(open!.map(mark => [mark.textContent, mark.title])).toEqual([['Test fehlgeschlagen', 'Funktion · Test fehlgeschlagen']]);
  await act(async () => open![0]!.click());
  expect(document.querySelector('.review-drawer')).not.toBeNull();
  // What somebody found about it stands next to it.
  await show([failed('card-0', { state: 'done', cause: 'failed', verdict: 'improve', points: 2 }), failed('card-2', { state: 'running', cause: 'failed' })]);
  expect(marks()[0]!.map(mark => [mark.textContent, mark.title.replace(/\u00a0/g, ' ')])).toEqual([['Test fehlgeschlagen2', 'Funktion · Test fehlgeschlagen · Ada · Vorgemerkt · Prüfer: Ursache gefunden, 2 Punkte · Vor Abschluss erforderlich']]);
  expect(marks()[2]!.map(mark => mark.title)).toEqual(['Funktion · Test fehlgeschlagen · Prüfer: wird geprüft']);
  await show([failed('card-2')]);
  await click('.board-layout-switch button:last-child');
  expect(element('tr[data-card-id="card-2"] .review-mark').textContent).toBe('Funktion · Test fehlgeschlagen');
});

it('offers Claude Code only where it can review, and one way to ask for a design review', async () => {
  state = { ...state, agents: [...state.agents, { id: 'claude', name: 'Claude Code', model: null, kind: 'claude' }], reviews: [review('card-0', 'design'), review('card-0', 'qa'), review('card-0', 'ux')],
    reviewers: state.reviewers.map(role => ({ ...role, agentId: 'profile' })) };
  await mount();
  Object.assign(window.studio, { designCheck: vi.fn(async ({ action }: { action: string }) => { if (action === 'reviews') return []; throw new Error('unavailable'); }) });
  await click('.review-mark');
  const options = (kind: string) => [...document.querySelectorAll<HTMLOptionElement>(`.review-record[data-review-kind=${kind}] select option`)].map(option => option.textContent);
  expect(options('design')).toEqual(expect.arrayContaining(['Claude Code']));
  expect(options('qa')).toEqual(expect.arrayContaining(['Claude Code']));
  expect(options('ux')).toEqual(expect.not.arrayContaining(['Claude Code']));
  const buttons = (kind: string) => [...document.querySelectorAll(`.review-record[data-review-kind=${kind}] button`)].map(item => item.textContent).join();
  expect(buttons('qa')).toContain('Prüfer fragen');
  expect(buttons('design')).not.toContain('Prüfer fragen');
});

it('reads what the reviewers below are waiting for as soon as a design review has ended', async () => {
  state = { ...state, reviews: [review('card-0', 'design')] };
  await mount();
  vi.useFakeTimers();
  try {
    const seen = { id: 'r', origin: 'auto', follows: false, rework: null, state: 'running', startedAt: '2026-12-23T10:00:00.000Z', finishedAt: null, reviewer: { id: 'claude', name: 'Claude Code', kind: 'claude', model: null, effort: null },
      files: [], images: [], page: null, answer: null, problem: null, current: true };
    let next: object = { cardId: 'card-0', projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'a', review: seen, next: null, pages: null, images: [], testReview: null, team: [], testReviewer: null, correctable: [], test: null, testable: null, reviewer: null, reviewers: [],
      decision: { action: 'review', reason: 'larger' }, surface: { size: 'larger', files: 3, lines: 200, models: 0, paths: ['a.css'] } };
    Object.assign(window.studio, { designCheck: vi.fn(async ({ action }: { action: string }) => action === 'reviews' ? [] : next) });
    await click('.review-mark');
    const lists = () => api.mock.calls.filter(([input]) => (input as { action: string }).action === 'list').length;
    const before = lists();
    next = { ...next, review: { ...seen, state: 'done', finishedAt: '2026-12-23T10:01:00.000Z', answer: { verdict: 'fits', reason: 'Alles passt.', points: [] } } };
    await act(async () => vi.advanceTimersByTimeAsync(3_100));
    expect(document.querySelector('.design-review h4')!.textContent).toBe('Passt');
    expect(lists()).toBe(before + 1);
  } finally { vi.useRealTimers(); }
});

it('replaces the guess from the title by what the finished work really changed', async () => {
  await mount();
  const answer = { cardId: 'card-0', projectId, missing: null, mixed: false, earlier: false, declined: false, fingerprint: 'a', review: null, testReview: null, team: [], testReviewer: null, correctable: [], next: null, reviewer: null, reviewers: [], pages: null, images: [], test: null, testable: null,
    decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] as string[] } };
  let next = answer;
  const designCheck = vi.fn(async ({ action }: { action: string }) => action === 'reviews' ? [] : next);
  Object.assign(window.studio, { designCheck });
  const open = async () => { await click('.review-tools button'); await click('.review-suggestion .text-button'); };
  await open();
  expect(designCheck).toHaveBeenCalledWith({ action: 'card', projectId, cardId: 'card-0' });
  expect(document.querySelector('.review-body .card-design-check')!.textContent).toContain('Keine Designdateien');
  expect(document.querySelector('.review-suggestion')).toBeNull();
  await click('.review-top .icon-button');
  next = { ...answer, decision: { action: 'suggest', reason: 'larger' }, surface: { size: 'larger', files: 3, lines: 200, models: 0, paths: ['a.css'] } };
  await open();
  expect(document.querySelector('.review-suggestion')).toBeNull();
  await click('.card-design-check-actions .secondary-button');
  expect(api).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'assign', role: 'design', cardIds: ['card-0'] }));
});

it('does not read local work for a card of a team, and asks an older team server for nothing new', async () => {
  await mount(true);
  const designCheck = vi.fn(), teamCardCheck = vi.fn();
  Object.assign(window.studio, { designCheck, teamCardCheck });
  await click('.review-tools button'); await click('.review-suggestion .text-button');
  expect(document.querySelector('.review-body h2')!.textContent).toBe('Label color');
  expect(designCheck).not.toHaveBeenCalled();
  expect(teamCardCheck).not.toHaveBeenCalled();
});

const teamCheck = (change: Partial<TeamCardCheck> = {}): TeamCardCheck => ({ projectId, cardId: 'card-0', missing: null, mixed: false, surface: { size: 'small', files: 1, lines: 4, models: 0, paths: ['page.css'] }, code: { files: 1, untested: null },
  reviews: [], correctable: [], next: null, reviewer: null, testReviewer: null, reviewers: [{ id: 'profile', name: 'Ada', kind: 'codex', model: null }], ...change });

it('shows every member what the reviewer of a member said, also when nobody planned a review', async () => {
  state.marks = [{ cardId: 'card-0', kind: 'design', state: 'done', verdict: 'improve', points: 2, member: true }, { cardId: 'card-1', kind: 'test', state: 'running', verdict: null, points: 0, member: true },
    { cardId: 'card-2', kind: 'design', state: 'done', verdict: 'fits', points: 0 }, { cardId: 'card-2', kind: 'test', state: 'done', verdict: 'fits', points: 0, member: true }];
  await mount(true, false);
  const teamCardCheck = vi.fn().mockResolvedValue(teamCheck());
  Object.assign(window.studio, { teamCardCheck });
  const marks = (id: string) => [...document.querySelectorAll<HTMLElement>(`[data-card-id="${id}"] .review-mark`)];
  expect(marks('card-0').map(mark => mark.title.replace(/\u00a0/g, ' '))).toEqual(['Design · Prüfer: Nachbessern, 2 Punkte']);
  expect(marks('card-1').map(mark => mark.title)).toEqual(['Funktion · Prüfer: wird geprüft']);
  // A review of the other device stands at its reviewer, and nobody planned that one here.
  expect(marks('card-2').map(mark => mark.title.split(' · ')[0])).toEqual(['Funktion']);
  await act(async () => marks('card-0')[0]!.click());
  expect(teamCardCheck).toHaveBeenCalledWith({ action: 'card', projectId, team: { workspaceId, expectedMemberId: memberId }, cardId: 'card-0' });
  expect(element('.review-drawer footer').textContent).toBe('Prüfer vormerken und freigeben dürfen nur Owner und Admins.');
  const start = [...document.querySelectorAll<HTMLButtonElement>('.card-design-check-actions button')].find(item => item.textContent === 'Jetzt prüfen')!;
  await act(async () => start.click());
  expect(teamCardCheck).toHaveBeenLastCalledWith(expect.objectContaining({ action: 'review', kind: 'design', revision: 0, agentId: 'profile' }));
  // The marks on the board come from the same list.
  expect(api.mock.calls.filter(([request]) => request.action === 'list').length).toBeGreaterThan(1);
});

it.each([false, true])('reads the reviews again as soon as a member has handed over something, because that needs its own approval (team=%s)', async team => {
  const result = (transferId: string) => ({ transferId, runId: 'run', memberId, receivedAt: stamp, decision: null });
  const Host = ({ transferId }: { transferId?: string }) => {
    const handedOver = transferId ? result(transferId) : undefined, shown = team ? cards.map(card => ({ ...card, lastResult: handedOver })) : cards;
    const model = useBoardReviewData(team ? { projectId, team: { workspaceId, expectedMemberId: memberId } } : { projectId }, shown, 'de', false, true, false, handedOver && !team ? { 'card-2': { ...handedOver, memberName: 'Alex' } } : undefined);
    return <p>{model.data?.reviews.map(item => item.status).join()}</p>;
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: { boardReviews: api, designCheck: vi.fn().mockResolvedValue([]) } });
  const read = () => api.mock.calls.length;
  await act(async () => root.render(<Host />)); expect(read()).toBe(1);
  state = { ...state, reviews: [{ ...review('card-2'), status: 'stale' }] };
  await act(async () => root.render(<Host transferId="first" />)); expect(read()).toBe(2);
  expect(element('p').textContent).toBe('stale');
  await act(async () => root.render(<Host transferId="first" />)); expect(read()).toBe(2);
  await act(async () => root.render(<Host transferId="second" />)); expect(read()).toBe(3);
});

it('does so on the board of an own team', async () => {
  await mount();
  const read = () => api.mock.calls.length, before = read(), shown = (transferId: string) => act(async () => root.render(<BoardView mutate={vi.fn()} snapshot={{ ...snapshot,
    teamResults: { 'card-2': { transferId, runId: 'run', memberId, memberName: 'Alex', receivedAt: stamp, decision: null } } } as ProjectSnapshot} />));
  await shown('first'); expect(read()).toBe(before + 1);
  await shown('first'); expect(read()).toBe(before + 1);
});

it('starts no review from a paused team project', async () => {
  state.marks = [{ cardId: 'card-0', kind: 'design', state: 'done', verdict: 'fits', points: 0, member: true }];
  await mount(true, false, 'paused');
  Object.assign(window.studio, { teamCardCheck: vi.fn().mockResolvedValue(teamCheck()) });
  await click('[data-card-id="card-0"] .review-mark');
  expect(element('.card-design-check').textContent).toContain('geändert');
  expect(document.querySelector('.card-design-check-actions')).toBeNull();
});

it('offers the reviewers of a team card to a member as soon as an agent has worked on it', async () => {
  const link = (props: { marks?: BoardReviewState['marks']; worked?: boolean }) => {
    function Link() {
      const model = useBoardReviewData({ projectId, team: { workspaceId, expectedMemberId: memberId } }, cards, 'de', false);
      return <BoardReviews model={model} cards={cards} visible={cards} columns={columns} preferenceId="x" blocked={false}><ReviewCardLink id="card-0" worked={props.worked} /></BoardReviews>;
    }
    state = { ...state, canEdit: false, marks: props.marks };
    return act(async () => root.render(<Link key={JSON.stringify(props)} />));
  };
  Object.defineProperty(window, 'studio', { configurable: true, value: { boardReviews: api } });
  await link({ worked: true });
  expect(document.querySelector('button')).toBeNull();
  await link({ marks: [] });
  expect(document.querySelector('button')).toBeNull();
  await link({ marks: [], worked: true });
  expect(element('button').textContent).toBe('Prüfer');
  await link({ marks: [{ cardId: 'card-0', kind: 'test', state: 'done', verdict: 'fits', points: 0, member: true }] });
  expect(element('button').textContent).toBe('Prüfer · 1');
});
