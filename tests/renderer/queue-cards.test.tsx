// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QueueStartPreview } from '../../src/renderer/components/QueueStartPreview';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import { deviceRunCopy } from '../../src/renderer/components/device-runs-language';
import { queueCardsText } from '../../src/renderer/components/queue-cards-language';
import { queueStartText } from '../../src/renderer/components/queue-start-phrases-language';
import { decisionItems } from '../../src/renderer/decision-inbox';
import type { LanguagePreference } from '../../src/renderer/language';
import type { QueueOutlook } from '../../src/shared/queue-cards';
import { queueStartReview, type QueueStartPlan } from '../../src/shared/queue-start-review';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import { queueLimitPause, type LimitWait } from '../../src/shared/usage-limit';
import { clearShown, leftInGerman, press, show } from './shown-language';

afterEach(clearShown);

const at = '2028-01-01T10:00:00.000Z';
const names = ['Tomaten', 'Gurken', 'Kürbis', 'Salat', 'Bohnen', 'Möhren', 'Gewächshaus', '/garden', 'To Do', 'Executing', 'Review', 'Ablauf Beet'];
const card = (id: string, title: string) => ({ id, projectId: 'project', columnId: 'todo', title, description: '', priority: 'none' as const,
  labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null });
const cards = [card('a', 'Tomaten'), card('b', 'Gurken'), card('c', 'Kürbis'), card('d', 'Salat')];
const column = (id: string, name: string, position: number) => ({ id, projectId: 'project', name, position, autoStart: false, agentId: null, model: null, effort: null });
const flow = (cardId: string, more: Partial<Workflow> = {}): Workflow => ({ id: `flow-${cardId}`, projectId: 'project', name: `Ablauf Beet ${cardId}`, cardIds: [cardId],
  steps: [{ id: 'execute', columnId: 'execute', agentId: 'agent', requireApproval: false }, { id: 'review', columnId: 'review', agentId: null, requireApproval: false }],
  state: 'running', currentStep: 0, createdAt: at, updatedAt: at, ...more });
const template = flow('z', { id: 'template', name: 'Ablauf Beet', state: 'draft', cardIds: [] });
const snapshot = (queue: Partial<ProjectSnapshot['queue']>, workflows: Workflow[] = []): ProjectSnapshot => ({
  project: { id: 'project', name: 'Gewächshaus', path: '/garden', createdAt: at },
  columns: [column('todo', 'To Do', 0), column('execute', 'Executing', 1), column('review', 'Review', 2)],
  cards, agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true }],
  sessions: [], workflows: [template, ...workflows], notes: [],
  queue: { projectId: 'project', state: 'running', templateWorkflowId: 'template', activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: at, ...queue },
});
const outlook = (more: Partial<QueueOutlook> = {}): QueueOutlook => ({ width: { cards: 4, set: 4, reason: null }, deviceLimit: null, next: [], waiting: { cards: [], more: false }, leftOut: 0, divided: [], ...more });
const mutate = async <T,>(action: () => Promise<T>) => { try { return await action(); } catch { return null; } };
const studio = (answer: QueueOutlook) => ({
  queueOutlook: vi.fn(async () => answer), setProjectRunCapacity: vi.fn(async () => 2), skipQueuedCard: vi.fn(async () => ({})), retryQueueCard: vi.fn(async () => ({})),
  queueResults: vi.fn(async () => ({ projectId: 'project', total: 0, truncated: false, counts: { done: 0, 'needs-attention': 0, running: 0, skipped: 0, pending: 0 },
    items: [], latestActivation: null, latestItems: [], latestTruncated: false })),
  workflowAgentSettings: vi.fn(async () => ({ agentId: null, model: null, effort: null })), detectAgents: vi.fn(async () => []),
  reviewedPlans: vi.fn(async () => []), reviewRules: vi.fn(async () => []),
});
async function toggleRules(host: HTMLElement) {
  const section = host.querySelector<HTMLDetailsElement>('#workflow-queue')!;
  await act(async () => {
    const changed = new Promise<void>(resolve => section.addEventListener('toggle', () => resolve(), { once: true }));
    section.querySelector('summary')!.click();
    await changed;
  });
}

const page = async (board: ProjectSnapshot, answer = outlook(), language: LanguagePreference = 'de', opened = vi.fn()) => {
  const api = studio(answer);
  const host = await show(language, api, <WorkflowView snapshot={board} mutate={mutate} language={language} onOpenCard={opened} />);
  return { api, host, opened, part: (name: string) => host.querySelector<HTMLElement>(`[data-queue="${name}"]`), };
};
const rows = (part: HTMLElement | null) => [...part?.querySelectorAll('li') ?? []].map(item => item.textContent ?? '');
const setting = (host: HTMLElement) => host.querySelector<HTMLSelectElement>('[data-queue="width"] select')!;

