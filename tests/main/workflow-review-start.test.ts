import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished, vi } from 'vitest';
import { boardReviewData } from '../../src/main/board-reviews';
import type { SessionRunner } from '../../src/main/cli';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';

function fixture(required: boolean, launch: boolean, destination: 'Review' | 'Done') {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-workflow-check-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const columns = store.snapshot(projectId).columns;
  const original = columns.find(c => c.name === 'Review')!.id;
  const target = columns.find(c => c.name === destination)!.id;
  const agentId = store.agents().find(a => a.enabled)!.id;
  const cardId = store.createCard({ title: 'Check the form', projectId, columnId: original }).id;
  const check = boardReviewData(store.db, projectId, {
    action: 'assign', role: 'qa', required, cardIds: [cardId], revision: 0,
  }, true, null).reviews[0]!;
  if (required) boardReviewData(store.db, projectId, {
    action: 'sign', id: check.id, revision: 1, version: check.version, confirmed: true,
  }, true, null);
  const flow = store.createWorkflow({ projectId, name: 'Synthetic route', cardIds: [cardId],
    steps: [{ id: 'step', columnId: target, agentId: launch ? agentId : null, requireApproval: false }] });
  const start = vi.fn(() => store.createSession({ cardId, agentId }));
  const engine = new WorkflowEngine(store, { start } as unknown as SessionRunner);
  const result = engine.setState({ id: flow.id, state: 'running' });
  return { start, result, original, target, card: store.card(cardId), progress: store.workflowProgress(flow.id, 0) };
}

it('pauses before moving a signed card to a completion step that launches a new agent', () => {
  const view = fixture(true, true, 'Done');
  expect(view.start).not.toHaveBeenCalled();
  expect(view.card.columnId).toBe(view.original);
  expect(view.result.state).toBe('paused');
  expect(view.result.startError?.message).toContain('vor dem Abschluss');
  expect(view.progress[0]?.state).toBe('pending');
});

it('permits a manual completion step for the already signed result', () => {
  const view = fixture(true, false, 'Done');
  expect(view.start).not.toHaveBeenCalled();
  expect(view.card.columnId).toBe(view.target);
  expect(view.progress[0]?.state).toBe('manual_wait');
});

it.each([[false, 'Done'], [true, 'Review']] as const)('permits launches when required=%s and destination=%s', (required, destination) => {
  const view = fixture(required, true, destination);
  expect(view.start).toHaveBeenCalledOnce();
  expect(view.card.columnId).toBe(view.target);
  expect(view.progress[0]?.state).toBe('running');
});
