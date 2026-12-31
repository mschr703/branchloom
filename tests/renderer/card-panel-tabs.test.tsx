// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../src/renderer/components/LazySessionTerminal', () => ({
  SessionTerminal: ({ autoFocus }: { autoFocus: boolean }) => <div data-testid="terminal" data-focus={String(autoFocus)} />,
}));
import { CardPanel } from '../../src/renderer/components/CardPanel';
import type { AgentSession, Card, ProjectSnapshot } from '../../src/shared/types';
import { installMicrophone, prepareTranscription, removeMicrophone, speechSetup } from './fake-microphone';

const stamp = '2026-01-02T10:00:00Z';
const card: Card = {
  id: 'card', projectId: 'p', columnId: 'todo', title: 'Brücke bauen', description: 'Aus Holz',
  labels: ['Welt'], priority: 'none', position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null,
};
const snapshot: ProjectSnapshot = {
  project: { id: 'p', name: 'Sample', path: 'fixture', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card, { ...card, id: 'other', title: 'Tor bauen' }], sessions: [], workflows: [], notes: [],
  agents: ['first', 'second'].map((id) => ({ id, kind: 'custom', name: id, command: 'sample', args: [], model: null, enabled: true, role: 'review' })),
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};
const session = (state: AgentSession['state'], cardId = 'card', agentId = 'second') => ({
  id: 'run-' + cardId, projectId: 'p', cardId, agentId, state, startedAt: stamp, endedAt: state === 'running' ? null : stamp,
  cwd: 'fixture', baseRef: null, prompt: '', exitCode: null, output: '',
}) as unknown as AgentSession;

let host: HTMLElement, root: Root;
const updateCard = vi.fn(async (change: Partial<Card>) => ({ ...card, ...change }));
const gate = { cardId: 'card', canStart: true, dependencies: [], blockers: [] as unknown[], running: [], runningCount: 0, capacity: 2 };
let studio: Record<string, unknown>;

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  updateCard.mockClear();
  const empty = async () => [], loading = () => new Promise<never>(() => {});
  studio = {
    updateCard, cardRunGate: async () => gate, teamBoardCardComments: empty, bugScenarios: empty, listReviewComments: empty,
    teamProjectLink: async () => null, hostedTeamMemberRunForCard: async () => null, previewCardDeletion: async () => ({ canDelete: false }),
    cardWorkspace: async (cardId: string) => ({ cardId, repository: false, choice: { folder: null, baseRef: null }, own: false, standardOwn: false, ranBefore: false, standardBase: null, base: null, branches: [], problem: null }),
    previewCardStart: async () => ({ text: '', characters: 0, surplus: 0, attachments: 0, missingCode: [], left: [], parts: [] }),
  };
  vi.stubGlobal('studio', new Proxy(studio, { get: (known, key: string) => known[key] ?? (key.startsWith('on') ? () => () => {} : loading) }));
  host = document.body.appendChild(document.createElement('main'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); removeMicrophone(); });

type Props = Parameters<typeof CardPanel>[0];
const show = (props: Partial<Props> = {}) => act(async () => root.render(<CardPanel card={card} snapshot={snapshot}
  mutate={async (action) => action().catch(() => null)} onClose={vi.fn()} onOpenCard={vi.fn()} {...props} />));
const tabs = () => [...host.querySelectorAll<HTMLElement>('.card-drawer > .drawer-content > .card-tabs > .card-tabs-bar [role="tab"]')];
const openTab = () => tabs().find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;
const button = (name: string) => [...host.querySelectorAll('button')].find((item) => item.textContent?.trim() === name)!;
const type = (field: HTMLInputElement | HTMLTextAreaElement, value: string) => act(async () => {
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event('input', { bubbles: true }));
});

it('opens on the details and keeps an unfinished prompt while the parts change', async () => {
  await show();
  expect(tabs().map((tab) => tab.textContent)).toEqual(['Details', 'Agent', 'Testen', 'Änderungen']);
  expect(openTab()).toBe('Details');
  await act(async () => tabs()[1]!.click());
  await type(host.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!, 'Mit Geländer');
  await act(async () => tabs()[0]!.click());
  await act(async () => tabs()[1]!.click());
  expect(host.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!.value).toBe('Mit Geländer');
});

it('opens a card with a running agent on that agent and names the running agent for a screen reader', async () => {
  await show({ snapshot: { ...snapshot, sessions: [session('running')] } });
  expect(openTab()).toContain('Agent');
  expect(tabs()[1]!.querySelector('.card-tab-live')).not.toBeNull();
  expect(tabs()[1]!.querySelector('.sr-only')?.textContent).toBeTruthy();
  expect(host.querySelector<HTMLDetailsElement>('details.card-start')?.open).toBe(false);
});

