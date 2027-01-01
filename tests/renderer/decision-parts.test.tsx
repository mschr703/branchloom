// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DecisionInbox } from '../../src/renderer/components/DecisionInbox';
import { DecisionParts, useDecisionPart, type DecisionState } from '../../src/renderer/components/DecisionParts';
import { TeamPlanBundleInbox } from '../../src/renderer/components/TeamPlanBundleInbox';
import { TeamPlanRequestInbox } from '../../src/renderer/components/TeamPlanRequestInbox';
import type { ProjectSnapshot } from '../../src/shared/types';

const date = '2026-01-01T10:00:00.000Z', nothing = vi.fn();
const board = { claims: [], conflicts: [], suggestions: [], decisionHistory: [], limited: false, suggestionsLimited: false };
const question = { id: 'q', projectId: 'p', cardId: 'c', sessionId: 's', cardRevision: 1, currentRevision: 1, cardTitle: 'Card', agentName: 'Alex', sessionState: 'running',
  question: 'Which branch?', askedAt: date, delivery: 'open', receivable: true, answer: null };
const snapshot = { project: { id: 'p', name: 'Project', path: '/p', createdAt: date }, columns: [], cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: date } } as unknown as ProjectSnapshot;
let host: HTMLElement, root: ReturnType<typeof createRoot>;
beforeEach(() => { vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true); host = document.createElement('div'); document.body.append(host); root = createRoot(host); });
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const block = () => host.querySelectorAll('.decision-quiet');
const click = (name: string) => act(async () => { [...host.querySelectorAll('button')].find(item => item.textContent === name)!.click(); });
const api = (over: object = {}) => {
  const value = { agentQuestions: vi.fn().mockResolvedValue([]), requirementConflictBoard: vi.fn().mockResolvedValue(board),
    reviewInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false }), globalInboxItems: vi.fn().mockResolvedValue({ items: [], hasMore: false, limitReached: false }), ...over };
  vi.stubGlobal('studio', value);
  return value;
};
const inbox = (over: object = {}) => act(async () => root.render(<DecisionInbox snapshot={snapshot} onOpenWorkflow={nothing} onOpenQueue={nothing} onOpenSession={nothing} onOpenCard={nothing}
  onOpenDiffComment={nothing} onOpenQaReport={nothing} onAcknowledgeSession={nothing} onOpenPlan={nothing} onOpenGlobalItem={nothing} {...over} />));
const settle = () => act(async () => { await new Promise(done => setTimeout(done, 0)); });

it('says once that nothing is open instead of once in every part', async () => {
  api();
  await inbox(); await settle();
  expect(block()).toHaveLength(1);
  expect(block()[0]!.textContent).toContain('Nichts zu entscheiden');
  expect(host.textContent).not.toMatch(/Keine|Agentenfragen|Widersprüchliche Anforderungen|geladen/);
  // What a person can still start from here stays within reach.
  expect(host.querySelector('.requirement-conflicts__setup > summary')?.checkVisibility?.() ?? true).toBe(true);
  expect(host.querySelector<HTMLElement>('.agent-questions')!.hidden).toBe(true);
});

it('lets a suggested rule stand instead of saying that nothing is open', async () => {
  const onOpenCard = vi.fn();
  api({ ruleSuggestions: vi.fn(async () => [{ id: 'r', projectId: 'p', body: 'Knöpfe sind rund.', words: 'mach sie rund', source: 'message', cardId: 'c', cardTitle: 'Shop', createdAt: date }]) });
  await inbox({ onOpenCard }); await settle();
  expect(block()).toHaveLength(0);
  expect(host.querySelector('.rule-suggestions')!.textContent).toContain('Knöpfe sind rund.');
  await click('Shop');
  expect(onOpenCard).toHaveBeenCalledWith('c');
});

