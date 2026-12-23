// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { TeamSharedWhiteboard } from '../../src/renderer/components/TeamSharedWhiteboard';
import { sharedGeometry } from '../../src/renderer/components/TeamWhiteboardProjection';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

vi.mock('@xyflow/react', () => ({
  MarkerType: { ArrowClosed: 'arrow' }, Position: { Left: 'left', Right: 'right' }, SelectionMode: { Partial: 'partial' },
  Handle: () => null, Controls: () => null, Background: () => null,
  ViewportPortal: ({ children }: { children: ReactNode }) => children,
  useNodesStore: () => '', useViewportStore: () => '',
  useNodesState: (initial: unknown[]) => [...require('react').useState(initial), vi.fn()],
  ReactFlow: ({ nodes, nodeTypes, onNodeClick, children }: any) => <div>
    {nodes.map((node: any) => {
      const Surface = nodeTypes[node.type];
      return <div key={node.id} data-id={node.id} data-draggable={String(node.draggable)}
        data-geometry={[node.position.x, node.position.y, node.width, node.height].join(',')}
        onClick={() => onNodeClick({}, node)}><Surface data={node.data} /></div>;
    })}
    {children}
  </div>,
}));

const common = { projectId: 'p', createdAt: '', updatedAt: '' };
const checklist = Array.from({ length: 6 }, (_, index) => ({ id: 'list-' + index, text: 'Task ' + index, done: index === 1 }));
const board: TeamWhiteboardSnapshot = {
  projectId: 'p', revision: 1,
  sections: [{ ...common, id: 'a', title: 'Market', x: -100, y: 25, width: 530, height: 300 }],
  nodes: [
    { ...common, id: 'n', title: 'Todo', description: 'List description', x: -52.5, y: 100, width: 140, height: 220,
      shape: 'note', reference: null, sectionId: 'a', revision: 1, contentKind: 'checklist', checklistItems: checklist, planState: 'draft' },
    { ...common, id: 'b', title: 'Notes', description: 'Plain text', x: 10, y: 200, width: null, height: null,
      shape: 'note', reference: null, revision: 1, contentKind: 'plain', planState: 'accepted' },
  ],
  edges: [],
  lines: [{ ...common, id: 'l', x1: 120, y1: 233, x2: -110, y2: -56, label: 'Path', endMarker: 'arrow', lineStyle: 'dashed' }],
};

it('uses absolute section coordinates and fits line-only boards without adding selectable task nodes', () => {
  expect(sharedGeometry({ ...board, lines: undefined, sections: undefined })).toEqual([]);
  const geometry = sharedGeometry(board);
  // React Flow only fits the view once it knows every size.
  expect(geometry.every(node => node.measured?.width === node.width && node.measured?.height === node.height)).toBe(true);
  expect(geometry[0]).toMatchObject({ position: { x: -100, y: 25 }, width: 530, height: 300, data: { title: 'Market', itemCount: 1 } });
  expect(geometry.every(node => !node.draggable && !node.connectable && !node.selectable && !node.focusable)).toBe(true);
  expect(sharedGeometry({ ...board, sections: [], nodes: [] }).map(node => node.position)).toEqual([
    { x: -110, y: -56 }, { x: 120, y: 233 },
  ]);
});

it('renders lists, plain text, the original node dimensions and passive free lines for a reader', async () => {
  const mutateTeamWhiteboard = vi.fn(), share = vi.fn();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', {
    teamWhiteboard: async () => board, mutateTeamWhiteboard, shareTeamWhiteboardReply: share,
    onTeamWhiteboardEvent: () => () => undefined, startTeamWhiteboardWatch: async () => undefined,
    stopTeamWhiteboardWatch: async () => undefined, setTeamWhiteboardSelection: async () => undefined,
    pendingTeamWhiteboardMutations: async () => [],
  });
  const host = document.createElement('div'), root = createRoot(host);
  document.body.append(host);
  try {
    await act(async () => root.render(<TeamSharedWhiteboard workspaceId="ws" projectId="p" memberId="reader"
      canEdit={false} board={null} projectMembers={[]} />));
    expect(host.querySelector('.wb-section-heading')?.textContent).toBe('Market1');
    const note = host.querySelector<HTMLElement>('[data-id=n]')!;
    expect(note.dataset.geometry).toBe('-52.5,100,140,220');
    expect(note.dataset.draggable).toBe('false');
    expect(note.querySelectorAll('input:disabled')).toHaveLength(4);
    expect(note.querySelector('input:checked')?.getAttribute('aria-label')).toBe('Task 1');
    expect(note.textContent).toContain('+2');
    expect(host.querySelector('[data-id=b]')?.textContent).toContain('Plain text');
    expect(host.querySelector('.wb-free-line-label')?.textContent).toBe('Path');
    expect(host.querySelector('.wb-free-line-stroke')?.getAttribute('stroke-dasharray')).toBe('6 4');
    expect(host.querySelector('.wb-free-line-arrow')).not.toBeNull();
    expect(host.querySelector('.wb-free-line-hit')).toBeNull();
    await act(async () => note.click());
    expect(host.querySelectorAll('.team-wb-inspector .team-wb-checklist input:disabled')).toHaveLength(6);
    expect(host.querySelector('.team-wb-inspector .team-wb-checklist')?.textContent).toContain('Task 5');
    expect(host.querySelector('.team-wb-promotion')).toBeNull();
    expect(mutateTeamWhiteboard).not.toHaveBeenCalled();
    expect(share).not.toHaveBeenCalled();
  } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
