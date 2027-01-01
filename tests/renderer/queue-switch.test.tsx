// @vitest-environment jsdom
import { act, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { QueueSwitchButton, runningQueueCards } from '../../src/renderer/components/QueueSwitch';
import { queueCardsText } from '../../src/renderer/components/queue-cards-language';
import { queueSwitchText } from '../../src/renderer/components/queue-switch-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { QueueOutlook } from '../../src/shared/queue-cards';
import { queueStartReview } from '../../src/shared/queue-start-review';
import type { ProjectSnapshot, Workflow } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

const at = '2028-01-01T10:00:00.000Z';
const card = (id: string, title: string, columnId = 'todo') => ({ id, projectId: 'project', columnId, title, description: '', priority: 'none' as const,
  labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null });
const column = (id: string, name: string, position: number) => ({ id, projectId: 'project', name, position, autoStart: false, agentId: null, model: null, effort: null });
const columns = [column('todo', 'To Do', 0), column('execute', 'Executing', 1), column('review', 'Review', 2), column('done', 'Done', 3)];
const steps = [{ id: 'work', columnId: 'execute', agentId: 'agent', requireApproval: false, cardAgentFirst: true }, { id: 'look', columnId: 'review', agentId: null, requireApproval: false }];
const route: Workflow = { id: 'route', projectId: 'project', name: 'Autopilot', cardIds: [], steps, state: 'draft', currentStep: 0, createdAt: at, updatedAt: at };
const flow = (cardId: string, more: Partial<Workflow> = {}): Workflow => ({ ...route, id: `flow-${cardId}`, name: `Autopilot: ${cardId}`, cardIds: [cardId], state: 'running', ...more });
const snapshot = (queue: Partial<ProjectSnapshot['queue']> = {}, more: Partial<ProjectSnapshot> = {}): ProjectSnapshot => ({
  project: { id: 'project', name: 'Garden', path: '/garden', createdAt: at }, columns,
  cards: [card('a', 'Tomaten', 'execute'), card('b', 'Gurken', 'execute'), card('c', 'Salat', 'review'), card('d', 'Bohnen')],
  agents: [{ id: 'agent', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
    { id: 'other', name: 'Claude Code', kind: 'claude', command: 'claude', args: [], model: null, enabled: true }],
  sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null, continueBlocked: false, autoResumeIdle: false, runUntil: null, ...queue },
  ...more,
} as ProjectSnapshot);
const outlook = (more: Partial<QueueOutlook> = {}): QueueOutlook => ({ width: { cards: 4, set: 4, reason: null }, commit: true, deviceLimit: null, next: [{ id: 'd', title: 'Bohnen' }], waiting: { cards: [], more: false }, leftOut: 0, divided: [], ...more });
const session = (id: string, cardId: string, state: 'running' | 'exited' = 'running') => ({ id, cardId, projectId: 'project', agentId: 'agent', state, startedAt: at }) as ProjectSnapshot['sessions'][number];

const methods = { show: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close };
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(async () => { await clearShown(); HTMLDialogElement.prototype.showModal = methods.show; HTMLDialogElement.prototype.close = methods.close; });

async function board(value: ProjectSnapshot, answer = outlook(), language: LanguagePreference = 'de', more: object = {}) {
  const api = {
    queueOutlook: vi.fn(async () => answer), queueWidth: vi.fn(async () => answer.width), codexModels: vi.fn(async () => []),
    criteriaOverview: vi.fn(async () => ({ open: [], proposals: [], asking: false })),
    saveQueueRoute: vi.fn(async () => route), retryQueueCard: vi.fn(async () => route), setProjectRunCapacity: vi.fn(async () => undefined), setProjectQueue: vi.fn(async () => value.queue),
    queueStartPreview: vi.fn(async (input: { templateWorkflowId: string; durationHours: 0 | 1 | 4 | 8; endAt?: string }) => ({
      ...queueStartReview({ ...value, workflows: [route] }, 'route', [card('d', 'Bohnen')], { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, input.durationHours, 'token') })),
    ...more,
  };
  const opened = vi.fn(), rules = vi.fn();
  let change: (value: ProjectSnapshot) => void;
  function Page() {
    const [now, setNow] = useState(value);
    change = setNow;
    return <QueueSwitchButton snapshot={now} language={language} onOpenCard={opened} onOpenRules={rules}
      mutate={async <T,>(action: () => Promise<T>) => { try { return await action(); } catch { return null; } }} />;
  }
  const host = await show(language, api, <Page />);
  return { host, api, opened, rules, again: (next: ProjectSnapshot) => act(async () => change(next)), button: () => host.querySelector<HTMLButtonElement>('.queue-switch')!, dialog: () => host.querySelector<HTMLDialogElement>('.queue-switch-dialog') };
}
const pick = (host: HTMLElement, label: string, value: string) => act(async () => {
  const field = [...host.querySelectorAll('label')].find(item => item.textContent!.startsWith(label))!.querySelector('select')!;
  field.value = value; field.dispatchEvent(new Event('change', { bubbles: true }));
});
const button = (host: HTMLElement, text: string) => [...host.querySelectorAll('button')].find(item => item.textContent === text)!;

describe('the switch on the board', () => {
  it('counts the cards an agent works on, not the ones that wait for a look', async () => {
    const value = snapshot({ state: 'running', activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a', 'flow-b'] },
      { workflows: [route, flow('a'), flow('b')], sessions: [session('1', 'a'), session('2', 'b', 'exited'), session('3', 'd')] });
    expect(runningQueueCards(value)).toBe(1);
    const { button: shown } = await board(value);
    expect(shown().textContent).toBe('Automatik1/4');
    expect(shown().title).toBe('1 von 4 Karten laufen');
  });

  it('asks for the next cards only while it runs or is open', async () => {
    const { api, button: shown, host } = await board(snapshot());
    expect(shown().textContent).toBe('Automatik');
    expect(api.queueOutlook).not.toHaveBeenCalled();
    await press(host, '.queue-switch');
    expect(api.queueOutlook).toHaveBeenCalledWith('project');
    await clearShown();
    expect((await board(snapshot({ state: 'paused' }))).button().textContent).toBe('Automatik pausiert');
  });
});

describe('switching the queue on', () => {
  it.each([[false, '2 Karten warten auf eine andere.'], [true, 'Mehr als 2 Karten warten auf eine andere.']])('counts no waiting card it was not told about (more %s)', async (more, line) => {
    const cards = ['Gurken', 'Salat'].map(title => ({ id: title, title, waitsFor: [{ title: 'Tomaten', state: 'open' as const }] }));
    const { host, dialog } = await board(snapshot(), outlook({ waiting: { more, cards } }));
    await press(host, '.queue-switch');
    expect([...dialog()!.querySelectorAll('.queue-switch-next p')].at(-1)!.textContent).toBe(line);
  });

  it('sets the number, saves one route without a card and starts nothing before the check', async () => {
    const { host, api, dialog } = await board(snapshot());
    await press(host, '.queue-switch');
    expect(dialog()!.textContent).toContain('Bohnen');
    await act(async () => dialog()!.querySelector<HTMLInputElement>('input[value="3"]')!.click());
    expect(api.setProjectRunCapacity).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', capacity: 3 });
    await pick(dialog()!, 'Agent', 'other');
    await pick(dialog()!, 'Fertige Karten warten in', 'done');
    await press(host, '.queue-switch-dialog .primary-button');
    expect(api.saveQueueRoute).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', name: 'Automatik', workColumnId: 'execute', doneColumnId: 'done', agentId: 'other', model: null, effort: null, reviewerId: null });
    expect(api.queueStartPreview).toHaveBeenCalledWith(expect.objectContaining({ templateWorkflowId: 'route', durationHours: 8 }));
    expect(api.setProjectQueue).not.toHaveBeenCalled();
    await act(async () => button(host, 'Starten').click());
    expect(api.setProjectQueue).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ state: 'running', templateWorkflowId: 'route', durationHours: 8 }));
  });

  it('opens with what was chosen last time', async () => {
    const { host, dialog } = await board(snapshot({}, { workflows: [{ ...route, steps: [{ ...steps[0]!, agentId: 'other', model: 'opus' }, { ...steps[1]!, columnId: 'done' }] }] }));
    await press(host, '.queue-switch');
    expect([...dialog()!.querySelectorAll('select')].map(item => item.value)).toEqual(expect.arrayContaining(['other', 'execute', 'done', '8']));
  });

  it('starts a route of the project instead, without saving another one', async () => {
    const own = flow('d', { id: 'own', name: 'Zwei Agenten', state: 'draft' });
    const { host, api, dialog } = await board(snapshot({}, { workflows: [route, own] }));
    await press(host, '.queue-switch');
    await pick(dialog()!, 'Ablauf', 'own');
    expect(dialog()!.textContent).not.toContain('Der Agent arbeitet in');
    await press(host, '.queue-switch-dialog .primary-button');
    expect(api.saveQueueRoute).not.toHaveBeenCalled();
    expect(api.queueStartPreview).toHaveBeenCalledWith(expect.objectContaining({ templateWorkflowId: 'own' }));
  });

  it('says what is missing instead of offering a start', async () => {
    const few = await board(snapshot({}, { columns: columns.slice(0, 2) }));
    await press(few.host, '.queue-switch');
    expect(few.dialog()!.textContent).toContain('Dieses Projekt braucht eine Spalte „To Do“ und zwei weitere Spalten.');
    expect(few.dialog()!.querySelector<HTMLButtonElement>('.primary-button')!.disabled).toBe(true);
    await clearShown();
    const none = await board(snapshot({}, { agents: [] }));
    await press(none.host, '.queue-switch');
    expect(none.dialog()!.textContent).toContain('Richte zuerst unter „Agenten“ einen Agenten ein.');
    expect(none.dialog()!.querySelector<HTMLButtonElement>('.primary-button')!.disabled).toBe(true);
  });
});

