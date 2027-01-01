import { afterEach, expect, it } from 'vitest';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { StudioStore } from '../../src/main/store';
import { holdSessionUntilExit, releaseExitedSession } from '../../src/main/local-session-occupancy';
import { cardRunGate, setCardRunDependencies } from '../../src/main/parallel-runs';
import { confirmWhiteboardEdgeDependency, createWhiteboardEdge, createWhiteboardNode, deleteWhiteboardEdge,
  deleteWhiteboardNode, previewWhiteboardEdgeDependency, updateWhiteboardEdge, updateWhiteboardNode,
  whiteboardSnapshot } from '../../src/main/whiteboard';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-edge-dependency-'));
  roots.push(root);
  const file = join(root, 'studio.sqlite');
  const store = new StudioStore(file);
  const projectPath = join(root, 'repo'); mkdirSync(projectPath);
  const project = store.createProject({ name: 'Synthetic plan', path: projectPath });
  const column = store.snapshot(project.id).columns[0]!;
  const sourceCard = store.createCard({ projectId: project.id, columnId: column.id, title: 'Prepare API' });
  const targetCard = store.createCard({ projectId: project.id, columnId: column.id, title: 'Build UI' });
  const extraCard = store.createCard({ projectId: project.id, columnId: column.id, title: 'Check requirements' });
  const source = createWhiteboardNode(store, { projectId: project.id, title: 'Source', x: 0, y: 0,
    reference: { kind: 'card', cardId: sourceCard.id } });
  const target = createWhiteboardNode(store, { projectId: project.id, title: 'Target', x: 260, y: 0,
    reference: { kind: 'card', cardId: targetCard.id } });
  const edge = createWhiteboardEdge(store, { projectId: project.id, sourceId: source.id, targetId: target.id,
    label: 'Explains flow' });
  return { file, store, project, sourceCard, targetCard, extraCard, source, target, edge };
}

it('keeps an explanatory line out of the run gate, then confirms one sourced prerequisite without replacing manual ones', () => {
  const { file, store, project, sourceCard, targetCard, extraCard, source, edge } = fixture();
  setCardRunDependencies(store, { cardId: targetCard.id, prerequisiteCardIds: [extraCard.id] });
  expect(cardRunGate(store, targetCard.id).dependencies.map((item) => item.prerequisiteCardId)).toEqual([extraCard.id]);
  const preview = previewWhiteboardEdgeDependency(store, { projectId: project.id, edgeId: edge.id,
    direction: 'source-before-target' });
  expect(preview).toMatchObject({ sourceCardId: sourceCard.id, targetCardId: targetCard.id,
    childCardId: targetCard.id, prerequisiteCardId: sourceCard.id, sourceTitle: 'Prepare API', targetTitle: 'Build UI' });
  expect(cardRunGate(store, targetCard.id).dependencies).toHaveLength(1);
  const confirmed = confirmWhiteboardEdgeDependency(store, { projectId: project.id, edgeId: edge.id,
    direction: preview.direction, previewToken: preview.previewToken });
  expect(confirmed.runDependency).toEqual({ childCardId: targetCard.id, prerequisiteCardId: sourceCard.id });
  expect(cardRunGate(store, targetCard.id).dependencies.map((item) => [item.prerequisiteCardId, item.source]))
    .toEqual(expect.arrayContaining([[extraCard.id, 'manual'], [sourceCard.id, 'whiteboard']]));
  expect(cardRunGate(store, targetCard.id).canStart).toBe(false);
  expect(store.runnableQueueCandidates(project.id).some((item) => item.id === targetCard.id)).toBe(false);
  expect(store.snapshot(project.id).sessions).toHaveLength(0);
  expect(() => setCardRunDependencies(store, { cardId: targetCard.id,
    prerequisiteCardIds: [sourceCard.id] })).toThrow('Whiteboard');
  setCardRunDependencies(store, { cardId: targetCard.id, prerequisiteCardIds: [] });
  expect(cardRunGate(store, targetCard.id).dependencies.map((item) => item.prerequisiteCardId)).toEqual([sourceCard.id]);
  expect(() => updateWhiteboardNode(store, { projectId: project.id, id: source.id, reference: null })).toThrow('Entferne zuerst die Verbindung');
  expect(() => deleteWhiteboardNode(store, { projectId: project.id, id: source.id })).toThrow('Entferne zuerst die Verbindung');
  expect(() => deleteWhiteboardEdge(store, { projectId: project.id, id: edge.id })).toThrow('Bestätigung');
  store.close();

  const reopened = new StudioStore(file);
  try {
    expect(whiteboardSnapshot(reopened, project.id).edges[0]?.runDependency).toEqual({
      childCardId: targetCard.id, prerequisiteCardId: sourceCard.id });
    expect(cardRunGate(reopened, targetCard.id).dependencies[0]?.source).toBe('whiteboard');
    deleteWhiteboardEdge(reopened, { projectId: project.id, id: edge.id, expectedUpdatedAt: edge.updatedAt,
      confirmDependencyRemoval: true });
    expect(cardRunGate(reopened, targetCard.id).dependencies).toEqual([]);
    expect(reopened.runnableQueueCandidates(project.id).some((item) => item.id === targetCard.id)).toBe(true);
    expect(whiteboardSnapshot(reopened, project.id).edges).toEqual([]);
  } finally { reopened.close(); }
});

