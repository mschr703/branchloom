// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
vi.mock('../../src/renderer/components/LazySessionTerminal', () => ({ SessionTerminal: () => <div data-testid="terminal" /> }));
import { CardPanel } from '../../src/renderer/components/CardPanel';
import { OutputErrorPanel } from '../../src/renderer/components/OutputErrorPanel';
import type { AgentSession, Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-02T10:00:00Z';
const card: Card = {
  id: 'card', projectId: 'p', columnId: 'todo', title: 'Brücke bauen', description: 'Aus Holz', wireframeRequired: false, assigneeMemberId: null,
  labels: [], priority: 'none', position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null,
};
const snapshot = {
  project: { id: 'p', name: 'Sample', path: 'fixture', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card, { ...card, id: 'other', title: 'Tor bauen' }], sessions: [], workflows: [], notes: [],
  agents: [{ id: 'first', kind: 'custom', name: 'first', command: 'sample', args: [], model: null, enabled: true, role: 'review' }],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} as unknown as ProjectSnapshot;
const session = (state: AgentSession['state'], id = 'run') => ({
  id, projectId: 'p', cardId: 'card', agentId: 'first', state, startedAt: stamp, endedAt: state === 'running' ? null : stamp,
  cwd: 'fixture', baseRef: null, prompt: '', exitCode: state === 'exited' ? 0 : null, output: '',
}) as unknown as AgentSession;
const handoff = { sessionId: 'run', cardId: 'card', agentName: 'first', state: 'exited', startedAt: stamp, finished: true, editedAt: null, git: null, bare: false,
  notes: { new: 'Die Brücke steht.', use: '', checked: '', open: '' } };

let host: HTMLElement, root: Root, gate: Record<string, unknown>, errors: Array<{ id: string; line: number; message: string }>;
let studio: Record<string, unknown>;
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  gate = {}; errors = [];
  const empty = async () => [], loading = () => new Promise<never>(() => {});
  studio = {
    cardRunGate: async (cardId: string) => ({ cardId, canStart: true, dependencies: [], blockers: [], running: [], runningCount: 0, capacity: 2, ...gate }),
    teamBoardCardComments: empty, bugScenarios: empty, listReviewComments: empty, teamProjectLink: async () => null, hostedTeamMemberRunForCard: async () => null,
    previewCardDeletion: async () => ({ canDelete: false }), runHandoffs: async () => [handoff],
    previewOutputErrors: async () => ({ candidates: errors, sourceLabel: 'Terminal', endedAt: stamp }),
    cardWorkspace: async (cardId: string) => ({ cardId, repository: false, choice: { folder: null, baseRef: null }, own: false, standardOwn: false, ranBefore: false, standardBase: null, base: null, branches: [], problem: null }),
    previewCardStart: async () => ({ text: '', characters: 0, surplus: 0, attachments: 0, missingCode: [], left: [], parts: [] }),
  };
  vi.stubGlobal('studio', new Proxy(studio, { get: (known, key: string) => known[key] ?? (key.startsWith('on') ? () => () => {} : loading) }));
  host = document.body.appendChild(document.createElement('main'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

type Props = Parameters<typeof CardPanel>[0];
const onOpenCard = vi.fn();
const show = (props: Partial<Props> = {}) => act(async () => root.render(<CardPanel card={card} snapshot={snapshot}
  mutate={async (action) => action().catch(() => null)} onClose={vi.fn()} onOpenCard={onOpenCard} {...props} />));
const withRun = (...sessions: AgentSession[]) => ({ ...snapshot, sessions });
const openTab = () => [...host.querySelectorAll('.card-tabs-bar [role="tab"]')].find((tab) => tab.getAttribute('aria-selected') === 'true')?.textContent;
const step = () => host.querySelector<HTMLButtonElement>('.card-overview-step button');
const start = () => host.querySelector<HTMLDetailsElement>('.card-start')!;
const options = () => host.querySelector<HTMLDetailsElement>('.card-start-options')!;
const before = (first: Element, second: Element) => Boolean(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING);

it('leads from the details to the start, to the agent and to its result', async () => {
  await show();
  expect(step()!.textContent).toBe('Start vorbereiten');
  await act(async () => step()!.click());
  expect(openTab()).toBe('Agent');

  await show({ card: { ...card, id: 'other' } });
  await show({ snapshot: withRun(session('failed')) });
  expect(step()!.textContent).toBe('Nachsehen, was schiefging');
  await show({ snapshot: withRun(session('stopped')) });
  expect(step()!.textContent).toBe('Gestoppten Lauf ansehen');
  await show({ snapshot: { ...withRun(session('exited')), finishedRuns: { card: { sessionId: 'run', at: stamp } } } });
  expect(step()!.textContent).toBe('Ergebnis ansehen');
  expect(host.querySelector('.card-overview-facts')!.textContent).toContain('To Do · Fertig, wartet auf dich');
  await act(async () => step()!.click());
  expect(openTab()).toBe('Änderungen');
});

it('lets a person inspect an adopted result again without asking for another decision', async () => {
  const view = withRun(session('exited'));
  view.columns = [{ ...snapshot.columns[0], name: 'Done' }];
  view.workflows = [{ id: 'w', projectId: 'p', name: 'Menu', cardIds: ['other'], steps: [], state: 'done', currentStep: 1,
    createdAt: stamp, updatedAt: stamp, stepCards: [
      { cardId: 'card', sessionId: 'run', state: 'complete', adoptedAt: stamp },
      { cardId: 'other', sessionId: 'r2', state: 'complete' },
    ] }];
  await show({ snapshot: view });
  expect(host.querySelector('.card-overview-facts')!.textContent).toContain('Done · Ins Projekt übernommen');
  expect(step()!.textContent).toBe('Ergebnis ansehen');
  await act(async () => step()!.click());
  expect(openTab()).toBe('Änderungen');
});

it('opens a result that still waits after an older completion', async () => {
  const view = { ...withRun(session('exited')), finishedRuns: { card: { sessionId: 'run', at: stamp } } };
  await show({ snapshot: view, card: { ...card, completedAt: '2026-01-01T10:00:00Z' } });
  expect(host.querySelector('.card-overview-facts')!.textContent).toContain('wartet auf dich');
  expect(step()!.textContent).toBe('Ergebnis ansehen');
});

it('keeps the keyboard in the card when the button that led on is gone', async () => {
  const onClose = vi.fn(), escape = (at: Element) => act(async () => { at.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true })); });
  await show({ snapshot: withRun(session('exited')), onClose });
  step()!.focus();
  await act(async () => step()!.click());
  expect(document.activeElement).toBe([...host.querySelectorAll('.card-tabs-bar [role="tab"]')].find((tab) => tab.textContent === 'Änderungen'));
  await escape(document.activeElement!);
  expect(onClose).toHaveBeenCalledTimes(1);

  // A control that vanishes under its own click leaves the focus on the page.
  (document.activeElement as HTMLElement).blur();
  expect(document.activeElement).toBe(document.body);
  await escape(document.body);
  expect(onClose).toHaveBeenCalledTimes(2);

  // Whoever is somewhere else on the page closes nothing here.
  const elsewhere = document.body.appendChild(document.createElement('input'));
  elsewhere.focus();
  await escape(elsewhere);
  elsewhere.remove();
  expect(onClose).toHaveBeenCalledTimes(2);
});