describe('the agent of the switch', () => {
  const found = (id: string, kind: string, status: 'found' | 'missing') => ({ profileId: id, kind, command: kind, available: status === 'found', version: null, status });
  const missing = async () => [found('agent', 'codex', 'missing'), found('other', 'claude', 'found')];
  const agent = (host: HTMLElement) => [...host.querySelectorAll('label')].find(item => item.textContent!.startsWith('Agent'))!.querySelector('select')!;

  it('is one whose program is on this computer', async () => {
    const { host, api, dialog } = await board(snapshot(), outlook(), 'de', { locateAgents: vi.fn(missing) });
    await press(host, '.queue-switch');
    expect(agent(dialog()!).value).toBe('other');
    expect(dialog()!.textContent).not.toContain('Programm fehlt · Wähle');
    await press(host, '.queue-switch-dialog .primary-button');
    expect(api.saveQueueRoute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: 'other' }));
  });

  it('stays as it was chosen, with a word when its program is missing', async () => {
    const { host, dialog } = await board(snapshot({}, { workflows: [route] }), outlook(), 'de', { locateAgents: vi.fn(missing) });
    await press(host, '.queue-switch');
    expect(agent(dialog()!).value).toBe('agent');
    expect(agent(dialog()!).selectedOptions[0]!.textContent).toContain('Programm fehlt');
    expect(dialog()!.textContent).toContain('Programm fehlt · Wähle unter Agenten ein installiertes Programm');
    await pick(dialog()!, 'Agent', 'other');
    expect(dialog()!.textContent).not.toContain('Wähle unter Agenten');
  });
});