it('compares the folder of a running card with all others only while its changes are open', async () => {
  const compare = vi.fn(() => new Promise<never>(() => {}));
  studio.reviewCardConflicts = compare;
  const running = { ...snapshot, sessions: [session('running')] };
  await show({ snapshot: running });
  expect(openTab()).toContain('Agent');
  expect(compare).not.toHaveBeenCalled();
  await act(async () => tabs()[3]!.click());
  expect(compare).toHaveBeenCalledTimes(1);
  await act(async () => tabs()[2]!.click());
  await show({ card: { ...card, id: 'other', title: 'Tor bauen' }, snapshot: { ...running, sessions: [session('running', 'other')] } });
  expect(openTab()).toContain('Agent');
  expect(compare).toHaveBeenCalledTimes(1);
});

it('gives the computer a rest after a long comparison', async () => {
  vi.useFakeTimers();
  try {
    const compare = vi.fn(() => new Promise<never>((_, fail) => { setTimeout(() => fail(new Error('Synthetic')), 20_000); }));
    studio.reviewCardConflicts = compare;
    await show({ snapshot: { ...snapshot, sessions: [session('running')] } });
    await act(async () => tabs()[3]!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(60_000); });
    expect(compare).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(30_000); });
    expect(compare).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('stays on the part someone chose when an agent starts, and starts afresh with another card', async () => {
  await show();
  await act(async () => tabs()[2]!.click());
  await show({ snapshot: { ...snapshot, sessions: [session('running')] } });
  expect(openTab()).toContain('Testen');
  await show({ card: snapshot.cards[1]! });
  expect(openTab()).toBe('Details');
});

it.each([
  ['Agent', { focusSession: true }],
  ['Testen', { focusQaSetup: 0 }],
  ['Änderungen', { focusWorktree: { token: 1 } }],
] as [string, Partial<Props>][])('opens %s for a place that is linked there, again after a change of tab', async (name, link) => {
  await show(link);
  expect(openTab()).toContain(name);
  await act(async () => tabs()[0]!.click());
  expect(openTab()).toBe('Details');
});

async function pendingCardAdoption(initial = snapshot, missFirst = false) {
  const base = 'a'.repeat(40), head = 'b'.repeat(40);
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => { finish = resolve; });
  const previewCardDiff = vi.fn(async (cardId: string) => {
    if (missFirst) { missFirst = false; return null; }
    if (cardId === card.id) await waiting;
    return { cardId, scope: 'base', ignoreWhitespace: false, sourceHead: base, targetHead: base, targetBranch: 'main', baseHead: base, from: base,
      head: { commit: base, subject: 'Initial', at: stamp }, fingerprint: 'diff-' + cardId, open: true, untracked: { count: 0, paths: [] },
      files: [{ path: cardId + '.ts', status: 'added', added: 1, removed: 0, binary: false, hidden: 0, lines: [{ kind: 'added', text: '+gate', oldLine: null, newLine: 1 }] }] };
  });
  const saveCardWork = vi.fn(async () => ({ saved: true, same: true, head }));
  const enqueueIntegration = vi.fn(async (cardId: string) => ({ cardId, state: 'queued' }));
  Object.assign(studio, { previewCardDiff, saveCardWork, enqueueIntegration, reviewRules: async () => [],
    integrationQueue: async () => [], integrationPolicy: async () => ({ mode: 'manual' }),
    prepareIntegration: async (cardId: string) => ({ cardId, state: 'ready', targetBranch: 'main', sourceHead: head, targetHead: base }),
    integrationEvidence: async () => ({ configuredScript: null, review: null, test: null }), divergentIntegration: async () => null,
    releaseIntegration: async () => true });
  const focusWorktree = { target: 'adopt', token: 1 } as const;
  await show({ focusWorktree, snapshot: initial });
  await vi.waitFor(async () => { await act(async () => undefined); expect(previewCardDiff).toHaveBeenCalledWith(card.id, expect.anything()); });
  return { finish, previewCardDiff, saveCardWork, enqueueIntegration, focusWorktree };
}

