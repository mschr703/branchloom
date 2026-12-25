// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AgentPreset, Card, ProjectSnapshot, Session } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';
import { PlannerTableView } from '../../src/renderer/components/PlannerTableView';

const at = (minute: number) => `2026-01-01T10:${String(minute).padStart(2, '0')}:00.000Z`;
const card = { id: 'card', projectId: 'p', columnId: 'todo', title: 'Start page', description: 'A calm start page', priority: 'medium', position: 0, labels: [],
  workflowId: null, archivedAt: null, completedAt: null, createdAt: at(0), updatedAt: at(0) } as unknown as Card;
const agents = [{ id: 'codex', name: 'Codex', kind: 'codex', command: 'codex', args: [], model: null, enabled: true },
  { id: 'gemini', name: 'Gemini', kind: 'gemini', command: 'gemini', args: [], model: null, enabled: true }] as unknown as AgentPreset[];
const run = (change: Partial<Session> = {}) => ({ id: 'run', projectId: 'p', cardId: 'card', agentId: 'codex', state: 'exited', startedAt: at(1), endedAt: at(2), exitCode: 0, output: '', ...change }) as Session;
const board = (change: { card?: Partial<Card>; sessions?: Session[]; agentId?: string } = {}) => ({
  project: { id: 'p', name: 'Sample', path: '/sample', createdAt: at(0) },
  columns: [{ id: 'todo', projectId: 'p', name: 'To Do', position: 0, autoStart: false, agentId: change.agentId ?? null, model: null, effort: null }],
  cards: [{ ...card, ...change.card }], agents, sessions: change.sessions ?? [run()], workflows: [], notes: [],
  queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
}) as unknown as ProjectSnapshot;
const mutate = async <T,>(action: () => Promise<T>) => action();
const line = (snapshot: ProjectSnapshot) => {
  const page = document.createElement('div');
  page.innerHTML = renderToStaticMarkup(<BoardView snapshot={snapshot} mutate={mutate} />);
  return page.querySelector('.task-card-agent-state')!;
};

it('says on the board that a finished run waits for a person', () => {
  const state = line(board());
  expect(state.textContent).toBe('Fertig, wartet auf dich');
  expect(state.querySelector('.task-card-finished')).not.toBeNull();
});

it('says so as well when the column keeps the agent that has just finished', () => {
  expect(line(board({ agentId: 'codex' })).textContent).toBe('Fertig, wartet auf dich');
});

it('names the next agent once the card has moved on to it', () => {
  const state = line(board({ agentId: 'gemini' }));
  expect(state.textContent).toContain('Gemini');
  expect(state.textContent).not.toContain('wartet auf dich');
});

it('asks for nothing once the card is finished', () => {
  const state = line(board({ card: { completedAt: at(5) } }));
  expect(state.textContent).toBe('Fertig');
  expect(state.querySelector('.task-card-finished')).toBeNull();
});

it.each(['failed', 'stopped'] as const)('keeps a run that %s apart from a finished one', state => {
  expect(line(board({ sessions: [run(), run({ id: 'later', state, startedAt: at(3) })] })).textContent).not.toContain('Fertig');
});

let host: HTMLElement, root: Root;
beforeEach(() => {
  globalThis.IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

const ended = (change: object = {}) => ({ runId: 'theirs', cardId: 'card', actorId: 'sam', actorName: 'Sam', state: 'succeeded', updatedAt: at(9), exitCode: 0, ...change });
async function hosted(snapshot: ProjectSnapshot, recent: object[], runs: object[] = []) {
  vi.stubGlobal('studio', { platform: 'linux', onSessionEvent: () => () => {}, ownedHostedTeamProjects: async () => [],
    hostedTeamMemberActivity: async () => ({ ownerMemberId: 'owner', observedAt: at(10), truncated: false, coordinationByCard: {}, runs, recent }) });
  await act(async () => { root.render(<BoardView snapshot={snapshot} mutate={mutate} />); });
  return () => host.querySelector('.task-card-agent-state')?.textContent;
}

it('tells the owner on the card that the agent of a member has finished', async () => {
  expect(await hosted(board({ sessions: [] }), [ended()]).then(text => text())).toBe('Agent von Sam · Fertig');
});

it('tells the owner on the card that the agent of a member has failed', async () => {
  expect(await hosted(board({ sessions: [] }), [ended({ state: 'failed', exitCode: 1 })]).then(text => text())).toBe('Agent von Sam · Lauf fehlgeschlagen');
});

const handedOver = (decision: string | null, change: object = {}) => ({ ...board({ sessions: [], card: change }), team: { workspaceId: 'team', projectId: 'p', capabilities: [], revisions: {} },
  teamResults: { card: { transferId: 't', runId: 'theirs', memberId: 'sam', memberName: 'Sam', receivedAt: at(10), decision } } }) as unknown as ProjectSnapshot;

it.each([
  [null, {}, [ended()], 'Ergebnis von Sam wartet auf dich'],
  // What waits for a decision stays, whatever happens to the card.
  [null, { completedAt: at(12) }, [ended({ runId: 'later', updatedAt: at(12) })], 'Ergebnis von Sam wartet auf dich'],
  ['adopted', {}, [ended()], 'Ergebnis von Sam übernommen'],
  ['declined', {}, [ended()], 'Ergebnis von Sam nicht übernommen'],
  ['declined', {}, [ended({ runId: 'later', updatedAt: at(12) })], 'Agent von Sam · Fertig'],
  ['adopted', { completedAt: at(12) }, [ended()], undefined],
])('tells the owner on the card what became of a result in a team on this device: %s %j', async (decision, change, recent, text) => {
  expect((await hosted(handedOver(decision, change), recent))()).toBe(text);
});

it('shows a run that goes on before a result that waits', async () => {
  const state = await hosted(handedOver(null), [ended()], [{ runId: 'now', cardId: 'card', actorId: 'kim', actorName: 'Kim', state: 'running', updatedAt: at(10), stopRequestedAt: null }]);
  expect(state()).toBe('Agent von Kim · Läuft');
});

it('shows whatever ran last on the card', async () => {
  const later = await hosted(board({ sessions: [run({ startedAt: at(9), endedAt: at(10) })] }), [ended({ updatedAt: at(8) })]);
  expect(later()).toBe('Fertig, wartet auf dich');
});

it('shows a run that goes on before one that has ended', async () => {
  const state = await hosted(board({ sessions: [] }), [ended()], [{ runId: 'now', cardId: 'card', actorId: 'kim', actorName: 'Kim', state: 'running', updatedAt: at(10), stopRequestedAt: null }]);
  expect(state()).toBe('Agent von Kim · Läuft');
});

it('leaves a finished card alone', async () => {
  const state = await hosted(board({ sessions: [], card: { completedAt: at(9) } }), [ended()]);
  expect(state()).toBeUndefined();
});

it('says the same in the table, unless a person has planned the next step', () => {
  const step = (change: Partial<Card> = {}) => {
    const page = document.createElement('div');
    page.innerHTML = renderToStaticMarkup(<PlannerTableView cards={[{ ...card, ...change }]} columns={board().columns} sessions={[run()]} projectMembers={null} groupBy="stage" language="de" onOpenCard={() => {}} />);
    return page.querySelector('.planner-table-next')!.textContent;
  };
  expect(step()).toBe('Fertig, wartet auf dich');
  expect(step({ nextStep: 'Show it to Kim' })).toBe('Show it to Kim');
  expect(step({ completedAt: at(5) })).toBe('Erledigt');
});