describe('who works and who reviews', () => {
  const profile = (id: string, name: string, kind: string, role?: string) => ({ id, name, kind, command: kind, args: [], model: null, enabled: true, ...(role && { role }) });
  const agents = [profile('agy', 'Antigravity CLI', 'antigravity'), profile('build', 'Bauer', 'claude', 'coding'), profile('claude', 'Claude Code', 'claude'), profile('codex', 'Codex CLI', 'codex'), profile('look', 'Abnahme', 'claude', 'review')];
  const locateAgents = vi.fn(async () => agents.map(({ id, kind }) => ({ profileId: id, kind, command: kind, available: kind !== 'codex', version: null, status: kind === 'codex' ? 'missing' : 'found' })));
  const only = (...ids: string[]) => ({ agents: agents.filter(item => ids.includes(item.id)) }) as unknown as Partial<ProjectSnapshot>;
  const field = (host: HTMLElement, label: string) => [...host.querySelectorAll('label')].find(item => item.textContent!.startsWith(label))?.querySelector('select');
  const opened = async (more: Partial<ProjectSnapshot>, api: object = {}, answer = outlook()) => {
    const shown = await board(snapshot({}, more), answer, 'de', { locateAgents, ...api });
    await press(shown.host, '.queue-switch');
    return { ...shown, dialog: shown.dialog()!, save: () => press(shown.host, '.queue-switch-dialog .primary-button') };
  };

  it('suggests a profile for coding, then a program that is made for it', async () => {
    expect(field((await opened({ agents } as unknown as Partial<ProjectSnapshot>)).dialog, 'Agent')!.value).toBe('build');
    await clearShown();
    expect(field((await opened(only('agy', 'claude', 'codex', 'look'))).dialog, 'Agent')!.value).toBe('claude');
    await clearShown();
    // Whoever only reviewed last did not build anything.
    const reviewed = { ...session('1', 'a', 'exited'), agentId: 'look', review: { verdict: 'released', head: 'x' } } as unknown as ProjectSnapshot['sessions'][number];
    expect(field((await opened({ ...only('agy', 'claude', 'look'), sessions: [reviewed] })).dialog, 'Agent')!.value).toBe('claude');
  });

  it('lets a second agent read every finished change', async () => {
    const { dialog, api, save } = await opened(only('build', 'claude', 'codex', 'agy'));
    const review = field(dialog, 'Unabhängige Prüfung')!;
    expect([review.value, [...review.options].map(item => item.textContent)]).toEqual(['', ['Ohne', 'Claude Code', expect.stringContaining('Codex CLI')]]);
    expect(dialog.textContent).not.toContain('Ein zweiter Agent liest');
    await pick(dialog, 'Unabhängige Prüfung', 'claude');
    expect(dialog.textContent).toContain('Gibt er sie nicht frei, bleibt die Karte bei dir liegen.');
    await save();
    expect(api.saveQueueRoute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: 'build', reviewerId: 'claude' }));
  });

  it('keeps the choice, and lets both change places', async () => {
    const chosen = { ...route, steps: [{ ...steps[0]!, agentId: 'build' }, { ...steps[1]!, agentId: 'claude', qualityReview: true }] };
    const { dialog } = await opened({ ...only('build', 'claude', 'agy'), workflows: [chosen] });
    const both = () => [field(dialog, 'Agent')!.value, field(dialog, 'Unabhängige Prüfung')?.value];
    expect(both()).toEqual(['build', 'claude']);
    await pick(dialog, 'Agent', 'claude');
    expect(both()).toEqual(['claude', 'build']);
    await pick(dialog, 'Agent', 'agy');
    expect(both()).toEqual(['agy', 'build']);
    // This program cannot be kept from writing, so it never reviews.
    await pick(dialog, 'Agent', 'build');
    expect(both()).toEqual(['build', '']);
  });

  it('makes the reviewer itself where only one program is there', async () => {
    const saveAgent = vi.fn(async () => profile('new-one', 'Prüfer', 'claude', 'review'));
    const { dialog, api, save } = await opened(only('claude', 'codex', 'agy'), { saveAgent });
    await pick(dialog, 'Unabhängige Prüfung', 'new');
    expect(field(dialog, 'Unabhängige Prüfung')!.selectedOptions[0]!.textContent).toBe('Neuer Prüfer mit Claude Code');
    expect(saveAgent).not.toHaveBeenCalled();
    await save();
    expect(saveAgent).toHaveBeenCalledExactlyOnceWith({ name: 'Prüfer', kind: 'claude', command: 'claude', args: [], model: null, enabled: true, role: 'review' });
    expect(api.saveQueueRoute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: 'claude', reviewerId: 'new-one' }));
    await clearShown();
    const refused = await opened(only('claude'), { saveAgent: vi.fn(async () => { throw new Error('no'); }) });
    await pick(refused.dialog, 'Unabhängige Prüfung', 'new');
    await refused.save();
    expect(refused.api.saveQueueRoute).not.toHaveBeenCalled();
  });
});