it('waits in one line until every part has answered', async () => {
  let answer!: (items: unknown[]) => void;
  api({ agentQuestions: vi.fn(() => new Promise(done => { answer = done; })) });
  await inbox(); await settle();
  expect(block()).toHaveLength(0);
  expect([...host.querySelectorAll('[role=status]')].map(item => item.textContent)).toEqual(['Entscheidungen werden geladen …']);
  await act(async () => answer([]));
  expect(block()).toHaveLength(1);
});

it('shows only the part that has something open and returns to the quiet view after the answer', async () => {
  const studio = api({ agentQuestions: vi.fn().mockResolvedValue([question]), answerAgentQuestions: vi.fn().mockResolvedValue(undefined) });
  await inbox(); await settle();
  expect(block()).toHaveLength(0);
  expect(host.querySelector('.agent-questions-heading')?.textContent).toContain('1 offen');
  expect(host.textContent).not.toMatch(/Keine |Widersprüchliche Anforderungen/);
  await click('Antworten');
  const field = host.querySelector('textarea')!;
  await act(async () => { Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'A new one'); field.dispatchEvent(new Event('input', { bubbles: true })); });
  studio.agentQuestions.mockResolvedValue([{ ...question, receivable: false, delivery: 'delivered', answer: 'A new one' }]);
  await click('Antwort senden');
  expect(block()).toHaveLength(1);
  // The answer and how it was delivered stay readable below.
  expect(host.querySelector('.agent-questions')!.textContent).toContain('Antwort gespeichert');
  expect(host.querySelector('.agent-question-history')!.textContent).toContain('A new one');
  expect(host.querySelector('.agent-questions-heading')).toBeNull();
});

const waiting = { ...question, delivery: 'prepared', sessionState: 'exited', receivable: false,
  answer: 'Green '.repeat(650).trim(), answerId: 'original', canRevise: true, blocked: 'size' };