it('does not resume a pending adoption after leaving and returning to the changes tab', async () => {
  const { finish, saveCardWork, enqueueIntegration } = await pendingCardAdoption();
  await act(async () => tabs()[0]!.click());
  await act(async () => finish());
  expect(openTab()).toBe('Details');
  expect(host.querySelector('.review-diff-file')?.getAttribute('data-path')).toBe('card.ts');
  expect(saveCardWork).not.toHaveBeenCalled();
  await act(async () => tabs()[3]!.click());
  expect(openTab()).toBe('Änderungen');
  expect(saveCardWork).not.toHaveBeenCalled();
  expect(enqueueIntegration).not.toHaveBeenCalled();
});

it.each([true, false])('does not apply an earlier adoption to another run on the same card (observed running: %s)', async observed => {
  const earlier = { ...session('exited'), exitCode: 0 };
  const { focusWorktree, finish, previewCardDiff, saveCardWork, enqueueIntegration } =
    await pendingCardAdoption({ ...snapshot, sessions: [earlier] }, observed);
  const next = { ...session('running'), id: 'later', startedAt: '2026-01-02T10:01:00Z' };
  // Either the first comparison was unavailable and the panel reloads after the run,
  // or a short run has already finished when the next snapshot arrives.
  if (observed) await show({ focusWorktree, snapshot: { ...snapshot, sessions: [earlier, next] } });
  await show({ focusWorktree, snapshot: { ...snapshot, sessions: [earlier,
    { ...next, state: 'exited', endedAt: '2026-01-02T10:02:00Z', exitCode: 0 }] } });
  await act(async () => finish());
  expect(openTab()).toBe('Änderungen');
  expect(previewCardDiff).toHaveBeenCalledTimes(observed ? 2 : 1);
  expect(host.querySelector('.review-diff-file')?.getAttribute('data-path')).toBe('card.ts');
  expect(saveCardWork).not.toHaveBeenCalled();
  expect(enqueueIntegration).not.toHaveBeenCalled();
});

it('does not carry a pending adoption to the next card when its changes are opened by hand', async () => {
  const other = snapshot.cards[1]!;
  const { finish, saveCardWork, enqueueIntegration } = await pendingCardAdoption();
  await show({ card: other });
  await act(async () => tabs()[3]!.click());
  await act(async () => finish());
  expect(host.querySelector('.review-diff-file')?.getAttribute('data-path')).toBe('other.ts');
  expect(saveCardWork).not.toHaveBeenCalled();
  expect(enqueueIntegration).not.toHaveBeenCalled();

  const link = { card: other, focusWorktree: { target: 'adopt', token: 2 } } as const;
  await show(link);
  await show(link);
  expect(saveCardWork).toHaveBeenCalledExactlyOnceWith({ cardId: other.id, fingerprint: 'diff-other' });
  expect(enqueueIntegration).toHaveBeenCalledExactlyOnceWith(other.id);
});

it('saves priority and labels at once and puts them back when saving fails', async () => {
  await show();
  const priority = () => host.querySelector<HTMLSelectElement>('.card-metadata-group option[value="urgent"]')!.closest('select')!;
  const choose = (value: string) => act(async () => { priority().value = value; priority().dispatchEvent(new Event('change', { bubbles: true })); });
  await choose('urgent');
  expect(updateCard).toHaveBeenCalledWith({ id: 'card', priority: 'urgent' });
  await act(async () => host.querySelector<HTMLButtonElement>('.card-metadata-group .card-label-editor-chip button')!.click());
  expect(updateCard).toHaveBeenLastCalledWith({ id: 'card', labels: [] });
  updateCard.mockRejectedValueOnce(new Error('offline'));
  await choose('high');
  expect(priority().value).toBe('none');
});

it('opens title and description for editing, discards them on request and saves only what changed', async () => {
  await show();
  const form = host.querySelector<HTMLFormElement>('.card-content-editor')!, editor = host.querySelector<HTMLElement>('.card-text-editor')!;
  expect(editor.hidden).toBe(true);
  await act(async () => button('Bearbeiten').click());
  expect(editor.hidden).toBe(false);
  expect(document.activeElement).toBe(form.querySelector('textarea'));
  await type(form.querySelector('textarea')!, 'Aus Stein');
  await act(async () => button('Abbrechen').click());
  expect(editor.hidden).toBe(true);
  expect(form.querySelector('textarea')!.value).toBe('Aus Holz');
  expect(updateCard).not.toHaveBeenCalled();
  await act(async () => button('Bearbeiten').click());
  await type(form.querySelector('textarea')!, 'Aus Stein');
  await act(async () => form.requestSubmit());
  expect(updateCard).toHaveBeenCalledExactlyOnceWith({ id: 'card', description: 'Aus Stein' });
  await show({ card: { ...card, description: 'Aus Stein' } });
  expect(editor.hidden).toBe(true);
});