describe('a project without a commit', () => {
  const place = { status: 'connected' as const, path: '/garden', root: '/garden', missingCommit: true, emptyBranch: 'main' };
  const plain = (set: 1 | 4) => outlook({ width: { cards: 1, set, reason: set === 1 ? null : 'no-git' }, commit: false });

  it('gets its first state right where it is missing', async () => {
    const projectGitSetup = vi.fn(async () => place);
    const { host, dialog } = await board(snapshot(), plain(4), 'de', { projectGitSetup });
    await press(host, '.queue-switch');
    expect(dialog()!.textContent).toContain('Das Projekt hat noch keinen Commit');
    expect(button(dialog()!, 'Ersten Stand vorbereiten')).toBeTruthy();
    // One card after the other works without it.
    expect(dialog()!.querySelector<HTMLButtonElement>('footer .primary-button')!.disabled).toBe(false);
  });

  it('is out of the way once the queue runs', async () => {
    const { host, dialog, again } = await board(snapshot(), plain(4), 'de', { projectGitSetup: vi.fn(async () => place) });
    await press(host, '.queue-switch');
    await again(snapshot());
    expect(dialog()!.querySelector('.project-git-setup')).toBeTruthy();
    await again(snapshot({ state: 'running', templateWorkflowId: 'route' }));
    expect(dialog()!.querySelector('.project-git-setup')).toBeNull();
  });

  it('asks for it with one card at a time only when a second agent is to read the change', async () => {
    const { host, dialog } = await board(snapshot(), plain(1), 'de', { projectGitSetup: vi.fn(async () => place) });
    await press(host, '.queue-switch');
    expect(button(dialog()!, 'Ersten Stand vorbereiten')).toBeUndefined();
    await pick(dialog()!, 'Unabhängige Prüfung', 'other');
    expect(button(dialog()!, 'Ersten Stand vorbereiten')).toBeTruthy();
    expect(dialog()!.textContent).toContain('Dafür braucht das Projekt zuerst einen gespeicherten Git-Stand.');
    expect(dialog()!.querySelector<HTMLButtonElement>('footer .primary-button')!.disabled).toBe(true);
  });
});

