// @vitest-environment jsdom
import { act } from 'react';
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
const outlook = (more: Partial<QueueOutlook> = {}): QueueOutlook => ({ width: { cards: 4, set: 4, reason: null }, deviceLimit: null, next: [{ id: 'd', title: 'Bohnen' }], waiting: { cards: [], more: false }, ...more });
const session = (id: string, cardId: string, state: 'running' | 'exited' = 'running') => ({ id, cardId, projectId: 'project', agentId: 'agent', state, startedAt: at }) as ProjectSnapshot['sessions'][number];

const methods = { show: HTMLDialogElement.prototype.showModal, close: HTMLDialogElement.prototype.close };
beforeEach(() => {
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});
afterEach(async () => { await clearShown(); HTMLDialogElement.prototype.showModal = methods.show; HTMLDialogElement.prototype.close = methods.close; });

async function board(value: ProjectSnapshot, answer = outlook(), language: LanguagePreference = 'de') {
  const api = {
    queueOutlook: vi.fn(async () => answer), codexModels: vi.fn(async () => []),
    saveQueueRoute: vi.fn(async () => route), setProjectRunCapacity: vi.fn(async () => undefined), setProjectQueue: vi.fn(async () => value.queue),
    queueStartPreview: vi.fn(async (input: { templateWorkflowId: string; durationHours: 0 | 1 | 4 | 8; endAt?: string }) => ({
      ...queueStartReview({ ...value, workflows: [route] }, 'route', [card('d', 'Bohnen')], { projectId: 'project', mode: 'workspace' }, { projectId: 'project', mode: 'manual', updatedAt: null }, input.durationHours, 'token') })),
  };
  const opened = vi.fn(), rules = vi.fn();
  const host = await show(language, api, <QueueSwitchButton snapshot={value} language={language} onOpenCard={opened} onOpenRules={rules}
    mutate={async <T,>(action: () => Promise<T>) => action()} />);
  return { host, api, opened, rules, button: () => host.querySelector<HTMLButtonElement>('.queue-switch')!, dialog: () => host.querySelector<HTMLDialogElement>('.queue-switch-dialog') };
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
  it('sets the number, saves one route without a card and starts nothing before the check', async () => {
    const { host, api, dialog } = await board(snapshot());
    await press(host, '.queue-switch');
    expect(dialog()!.textContent).toContain('Bohnen');
    await act(async () => dialog()!.querySelector<HTMLInputElement>('input[value="3"]')!.click());
    expect(api.setProjectRunCapacity).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', capacity: 3 });
    await pick(dialog()!, 'Agent', 'other');
    await pick(dialog()!, 'Fertige Karten warten in', 'done');
    await press(host, '.queue-switch-dialog .primary-button');
    expect(api.saveQueueRoute).toHaveBeenCalledExactlyOnceWith({ projectId: 'project', name: 'Automatik', workColumnId: 'execute', doneColumnId: 'done', agentId: 'other', model: null, effort: null });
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

describe('the queue while it runs', () => {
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
    for (const value of [running, snapshot()]) {
      const { host } = await board(value, outlook({ waiting: { more: false, cards: [{ id: 'b', title: 'Gurken', waitsFor: [{ title: 'Tomaten', state: 'open' }] }] } }), language);
      await press(host, '.queue-switch');
      for (const text of [queueSwitchText, queueCardsText]) expect(leftInGerman(host, language, text, names)).toEqual([]);
      await clearShown();
    }
  });
});