const DISCARD = 'Ungespeicherte Änderungen an dieser Karte verwerfen?';
/** The close button, Escape and a click beside the card. */
const closing = [
  () => host.querySelector<HTMLElement>('button[aria-label="Karte schließen"]')!.click(),
  () => host.querySelector('.card-drawer')!.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })),
  () => host.querySelector('.drawer-backdrop')!.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true })),
];
const close = (way: () => unknown) => act(async () => { way(); });

it.each([
  ['title', 'Bearbeiten', '.card-content-editor input'],
  ['description', 'Bearbeiten', '.card-content-editor textarea'],
  ['task for the agent', 'Agent', 'label.field-label > textarea'],
])('asks before a typed %s is lost with the card', async (_name, opens, selector) => {
  const onClose = vi.fn(), ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  await show({ onClose });
  await act(async () => button(opens).click());
  const field = host.querySelector<HTMLInputElement | HTMLTextAreaElement>(selector)!;
  await type(field, 'Mit Geländer');
  for (const way of closing) await close(way);
  expect(ask.mock.calls).toEqual(closing.map(() => [DISCARD]));
  expect(onClose).not.toHaveBeenCalled();
  expect([field.isConnected, field.value]).toEqual([true, 'Mit Geländer']);
  ask.mockReturnValue(true);
  await close(closing[0]!);
  expect(onClose).toHaveBeenCalledOnce();
});

it('closes without a question while nothing typed would be lost', async () => {
  const onClose = vi.fn(), ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  await show({ onClose });
  await act(async () => button('Bearbeiten').click());
  for (const text of ['Aus Stein', card.description]) await type(host.querySelector<HTMLTextAreaElement>('.card-content-editor textarea')!, text);
  for (const way of closing) await close(way);
  // A task that a button prepared is there again with the next click.
  await show({ onClose, focusWorktree: { target: 'adopt', token: 1, draft: 'Repariere den Test' } });
  expect(host.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!.value).toBe('Repariere den Test');
  await close(closing[0]!);
  expect(onClose).toHaveBeenCalledTimes(closing.length + 1);
  expect(ask).not.toHaveBeenCalled();
});

it('asks before a spoken task is lost with the card', async () => {
  const onClose = vi.fn(), ask = vi.fn(() => false);
  installMicrophone();
  vi.stubGlobal('confirm', ask);
  Object.assign(studio, { speechSetup, prepareTranscription, transcribe: async () => 'Mit Geländer' });
  await show({ onClose });
  await act(async () => button('Agent').click());
  for (const state of ['recording', 'idle']) {
    await act(async () => host.querySelector<HTMLElement>('.card-start-content .voice-button')!.click());
    await vi.waitFor(async () => { await act(async () => { await Promise.resolve(); }); expect(host.querySelector('.card-start-content .voice-button.recording') ? 'recording' : 'idle').toBe(state); });
  }
  await vi.waitFor(() => expect(host.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!.value).toBe('Mit Geländer'));
  await close(closing[0]!);
  expect(ask).toHaveBeenCalledExactlyOnceWith(DISCARD);
  expect(onClose).not.toHaveBeenCalled();
});

it('guards typed text on the way to another card, another view and the archive, until it is saved', async () => {
  const ask = vi.fn((_question: string) => false), setCardArchived = vi.fn();
  let guard: ((nextCard?: string) => boolean) | undefined;
  const registerRevisionGuard: Props['registerRevisionGuard'] = (given) => { guard = given; return () => { guard = undefined; }; };
  vi.stubGlobal('confirm', ask);
  studio.setCardArchived = setCardArchived;
  await show({ registerRevisionGuard });
  expect(guard).toBeUndefined();
  await act(async () => button('Bearbeiten').click());
  await type(host.querySelector<HTMLTextAreaElement>('.card-content-editor textarea')!, 'Aus Stein');
  expect(guard!(card.id)).toBe(true);
  expect(ask).not.toHaveBeenCalled();
  expect([guard!('other'), guard!()]).toEqual([false, false]);
  expect(ask.mock.calls).toEqual([[DISCARD], [DISCARD]]);
  await act(async () => button('Karte archivieren').click());
  expect(ask).toHaveBeenCalledTimes(3);
  expect(ask.mock.lastCall![0]).toMatch(/^„Brücke bauen“ archivieren\?.*verwerfen\?$/su);
  expect(setCardArchived).not.toHaveBeenCalled();
  await show({ registerRevisionGuard, card: { ...card, description: 'Aus Stein' } });
  expect(guard).toBeUndefined();
});

