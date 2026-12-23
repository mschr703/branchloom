import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { heldReviews, holdReview, setDeviceRunLimit, waitForSlot } from '../../src/main/device-runs';
import { cardRunGate, reserveCardSession, setProjectRunCapacity } from '../../src/main/parallel-runs';
import { watchPendingReviews } from '../../src/main/pending-reviews';
import { StudioStore } from '../../src/main/store';
import { applyWorkflowPlan, saveWorkflowPlan } from '../../src/main/workflow-plan';

function planned() {
  const root = mkdtempSync(join(tmpdir(), 'design-review-gate-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Plan', path: root }).id;
  const column = store.snapshot(projectId).columns[1]!.id;
  const agent = store.saveAgent({ name: 'Build', kind: 'custom', command: 'synthetic', args: ['--task={prompt}'], enabled: true, role: 'coding', model: null });
  const step = { columnId: column, role: 'coding' as const, agentId: agent.id, requireApproval: false, instruction: 'Build a sample' };
  const saved = saveWorkflowPlan(store, { projectId, previous: null, plan: { name: 'Game', tasks: [
    { id: 'first', title: 'First', description: 'Sample', after: [], steps: [step] },
    { id: 'second', title: 'Second', description: 'Sample', after: ['first'], steps: [step] }] } });
  applyWorkflowPlan(store, { ...saved, requestId: 'run', bindings: [{ taskId: 'first', card: null }, { taskId: 'second', card: null }] });
  const id = (title: string) => store.snapshot(projectId).cards.find(card => card.title === title)!.id;
  const hold = (cardId: string) => holdReview(store.db, { id: `review-${cardId}`, projectId, cardId, agentName: 'Codex', startedAt: new Date().toISOString(), stopping: () => false });
  return { store, projectId, agentId: agent.id, first: id('First'), second: id('Second'), hold };
}

it('makes the next card of a plan wait for the design review, and only that one', () => {
  const f = planned();
  const before = cardRunGate(f.store, f.second);
  let pending: 'review' | 'rework' | null = 'review';
  watchPendingReviews(f.store.db, cardId => cardId === f.first ? pending : null);
  const reason = 'Vorgänger „First“ – Das Design wird noch geprüft.';
  expect(cardRunGate(f.store, f.second)).toMatchObject({ canStart: false, waitsForSlot: false, blockers: [...before.blockers, reason] });
  expect(cardRunGate(f.store, f.first).blockers.join()).not.toContain('Design');
  pending = null;
  expect(cardRunGate(f.store, f.second)).toEqual(before);
});

it('counts a review in the project, but not against its own card', () => {
  const f = planned();
  setProjectRunCapacity(f.store, { projectId: f.projectId, capacity: 1 });
  const release = f.hold(f.first);
  const other = f.store.createCard({ projectId: f.projectId, columnId: f.store.snapshot(f.projectId).columns[0]!.id, title: 'Other' }).id;
  expect(cardRunGate(f.store, other)).toMatchObject({ canStart: false, waitsForSlot: true, runningCount: 1, blockers: ['Projektkapazität erreicht: 1 von 1 Plätzen belegt.'] });
  const start = () => reserveCardSession(f.store, { cardId: other, agentId: f.agentId });
  expect(start).toThrow('Projektkapazität erreicht');
  expect(cardRunGate(f.store, f.first)).toMatchObject({ runningCount: 0, blockers: [] });
  release();
  expect(heldReviews(f.store.db)).toEqual([]);
  expect(cardRunGate(f.store, other)).toMatchObject({ canStart: true, runningCount: 0 });
  expect(start().state).toBe('running');
});

it('names the review before a missing place, because the place alone would not help', () => {
  const f = planned();
  setDeviceRunLimit(f.store.db, 1);
  const work = { projectId: f.projectId };
  expect(waitForSlot(f.store.db, work, { capacity: 1, runningCount: 1, waitsForReview: true })).toBe('review');
  expect(waitForSlot(f.store.db, work, { capacity: 1, runningCount: 1 })).toBe('project');
  expect(waitForSlot(f.store.db, work, { capacity: 1, runningCount: 0 })).toBeNull();
});