const changeAnswer = (value: string) => act(async () => {
  const field = host.querySelector<HTMLTextAreaElement>('.agent-question-compose textarea')!;
  Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

it('surfaces blocked replies even when no question is open and keeps long or sensitive answers folded', async () => {
  api({ agentQuestions: vi.fn().mockResolvedValue([waiting,
    { ...waiting, id: 'secret', blocked: 'sensitive', answer: 'Private' },
    { ...waiting, id: 'resume', blocked: 'resume' },
    { ...waiting, id: 'later', blocked: undefined, canRevise: false, receivedLater: true, delivery: 'delivered' },
    { ...waiting, id: 'old', blocked: undefined, canRevise: false, replaced: true }]) });
  await inbox(); await settle();
  expect(block()).toHaveLength(0);
  const visible = host.querySelector('.agent-question-list')!;
  expect(visible.querySelectorAll('.agent-question-answer details:not([open])')).toHaveLength(3);
  expect(visible.textContent).toContain('Kürze sie');
  expect(visible.textContent).toContain('vertrauliche Angaben');
  expect(visible.textContent).toContain('mit einem neuen Auftrag');
  expect(visible.textContent).not.toContain('beim nächsten Start');
  const history = host.querySelector('.agent-question-history')!;
  expect(history.textContent).toContain('An einen späteren Lauf zugestellt');
  expect(history.textContent).toContain('ersetzt diese Antwort');
  expect(history.textContent).not.toContain('Antwort ändern');
});

it('saves one waiting reply against its original answer ID and leaves the restart to the person', async () => {
  const save = vi.fn().mockResolvedValue([]), other = { ...waiting, cardId: 'other', id: 'q2' };
  const studio = api({ agentQuestions: vi.fn().mockResolvedValue([waiting, other]), answerAgentQuestions: save });
  await inbox(); await settle();
  await click('Antwort ändern');
  const field = host.querySelector<HTMLTextAreaElement>('.agent-question-compose textarea')!;
  expect(document.activeElement).toBe(field);
  expect(field.value).toBe(waiting.answer);
  expect(host.querySelector<HTMLButtonElement>('.agent-question-compose .primary-button')!.disabled).toBe(true);
  await changeAnswer('Green.');
  expect(save).not.toHaveBeenCalled();
  studio.agentQuestions.mockResolvedValue([{ ...waiting, answer: 'Green.', answerId: 'new', blocked: undefined }, other]);
  await click('Änderung speichern');
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', questionIds: ['q'], expectedAnswerId: 'original', expectedRevisions: { q: 1 }, answer: 'Green.' });
  expect(host.querySelector('.agent-question-compose')).toBeNull();
  expect(host.querySelector('.agent-question-history')!.textContent).toContain('Green.');
  expect(host.querySelector('.agent-question-list')!.textContent).toContain(waiting.answer);
  expect(host.textContent).toContain('den Lauf über die Karte fortsetzen');
});

it('allows a deliberate repeat of an unverified reply only after warning about duplicate delivery', async () => {
  const save = vi.fn().mockResolvedValue([]);
  api({ agentQuestions: vi.fn().mockResolvedValue([{ ...waiting, blocked: 'unverified' }]), answerAgentQuestions: save });
  await inbox(); await settle();
  await click('Antwort prüfen');
  expect(host.querySelector('.agent-question-compose')!.textContent).toContain('zweimal erhalten');
  expect(save).not.toHaveBeenCalled();
  await click('Für den nächsten Start bestätigen');
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', questionIds: ['q'], expectedAnswerId: 'original', expectedRevisions: { q: 1 }, answer: waiting.answer });
  expect(host.textContent).toContain('den Lauf über die Karte fortsetzen');
});

it('omits a sensitive question only by choice and keeps that choice on further edits', async () => {
  const item = { ...waiting, blocked: 'sensitive', answer: 'Use green for the door.' }, save = vi.fn().mockResolvedValue([]);
  const studio = api({ agentQuestions: vi.fn().mockResolvedValue([item]), answerAgentQuestions: save });
  const choice = () => host.querySelector<HTMLInputElement>('.agent-question-compose input[type=checkbox]')!;
  await inbox(); await settle();
  await click('Antwort ändern');
  expect(choice().checked).toBe(false);
  await act(async () => choice().click());
  expect(save).not.toHaveBeenCalled();
  studio.agentQuestions.mockResolvedValue([{ ...item, blocked: undefined, standalone: true, answerId: 'new' }]);
  await click('Änderung speichern');
  expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', questionIds: ['q'], expectedAnswerId: 'original', expectedRevisions: { q: 1 }, answer: item.answer, standalone: true });
  await click('Antwort ändern');
  expect(choice().checked && choice().disabled).toBe(true);
  await changeAnswer('Use red for the door.');
  await click('Änderung speichern');
  expect(save).toHaveBeenLastCalledWith(expect.objectContaining({ expectedAnswerId: 'new', standalone: true }));
});

it('blocks a changed task and accepts the revision seen on reopening even if the card is sorted later', async () => {
  const save = vi.fn().mockResolvedValue([]);
  const studio = api({ agentQuestions: vi.fn().mockResolvedValue([waiting]), answerAgentQuestions: save });
  const refresh = () => act(async () => host.querySelector<HTMLButtonElement>('.agent-questions-heading button')!.click());
  await inbox(); await settle();
  await click('Antwort ändern');
  await changeAnswer('Forest green.');
  const changed = { ...waiting, currentRevision: 3, workRevision: 2, cardChanged: true };
  studio.agentQuestions.mockResolvedValue([changed]);
  await refresh();
  expect(host.querySelector('.agent-question-compose [role=alert]')!.textContent).toContain('zum Kopieren');
  await click('Änderung speichern');
  expect(save).not.toHaveBeenCalled();
  await click('Abbrechen');
  await click('Antwort ändern');
  expect(host.querySelector('.agent-question-compose')!.textContent).toContain('Der Auftrag auf der Karte hat sich geändert');
  await changeAnswer('Pine green.');
  studio.agentQuestions.mockResolvedValue([{ ...changed, currentRevision: 4 }]);
  await refresh();
  await click('Änderung speichern');
  expect(save).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ expectedRevisions: { q: 3 }, answer: 'Pine green.' }));
});

