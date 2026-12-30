import { expect, it } from 'vitest';
import { createCardSplit, previewCardSplit } from '../../src/main/card-split';
import { insertManualRunDependency } from '../../src/main/parallel-runs';
import { withdrawnInput } from './input-renewal-fixture';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode,
  deleteWhiteboardEdge, previewWhiteboardEdgeDependency } from '../../src/main/whiteboard';
import { hostedProject } from './agent-context-fixture';
import type { Project } from './member-result-fixture';

function split(f: Project) {
  const columnId = f.store.snapshot(f.projectId).columns.find(c => !c.autoStart)!.id;
  const input = { cardId: f.card, columnId, items: [
    { title: 'Lay tracks', description: 'First task', dependsOnIndex: null },
    { title: 'Test tracks', description: 'Second task', dependsOnIndex: 0 },
  ] };
  const { token } = previewCardSplit(f.store, input);
  const { cards } = createCardSplit(f.store, { ...input, token, confirm: true });
  return { parent: cards[0]!.id, child: cards[1]!.id, replace: undefined };
}

function whiteboard(f: Project) {
  const { projectId, store, card: parent } = f, child = f.create('Test route');
  const box = (cardId: string, x: number) => createWhiteboardNode(store, { projectId, title: 'Task', x, y: 0,
    reference: { kind: 'card', cardId } }).id;
  const sourceId = box(child, 0), targetId = box(parent, 300);
  const connect = () => {
    const edge = createWhiteboardEdge(store, { projectId, sourceId, targetId, label: 'Uses' });
    const input = { projectId, edgeId: edge.id, direction: 'target-before-source' as const };
    const { previewToken } = previewWhiteboardEdgeDependency(store, input);
    confirmWhiteboardEdgeDependency(store, { ...input, previewToken });
    return edge;
  };
  const edge = connect();
  return { parent, child, replace: () => {
    deleteWhiteboardEdge(store, { projectId, id: edge.id, expectedUpdatedAt: edge.updatedAt, confirmDependencyRemoval: true });
    connect();
  } };
}

it.each(['split', 'whiteboard'] as const)('renews only the original %s prerequisite', async source => {
  const f = await hostedProject('a'.repeat(40), undefined, 'corrections');
  const { parent, child, replace } = source === 'split' ? split(f) : whiteboard(f);
  const { gate, inspect, approve, review, finish } = await withdrawnInput(f, parent, child);
  expect(gate().dependencies[0]).toMatchObject({ status: 'blocked', source, withdrawn: true });
  await expect(inspect()).rejects.toThrow();
  await review();
  const proof = await inspect();
  expect(gate().canStart).toBe(false);
  await expect(approve(proof.token)).resolves.toMatchObject({ free: [child] });
  expect(gate().dependencies[0]).toMatchObject({ status: 'approved', source, runId: null });
  if (replace) {
    replace();
    expect(gate().canStart).toBe(false);
    await expect(approve(proof.token)).rejects.toThrow();
    await approve((await inspect()).token);
  }
  const { run } = await finish(child);
  expect(run.task?.predecessors?.[0]).toMatchObject({ cardId: parent, reviewed: { revision: 2, paths: ['src/route.ts'] } });
  // An old database can have a duplicate link hidden by source precedence.
  insertManualRunDependency(f.store, child, parent);
  expect(gate().canStart).toBe(false);
  expect(gate().dependencies[0]?.withdrawn).toBeUndefined();
  await expect(inspect()).rejects.toThrow();
});