it('allows preparing a title-only card and leaves the step out on completed, archived, held and reference cards', async () => {
  await show({ card: { ...card, completedAt: '2026-01-03T10:00:00Z' }, snapshot: withRun(session('exited')) });
  expect(step()).toBeNull();
  expect(host.querySelector('.card-overview-facts')!.textContent).not.toContain('wartet auf dich');
  await show({ card: { ...card, description: ' ' } });
  expect(step()!.textContent).toBe('Start vorbereiten');
  await show({ card: { ...card, archivedAt: stamp } });
  expect(step()).toBeNull();
  await show({ snapshot: { ...snapshot, cardWaits: { card: [{ cardId: 'other', title: 'Tor bauen', state: 'open', source: 'manual' }] } } as never });
  expect(step()).toBeNull();
  await show({ snapshot: { ...snapshot, references: ['card'] } });
  expect(step()).toBeNull();
  // A pause and a usage limit bring their own way to go on.
  const limitWait = { program: 'Codex', reachedAt: stamp, resetsAt: null, resumeAt: stamp, ask: null, detail: null, waitsForSlot: false };
  for (const held of [{ answerPausedAt: stamp }, { limitWait }]) {
    await show({ snapshot: withRun({ ...session('stopped'), ...held } as AgentSession) });
    expect(step()).toBeNull();
  }
});

it('leaves the start to the colleague whose agent works on the card', async () => {
  studio.hostedTeamMemberRunForCard = async () => ({ id: 'member', projectId: 'p', cardId: 'card', state: 'running', agentName: 'Codex', memberName: 'Ben', startedAt: stamp, updatedAt: stamp, changedPaths: [] });
  studio.hostedTeamMemberRunCollisions = async () => null;
  await show();
  expect(step()).toBeNull();
});

it('shows the result of a finished run first and folds the next start away', async () => {
  await show({ snapshot: withRun(session('exited')) });
  const result = host.querySelector('.run-handoff')!, terminal = host.querySelector('.card-run .section-heading')!;
  expect(result.textContent).toContain('Die Brücke steht.');
  expect(host.querySelectorAll('.run-handoff')).toHaveLength(1);
  expect([before(result, terminal), before(terminal, start())]).toEqual([true, true]);
  expect([start().open, start().querySelector('summary')!.hidden, start().querySelector('summary')!.textContent]).toEqual([false, false, 'Neu anfangen']);
  await act(async () => start().querySelector('summary')!.click());
  expect(start().open).toBe(true);
});