const limit: LimitWait = { program: 'Codex', reachedAt: at, resetsAt: '2028-01-01T12:00:00.000Z', resumeAt: '2028-01-01T12:01:00.000Z', ask: null, detail: null, waitsForSlot: false };
const busy = [flow('a'), flow('b', { currentStep: 1, state: 'paused', pauseReason: 'manual' }), flow('c', { state: 'done', currentStep: 2 }), flow('d', { state: 'paused', pauseReason: 'user', limitWait: limit })];
const active = busy.map(item => item.id);
const failedTest = 'Automatischer Kartentest nicht bestanden: verify';

describe('the number of cards at once', () => {
  it('waits for the closed rules to be opened before checking folders for a disabled queue', async () => {
    const api = studio(outlook());
    // The usual translation helper opens every details element on mount.
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', api);
    const host = document.body.appendChild(document.createElement('div'));
    const root = createRoot(host);
    try {
      const render = () => act(async () => root.render(<WorkflowView snapshot={snapshot({ state: 'off' })} mutate={mutate} language="de" />));
      await render();
      await render();
      expect(api.queueOutlook).not.toHaveBeenCalled();
      expect(api.queueResults).not.toHaveBeenCalled();
      await toggleRules(host);
      expect(api.queueOutlook).toHaveBeenCalledExactlyOnceWith('project');
      expect(api.queueResults).toHaveBeenCalledExactlyOnceWith('project');
      expect(setting(host).value).toBe('4');
      await toggleRules(host);
      await render();
      expect(api.queueOutlook).toHaveBeenCalledTimes(1);
      api.queueOutlook.mockResolvedValueOnce(outlook({ width: { cards: 2, set: 2, reason: null } }));
      await toggleRules(host);
      expect(api.queueOutlook).toHaveBeenCalledTimes(2);
      expect(api.queueResults).toHaveBeenCalledTimes(2);
      expect(setting(host).value).toBe('2');
      expect(api.setProjectRunCapacity).not.toHaveBeenCalled();
    } finally { await act(async () => root.unmount()); }
  });

  it('is set for the project, also while the queue runs', async () => {
    const { api, host, part } = await page(snapshot({}));
    expect(setting(host).value).toBe('4');
    expect(part('width')!.textContent).toContain('Bis zu 4 Karten gleichzeitig, jede in ihrem eigenen Arbeitsordner.');
    expect(part('width')!.textContent).toContain('beginnen beim letzten Commit');
    await act(async () => { setting(host).value = '2'; setting(host).dispatchEvent(new Event('change', { bubbles: true })); });
    expect(api.setProjectRunCapacity).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', capacity: 2 });
    expect(setting(host).disabled).toBe(false);
    api.setProjectRunCapacity.mockImplementation(() => new Promise(() => {}));
    await act(async () => { setting(host).value = '3'; setting(host).dispatchEvent(new Event('change', { bubbles: true })); });
    expect(setting(host).disabled).toBe(true);
  });

  it('leaves every part of the page a key of its own', async () => {
    const complaint = vi.spyOn(console, 'error').mockImplementation(() => {});
    await page(snapshot({}));
    const said = complaint.mock.calls;
    complaint.mockRestore();
    expect(said).toEqual([]);
  });

  it.each([
    ['no-git', 'hat noch keinen Commit'], ['integrates', 'automatisch in das Projekt übernommen'],
  ] as const)('says why there is only one card: %s', async (reason, words) => {
    const { host, part } = await page(snapshot({}), outlook({ width: { cards: 1, set: 3, reason } }));
    expect(setting(host).value).toBe('3');
    expect(part('width')!.textContent).toContain(words);
    expect(part('width')!.textContent).not.toContain('jede in ihrem eigenen Arbeitsordner');
  });

  it('mentions the limit of this computer only when it is smaller', async () => {
    expect((await page(snapshot({}), outlook({ deviceLimit: 2 }))).part('width')!.textContent).toContain('höchstens 2 Läufe gleichzeitig');
    await clearShown();
    expect((await page(snapshot({}), outlook({ deviceLimit: 4 }))).part('width')!.textContent).not.toContain('Dieser Computer');
  });

  it('keeps going around blocked cards whenever there are several', async () => {
    const box = (host: HTMLElement) => [...host.querySelectorAll('label')].find(label => label.textContent!.includes('Bei blockierten Karten'))!.querySelector('input')!;
    const several = box((await page(snapshot({ state: 'off' }))).host);
    expect([several.checked, several.disabled]).toEqual([true, true]);
    await clearShown();
    const one = box((await page(snapshot({ state: 'off' }), outlook({ width: { cards: 1, set: 1, reason: null } }))).host);
    expect([one.checked, one.disabled]).toEqual([false, false]);
  });
});

