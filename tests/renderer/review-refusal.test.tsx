// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { activityItems } from '../../src/renderer/activity-data';
import { cardWorkflowSignal } from '../../src/renderer/board-workflow-signals';
import { displayActivity } from '../../src/renderer/components/activity-language';
import { BoardWorkflowMarkers } from '../../src/renderer/components/BoardWorkflowMarkers';
import { directDecision } from '../../src/renderer/components/DecisionRow';
import { CardRefusal } from '../../src/renderer/components/ReviewRefusal';
import { reviewRefusalText } from '../../src/renderer/components/review-refusal-language';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import { decisionItems } from '../../src/renderer/decision-inbox';
import { LANGUAGE_OPTIONS, type LanguagePreference } from '../../src/renderer/language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { openRefusal } from '../../src/renderer/review-refusal';
import type { RefusedReview } from '../../src/shared/review-refusal';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import type { WorkflowRunEvidence } from '../../src/shared/workflow-evidence';
import { clearShown, leftInGerman, press, show } from './shown-language';

const at = '2026-12-31T08:49:54.000Z';
const said = '**Score counts twice.** The second report adds points again:\n\n- first 10\n- then 20';
const refused: RefusedReview = { step: 0, cards: [{ cardId: 'card', sessionId: 'review-run', text: said, at }] };
const flow = (more: Partial<Workflow> = {}): Workflow => ({ id: 'flow', projectId: 'project', name: 'Score route', cardIds: ['card'],
  steps: [{ id: 'build', columnId: 'build', agentId: 'builder', requireApproval: false, useWorktree: true },
    { id: 'review', columnId: 'review', agentId: 'reviewer', requireApproval: false, useWorktree: true, qualityReview: true }],
  state: 'paused', currentStep: 1, pauseReason: 'review', refused, createdAt: at, updatedAt: at, ...more });
const agent = (id: string, name: string) => ({ id, name, kind: 'claude' as const, command: 'claude', args: [], model: null, enabled: true });
const snapshot = (workflow = flow(), more: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({
  project: { id: 'project', name: 'Train', path: '/synthetic/train', createdAt: at },
  columns: ['todo', 'build', 'review'].map((id, position) => ({ id, projectId: 'project', name: ['To Do', 'Executing', 'Code Review'][position]!, position, autoStart: false, agentId: null, model: null, effort: null })),
  cards: ['card', 'other'].map((id, position) => ({ id, projectId: 'project', columnId: 'review', title: ['Score', 'Door'][position]!, description: '', priority: 'none' as const, labels: [], position, createdAt: at, updatedAt: at, archivedAt: null })),
  agents: [agent('builder', 'Builder'), agent('reviewer', 'Checker')], sessions: [], workflows: [workflow], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: at }, ...more });
const mutate = async <T,>(action: () => Promise<T>): Promise<T> => action();
const expected = { state: 'paused', currentStep: 1, pauseReason: 'review', updatedAt: at };

async function page(workflow = flow(), language: LanguagePreference = 'de', more: Record<string, unknown> = {}) {
  const setWorkflowState = vi.fn(async () => workflow);
  // The rest of the page keeps loading.
  const none = () => new Promise(() => undefined), empty = async () => [];
  const studio = new Proxy({ setWorkflowState, codexModels: empty, reviewedPlans: empty, workflowPlans: empty, ...more } as Record<string, unknown>, { get: (known, name: string) => known[name] ?? none });
  const host = await show(language, studio, <WorkflowView snapshot={snapshot(workflow)} mutate={mutate} />);
  return { host: host.querySelector<HTMLElement>('#workflow-flow')!, setWorkflowState };
}
const buttons = (host: HTMLElement) => [...host.querySelectorAll('.workflow-actions button, .review-refusal-ways button')].map(button => `${button.textContent!.trim()}${button.classList.contains('primary-button') ? ' !' : ''}`);

afterEach(clearShown);