describe('a card that failed', () => {
  const failed = flow('b', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'x', at } });
  const again = (host: HTMLElement) => button(host, 'Noch einmal versuchen');
  const expected = { projectId: 'project', workflowId: 'flow-b', expected: { state: 'paused', currentStep: 0, pauseReason: 'review', updatedAt: at } };

  it('is tried again with the agent that is chosen here', async () => {
    const { host, api, dialog } = await board(snapshot({}, { workflows: [route, failed] }));
    await press(host, '.queue-switch');
    await pick(dialog()!, 'Agent', 'other');
    await act(async () => again(dialog()!).click());
    expect(api.saveQueueRoute).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ agentId: 'other', workColumnId: 'execute', doneColumnId: 'review' }));
    expect(api.retryQueueCard).toHaveBeenCalledExactlyOnceWith(expected);
    expect(api.saveQueueRoute.mock.invocationCallOrder[0]).toBeLessThan(api.retryQueueCard.mock.invocationCallOrder[0]!);
    expect(dialog()).not.toBeNull();
  });

  it('is not tried when the choice could not be saved', async () => {
    const { host, api, dialog } = await board(snapshot({}, { workflows: [route, failed] }));
    api.saveQueueRoute.mockRejectedValueOnce(new Error('no'));
    await press(host, '.queue-switch');
    await act(async () => again(dialog()!).click());
    expect(api.retryQueueCard).not.toHaveBeenCalled();
  });

  it('takes the answer to the question a run ended with, and does nothing else', async () => {
    const asks = flow('b', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'Der Agent wartet auf deine Antwort.', at }, question: { id: 'q', text: 'Darf ich?', revision: 2 } });
    const answerAgentQuestions = vi.fn(async () => []);
    const { host, dialog } = await board(snapshot({ state: 'paused', templateWorkflowId: 'route' }, { workflows: [route, asks] }), outlook(), 'de', { answerAgentQuestions });
    await press(host, '.queue-switch');
    await press(dialog()!, '[aria-label="Antworten: Gurken"]');
    // The window is a form already. The app sends nothing from a second one inside it.
    expect(dialog()!.querySelectorAll('form form')).toHaveLength(0);
    const field = dialog()!.querySelector<HTMLTextAreaElement>('.queue-card-answer textarea')!;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, 'Nein.');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => button(dialog()!, 'Antwort senden').click());
    expect(answerAgentQuestions).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', questionIds: ['q'], expectedRevisions: { q: 2 }, answer: 'Nein.' });
    expect(document.querySelectorAll('dialog')).toHaveLength(1);
  });

  it('changes nothing about the route of a queue that runs', async () => {
    const { host, api, dialog } = await board(snapshot({ state: 'running', templateWorkflowId: 'route' }, { workflows: [route, failed] }));
    await press(host, '.queue-switch');
    await act(async () => again(dialog()!).click());
    expect(api.saveQueueRoute).not.toHaveBeenCalled();
    expect(api.retryQueueCard).toHaveBeenCalledExactlyOnceWith(expected);
  });

  it('says why nothing is free in To Do', async () => {
    const { host, dialog } = await board(snapshot(), outlook({ next: [], leftOut: 3 }));
    await press(host, '.queue-switch');
    expect(dialog()!.textContent).toContain('3 Karten in To Do haben einen eigenen Ablauf oder wurden übersprungen. Die Automatik nimmt sie nicht.');
    expect(dialog()!.textContent).not.toContain('In To Do liegt keine freie Karte.');
  });

  it('says that only the parts of a split card are built', async () => {
    const { host, dialog } = await board(snapshot(), outlook({ divided: [{ id: 'g', title: 'Gewächshaus einrichten' }] }));
    await press(host, '.queue-switch');
    const next = dialog()!.querySelector('.queue-switch-next')!;
    expect([...next.querySelectorAll('li')].map(row => row.textContent)).toEqual(['Bohnen']);
    expect(next.textContent).toContain('„Gewächshaus einrichten“ ist in Teilkarten aufgeteilt. Die Automatik baut nur die Teile.');
  });
});