it('keeps the form in front after a run that did not get through, and while a start waits', async () => {
  for (const state of ['failed', 'stopped'] as const) {
    await show({ snapshot: withRun(session(state)) });
    expect([start().open, before(start(), host.querySelector('.card-run')!)]).toEqual([true, true]);
  }
  gate = { startWaits: { agentId: 'first', prompt: null, askedAt: stamp } };
  await show({ card: { ...card, id: 'other' } });
  await show({ snapshot: withRun(session('exited')) });
  expect([start().open, before(start(), host.querySelector('.card-run')!)]).toEqual([true, true]);
});

it('keeps the start options closed around the own run of the card', async () => {
  gate = { canStart: false, blockers: ['Auf dieser Karte läuft bereits ein Agent.'], running: [{ cardId: 'card', title: 'Brücke bauen', sessionId: 'run', worktreePath: null }] };
  await show();
  expect(options().open).toBe(false);
  expect(host.querySelector('.card-start-blockers')).toBeNull();
  // Even where a person could let the card go, its own agent is already at work.
  gate = { ...gate, dependencies: [{ prerequisiteCardId: 'other', prerequisiteTitle: 'Tor bauen', source: 'manual', status: 'blocked', approvalNote: null, reports: [{ id: 'report', endedAt: stamp }] }] };
  await show({ card: { ...card, id: 'other' } });
  gate = { ...gate, running: [{ cardId: 'card', title: 'Brücke bauen', sessionId: 'run', worktreePath: null }] };
  await show();
  expect(options().open).toBe(false);
});

it('leaves a full house to the line that offers to wait for a place', async () => {
  gate = { canStart: false, waitsForSlot: true, blockers: ['Beide Plätze sind belegt.'] };
  await show();
  expect(host.querySelector('.card-start-blockers')).toBeNull();
});

it('says beside the button what the card waits for and leads there', async () => {
  gate = { canStart: false, dependencies: [{ prerequisiteCardId: 'other', prerequisiteTitle: 'Tor bauen', source: 'manual', status: 'blocked', approvalNote: null, reports: [] }],
    blockers: ['Vorgänger „Tor bauen“ ist noch nicht fertig. Er braucht ein belegtes Ergebnis oder eine QA-Freigabe.', 'Archivierte Karte zuerst wiederherstellen.'] };
  await show({ snapshot: { ...snapshot, cardWaits: { card: [{ cardId: 'other', title: 'Tor bauen', state: 'open', source: 'manual' }] } } as never });
  const reasons = [...host.querySelectorAll('.card-start-blockers li')].map((line) => line.textContent);
  expect(reasons).toEqual(['Wartet auf Tor bauen', 'Archivierte Karte zuerst wiederherstellen.']);
  expect(options().open).toBe(false);
  expect(before(host.querySelector('.agent-actions')!, host.querySelector('.card-start-blockers')!)).toBe(true);
  await act(async () => host.querySelector<HTMLButtonElement>('.card-start-blockers button')!.click());
  expect(onOpenCard).toHaveBeenCalledWith('other');
  // What is done holds nothing up any more.
  await show({ snapshot: { ...snapshot, cardWaits: { card: [{ cardId: 'other', title: 'Tor bauen', state: 'done', source: 'manual' }] } } as never });
  expect(host.querySelector('.card-start-blockers')!.textContent).not.toContain('Wartet auf Tor bauen');
});

it('opens the options where a person can still let the card go', async () => {
  gate = { canStart: false, dependencies: [{ prerequisiteCardId: 'other', prerequisiteTitle: 'Tor bauen', source: 'manual', status: 'blocked', approvalNote: null, reports: [{ id: 'report', endedAt: stamp }] }],
    blockers: ['Vorgänger „Tor bauen“ ist noch nicht fertig. Er braucht ein belegtes Ergebnis oder eine QA-Freigabe.'] };
  await show();
  expect(options().open).toBe(true);
});

it('offers what belongs to a run only once there is one', async () => {
  await show();
  expect(host.textContent).not.toContain('Auftrag ändern');
  await show({ snapshot: withRun(session('exited')) });
  expect(host.textContent).toContain('Auftrag ändern');
  // Most runs end without an error. Then there is nothing to take over from the output.
  expect(host.querySelector('.output-errors')).toBeNull();
  errors = [{ id: 'one', line: 4, message: 'Error: Brücke fehlt' }];
  await show({ snapshot: withRun(session('exited', 'second')) });
  expect(host.querySelector('.output-errors')!.textContent).toContain('Error: Brücke fehlt');
});

it('says at the terminal also that no error was found', async () => {
  await act(async () => root.render(<OutputErrorPanel projectId="p" sourceKind="terminal" sourceId="one" columns={snapshot.columns} onCreated={async () => {}} />));
  expect(host.querySelector('.output-errors')).not.toBeNull();
});
