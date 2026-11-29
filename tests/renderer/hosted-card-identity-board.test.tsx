// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { BoardView } from '../../src/renderer/components/BoardView';

const stamp = '2026-01-01T12:30:00.000Z';
const assigneeMemberId = '11111111-1111-4111-8111-111111111111';
const snapshot = {
  project: { id: 'project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false,
    agentId: null, model: null, effort: null }],
  cards: [{ id: 'card', projectId: 'project', columnId: 'todo', title: 'Review invitation flow',
    description: '', priority: 'none', labels: [], position: 0, createdAt: stamp,
    updatedAt: stamp, archivedAt: null, assigneeMemberId }],
  agents: [], sessions: [], workflows: [], notes: [],
} as ProjectSnapshot;

afterEach(() => {
  document.body.replaceChildren();
  Reflect.deleteProperty(window, 'studio');
  Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
});

async function renderWithRoster(roster: unknown) {
  const hostedProjectMembers = vi.fn().mockImplementation(async () => {
    if (roster instanceof Error) throw roster;
    return roster;
  });
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    hostedTeamMemberActivity: vi.fn().mockResolvedValue(null), hostedProjectMembers,
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  await act(async () => { root.render(<BoardView snapshot={snapshot}
    mutate={async <T,>(action: () => Promise<T>) => action()} />); });
  return { host, root, hostedProjectMembers };
}

it('shows the saved human assignee separately from the configured CLI agent', async () => {
  const view = await renderWithRoster([{ id: assigneeMemberId, displayName: 'Marcel K.',
    role: 'member', roleRevision: 1, projectAccess: 'edit', canEditDraft: true,
    canManageTask: true, canStartAgent: true }]);
  try {
    expect(view.hostedProjectMembers).toHaveBeenCalledWith('project');
    const card = view.host.querySelector('.task-card');
    expect(card?.querySelector('[aria-label="Zuständig: Marcel K."]')?.textContent).toContain('Marcel K.');
    expect(card?.getAttribute('aria-describedby')?.split(' ')).toContain('board-card-assignee-card');
    expect(view.host.querySelector('#board-card-assignee-card')?.textContent).toContain('Marcel K.');
    expect(card?.querySelector('.task-card-agent-state')?.textContent).toBe('Kein Agent zugewiesen');
  } finally { await act(async () => { view.root.unmount(); }); view.host.remove(); }
});

it('does not mistake a revoked or unavailable assignee for an unassigned card', async () => {
  const revoked = await renderWithRoster([]);
  try {
    expect(revoked.host.querySelector('.task-card-assignee-row')?.textContent).toContain('Mitglied nicht mehr verfügbar');
  } finally { await act(async () => { revoked.root.unmount(); }); revoked.host.remove(); }
  const unavailable = await renderWithRoster(new Error('Owner credential unavailable'));
  try {
    expect(unavailable.host.querySelector('.task-card-assignee-row')?.textContent).toContain('Zuständigkeit derzeit nicht auflösbar');
  } finally { await act(async () => { unavailable.root.unmount(); }); unavailable.host.remove(); }
});
