// @vitest-environment jsdom
import { act, type ComponentProps } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import type { CollaborativeTeamBoard } from '../../src/main/team-remote-client';
import { TeamManagerAttention } from '../../src/renderer/components/TeamManagerAttention';
import { hintCause, HINT_LATER, readManagerHints, saveManagerHint } from '../../src/renderer/manager-hints';
import { managerSignals } from '../../src/renderer/team-manager-attention';

const scope = { workspaceId: 'workspace', projectId: 'project', memberId: 'member' };
const card = (id: string, title: string, extra: Partial<CollaborativeTeamBoard['cards'][number]> = {}) => ({ id, title, columnId: 'todo',
  nextStep: null, priority: 'none' as const, planningArea: null, plannedDueDate: null, runningSince: null, revision: 2, completedAt: null,
  assigneeMemberId: null, memberRun: null, ...extra });
const board = (cards: CollaborativeTeamBoard['cards']): CollaborativeTeamBoard => ({ projectName: 'Katalog', projectPauseState: 'active',
  queueState: 'off', columns: [{ id: 'todo', name: 'Offen' }], recentMemberRuns: [], observedAt: '2026-03-01T10:00:00Z', truncated: false, cards });
const twins = [card('a', 'Neue Fahrkarten am Automaten'), card('b', 'Neue Fahrkarten am Automaten'),
  card('c', 'Preis vor dem Kauf anzeigen'), card('d', 'Preis vor dem Kauf anzeigen')];
const question = [card('e', 'Route', { coordination: { id: 'pair', openQuestions: 1 } }), card('f', 'Halt', { coordination: { id: 'pair', openQuestions: 1 } })];

function setup() {
  vi.useFakeTimers({ now: new Date('2026-03-01T10:00:00Z') });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {});
  window.localStorage.clear();
  const { showModal, close } = HTMLDialogElement.prototype;
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
  const host = document.body.appendChild(document.createElement('div'));
  let root = createRoot(host);
  onTestFinished(async () => {
    await act(async () => root.unmount());
    host.remove();
    Object.assign(HTMLDialogElement.prototype, { showModal, close });
    window.localStorage.clear();
    vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks();
  });
  const show = (cards: CollaborativeTeamBoard['cards'], props: Partial<ComponentProps<typeof TeamManagerAttention>> = {}) => act(async () =>
    root.render(<TeamManagerAttention {...scope} board={board(cards)} offline={false} onOpenCard={() => {}} overview={null} {...props} />));
  const restart = async () => { await act(async () => root.unmount()); root = createRoot(host); };
  return { show, restart };
}
const count = () => document.querySelector('.manager-signal-count')?.textContent ?? null;
const buttons = (name: string) => [...document.querySelectorAll<HTMLButtonElement>('.manager-signal-dialog button')]
  .filter(button => (button.getAttribute('aria-label') ?? button.textContent)?.startsWith(name));
const click = (button: Element | null | undefined) => act(async () => (button as HTMLButtonElement).click());
const openHints = () => click(document.querySelector('.manager-signal-summary'));

it('hides one unchanged suggestion across a restart and brings it back when its cause changes', async () => {
  const view = setup();
  await view.show(twins);
  expect(count()).toBe('2');
  await openHints();
  await click(buttons('Ausblenden: Neue Fahrkarten')[0]);
  expect(count()).toBe('1');
  expect(document.activeElement?.tagName).toBe('H2');
  expect(document.querySelector('.manager-signal-dialog')?.textContent).not.toContain('Fahrkarten');
  await view.restart();
  await view.show(twins.map(item => ({ ...item, revision: 9, priority: 'high' as const })));
  expect(count()).toBe('1');
  await view.show([...twins, card('g', 'Neue Fahrkarten am Automaten')]);
  expect(count()).toBe('2');
  await openHints();
  expect(document.querySelector('.manager-signal-dialog')?.textContent).toContain('Fahrkarten');
});

it('postpones a whole group for a day and restores everything on request', async () => {
  const view = setup();
  await view.show(twins);
  await openHints();
  await click(buttons('Alle später')[0]);
  expect(count()).toBeNull();
  const entry = document.querySelector('.manager-signal-summary');
  expect(entry).not.toBeNull();
  await click(buttons('Hinweise schließen')[0]);
  await act(async () => { await vi.advanceTimersByTimeAsync(HINT_LATER + 60_000); });
  await view.show([...twins]);
  expect(count()).toBe('2');
  await openHints();
  await click(buttons('Alle ausblenden')[0]);
  expect(count()).toBeNull();
  await click(buttons('2 wieder anzeigen')[0]);
  expect(count()).toBe('2');
});

it('never offers to hide an open question, a failure or a blocker', async () => {
  const view = setup();
  await view.show(question);
  await openHints();
  expect(count()).toBe('1');
  expect([...buttons('Später'), ...buttons('Ausblenden'), ...buttons('Alle')]).toEqual([]);
  const [signal] = managerSignals(board(question), null);
  expect(hintCause(signal!)).toBeNull();
});

it('keeps choices apart per account and project, stores no titles and survives damaged or blocked storage', async () => {
  const view = setup();
  await view.show(twins);
  await openHints();
  await click(buttons('Alle ausblenden')[0]);
  const stored = JSON.stringify({ ...window.localStorage });
  expect(stored).not.toContain('Fahrkarten');
  await view.show(twins, { memberId: 'other' });
  expect(count()).toBe('2');
  await view.show(twins, { projectId: 'second' });
  expect(count()).toBe('2');
  const key = Object.keys(window.localStorage)[0]!;
  for (const broken of ['{', '[]', '{"x":"y"}', 'null']) {
    window.localStorage.setItem(key, broken);
    expect(readManagerHints(window.localStorage, scope, 0)).toEqual({});
  }
  const denied = { getItem: () => { throw Error('denied'); }, setItem: () => { throw Error('denied'); } };
  expect(saveManagerHint(denied, scope, ['one'], 'hide', 0)).toEqual({ one: 0 });
  let saved = {};
  for (let i = 0; i < 700; i++) saved = saveManagerHint(window.localStorage, scope, ['cause-' + i], 'hide', i);
  expect(Object.keys(saved)).toHaveLength(500);
  expect(saved).toHaveProperty('cause-699');
});