it('guards an open team agreement on the way to another card or view as well', async () => {
  const onClose = vi.fn(), ask = vi.fn(() => false);
  let guard: ((nextCard?: string) => boolean) | undefined;
  vi.stubGlobal('confirm', ask);
  Object.assign(studio, { teamProjectLink: async () => ({ workspaceId: 'team' }), hostedCardAssigneeOptions: async () => ({ revision: 4, assigneeMemberId: null, members: [] }),
    teamCoordination: async (target: object) => ({ ...target, canManage: true, group: null }), saveTeamCoordination: vi.fn() });
  await show({ onClose, registerRevisionGuard: (given) => { guard = given; return () => { guard = undefined; }; } });
  await act(async () => host.querySelector<HTMLElement>('.team-coordination > summary')!.click());
  expect(guard).toBeUndefined();
  await act(async () => button('Karten verbinden').click());
  expect([guard!(card.id), guard!('other'), guard!()]).toEqual([true, false, false]);
  await close(closing[0]!);
  expect(ask.mock.calls).toEqual(Array(3).fill(['Ungespeicherte Team-Absprache verwerfen?']));
  expect(onClose).not.toHaveBeenCalled();
});

it('asks once before typed text is lost on the way to a linked card or to the history', async () => {
  const ask = vi.fn(() => false), opened = vi.fn(), linked = snapshot.cards[1]!;
  let guard: ((nextCard?: string) => boolean) | undefined;
  const open = (target: string) => { if (guard?.(target) !== false) opened(target); };
  vi.stubGlobal('confirm', ask);
  await show({ snapshot: { ...snapshot, cardWaits: { [card.id]: [{ cardId: linked.id, title: linked.title, source: 'plan', state: 'done', revision: 1 }] } },
    registerRevisionGuard: (given) => { guard = given; return () => { guard = undefined; }; }, onOpenCard: open, onOpenHistory: () => open('history') });
  await act(async () => button('Bearbeiten').click());
  await type(host.querySelector<HTMLInputElement>('.card-content-editor input')!, 'Holzbrücke bauen');
  const links = [() => host.querySelector<HTMLElement>('.card-waits-list .text-button')!, () => button('Verlauf')];
  for (const link of links) await act(async () => link().click());
  expect(ask.mock.calls).toEqual([[DISCARD], [DISCARD]]);
  expect(opened).not.toHaveBeenCalled();
  ask.mockReturnValue(true);
  for (const link of links) await act(async () => link().click());
  expect(ask).toHaveBeenCalledTimes(4);
  expect(opened.mock.calls).toEqual([[linked.id], ['history']]);
});

it('keeps the start options closed until a person can settle something there', async () => {
  await show();
  const options = () => host.querySelector<HTMLDetailsElement>('details.card-start-options')!;
  expect(options().open).toBe(false);
  studio.cardRunGate = async () => ({ ...gate, cardId: 'other', canStart: false, dependencies: [{ prerequisiteCardId: 'card', prerequisiteTitle: 'Brücke bauen', status: 'blocked', reports: [{ id: 'report', endedAt: stamp }] }] });
  await show({ card: snapshot.cards[1]! });
  expect(options().open).toBe(true);
});

it('suggests the agent that worked last in the project', async () => {
  await show({ snapshot: { ...snapshot, sessions: [session('exited', 'other')] } });
  await act(async () => tabs()[1]!.click());
  expect(host.querySelector<HTMLOptionElement>('.card-start option[value="second"]')!.closest('select')!.value).toBe('second');
});

it('draws the terminal only while its part is in sight and leaves the focus on a chosen tab', async () => {
  const terminal = () => host.querySelector<HTMLElement>('[data-testid="terminal"]');
  await show({ snapshot: { ...snapshot, sessions: [session('exited')] } });
  expect(openTab()).toBe('Details');
  expect(terminal()).toBeNull();
  await act(async () => tabs()[1]!.click());
  expect(terminal()?.dataset.focus).toBe('false');
  await act(async () => tabs()[0]!.click());
  expect(terminal()).toBeNull();
});

it('hands the keyboard to the terminal when the card opens on a running agent', async () => {
  await show({ snapshot: { ...snapshot, sessions: [session('running')] } });
  expect(host.querySelector<HTMLElement>('[data-testid="terminal"]')?.dataset.focus).toBe('true');
});

