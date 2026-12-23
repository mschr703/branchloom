// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { CardPanel } from '../../src/renderer/components/CardPanel';
import type { RunHandoff } from '../../src/shared/run-handoff';
import type { ProjectSnapshot } from '../../src/shared/types';

const at = '2026-01-01T00:00:00.000Z';
const card = { id: 'price', projectId: 'project', columnId: 'todo', title: 'Preis anzeigen', description: '', priority: 'none' as const, labels: [], position: 0, createdAt: at, updatedAt: at, archivedAt: null };
const snapshot = { project: { id: 'project', name: 'Beispielprojekt', path: '/synthetic', createdAt: at },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], agents: [], sessions: [], workflows: [], notes: [], team: { workspaceId: 'w', revisions: { price: 0 } },
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null } } as ProjectSnapshot;
const left: RunHandoff = { sessionId: 'run', projectId: 'project', cardId: 'price', agentName: 'Mia', startedAt: at, endedAt: at, state: 'exited', finished: true, elsewhere: true,
  notes: { new: 'Der Preis steht am Getränk', use: '', checked: '', open: '' }, editedAt: null, git: null };
const runHandoffs = vi.fn<() => Promise<RunHandoff[]>>(), hostedTeamMemberRunForCard = vi.fn();
let host: HTMLElement, root: Root;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const known: Record<string, unknown> = { runHandoffs, hostedTeamMemberRunForCard };
  vi.stubGlobal('studio', new Proxy({}, { get: (_target, name) => known[String(name)] ?? (String(name).startsWith('on') ? () => () => undefined : () => new Promise(() => undefined)) }));
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); vi.useRealTimers(); vi.unstubAllGlobals(); document.body.replaceChildren(); });

it('shows the owner what a member run left as soon as it ends, without a run of this device', async () => {
  const run = { id: 'run', workspaceId: 'w', projectId: 'project', cardId: 'price', actorId: 'mia', deviceId: 'd', mutationId: 'm', cardRevision: 0, baseCommit: 'a'.repeat(40),
    cardTitle: card.title, state: 'running', createdAt: at, updatedAt: at, expiresAt: at, exitCode: null, changedPaths: [] };
  runHandoffs.mockResolvedValue([]);
  hostedTeamMemberRunForCard.mockResolvedValue(null);
  await act(async () => root.render(<CardPanel card={card} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={() => undefined} onOpenCard={() => undefined} />));
  expect(host.textContent).toContain('Noch kein Agentenlauf für diese Karte');
  hostedTeamMemberRunForCard.mockResolvedValue(run);
  await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
  expect(host.textContent).not.toContain('Noch kein Agentenlauf für diese Karte');
  expect(host.querySelector('.run-handoff')).toBeNull();
  runHandoffs.mockResolvedValue([left]);
  hostedTeamMemberRunForCard.mockResolvedValue({ ...run, state: 'succeeded' });
  await act(async () => { await vi.advanceTimersByTimeAsync(3_100); });
  expect(host.querySelector('.run-handoff')!.textContent).toMatch(/Mia.*Der Preis steht am Getränk.*Berichte dieser Karte können im Team alle lesen/);
});