it('preserves the draft but blocks a stale correction on refresh and never carries it to another project', async () => {
  const save = vi.fn();
  const studio = api({ agentQuestions: vi.fn().mockResolvedValue([waiting]), answerAgentQuestions: save });
  await inbox(); await settle();
  await click('Antwort ändern');
  await changeAnswer('My draft');
  studio.agentQuestions.mockResolvedValue([{ ...waiting, answerId: 'changed', answer: 'Blue.' }]);
  await act(async () => host.querySelector<HTMLButtonElement>('.agent-questions-heading button')!.click());
  expect(host.querySelector<HTMLTextAreaElement>('.agent-question-compose textarea')!.value).toBe('My draft');
  expect(host.querySelector('.agent-question-compose [role=alert]')!.textContent).toContain('zum Kopieren');
  await click('Änderung speichern');
  studio.agentQuestions.mockResolvedValue([{ ...waiting, projectId: 'next' }]);
  await inbox({ snapshot: { ...snapshot, project: { ...snapshot.project, id: 'next' } } }); await settle();
  expect(host.querySelector('.agent-question-compose')).toBeNull();
  expect(save).not.toHaveBeenCalled();
});

it('keeps a failed part visible', async () => {
  api({ requirementConflictBoard: vi.fn().mockRejectedValue(new Error('offline')) });
  await inbox(); await settle();
  expect(block()).toHaveLength(0);
  expect(host.querySelector('.requirement-conflicts [role=alert]')).not.toBeNull();
});

it('says it once for all projects as well, and names an unsuccessful search', async () => {
  const studio = api();
  await inbox(); await settle();
  await click('Alle Projekte'); await settle();
  const shown = () => [...block()].filter(item => !item.closest('[hidden]'));
  expect(shown()).toHaveLength(1);
  expect(host.querySelector('.cross-project-inbox input')).toBeNull();
  studio.globalInboxItems.mockResolvedValue({ items: Array.from({ length: 5 }, (_, index) => ({ id: 'plan:' + index, kind: 'plan', category: 'review', projectId: 'p', projectName: 'Project', sourceId: 's',
    title: 'Plan ' + index, detail: '', recordedAt: date, agentId: null })), hasMore: false, limitReached: false });
  await click('Dieses Projekt'); await click('Alle Projekte'); await settle();
  expect(shown()).toHaveLength(0);
  const search = host.querySelector<HTMLInputElement>('.cross-project-inbox input')!;
  studio.globalInboxItems.mockResolvedValue({ items: [], hasMore: false, limitReached: false });
  vi.useFakeTimers();
  try {
    await act(async () => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(search, 'xyz'); search.dispatchEvent(new Event('input', { bubbles: true })); });
    await act(async () => { await vi.advanceTimersByTimeAsync(200); });
  } finally { vi.useRealTimers(); }
  expect(shown()).toHaveLength(0);
  expect(host.querySelector('.cross-project-inbox')!.textContent).toContain('Keine Entscheidung passt zur Suche');
  expect(host.querySelector('.cross-project-inbox input')).not.toBeNull();
});

const request = { id: 'r', workspaceId: 'w', projectId: 'p', nodeId: 'n', title: 'Proposal', description: '', requesterName: 'Noa', createdAt: date, sourceRevision: 1, targetColumnId: 'todo', status: 'pending' };
const team = () => <DecisionParts heading={quiet => quiet ? null : <h2>Teamfreigaben</h2>}>
  <TeamPlanRequestInbox workspaceId="w" projectId="p" board={null} canDecide={false} onOpenNode={nothing} />
  <TeamPlanBundleInbox workspaceId="w" projectId="p" board={null} canDecide={false} onOpenNode={nothing} /></DecisionParts>;