it('keeps the start condition until the stopped process exits and requires a current view afterwards', () => {
  const { store, project, targetCard, edge } = fixture();
  try {
    const input = { projectId: project.id, edgeId: edge.id, direction: 'source-before-target' as const };
    const { previewToken } = previewWhiteboardEdgeDependency(store, input);
    const confirmed = confirmWhiteboardEdgeDependency(store, { ...input, previewToken });
    const remove = { projectId: project.id, id: edge.id, expectedUpdatedAt: confirmed.updatedAt, confirmDependencyRemoval: true };
    const session = store.createSession({ cardId: targetCard.id, agentId: store.agents()[0]!.id });
    expect(() => deleteWhiteboardEdge(store, remove)).toThrow('laufende Karte');
    holdSessionUntilExit(store.db, session.id);
    try {
      store.finishSession(session.id, 'stopped', null);
      expect(() => deleteWhiteboardEdge(store, remove)).toThrow('laufende Karte');
      expect(whiteboardSnapshot(store, project.id).edges[0]?.runDependency).toEqual(confirmed.runDependency);
      expect(cardRunGate(store, targetCard.id).dependencies).toHaveLength(1);
    } finally { releaseExitedSession(store.db, session.id); }
    expect(() => deleteWhiteboardEdge(store, { ...remove, expectedUpdatedAt: 'outdated' })).toThrow('seit der Ansicht');
    deleteWhiteboardEdge(store, remove);
    expect(whiteboardSnapshot(store, project.id).edges).toHaveLength(0);
    expect(cardRunGate(store, targetCard.id).dependencies).toHaveLength(0);
  } finally { store.close(); }
});

it('rejects stale reviews, cycles, and non-task endpoints without writing a gate', () => {
  const { store, project, sourceCard, targetCard, source, target, edge } = fixture();
  const preview = previewWhiteboardEdgeDependency(store, { projectId: project.id, edgeId: edge.id,
    direction: 'source-before-target' });
  updateWhiteboardEdge(store, { projectId: project.id, id: edge.id, label: 'Changed', expectedUpdatedAt: edge.updatedAt });
  expect(() => confirmWhiteboardEdgeDependency(store, { projectId: project.id, edgeId: edge.id,
    direction: preview.direction, previewToken: preview.previewToken })).toThrow('seit der Vorschau');
  expect(cardRunGate(store, targetCard.id).dependencies).toEqual([]);
  setCardRunDependencies(store, { cardId: sourceCard.id, prerequisiteCardIds: [targetCard.id] });
  expect(() => previewWhiteboardEdgeDependency(store, { projectId: project.id, edgeId: edge.id,
    direction: 'source-before-target' })).toThrow('cycle');
  setCardRunDependencies(store, { cardId: sourceCard.id, prerequisiteCardIds: [] });
  updateWhiteboardNode(store, { projectId: project.id, id: target.id, reference: null });
  expect(() => previewWhiteboardEdgeDependency(store, { projectId: project.id, edgeId: edge.id,
    direction: 'source-before-target' })).toThrow('Aufgabenboxen');
  expect(whiteboardSnapshot(store, project.id).edges[0]?.runDependency).toBeNull();
  expect(whiteboardSnapshot(store, project.id).nodes.find((item) => item.id === source.id)?.reference).toEqual({ kind: 'card', cardId: sourceCard.id });
  store.close();
});