it('keeps the address of a running preview with its own card', async () => {
  const address = () => host.querySelector<HTMLInputElement>('.card-qa-address input')?.value;
  Object.assign(studio, { devEnvironmentProfile: async () => null, devEnvironmentAudit: async () => [], cardQaReports: async () => [],
    cardDevEnvironment: async (cardId: string) => cardId === 'card' ? { id: 'env', projectId: 'p', cardId, state: 'ready', managed: true, url: 'http://127.0.0.1:4100/', port: 4100, branch: 'b', worktreePath: '/w', pid: 1, output: '' } : null });
  await show();
  await act(async () => tabs()[2]!.click());
  expect(address()).toBe('http://127.0.0.1:4100/');
  await show({ card: snapshot.cards[1]! });
  await act(async () => tabs()[2]!.click());
  expect(address()).toBe('');
});

it('begins the testing part with the test of the project and leaves Git alone until someone looks there', async () => {
  const designCheck = vi.fn(async () => ({ cardId: 'card', projectId: 'p', missing: 'no-run', mixed: false, earlier: false, declined: false, fingerprint: null, review: null, next: null, pages: null, images: [], testReview: null, team: [], testReviewer: null, correctable: [],
    test: null, testable: null, reviewer: null, reviewers: [], decision: { action: 'none', reason: 'no-surface' }, surface: { size: 'none', files: 0, lines: 0, models: 0, paths: [] } }));
  Object.assign(studio, { designCheck });
  await show();
  expect(designCheck).not.toHaveBeenCalled();
  await act(async () => tabs()[2]!.click());
  expect(designCheck).toHaveBeenCalledWith({ action: 'card', projectId: 'p', cardId: 'card' });
  expect([...host.querySelectorAll('h3')].filter((item) => !item.closest('[hidden]')).map((item) => item.textContent)[0]).toBe('Test');
  expect(host.querySelector('.card-project-test')!.textContent).toContain('sobald ein Agent an dieser Karte gearbeitet hat');
});

it('brings the next prompt before the output for a local workflow correction, without changing folders or starting', async () => {
  const request = vi.fn();
  const setCardWorkspace = vi.fn();
  Object.assign(studio, { startSession: request, startWhenFree: request, setCardWorkspace });
  const result = { ...session('exited'), worktreePath: 'worktree', exitCode: 0 };
  const draft = { ...snapshot, sessions: [result] };
  await show({ snapshot: draft, onBackToWorkflow: vi.fn() });
  await act(async () => tabs()[1]!.click());
  const form = host.querySelector<HTMLDetailsElement>('.card-start')!;
  const toggle = form.querySelector('summary')!;
  const output = host.querySelector('.card-run')!;
  expect(toggle.textContent).toBe('Nacharbeit vorbereiten');
  expect(form.compareDocumentPosition(output) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(form.open).toBe(false);
  await act(async () => toggle.click());
  const prompt = form.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!;
  expect(document.activeElement).toBe(prompt);
  await type(prompt, 'Bitte das erste falsche Feld markieren.');
  await act(async () => toggle.click());
  expect(form.open).toBe(false);
  await act(async () => toggle.click());
  expect([document.activeElement === prompt, prompt.value, prompt.selectionStart]).toEqual(
    [true, 'Bitte das erste falsche Feld markieren.', prompt.value.length]);
  expect(request).not.toHaveBeenCalled();
  expect(setCardWorkspace).not.toHaveBeenCalled();
  expect(updateCard).not.toHaveBeenCalled();
});

it('reads the next start only for an open follow-up and checks again after returning to it', async () => {
  vi.useFakeTimers();
  try {
    const preview = vi.fn(async () => ({
      text: 'Start here', characters: 10, surplus: 0, attachments: 0, missingCode: [], left: [], parts: [],
    }));
    studio.cardStudio = async (target: { projectId: string; cardId: string }) => ({ ...target, uses: null });
    studio.locateAgents = async () => snapshot.agents.map(agent => ({
      profileId: agent.id, kind: agent.kind, command: agent.command, available: true, status: 'found', version: null,
    }));
    studio.previewCardStart = preview;
    const readFolder = window.studio.cardWorkspace;
    let allow!: () => void;
    const waiting = new Promise<void>(resolve => { allow = resolve; });
    const folder = vi.fn(async (cardId: string) => {
      await waiting;
      return readFolder(cardId);
    });
    studio.cardWorkspace = folder;
    const result = { ...session('exited'), worktreePath: 'worktree', exitCode: 0 };
    const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(1800); });
    await show({ snapshot: { ...snapshot, sessions: [result] }, onBackToWorkflow: vi.fn() });
    await pass();
    await act(async () => tabs()[1]!.click());
    await pass();
    expect(preview).not.toHaveBeenCalled();
    expect(folder).not.toHaveBeenCalled();
    const form = host.querySelector<HTMLDetailsElement>('.card-start')!;
    const toggle = form.querySelector('summary')!;
    await act(async () => toggle.click());
    const prompt = form.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!;
    await type(prompt, 'Mit neuen Namen spielen');
    await pass();
    expect(folder).toHaveBeenCalledExactlyOnceWith(card.id);
    expect(preview).not.toHaveBeenCalled();
    expect(form.querySelector<HTMLButtonElement>('.agent-actions .primary-button')!.disabled).toBe(true);
    expect(form.textContent).toContain('Arbeitsordner wird geprüft');
    await act(async () => { allow(); });
    await pass();
    expect(form.textContent).not.toContain('Arbeitsordner wird geprüft');
    expect(preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ prompt: 'Mit neuen Namen spielen' }));
    await act(async () => tabs()[0]!.click());
    await pass();
    expect(preview).toHaveBeenCalledTimes(1);
    await act(async () => tabs()[1]!.click());
    expect(prompt.value).toBe('Mit neuen Namen spielen');
    expect(form.querySelector<HTMLButtonElement>('.agent-actions .primary-button')!.disabled).toBe(true);
    expect(form.textContent).toContain('Vorschau wird gelesen');
    await pass();
    expect(preview).toHaveBeenCalledTimes(2);
    await act(async () => toggle.click());
    await pass();
    expect(preview).toHaveBeenCalledTimes(2);
    expect(folder).toHaveBeenCalledTimes(1);
    const other = snapshot.cards[1]!;
    await show({ card: other, snapshot: { ...snapshot, sessions: [{ ...result, cardId: other.id }] } });
    await pass();
    expect(folder).toHaveBeenCalledTimes(1);
  } finally { vi.useRealTimers(); }
});