it('counts the parts of the team in the view of the project', async () => {
  const studio = api({ listTeamPlanRequests: vi.fn().mockResolvedValue([]), listTeamPlanBundles: vi.fn().mockResolvedValue([]) });
  await inbox({ teamReviews: team() }); await settle();
  expect(block()).toHaveLength(1);
  expect(host.textContent).not.toMatch(/Teamfreigaben|Whiteboard-Anträge|Verknüpfte Aufgaben/);
  await act(async () => root.render(null));
  studio.listTeamPlanRequests.mockResolvedValue([request]);
  await inbox({ teamReviews: team() }); await settle();
  expect(block()).toHaveLength(0);
  expect(host.querySelector('h2 + *')).not.toBeNull();
  expect(host.textContent).toContain('Teamfreigaben');
  expect(host.textContent).toContain('Proposal');
  expect(host.textContent).not.toContain('Verknüpfte Aufgaben');
});

it('forgets a part that leaves the page', async () => {
  const Part = ({ state }: { state: DecisionState }) => { useDecisionPart(state); return null; };
  const show = (open: boolean) => act(async () => root.render(<DecisionParts><Part state="quiet" />{open && <Part state="open" />}</DecisionParts>));
  await show(true);
  expect(block()).toHaveLength(0);
  await show(false);
  expect(block()).toHaveLength(1);
});

it('does not flicker while a part looks again, and leaves a part alone that stands on its own', async () => {
  let spoken = false;
  const Part = ({ state }: { state: DecisionState }) => { spoken = useDecisionPart(state); return null; };
  const show = (state: DecisionState) => act(async () => root.render(<DecisionParts><Part state={state} /></DecisionParts>));
  await show('loading');
  expect(block()).toHaveLength(0);
  await show('quiet');
  expect(block()).toHaveLength(1);
  await show('loading');
  expect(block()).toHaveLength(1);
  expect(spoken).toBe(true);
  // Without a page around it nobody else says that nothing is open.
  await act(async () => root.render(<Part state="quiet" />));
  expect(spoken).toBe(false);
});

it('does not claim that nothing is open when the reviews could not be read', async () => {
  api({ reviewInboxItems: vi.fn().mockRejectedValue(new Error('EIO')) });
  await inbox(); await settle();
  expect(block()).toHaveLength(0);
  expect(host.querySelector('.decision-wait')).toBeNull();
  expect(host.querySelector('[role=alert]')).not.toBeNull();
});

it('starts a failed card of the queue again right here', async () => {
  api({ cardCriteria: vi.fn().mockResolvedValue([]) });
  const failed = { id: 'w', projectId: 'p', name: 'Autopilot: Card', cardIds: ['c'], steps: [{ id: 's', columnId: 'work', agentId: 'agent', requireApproval: false }],
    state: 'paused', pauseReason: 'review', currentStep: 0, createdAt: date, updatedAt: date, queueHold: { reason: 'x', at: date } };
  const again = vi.fn(async () => undefined);
  await inbox({ snapshot: { ...snapshot, cards: [{ id: 'c', title: 'Card' }], workflows: [failed] }, onRetryQueueCard: again }); await settle();
  await click('Noch einmal versuchen');
  expect(again).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', workflowId: 'w', expected: { state: 'paused', currentStep: 0, pauseReason: 'review', updatedAt: date } });
  await inbox({ snapshot: { ...snapshot, cards: [{ id: 'c', title: 'Card' }], workflows: [{ ...failed, queueHold: undefined }] }, onRetryQueueCard: again }); await settle();
  expect(host.textContent).toContain('Zum Workflow');
  expect(host.textContent).not.toContain('Noch einmal versuchen');
});