describe('a version the independent review did not release', () => {
  it('says who refused it and why, right at the workflow, and has it corrected with one click', async () => {
    const { host, setWorkflowState } = await page();
    expect(host.querySelector('.review-refusal-head strong')!.textContent).toBe('Checker hat diese Fassung nicht freigegeben.');
    expect(host.querySelector('.result-report')!.textContent).toContain('Score counts twice. The second report adds points again:');
    expect([...host.querySelectorAll('.result-report li')].map(item => item.textContent)).toEqual(['first 10', 'then 20']);
    expect(host.querySelector('.workflow-actions > span')!.textContent).toBe('Der Agent aus „Executing“ bekommt diese Punkte. Danach wird die neue Fassung geprüft.');
    // The words of a run that broke off would lead somewhere else.
    expect(host.textContent).not.toContain('Schritt erneut starten');
    expect(buttons(host)).toEqual(['Nachbessern lassen !', 'Erneut prüfen']);
    await press(host, '.workflow-actions .primary-button');
    expect(setWorkflowState).toHaveBeenCalledExactlyOnceWith({ id: 'flow', state: 'running', expected, correct: true });
    await press(host, '.workflow-actions .secondary-button');
    expect(setWorkflowState).toHaveBeenLastCalledWith({ id: 'flow', state: 'running', expected });
  });

  it('gives a card of the queue back to the queue, from its workflow and from the decisions', async () => {
    const held = flow({ queueHold: { reason: 'Die unabhängige Prüfung hat diese Fassung nicht freigegeben.', at } }), retryQueueCard = vi.fn(async () => held);
    const input = { projectId: 'project', workflowId: 'flow', expected, correct: true };
    const { host, setWorkflowState } = await page(held, 'de', { retryQueueCard });
    await press(host, '.workflow-actions .primary-button');
    expect(retryQueueCard).toHaveBeenCalledExactlyOnceWith(input);
    await press(host, '.workflow-actions .secondary-button');
    expect(retryQueueCard).toHaveBeenLastCalledWith({ projectId: 'project', workflowId: 'flow', expected });
    const board = snapshot(held), item = decisionItems(board, 'de').find(entry => entry.workflowId === 'flow')!;
    expect(item).toMatchObject({ title: 'Nicht freigegeben: Score', cardId: 'card', nextAction: 'Der Agent aus „Executing“ bekommt diese Punkte. Danach wird die neue Fassung geprüft.' });
    expect(item.retry).toBeUndefined();
    const decision = directDecision(board, item, 'de')!;
    expect(decision.label).toBe('Nachbessern lassen');
    await decision.run();
    expect(retryQueueCard).toHaveBeenLastCalledWith(input);
    expect(retryQueueCard).toHaveBeenCalledTimes(3);
    expect(setWorkflowState).not.toHaveBeenCalled();
  });

  it('puts another review first once somebody worked on the card, and offers nothing else without an agent that may correct', () => {
    const later = openRefusal(flow({ refused: { ...refused, cards: [{ ...refused.cards[0]!, later: true }] } }), snapshot().columns, 'de')!;
    expect(later.note).toBe('Seit dieser Prüfung wurde an der Karte weitergearbeitet.');
    expect(later.ways.map(way => [way.label, way.correct])).toEqual([['Erneut prüfen', undefined], ['Nachbessern lassen', true]]);
    const alone = openRefusal(flow({ refused: { ...refused, step: null } }), snapshot().columns, 'de')!;
    expect(alone.ways).toEqual([{ label: 'Erneut prüfen' }]);
    expect(alone.note).toContain('Bessere selbst nach');
    const limitWait = { program: 'Codex', reachedAt: at, resetsAt: null, resumeAt: null, ask: null, detail: null, waitsForSlot: false } as unknown as Workflow['limitWait'];
    for (const more of [{ state: 'running' }, { limitWait }, { waitingForExit: true }, { queueSkip: { reason: 'Skipped', at } }, { refused: undefined }] as Array<Partial<Workflow>>)
      expect(openRefusal(flow(more), snapshot().columns, 'de')).toBeUndefined();
  });

  it('names the cards where a step holds several, and leaves the others alone', async () => {
    const { host } = await page(flow({ cardIds: ['card', 'other'], refused: { step: 0, cards: [...refused.cards, { cardId: 'other', sessionId: 'second-run', text: 'The door has no test.', at }] },
      stepCards: [{ cardId: 'card', sessionId: 'review-run', state: 'needs_review' }, { cardId: 'other', sessionId: 'second-run', state: 'needs_review' }] }));
    expect([...host.querySelectorAll('.review-refusal h4, .review-refusal .text-button')].map(title => title.textContent)).toEqual(['Score', 'Door']);
    expect([...host.querySelectorAll('.wf-step-state')].map(state => state.textContent)).toEqual(['Nicht freigegeben', 'Nicht freigegeben']);
  });

  it('shows the same on the page of the card, only with what concerns this card', async () => {
    const setWorkflowState = vi.fn(async () => flow()), workflow = flow({ cardIds: ['card', 'other'], refused: { step: 0, cards: [...refused.cards, { cardId: 'other', sessionId: 'second-run', text: 'The door has no test.', at }] } });
    const host = await show('de', { setWorkflowState }, <CardRefusal refusal={openRefusal(workflow, snapshot().columns, 'de')!} workflow={workflow} snapshot={snapshot(workflow)} cardId="other" language="de" mutate={mutate} />);
    expect(host.querySelector('.review-refusal')!.textContent).toContain('The door has no test.');
    expect(host.textContent).not.toContain('Score counts twice');
    expect(buttons(host)).toEqual(['Nachbessern lassen !', 'Erneut prüfen']);
  });

  it('asks under Decisions for the correction and not for a repeated step', async () => {
    const setWorkflowState = vi.fn(async () => flow());
    vi.stubGlobal('studio', { setWorkflowState });
    const [item] = decisionItems(snapshot());
    expect(item).toMatchObject({ category: 'review', label: 'Nicht freigegeben', subject: 'Score route', reason: 'Checker hat diese Fassung nicht freigegeben.' });
    expect(item!.nextAction).toContain('Danach wird die neue Fassung geprüft.');
    const decision = directDecision(snapshot(), item!, 'de')!;
    expect(decision).toMatchObject({ label: 'Nachbessern lassen' });
    expect(decision.careful).toBeFalsy();
    await decision.run();
    expect(setWorkflowState).toHaveBeenCalledExactlyOnceWith({ id: 'flow', state: 'running', expected, correct: true });
  });

  it('is no failed run on the board and in the activity', async () => {
    const evidence = { flow: { projectId: 'project', workflowId: 'flow', rows: [{ cardId: 'card', stepIndex: 0, state: 'complete' }, { cardId: 'card', stepIndex: 1, state: 'needs_review' }] } } as unknown as Record<string, WorkflowRunEvidence>;
    const signal = cardWorkflowSignal('card', [flow()], evidence, 'de', 'Score')!;
    expect(signal).toMatchObject({ refused: true });
    expect(signal.summary).toContain('Nicht freigegeben');
    const host = await show('de', {}, <BoardWorkflowMarkers cardId="card" signal={signal} />);
    expect(host.querySelector('.board-workflow-attention')!.textContent).toBe('Nicht freigegeben');
    expect(cardWorkflowSignal('card', [flow({ refused: undefined })], evidence, 'de', 'Score')).not.toHaveProperty('refused');
    const [entry] = activityItems(snapshot(), Date.parse(at) + 60_000, 'workflow');
    expect(entry).toMatchObject({ status: 'attention', statusLabel: 'Nicht freigegeben', detail: 'Antwort der Prüfung lesen' });
    expect(displayActivity(entry!, 'en')).toMatchObject({ statusLabel: 'Not released', detail: 'Read the answer of the review' });
  });

  it.each(LANGUAGE_OPTIONS.map(({ value }) => value).filter(value => value !== 'de'))('leaves nothing in German in %s', async language => {
    const { host } = await page(flow(), language);
    expect(leftInGerman(host, language, reviewRefusalText, ['Score route', 'Executing', 'Code Review'])).toEqual([]);
    expect(new Set(buttons(host)).size).toBe(2);
    for (const reason of ['Independent review reads only text and cannot see Bilder/Zug.png. Review this change yourself.',
      'This change is too large for the independent review, most of it is in src/zug.luau. The review reads up to 100,000 characters. Review it yourself or split the task.']) {
      const text = shownFailure(language, reason);
      expect(text).toMatch(/Bilder\/Zug\.png|src\/zug\.luau/);
      if (language !== 'en') expect(text).not.toBe(reason);
    }
  });
});