it.each([false, true])('prepares a requested correction in its own folder before a preview (retry %s)', async retry => {
  vi.useFakeTimers();
  try {
    const before = { ...await window.studio.cardWorkspace(card.id), repository: true, existing: true,
      checkedOut: 'main', base: { name: 'main', commit: 'a'.repeat(40) } };
    const read = vi.fn(async () => before);
    let finish!: () => void;
    const pending = new Promise<void>(resolve => { finish = resolve; });
    let failed = false;
    const save = vi.fn(async () => {
      await pending;
      if (retry && !failed) { failed = true; throw Error('Could not save this folder'); }
      return { ...before, own: true, choice: { ...before.choice, folder: 'own' } };
    });
    const preview = vi.fn(window.studio.previewCardStart);
    const launch = vi.fn();
    Object.assign(studio, {
      cardWorkspace: read, setCardWorkspace: save, previewCardStart: preview, startSession: launch, startWhenFree: launch,
      cardStudio: async (target: { projectId: string; cardId: string }) => ({ ...target, uses: null }),
      locateAgents: async () => snapshot.agents.map(agent => ({
        profileId: agent.id, kind: agent.kind, command: agent.command, status: 'found', available: true, version: null,
      })),
    });
    const draft = 'Führe die Änderungen an der Rangliste zusammen.';
    const result = { ...session('exited'), worktreePath: 'worktree', exitCode: 0 };
    await show({ snapshot: { ...snapshot, sessions: [result] }, onBackToWorkflow: vi.fn(),
      focusWorktree: { target: 'integration', token: 1, draft } });
    const pass = () => act(async () => { await vi.advanceTimersByTimeAsync(1500); });
    await pass();
    expect(read).toHaveBeenCalledExactlyOnceWith(card.id);
    expect(save).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardId: card.id, choice: { ...before.choice, folder: 'own' } });
    const form = host.querySelector<HTMLDetailsElement>('.card-start')!;
    expect(form.open).toBe(true);
    expect(form.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!.value).toBe(draft);
    expect(form.querySelector<HTMLButtonElement>('.agent-actions .primary-button')!.disabled).toBe(true);
    expect(preview).not.toHaveBeenCalled();
    await act(async () => { finish(); });
    await pass();
    if (retry) {
      expect(preview).not.toHaveBeenCalled();
      expect(form.querySelector<HTMLButtonElement>('.agent-actions .primary-button')!.disabled).toBe(true);
      expect(form.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!.value).toBe(draft);
      expect(save).toHaveBeenCalledTimes(1);
      const again = button('Arbeitskopie erneut wählen');
      again.focus();
      expect(document.activeElement).toBe(again);
      await act(async () => again.click());
      await pass();
      expect(save).toHaveBeenCalledTimes(2);
      expect(document.activeElement).toBe(form.querySelector('label.field-label > textarea'));
      expect(form.querySelector<HTMLTextAreaElement>('label.field-label > textarea')!.value).toBe(draft);
      expect(form.textContent).not.toContain('Arbeitskopie erneut wählen');
    }
    expect(preview).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: card.id, prompt: draft, useWorktree: true }));
    expect(launch).not.toHaveBeenCalled();
  } finally { vi.useRealTimers(); }
});