describe('the queue while it runs', () => {
  it('says that more cards follow than it lists', async () => {
    const next = ['1', '2', '3', '4', '5'].map(id => ({ id, title: `Beet ${id}` }));
    const { host, dialog } = await board(snapshot(), outlook({ next }));
    await press(host, '.queue-switch');
    expect([...dialog()!.querySelectorAll('.queue-switch-next li')].map(item => item.textContent)).toEqual(['Beet 1', 'Beet 2', 'Beet 3', 'Beet 4']);
    expect(dialog()!.querySelector('.queue-switch-next')!.textContent).toContain('… und weitere');
    await clearShown();
    const few = await board(snapshot(), outlook({ next: next.slice(0, 4) }));
    await press(few.host, '.queue-switch');
    expect(few.dialog()!.textContent).not.toContain('… und weitere');
  });

  const running = snapshot({ state: 'running', templateWorkflowId: 'route', activeWorkflowId: 'flow-a', activeWorkflowIds: ['flow-a'], runUntil: '2028-01-01T18:00:00.000Z' }, { sessions: [session('1', 'a')], workflows: [route, flow('a'),
    flow('c', { state: 'paused', pauseReason: 'manual', currentStep: 1, queueHold: { reason: 'Workflow wartet auf Bestätigung eines manuellen Schritts.', at } }),
    flow('b', { state: 'paused', pauseReason: 'review', queueHold: { reason: 'Agentenlauf prüfen; ein erneuter Start kann eine Aktion wiederholen.', at } })] });

  it('tells finished cards from cards that got stuck, and opens each of them', async () => {
    const { host, dialog, opened } = await board(running);
    await press(host, '.queue-switch');
    const part = (name: string) => dialog()!.querySelector(`[data-queue="${name}"]`)!;
    expect(part('active').textContent).toContain('Tomaten');
    expect(part('finished').textContent).toContain('Fertig, wartet auf dich');
    expect(part('finished').querySelector('li')!.textContent).toBe('SalatReview');
    expect(part('held').textContent).toContain('Gurken');
    expect(part('held').textContent).not.toContain('Salat');
    await press(part('finished') as HTMLElement, 'li button');
    expect(opened).toHaveBeenCalledExactlyOnceWith('c');
    expect(dialog()).toBeNull();
  });

  it('pauses and turns off, and leads to the other rules', async () => {
    const { host, api, dialog, rules } = await board(running);
    await press(host, '.queue-switch');
    await act(async () => button(dialog()!, 'Pausieren').click());
    expect(api.setProjectQueue).toHaveBeenLastCalledWith({ projectId: 'project', state: 'paused' });
    await act(async () => button(dialog()!, 'Ausschalten').click());
    expect(api.setProjectQueue).toHaveBeenLastCalledWith({ projectId: 'project', state: 'off' });
    await act(async () => button(dialog()!, 'Tests und weitere Regeln').click());
    expect(rules).toHaveBeenCalledOnce();
    expect(dialog()).toBeNull();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('leaves no German behind in %s', async language => {
    const names = ['Tomaten', 'Gurken', 'Salat', 'Bohnen', 'To Do', 'Executing', 'Review', 'Done', 'Autopilot'];
    const reviewed = snapshot({}, { workflows: [{ ...route, steps: [steps[0]!, { ...steps[1]!, agentId: 'other', qualityReview: true }] }] });
    for (const value of [running, snapshot(), reviewed]) {
      const { host } = await board(value, outlook({ waiting: { more: false, cards: [{ id: 'b', title: 'Gurken', waitsFor: [{ title: 'Tomaten', state: 'open' }] }] } }), language);
      await press(host, '.queue-switch');
      for (const text of [queueSwitchText, queueCardsText]) expect(leftInGerman(host, language, text, names)).toEqual([]);
      await clearShown();
    }
  });
});