describe('the cards of the queue', () => {
  it('shows every card in work with its own state', async () => {
    const { part, opened } = await page(snapshot({ activeWorkflowId: active[0]!, activeWorkflowIds: active }, busy));
    const [first, second, third, ...more] = rows(part('active'));
    expect(first).toContain('Tomaten'); expect(first).toContain('Schritt 1 von 2 · Executing');
    expect(second).toContain('Kürbis'); expect(second).toContain('Das Ergebnis wird geprüft.');
    expect(third).toContain('Salat'); expect(third).toContain('Nutzungslimit');
    expect(more).toEqual([]);
    expect(rows(part('finished'))).toEqual([expect.stringContaining('Gurken')]);
    expect([...part('active')!.querySelectorAll('a')].map(link => link.getAttribute('href'))).toEqual(['a', 'c', 'd'].map(id => `#workflow-flow-${id}`));
    expect(part('active')!.textContent).not.toContain('überspringen');
    await press(part('active')!, 'li button');
    expect(opened).toHaveBeenCalledExactlyOnceWith('a');
  });

  it('says that a card waits for a place, and offers no taken card as the route', async () => {
    const { host, part } = await page(snapshot({ activeWorkflowId: 'flow-b', activeWorkflowIds: ['flow-b', 'flow-a'] }, [flow('b'), flow('a', { slotWait: 'device' })]));
    expect(rows(part('active'))[1]).toContain(`${deviceRunCopy('de').reasons.device} · Schritt 1 von 2`);
    const route = [...host.querySelectorAll('label')].find(label => label.textContent!.startsWith('Workflow-Route'))!;
    expect([...route.querySelectorAll('option')].map(option => option.value)).toEqual(['', 'template']);
  });

  it('says when the agent works on the points of a review', async () => {
    const board = snapshot({ activeWorkflowId: 'flow-c', activeWorkflowIds: ['flow-c'] }, [flow('c', { state: 'done', currentStep: 2 })]);
    const session = { id: 'run', cardId: 'c', state: 'running' } as ProjectSnapshot['sessions'][number];
    expect(rows((await page({ ...board, sessions: [session] })).part('active'))[0]).toContain('Nach der Prüfung wird nachgebessert.');
    expect(rows((await page({ ...board, sessions: [{ ...session, state: 'exited' }] })).part('active'))[0]).toContain('Das Ergebnis wird geprüft.');
  });

  it('leaves out a finished card while the queue is paused, unless the queue tests it', async () => {
    const flows = [flow('c', { state: 'done', currentStep: 2 }), flow('b', { state: 'paused', pauseReason: 'user' })];
    const shown = async (queue: Partial<ProjectSnapshot['queue']>, sessions: ProjectSnapshot['sessions'] = []) => [...(await page({ ...snapshot({ activeWorkflowId: 'flow-c',
      activeWorkflowIds: ['flow-c', 'flow-b'], ...queue }, flows), sessions })).host.querySelectorAll('[data-queue] li')].some(row => row.textContent!.includes('Kürbis'));
    expect(await shown({ state: 'running' })).toBe(true);
    expect(await shown({ state: 'paused' })).toBe(false);
    expect(await shown({ state: 'paused', autoTest: true })).toBe(true);
    expect(await shown({ state: 'paused' }, [{ id: 'run', cardId: 'c', state: 'running' } as ProjectSnapshot['sessions'][number]])).toBe(true);
  });

  it('lets the person answer the question a run ended with, right where the card waits', async () => {
    const asks = flow('b', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'Der Agent wartet auf deine Antwort.', at }, question: { id: 'q', text: 'Darf ich das alte Werkzeug nehmen?', revision: 3 } });
    const failed = flow('a', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'Agentenlauf prüfen; ein erneuter Start kann eine Aktion wiederholen.', at } });
    const { api, part, host } = await page(snapshot({}, [asks, failed]));
    const answerAgentQuestions = vi.fn(async () => []);
    Object.assign(api, { answerAgentQuestions });
    const row = [...part('held')!.querySelectorAll('li')].find(item => item.textContent!.includes('Gurken'))!;
    expect(row.textContent).toContain('Der Agent fragt: Darf ich das alte Werkzeug nehmen?');
    expect(row.textContent).not.toContain('Noch einmal versuchen');
    // It stands with the questions there, not a second time as a run to look at.
    expect(decisionItems(snapshot({}, [asks, failed])).map(item => item.workflowId)).toEqual(['flow-a']);
    // One of the two cards can be tried again, so there is nothing to try for all of them.
    expect(part('held')!.textContent).not.toContain('Alle 2 noch einmal versuchen');
    await press(host, '[aria-label="Antworten: Gurken"]');
    const field = row.querySelector('textarea')!;
    expect(row.textContent).toContain('Mit deiner Antwort macht der Agent an dieser Karte weiter.');
    expect(row.querySelector<HTMLButtonElement>('.queue-card-answer .primary-button')!.disabled).toBe(true);
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, ' Nein. ');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => row.querySelector<HTMLButtonElement>('.queue-card-answer .primary-button')!.click());
    expect(answerAgentQuestions).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', questionIds: ['q'], expectedRevisions: { q: 3 }, answer: 'Nein.' });
    expect(api.retryQueueCard).not.toHaveBeenCalled();
  });

  it('skips each of the paused cards on its own once the queue is stopped', async () => {
    const paused = [flow('a', { state: 'paused', pauseReason: 'review' }), flow('b', { state: 'paused', pauseReason: 'review' })];
    const { api, host, part } = await page(snapshot({ state: 'paused', activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a', 'flow-b', 'flow-c'] }, [...paused, flow('c')]));
    const buttons = [...part('held')!.querySelectorAll('button')].filter(button => button.textContent === 'Endgültig überspringen');
    expect(buttons).toHaveLength(2);
    await act(async () => buttons[1]!.click());
    expect(host.querySelector('.dialog strong')!.textContent).toBe('Gurken');
    expect(host.querySelector('.dialog')!.textContent).toContain('Eine angehaltene Queue bleibt angehalten, bis du sie ausdrücklich aktivierst.');
    await act(async () => {
      const field = host.querySelector<HTMLTextAreaElement>('.dialog textarea')!;
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Nicht mehr nötig');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await press(host, '.dialog button[type=submit]');
    expect(api.skipQueuedCard).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', workflowId: 'flow-b', reason: 'Nicht mehr nötig' });
  });

  it('lists the cards set aside with their reason while the others go on', async () => {
    const aside = [flow('b', { state: 'done', currentStep: 2, queueHold: { reason: failedTest, at } }),
      flow('a', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'Von dir angehalten. Setze die Karte fort, wenn sie weiterlaufen soll.', at: '2028-01-01T11:00:00.000Z' } }),
      flow('c', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'Früher', at }, queueSkip: { reason: 'Erledigt', at } })];
    const { host, part } = await page(snapshot({}, aside));
    const [first, second, ...more] = rows(part('held'));
    expect(more).toEqual([]);
    expect(first).toContain('Tomaten'); expect(first).toContain('Von dir angehalten.'); expect(first).toContain('Endgültig überspringen');
    expect(first).not.toContain('sobald du die Karte verschiebst');
    expect(second).toContain('Gurken'); expect(second).toContain(failedTest); expect(second).toContain('sobald du die Karte verschiebst');
    expect(second).not.toContain('Endgültig überspringen');
    expect(host.querySelector('#workflow-flow-a')!.textContent).toContain('Nicht fertig geworden');
    expect(host.querySelector('#workflow-flow-b')!.textContent).toContain(failedTest);
  });

  const run = (id: string, state: 'failed' | 'exited' | 'stopped', exitCode: number | null) => ({ id: `run-${id}`, projectId: 'project', cardId: id, agentId: 'agent', state, startedAt: at, endedAt: at, exitCode, output: '' });
  const interrupted = 'Agentenlauf prüfen; ein erneuter Start kann eine Aktion wiederholen.';
  const stuck = [flow('a', { state: 'paused', pauseReason: 'review', queueHold: { reason: interrupted, at } }), flow('b', { state: 'paused', pauseReason: 'review' }),
    flow('c', { state: 'draft', queueHold: { reason: 'x', at: '2028-01-01T09:00:00.000Z' }, startError: { message: 'Projektordner wurde nicht gefunden.', at } })];
  const stopped = { ...snapshot({ state: 'off', activeWorkflowId: 'flow-b', activeWorkflowIds: ['flow-b'] }, stuck), sessions: [run('a', 'exited', 1), run('b', 'stopped', null)] };

  it('lists cards that failed or were interrupted apart from those in work, with a plain reason', async () => {
    const { part } = await page(stopped);
    expect(part('active')).toBeNull();
    expect(part('held')!.textContent).toContain('Nicht fertig geworden');
    expect(part('held')!.textContent).toContain('Ein neuer Versuch kann wiederholen, was der Agent schon getan hat.');
    expect(part('held')!.textContent).not.toContain('macht ohne diese Karten weiter');
    const said = Object.fromEntries(rows(part('held')).map(text => [text.slice(0, 3), text]));
    expect(said.Tom).toContain('Der Lauf des Agenten ist fehlgeschlagen.');
    expect(said.Gur).toContain('Der Lauf wurde unterbrochen.');
    expect(said['Kür']).toContain('Projektordner wurde nicht gefunden.');
    expect(part('held')!.textContent).not.toContain(interrupted);
  });

  it('tries one card again from its row, with what the person has seen', async () => {
    const { api, part } = await page(stopped);
    let finish = () => {};
    api.retryQueueCard.mockImplementation(() => new Promise(resolve => { finish = () => resolve({}); }));
    const again = () => [...part('held')!.querySelectorAll<HTMLButtonElement>('li button')].filter(button => button.textContent === 'Noch einmal versuchen');
    expect(again().map(button => button.getAttribute('aria-label')).sort()).toEqual(['Gurken', 'Kürbis', 'Tomaten'].map(title => `Noch einmal versuchen: ${title}`));
    await act(async () => again().find(button => button.getAttribute('aria-label')!.endsWith('Gurken'))!.click());
    expect(api.retryQueueCard).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', workflowId: 'flow-b', expected: { state: 'paused', currentStep: 0, pauseReason: 'review', updatedAt: at } });
    expect(again().every(button => button.disabled)).toBe(true);
    await act(async () => finish());
    expect(again().some(button => button.disabled)).toBe(false);
  });

  it('tries all of them again, also when one of them cannot start', async () => {
    const { api, part } = await page(stopped);
    api.retryQueueCard.mockRejectedValueOnce(new Error('Workflow changed. Review the current step before continuing.'));
    await press(part('held')!, '.queue-cards-again');
    expect(new Set(api.retryQueueCard.mock.calls.map(([input]: [{ workflowId: string }]) => input.workflowId))).toEqual(new Set(['flow-a', 'flow-b', 'flow-c']));
    await clearShown();
    const single = await page(snapshot({}, [stuck[0]!]));
    expect(single.part('held')!.querySelector('.queue-cards-again')).toBeNull();
  });

  it('has a version the review did not release corrected instead of reviewed again', async () => {
    const steps = [{ id: 'execute', columnId: 'execute', agentId: 'agent', requireApproval: false }, { id: 'review', columnId: 'review', agentId: 'checker', requireApproval: false, qualityReview: true }];
    const refused = (cardId: string, more: Partial<Workflow> = {}) => flow(cardId, { steps, state: 'paused', currentStep: 1, pauseReason: 'review',
      refused: { step: 0, cards: [{ cardId, sessionId: `run-${cardId}`, text: 'The bed is still empty.', at }] }, queueHold: { reason: 'Die unabhängige Prüfung hat diese Fassung nicht freigegeben.', at }, ...more });
    const { api, part } = await page(snapshot({}, [refused('a')]));
    expect(rows(part('held'))[0]).toContain('Die unabhängige Prüfung hat diese Fassung nicht freigegeben.');
    expect(part('held')!.textContent).not.toContain('Noch einmal versuchen');
    expect(part('held')!.textContent).not.toContain('Ein neuer Versuch kann wiederholen');
    const button = [...part('held')!.querySelectorAll<HTMLButtonElement>('li button')].find(item => item.textContent === 'Nachbessern lassen')!;
    expect(button.getAttribute('aria-label')).toBe('Nachbessern lassen: Tomaten');
    await act(async () => button.click());
    expect(api.retryQueueCard).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', workflowId: 'flow-a', correct: true,
      expected: { state: 'paused', currentStep: 1, pauseReason: 'review', updatedAt: at } });
    await clearShown();
    // Together with a card whose agent did not get through, and one that somebody worked on since its review.
    const later = refused('c'), mixed = await page(snapshot({}, [refused('a'), stuck[2]!, { ...later, id: 'flow-d', cardIds: ['d'], refused: { step: 0, cards: [{ ...later.refused!.cards[0]!, cardId: 'd', later: true }] } }]));
    expect(mixed.part('held')!.textContent).toContain('Ein neuer Versuch kann wiederholen');
    await press(mixed.part('held')!, '.queue-cards-again');
    expect(Object.fromEntries(mixed.api.retryQueueCard.mock.calls.map(([input]: [{ workflowId: string; correct?: true }]) => [input.workflowId, input.correct]))).toEqual({ 'flow-a': true, 'flow-c': undefined, 'flow-d': undefined });
  });

  it('offers no new try where none is possible', async () => {
    const { part } = await page(snapshot({ activeWorkflowId: active[0]!, activeWorkflowIds: active }, [...busy, flow('a', { id: 'held', state: 'done', queueHold: { reason: failedTest, at } })]));
    for (const name of ['active', 'finished', 'held']) expect(part(name)!.textContent).not.toContain('Noch einmal versuchen');
    expect(part('held')!.textContent).not.toContain('Ein neuer Versuch');
  });

  it('calls what it has begun not work while nothing runs', async () => {
    const waits = [flow('a', { state: 'paused', pauseReason: 'user' })];
    const { part } = await page(snapshot({ state: 'off', activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a'] }, waits));
    expect(part('active')!.querySelector('strong')!.textContent).toBe('Schon begonnen');
    await clearShown();
    expect((await page(snapshot({ activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a'] }, [flow('a')]))).part('active')!.querySelector('strong')!.textContent).toBe('In Arbeit');
  });

  it('leaves out a card that is back in To Do, because it is up next', async () => {
    const back = [flow('a', { state: 'paused', pauseReason: 'review', queueReturned: true }), flow('b', { state: 'paused', pauseReason: 'manual', currentStep: 1, queueReturned: true, queueHold: { reason: 'x', at } })];
    const { host, part } = await page(snapshot({ state: 'off', activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a'] }, back), outlook({ next: [{ id: 'a', title: 'Tomaten' }] }));
    expect([part('active'), part('finished'), part('held')]).toEqual([null, null, null]);
    expect(rows(part('next'))).toEqual(['Tomaten']);
    expect(host.querySelector('#workflow-flow-a .state-badge')!.textContent).toBe('Zurück in To Do');
    expect(host.querySelector('#workflow-flow-a .workflow-actions')!.textContent).toContain('Die Automatik beginnt diese Karte von vorn');
  });

  it('says why cards in To Do are not taken', async () => {
    const { part } = await page(snapshot({}), outlook({ leftOut: 2 }));
    expect(part('next')!.textContent).toContain('2 Karten in To Do haben einen eigenen Ablauf oder wurden übersprungen. Die Automatik nimmt sie nicht.');
    expect(part('next')!.textContent).not.toContain('Keine freie To-Do-Karte vorhanden.');
    await clearShown();
    expect((await page(snapshot({}), outlook({ leftOut: 1 }))).part('next')!.textContent).toContain('Eine Karte in To Do hat einen eigenen Ablauf oder wurde übersprungen.');
  });

  it('shows the first five of many cards set aside and the rest on request', async () => {
    const many = Array.from({ length: 7 }, (_, index) => flow('a', { id: `held-${index}`, state: 'done', queueHold: { reason: failedTest, at } }));
    const { part } = await page(snapshot({}, many));
    expect(rows(part('held'))).toHaveLength(5);
    await press(part('held')!, '.queue-cards-more');
    expect(rows(part('held'))).toHaveLength(7);
  });

  it('shows the next cards and what the waiting ones wait for', async () => {
    const { part } = await page(snapshot({}), outlook({ next: [{ id: 'a', title: 'Tomaten' }], waiting: { more: true, cards: [
      { id: 'b', title: 'Gurken', waitsFor: [{ title: 'Tomaten', state: 'open' }, { title: 'Salat', state: 'release' }] },
      { id: 'c', title: 'Kürbis', waitsFor: [{ title: 'Bohnen', state: 'result' }] }] } }));
    expect(rows(part('next'))).toEqual(['Tomaten']);
    const [first, second] = rows(part('waiting'));
    expect(first).toContain('Wartet auf „Tomaten“'); expect(first).toContain('Freigabe offen: „Salat“ ist erledigt');
    expect(second).toContain('Das Ergebnis von „Bohnen“ ist noch nicht übernommen');
    expect(part('waiting')!.textContent).toContain('Weitere Karten warten ebenfalls.');
  });

  it('says why the code of a finished card would be missing', async () => {
    const { part } = await page(snapshot({}), outlook({ waiting: { more: false, cards: [{ id: 'b', title: 'Gurken', waitsFor: [
      { title: 'Tomaten', state: 'project' }, { title: 'Salat', state: 'behind' }, { title: 'Bohnen', state: 'unknown' }] }] } }));
    expect(rows(part('waiting'))[0]).toContain('Die Änderungen aus „Tomaten“ liegen ohne Commit im Projektordner · '
      + 'Der Arbeitsordner dieser Karte ist älter als das Ergebnis von „Salat“ · Git kann nicht prüfen, ob das Ergebnis von „Bohnen“ schon da ist');
  });

  it('leaves out the empty lists', async () => {
    const { part } = await page(snapshot({ state: 'off' }));
    expect([part('active'), part('held'), part('waiting')]).toEqual([null, null, null]);
    expect(part('next')!.textContent).toContain('Keine freie To-Do-Karte vorhanden.');
  });

  it('offers no start while any of its cards waits for the limit', async () => {
    const start = (host: HTMLElement) => [...host.querySelectorAll('button')].some(button => button.textContent!.includes('Queue fortsetzen'));
    const queue = { state: 'paused' as const, activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a', 'flow-d'], pauseReason: queueLimitPause('Codex') };
    expect(start((await page(snapshot(queue, [busy[2]!, busy[0]!, busy[3]!]))).host)).toBe(false);
    await clearShown();
    expect(start((await page(snapshot(queue, [busy[0]!, flow('d', { state: 'paused' })]))).host)).toBe(true);
  });
});

describe('the decisions', () => {
  it('leaves out a card that is back in To Do', () => {
    const back = { state: 'paused' as const, pauseReason: 'review' as const, queueReturned: true as const };
    expect(decisionItems(snapshot({}, [flow('a', back), flow('b', { ...back, state: 'done', queueHold: { reason: failedTest, at } })]))).toEqual([]);
  });

  it('offers the new try only for cards of the queue', () => {
    const failed = { state: 'paused' as const, pauseReason: 'review' as const };
    const items = decisionItems(snapshot({ activeWorkflowId: 'flow-b', activeWorkflowIds: ['flow-b'] }, [flow('a', { ...failed, queueHold: { reason: 'x', at } }), flow('b', failed), flow('c', failed), flow('d', { ...failed, queueHold: { reason: 'x', at }, pauseReason: 'approval' })]));
    expect(Object.fromEntries(items.map(item => [item.workflowId, item.retry?.workflowId]))).toEqual({ 'flow-a': 'flow-a', 'flow-b': 'flow-b', 'flow-c': undefined, 'flow-d': undefined });
    const first = items.find(item => item.workflowId === 'flow-a')!;
    expect(first).toMatchObject({ title: 'Tomaten', context: 'Executing · Codex', reason: 'x Ein neuer Versuch kann wiederholen, was der Agent schon getan hat.', nextAction: '' });
    expect(first.retry!.expected).toEqual({ state: 'paused', currentStep: 0, pauseReason: 'review', updatedAt: at });
  });

  it('names a card whose result did not pass', () => {
    const items = decisionItems(snapshot({}, [flow('a', { state: 'done', queueHold: { reason: failedTest, at } })]));
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ kind: 'workflow', category: 'review', workflowId: 'flow-a', reason: failedTest });
    expect(items[0]!.context).toContain('Tomaten');
  });

  it('leaves the pause of the queue to the cards at the limit, whichever they are', () => {
    const queue = { state: 'paused' as const, activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a', 'flow-d'], pauseReason: queueLimitPause('Codex') };
    expect(decisionItems(snapshot(queue, [flow('a'), busy[3]!])).map(item => item.id)).toEqual([]);
    expect(decisionItems(snapshot({ ...queue, pauseReason: 'Queue pausiert.' }, [flow('a'), busy[3]!])).map(item => item.id)).toEqual(['queue']);
  });

  it('names the cards of a paused queue', () => {
    const queue = { state: 'paused' as const, activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a', 'flow-b'], pauseReason: null };
    const [item] = decisionItems(snapshot(queue, [flow('a'), flow('b', { state: 'paused', pauseReason: 'review' })]));
    expect(item).toMatchObject({ id: 'queue', workflowId: 'flow-b', context: 'Karten: Tomaten, Gurken' });
  });
});

describe('the start of a queue with several cards', () => {
  const stuckAgain = [flow('b', { id: 'again', state: 'paused', pauseReason: 'review', queueHold: { reason: 'x', at } }), flow('c', { id: 'returned', state: 'paused', pauseReason: 'review', queueReturned: true })];
  const plan: QueueStartPlan = { width: { cards: 4, set: 4, reason: null }, deviceLimit: 2,
    waiting: { more: false, cards: [{ id: 'b', title: 'Gurken', waitsFor: [{ title: 'Tomaten', state: 'open' }] }] },
    begun: [{ id: 'c', title: 'Kürbis', setAside: true }, { id: 'd', title: 'Salat', setAside: false }] };
  const review = (more: Partial<QueueStartPlan> = {}, board = snapshot({ state: 'paused', autoTest: true, autoQa: true })) => queueStartReview(board, 'template', [cards[0]!],
    { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, 1, 'token', null, { ...plan, ...more });
  const dialog = (language: LanguagePreference, shown = review()) => show(language, { queueStartPreview: async () => shown },
    <QueueStartPreview projectId="project" templateId="template" hours={1} language={language} mutate={mutate} onClose={() => {}} />);

  it('says how many cards run, what goes on and what waits', async () => {
    const host = await dialog('de');
    expect(host.textContent).toContain('Bis zu 4 Karten gleichzeitig, jede in ihrem eigenen Arbeitsordner.');
    expect(host.textContent).toContain('höchstens 2 Läufe gleichzeitig');
    expect(rows(host.querySelector('[data-queue="begun"]'))).toEqual(['Kürbis · wird zur Seite gelegt', 'Salat · geht weiter']);
    expect(rows(host.querySelector('[data-queue="waiting"]'))[0]).toContain('Wartet auf „Tomaten“');
    for (const gone of ['hält die Queue an', 'halten die Queue an', 'vor der nächsten Karte']) expect(host.textContent).not.toContain(gone);
  });

  it('mentions no interrupted run when every card goes on', async () => {
    const host = await dialog('de', review({ begun: [{ id: 'd', title: 'Salat', setAside: false }] }));
    expect(rows(host.querySelector('[data-queue="begun"]'))).toEqual(['Salat · geht weiter']);
    expect(host.querySelector('[data-queue="begun"]')!.textContent).not.toContain('unterbrochenen Lauf');
  });

  it('keeps the words for one card after the other', async () => {
    const host = await dialog('de', review({ width: { cards: 1, set: 1, reason: null }, begun: [], waiting: { cards: [], more: false }, deviceLimit: null }));
    expect(host.textContent).toContain('Eine Karte nach der anderen.');
    expect(host.textContent).toContain('Bei einer blockierten Karte hält die Queue an.');
    expect(host.querySelector('[data-queue="begun"], [data-queue="waiting"]')).toBeNull();
  });

  it('marks a card that works alone in the project folder', async () => {
    const own = { ...snapshot({ state: 'off' }), cardWorkspaces: { a: { folder: 'project' as const } } } as unknown as ProjectSnapshot;
    expect(review({}, own).candidates).toEqual([{ id: 'a', title: 'Tomaten', alone: true }]);
    expect(review({ width: { cards: 1, set: 1, reason: null } }, own).candidates).toEqual([{ id: 'a', title: 'Tomaten' }]);
    expect((await dialog('de', review({}, own))).querySelector('.queue-start-scope ol')!.textContent).toContain('arbeitet allein im Projektordner');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('is translated: %s', async (language) => {
    const host = await dialog(language);
    expect(leftInGerman(host, language, queueStartText, names)).toEqual([]);
    expect(leftInGerman(host, language, queueCardsText, names)).toEqual([]);
    await clearShown();
    const { part } = await page(snapshot({ activeWorkflowId: active[0]!, activeWorkflowIds: active }, [...busy,
      flow('a', { id: 'held', state: 'done', queueHold: { reason: failedTest, at } }), flow('a', { id: 'route', state: 'paused', pauseReason: 'user', queueHold: { reason: 'Die Karte ist angehalten. Setze sie fort, wenn sie weiterlaufen soll.', at } }), ...stuckAgain]),
    outlook({ leftOut: 2, deviceLimit: 1, waiting: { more: true, cards: [{ id: 'b', title: 'Gurken', waitsFor: (['result', 'project', 'behind', 'unknown'] as const).map(state => ({ title: 'Bohnen', state })) }] } }), language);
    for (const name of ['width', 'active', 'finished', 'held', 'next', 'waiting']) expect(leftInGerman(part(name)!, language, queueCardsText, names)).toEqual([]);
    expect(leftInGerman(part('held')!.ownerDocument.querySelector<HTMLElement>('#workflow-returned')!, language, queueCardsText, names)).toEqual([]);
    expect(part('held')!.textContent).not.toMatch(/nicht bestanden|angehalten/);
  });
});