it('keeps the usual order outside a local workflow correction', async () => {
  const result = { ...session('exited'), worktreePath: 'worktree', exitCode: 0 };
  const workflow = { onBackToWorkflow: vi.fn() };
  const summary = () => host.querySelector('details.card-start > summary')?.textContent;
  await show({ snapshot: { ...snapshot, sessions: [result] } });
  await act(async () => tabs()[1]!.click());
  expect(summary()).toBe('Neu anfangen');
  await show({ ...workflow, snapshot: { ...snapshot, sessions: [session('exited')] } });
  expect(summary()).toBe('Neu anfangen');
  await show({ ...workflow, snapshot: { ...snapshot, sessions: [{ ...result, ...session('running') }] } });
  expect(summary()).toBe('Nächsten Lauf vorbereiten');
  expect(host.querySelector('.card-run')!.compareDocumentPosition(host.querySelector('.card-start')!)
    & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('puts the conversation with Claude Code before the form for a new start', async () => {
  const talk = { projectId: 'p', cardId: 'card', agentId: 'second', token: 'one', sessionId: 'run-card', checkout: 'worktree', access: 'workspace', route: 'continue', blockedCode: null,
    blockedReason: null, pendingRevisionId: null, remembers: true, interrupted: false, waiting: null, opening: null, turns: [], latestReply: 'Die Brücke steht.', truncated: false };
  const cardConversation = vi.fn(async () => talk);
  Object.assign(studio, { cardConversation });
  const agents = snapshot.agents.map(agent => ({ ...agent, kind: 'claude' as const })), start = () => host.querySelector<HTMLDetailsElement>('.card-start')!;
  await show({ snapshot: { ...snapshot, agents, sessions: [session('exited')] } });
  await act(async () => tabs()[1]!.click());
  expect(host.querySelector('.on-card')?.textContent).toContain('Die Brücke steht.');
  expect([start().open, start().querySelector('summary')!.textContent, start().querySelector('summary')!.hidden]).toEqual([false, 'Neu anfangen', false]);
  await act(async () => start().querySelector('summary')!.click());
  expect(start().open).toBe(true);

  // Once Claude Code has nothing to go on with, its result stays in front.
  talk.remembers = false;
  await show({ card: { ...card, updatedAt: '2026-01-03T10:00:00Z' }, snapshot: { ...snapshot, agents, sessions: [session('exited')] } });
  expect(host.querySelector('.on-card')!.closest('[hidden]')).not.toBeNull();
  expect(start().querySelector('summary')!.hidden).toBe(false);

  // A shared card has its own way to answer, and other programs keep theirs.
  cardConversation.mockClear();
  await show({ card: { ...card, id: 'other' }, snapshot: { ...snapshot, sessions: [session('exited', 'other')] } });
  expect(cardConversation).not.toHaveBeenCalled();
});

it('offers the rules that came out of a correction on this card, once its run has ended', async () => {
  const rule = { id: 'r', projectId: 'p', body: 'Holz ist immer dunkel.', words: 'das Holz ist zu hell', source: 'message', cardId: 'card', cardTitle: 'Brücke bauen', createdAt: stamp };
  let open: object[] = [];
  Object.assign(studio, { ruleSuggestions: vi.fn(async () => open) });
  await show({ snapshot: { ...snapshot, sessions: [session('running')] } });
  await act(async () => tabs()[1]!.click());
  expect(host.querySelector('.rule-suggestions')).toBeNull();
  open = [rule, { ...rule, id: 's', cardId: 'other', body: 'Tore quietschen.' }];
  await show({ snapshot: { ...snapshot, sessions: [session('exited')] } });
  expect(host.querySelector('.card-part .rule-suggestions')!.textContent).toContain('Holz ist immer dunkel.');
  expect(host.textContent).not.toContain('Tore quietschen.');
});
