// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import { App } from '../../src/renderer/App';
import type { ProjectSnapshot, SessionEvent } from '../../src/shared/types';

vi.mock('../../src/renderer/components/BoardView', () => ({ BoardView: ({ snapshot }: { snapshot: ProjectSnapshot }) => <pre className="board">{snapshot.sessions.map(run => `${run.id}: ${run.output}`).join(' | ')}</pre> }));
vi.mock('../../src/renderer/components/NotificationCenter', () => ({ NotificationCenter: () => null }));

const at = '2026-01-02T00:00:00.000Z', later = '2026-01-02T00:00:05.000Z';
const run = (id: string, state: 'running' | 'completed', output: string, lastOutputAt: string | null = at) => ({ id, projectId: 'garden', cardId: id, agentId: 'agent', state, startedAt: at, endedAt: null, exitCode: null, output, lastOutputAt });
const project = (id: string) => ({ id, name: id === 'garden' ? 'Garden' : 'Kitchen', path: `/synthetic/${id}`, createdAt: at });
const snapshot = (id: string, sessions: unknown[], heldOutputs?: string[]) => ({ project: project(id), columns: [], cards: [], agents: [], workflows: [], notes: [], sessions, ...(heldOutputs && { heldOutputs }),
  queue: { projectId: id, state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
  runPause: { state: 'active', running: [] } }) as unknown as ProjectSnapshot;

async function show(answers: ProjectSnapshot[]) {
  const listeners = new Set<(event: SessionEvent) => void>(), load = vi.fn(async (_projectId: string, _held?: Record<string, string | null>) => answers.length > 1 ? answers.shift()! : answers[0]!);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    projects: async () => [project('garden'), project('kitchen')], projectOrganization: async () => ({ groups: [], assignments: {}, sort: 'name' }), snapshot: load,
    teamConnections: async () => [], ownedTeamWorkspaces: async () => [], teamProjectLink: async () => null, hostedTeamProject: async () => null,
    agentQuestionDecisionCount: async () => 0, reviewInboxItems: async () => ({ items: [], hasMore: false }), onBrowserSearchShortcut: () => () => undefined,
    onSessionEvent: (listener: (event: SessionEvent) => void) => { listeners.add(listener); return () => listeners.delete(listener); },
  });
  const host = document.body.appendChild(document.createElement('div')), root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
  await act(async () => root.render(<App />));
  const board = () => host.querySelector('.board')?.textContent;
  await vi.waitFor(async () => { await act(async () => { await vi.dynamicImportSettled(); }); expect(board()).toBeTruthy(); });
  const tell = (event: Partial<SessionEvent>) => act(async () => { for (const listener of [...listeners]) listener({ sessionId: '', cardId: '', type: 'evidence', data: '', ...event }); });
  return { host, load, board, tell };
}

it('keeps the text of ended runs and asks only for what is new', async () => {
  const { load, board, tell } = await show([
    snapshot('garden', [run('fence', 'completed', 'Painted.'), run('roses', 'completed', 'Watered.', null), run('lawn', 'running', 'Mowing.')]),
    snapshot('garden', [run('fence', 'completed', ''), run('roses', 'completed', 'Watered. Noted.', later), run('lawn', 'completed', 'Mowing. Done.', later)], ['fence']),
    snapshot('garden', [run('fence', 'completed', ''), run('roses', 'completed', '', later), run('lawn', 'completed', '', later)], ['fence', 'roses', 'lawn']),
  ]);
  expect(load.mock.calls).toEqual([['garden']]);
  expect(board()).toBe('fence: Painted. | roses: Watered. | lawn: Mowing.');
  // What arrives live is not what the app has saved, so it never stands in for the text of an ended run.
  await tell({ type: 'output', sessionId: 'lawn', data: ' Half a line' });
  expect(board()).toContain('lawn: Mowing. Half a line');
  await tell({ type: 'state', sessionId: 'lawn', state: 'completed' });
  expect(load.mock.calls[1]).toEqual(['garden', { fence: at, roses: null }]);
  expect(board()).toBe('fence: Painted. | roses: Watered. Noted. | lawn: Mowing. Done.');
  await tell({});
  expect(load.mock.calls[2]).toEqual(['garden', { fence: at, roses: later, lawn: later }]);
  expect(board()).toBe('fence: Painted. | roses: Watered. Noted. | lawn: Mowing. Done.');
});

it('asks for everything when another project opens', async () => {
  const { host, load, board } = await show([snapshot('garden', [run('fence', 'completed', 'Painted.')]), snapshot('kitchen', [run('soup', 'completed', 'Cooked.')])]);
  await act(async () => { host.querySelector<HTMLButtonElement>('.project-switcher-trigger')!.click(); });
  await act(async () => { document.querySelector<HTMLButtonElement>('.project-switcher-project button[aria-label*="Kitchen"]')!.click(); });
  await vi.waitFor(() => expect(board()).toBe('soup: Cooked.'));
  expect(load.mock.calls).toEqual([['garden'], ['kitchen']]);
});
