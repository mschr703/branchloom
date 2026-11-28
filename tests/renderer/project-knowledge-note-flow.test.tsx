// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { sessionMemoryDraft } from '../../src/renderer/activity-transcript';

vi.mock('@xyflow/react', () => ({
  Position: { Left: 'left', Right: 'right' },
  ReactFlow: ({ nodes, edges, onNodeClick, onNodeDoubleClick, children }: {
    nodes: Array<{ id: string }>; edges: Array<{ source: string; target: string }>;
    onNodeClick: (event: unknown, node: { id: string }) => void;
    onNodeDoubleClick: (event: unknown, node: { id: string }) => void;
    children: React.ReactNode;
  }) => <div>{nodes.map((node) => <button key={node.id} type="button" data-node-id={node.id}
    onClick={() => onNodeClick(null, node)} onDoubleClick={() => onNodeDoubleClick(null, node)}>{node.id}</button>)}
    {edges.map((edge) => <span key={`${edge.source}:${edge.target}`} data-edge={`${edge.source}:${edge.target}`} />)}{children}</div>,
  Background: () => null, Controls: () => null,
}));

import { ProjectKnowledgeMap } from '../../src/renderer/components/ProjectKnowledgeMap';

it('opens an explicitly saved run note from the project source graph', async () => {
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
  Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', { configurable: true, value: true });
  const run = { id: 'run-1', projectId: 'project', cardId: 'card-1', agentId: 'agent-1',
    state: 'exited' as const, output: 'Synthetic output', startedAt: '2026-01-02T00:00:00Z',
    endedAt: '2026-01-02T01:00:00Z', exitCode: 0 };
  const noteDraft = sessionMemoryDraft(run, 'Task', 'Agent');
  const snapshot = { project: { id: 'project', name: 'Synthetic project', path: '/synthetic/project', createdAt: '2026-01-01T00:00:00Z' },
    cards: [{ id: 'card-1', projectId: 'project', columnId: 'todo', title: 'Task', description: '', priority: 'none',
      labels: [], wireframeRequired: false, position: 0, createdAt: '2026-01-01T00:00:00Z', updatedAt: '2026-01-01T00:00:00Z', archivedAt: null }],
    sessions: [run], notes: [{ ...noteDraft, id: 'note-1', projectId: 'project', createdAt: '2026-01-03T00:00:00Z', updatedAt: '2026-01-03T00:00:00Z' }],
    agents: [{ id: 'agent-1', name: 'Agent' }], columns: [], workflows: [] } as ProjectSnapshot;
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    cardContextReferences: vi.fn(async () => []),
    projectMemoryMapSources: vi.fn(async () => ({ gitRef: null, headCommit: null, codeFiles: [], totalCodeFiles: 0 })),
  } });
  const onOpenNote = vi.fn();
  try {
    await act(async () => { root.render(<ProjectKnowledgeMap snapshot={snapshot} onOpenNote={onOpenNote} />); });
    await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent === 'Gesamtbild')!.click(); });
    const noteNode = host.querySelector<HTMLButtonElement>('[data-node-id="note:note-1"]');
    expect(noteNode).not.toBeNull();
    expect(host.querySelector('[data-edge="conversation:run-1:note:note-1"]')).not.toBeNull();
    await act(async () => { noteNode!.click(); });
    expect(host.textContent).toContain('Diese gespeicherte Notiz nennt im Kopf');
    await act(async () => { [...host.querySelectorAll('button')].find((button) => button.textContent?.includes('Notiz öffnen'))!.click(); });
    expect(onOpenNote).toHaveBeenCalledWith('note-1');
  } finally {
    await act(async () => { root.unmount(); });
    if (previousApi) Object.defineProperty(window, 'studio', previousApi); else Reflect.deleteProperty(window, 'studio');
    if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct); else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    host.remove();
  }
});
