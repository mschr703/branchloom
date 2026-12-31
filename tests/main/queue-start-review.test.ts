import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setCardAgentChoice } from '../../src/main/card-agent-choice';
import { setClaudeCommands } from '../../src/main/claude-commands';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { saveDevEnvironmentProfile } from '../../src/main/dev-environment';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { setProjectCodexWorkflowAccess } from '../../src/main/project-agent-rights';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { StudioStore } from '../../src/main/store';
import { ProjectQueueEngine } from '../../src/main/queue';
import { WorkflowEngine } from '../../src/main/workflows';
import type { SessionRunner } from '../../src/main/cli';

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 100 });
});

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-queue-review-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic', path: root });
  const columns = store.snapshot(project.id).columns;
  const agent = store.agents().find((item) => item.kind === 'codex')!;
  const templateCard = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Template' });
  const queued = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Build UI' });
  const template = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [templateCard.id],
    steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false }] });
  const setState = vi.fn((_input: Parameters<ProjectQueueEngine['setState']>[0]) => store.projectQueue(project.id));
  const engine = { setState } as unknown as ProjectQueueEngine;
  return { store, project, templateCard, queued, template, engine, setState };
}

describe('reviewed project queue start', () => {
  it('names what Claude Code may do and asks again when that changes before the start', () => {
    const { store, project, templateCard, engine, setState } = fixture();
    const claude = store.saveAgent({ name: 'Simulated Claude', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    const route = store.createWorkflow({ projectId: project.id, name: 'Claude', cardIds: [templateCard.id],
      steps: [{ id: 'build', columnId: store.snapshot(project.id).columns[2]!.id, agentId: claude.id, requireApproval: false }] });
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: route.id, durationHours: 1 as const };
    const files = (allowed: boolean) => { setClaudeCommands(store.db, { projectId: project.id, shared: false, allowed }); return queueStartPreview(store, input); };
    const only = files(false);
    expect(only.route.otherRights).toEqual([{ name: 'Simulated Claude', rights: { type: 'files' } }]);
    const more = files(true);
    expect(more.route.otherRights).toEqual([{ name: 'Simulated Claude', rights: { type: 'commands' } }]);
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: only.token })).toThrow('changed');
    expect(setState).not.toHaveBeenCalled();
    startReviewedProjectQueue(store, engine, { ...input, reviewToken: more.token });
    expect(setState).toHaveBeenCalledOnce();
    store.close();
  });

  it('names no rights for a Claude Code profile that only reviews, unless a card works with it', () => {
    const { store, project, templateCard, queued, template } = fixture();
    const columns = store.snapshot(project.id).columns;
    const judge = store.saveAgent({ name: 'Simulated judge', kind: 'claude', command: 'claude', args: [], model: null, enabled: true });
    const route = store.createWorkflow({ projectId: project.id, name: 'Reviewed', cardIds: [templateCard.id], steps: [
      { id: 'write', columnId: columns[2]!.id, agentId: template.steps[0]!.agentId, requireApproval: false },
      { id: 'judge', columnId: columns[3]!.id, agentId: judge.id, requireApproval: false, useWorktree: true, qualityReview: true }] });
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: route.id, durationHours: 1 as const };
    const only = queueStartPreview(store, input).route;
    expect(only.otherRights).toEqual([]);
    expect(only.steps.at(-1)).toContain('Simulated judge · unabhängiger Review');
    // The first step follows its column, so the agent of a card takes its place there.
    store.updateColumn({ id: columns[2]!.id, agentId: template.steps[0]!.agentId });
    setCardAgentChoice(store, { projectId: project.id, cardId: queued.id, choice: { agentId: judge.id, model: null, effort: null } });
    expect(queueStartPreview(store, input).route.otherRights).toMatchObject([{ name: 'Simulated judge' }]);
    store.close();
  });

  it('binds an optional stop request to the exact time-limited review and rejects changing it after preview', () => {
    const { store, project, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 4 as const };
    const stop = { ...input, requestStopAtDeadline: true as const };
    const regular = queueStartPreview(store, input);
    const approved = queueStartPreview(store, stop);
    expect(regular.requestStopAtDeadline).toBeUndefined();
    expect(approved.requestStopAtDeadline).toBe(true);
    expect(regular.token).not.toBe(approved.token);
    expect(() => startReviewedProjectQueue(store, engine, { ...stop, reviewToken: regular.token })).toThrow('changed');
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: approved.token })).toThrow('changed');
    expect(() => queueStartPreview(store, { ...stop, durationHours: 0 })).toThrow();
    expect(() => queueStartPreview(store, { ...stop, requestStopAtDeadline: 1 as never })).toThrow();
    expect(setState).not.toHaveBeenCalled();
    startReviewedProjectQueue(store, engine, { ...stop, reviewToken: approved.token });
    expect(setState).toHaveBeenCalledWith(expect.objectContaining({ requestStopAtDeadline: true }));
    store.close();
  });

  it('starts the reviewed four hours at confirmation even after a delayed decision', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T05:00:00.000Z'));
    const { store, project, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 4 as const };
    const review = queueStartPreview(store, input);
    expect(review.endAt).toBeNull();
    expect(setState).not.toHaveBeenCalled();
    vi.setSystemTime(new Date('2026-11-26T05:45:00.000Z'));
    startReviewedProjectQueue(store, engine, { ...input, reviewToken: review.token });
    expect(setState).toHaveBeenCalledWith(expect.objectContaining({ runUntil: '2026-11-26T09:45:00.000Z' }));
    store.close();
  });

  it('discloses a sixth eligible card so the preview can flag more work beyond its five visible rows', () => {
    const { store, project, queued, template } = fixture();
    const todoId = store.snapshot(project.id).columns[0]!.id;
    for (let index = 2; index <= 6; index += 1)
      store.createCard({ projectId: project.id, columnId: todoId, title: `Task ${index}` });
    const review = queueStartPreview(store, { projectId: project.id, templateWorkflowId: template.id, durationHours: 1 });
    expect(review.candidates).toHaveLength(6);
    expect(review.candidates[0]?.id).toBe(queued.id);
    expect(review.candidates.at(-1)?.title).toBe('Task 6');
    store.close();
  });

  it('rejects a missing or stale review without starting any work', () => {
    const { store, project, queued, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 1 as const };
    const review = queueStartPreview(store, input);
    expect(review.token).toMatch(/^[0-9a-f]{64}$/);
    expect(review.candidates.map((item) => item.id)).toEqual([queued.id]);
    expect(() => startReviewedProjectQueue(store, engine, input)).toThrow('review');
    expect(() => startReviewedProjectQueue(store, engine, { ...input, durationHours: 8, reviewToken: review.token })).toThrow('changed');
    expect(() => startReviewedProjectQueue(store, engine, { ...input, runUntil: '2026-12-01T00:00:00.000Z', reviewToken: review.token })).toThrow('duration');
    store.updateCard({ id: queued.id, title: 'Build changed UI' });
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: review.token })).toThrow('changed');
    expect(setState).not.toHaveBeenCalled();
    const fresh = queueStartPreview(store, input);
    expect(fresh.token).not.toBe(review.token);
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T05:00:00.000Z'));
    startReviewedProjectQueue(store, engine, { ...input, reviewToken: fresh.token });
    expect(setState).toHaveBeenCalledOnce();
    expect(setState.mock.calls[0]?.[0]).toMatchObject({ runUntil: '2026-11-26T06:00:00.000Z' });
    store.close();
  });

  it('invalidates a review for an unseen route setting or expanded CLI rights', () => {
    const { store, project, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 1 as const };
    const before = queueStartPreview(store, input);
    store.updateDraftWorkflow({ id: template.id, name: template.name, cardIds: template.cardIds,
      steps: template.steps.map((step) => ({ ...step, model: 'different-model' })) });
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: before.token })).toThrow('changed');
    const afterRoute = queueStartPreview(store, input);
    setProjectCodexWorkflowAccess(store, { projectId: project.id, mode: 'full', acknowledgeFullAccess: true });
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: afterRoute.token })).toThrow('changed');
    expect(queueStartPreview(store, input).codexMode).toBe('full');
    expect(setState).not.toHaveBeenCalled();
    store.close();
  });

  it('requires a deadline and a fresh review for idle restart permission', () => {
    const { store, project, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 1 as const };
    const before = queueStartPreview(store, input);
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    expect(() => queueStartPreview(store, { ...input, durationHours: 0 })).toThrow('Endzeit');
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: before.token })).toThrow('changed');
    expect(queueStartPreview(store, input).autoResumeAfterRestart).toBe(true);
    expect(setState).not.toHaveBeenCalled();
    store.close();
  });

  it('requires a deadline and a fresh review for idle reconnect permission', () => {
    const { store, project, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 1 as const };
    const before = queueStartPreview(store, input);
    store.setQueueAutoResumeIdle({ projectId: project.id, enabled: true });
    expect(() => queueStartPreview(store, { ...input, durationHours: 0 })).toThrow('Endzeit');
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: before.token })).toThrow('changed');
    const timed = queueStartPreview(store, input);
    expect(timed.autoResumeIdle).toBe(true);
    const endAt = new Date(Date.now() + 60_000).toISOString();
    expect(queueStartPreview(store, { ...input, durationHours: 0, endAt }).autoResumeIdle).toBe(true);
    startReviewedProjectQueue(store, engine, { ...input, durationHours: 0, endAt, reviewToken: queueStartPreview(store, { ...input, durationHours: 0, endAt }).token });
    expect(setState).toHaveBeenCalledWith(expect.objectContaining({ runUntil: endAt }));
    store.close();
  });

  it('rejects a stale browser QA profile and requires another reviewed start', () => {
    const { store, project, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 1 as const };
    writeFileSync(join(project.path, 'package.json'), JSON.stringify({ scripts: { verify: 'node --test' } }));
    setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
    store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
    const profile = { projectId: project.id, executable: 'node', args: ['server.js', '127.0.0.1', '{port}'],
      healthPath: '/', healthMarker: 'Ready' };
    saveDevEnvironmentProfile(store, profile);
    store.setQueueAutoQa({ projectId: project.id, enabled: true, confirm: true });
    const reviewed = queueStartPreview(store, input);
    expect(reviewed.autoQa).toBe(true);
    saveDevEnvironmentProfile(store, { ...profile, healthMarker: 'Changed' });
    expect(() => queueStartPreview(store, input)).toThrow('Browser-QA');
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: reviewed.token })).toThrow('Browser-QA');
    store.setQueueAutoQa({ projectId: project.id, enabled: true, confirm: true });
    const updated = queueStartPreview(store, input);
    expect(updated.token).not.toBe(reviewed.token);
    expect(setState).not.toHaveBeenCalled();
    store.close();
  });

  it('rejects a newly added dependency and shows the card among the waiting ones', () => {
    const { store, project, templateCard, queued, template, engine, setState } = fixture();
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 1 as const };
    const before = queueStartPreview(store, input);
    setCardRunDependencies(store, { cardId: queued.id, prerequisiteCardIds: [templateCard.id] });
    const after = queueStartPreview(store, input);
    expect(before.candidates.map(card => card.id)).toEqual([queued.id]);
    expect(after.candidates).toEqual([]);
    expect(after.waiting.cards.map(card => card.id)).toEqual([queued.id]);
    expect(after.token).not.toBe(before.token);
    expect(() => startReviewedProjectQueue(store, engine, { ...input, reviewToken: before.token })).toThrow('changed');
    expect(setState).not.toHaveBeenCalled();
    store.close();
  });

  it('requires a deadline for a route that starts agent work without individual approval', () => {
    const { store, project, template, engine, setState } = fixture();
    expect(() => queueStartPreview(store, { projectId: project.id, templateWorkflowId: template.id, durationHours: 0 }))
      .toThrow('automatisch startenden Agentenschritten');
    expect(() => startReviewedProjectQueue(store, engine, { projectId: project.id, state: 'running',
      templateWorkflowId: template.id, durationHours: 0, reviewToken: 'a'.repeat(64) }))
      .toThrow('automatisch startenden Agentenschritten');
    expect(setState).not.toHaveBeenCalled();
    const approvedRoute = store.createWorkflow({ projectId: project.id, name: 'Approval route', cardIds: template.cardIds,
      steps: template.steps.map((step) => ({ ...step, requireApproval: true })) });
    expect(queueStartPreview(store, { projectId: project.id, templateWorkflowId: approvedRoute.id, durationHours: 0 }).endAt).toBeNull();
    store.close();
  });

  it('claims exactly the reviewed first card through the real workflow engine', () => {
    const { store, project, queued, template } = fixture();
    const runner = { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => store.createSession({ cardId, agentId }),
      stop: vi.fn() } as unknown as SessionRunner;
    const workflows = new WorkflowEngine(store, runner);
    const engine = new ProjectQueueEngine(store, workflows);
    const preview = queueStartPreview(store, { projectId: project.id, templateWorkflowId: template.id, durationHours: 1 });
    expect(preview.candidates[0]?.id).toBe(queued.id);
    const started = startReviewedProjectQueue(store, engine, { projectId: project.id, state: 'running',
      templateWorkflowId: template.id, durationHours: 1, reviewToken: preview.token });
    expect(started.state).toBe('running');
    expect(started.runUntil).toBeTruthy();
    expect(store.activeSessionForProject(project.id)?.cardId).toBe(queued.id);
    expect(store.projectQueue(project.id).activeWorkflowId).not.toBeNull();
    engine.dispose();
    store.close();
  });

  it('does not use a new review to restart an already running queue', () => {
    const { store, project, template, engine, setState } = fixture();
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null });
    const preview = queueStartPreview(store, { projectId: project.id, templateWorkflowId: template.id, durationHours: 8 });
    expect(() => startReviewedProjectQueue(store, engine, { projectId: project.id, state: 'running',
      templateWorkflowId: template.id, durationHours: 8, reviewToken: preview.token })).toThrow('already running');
    expect(setState).not.toHaveBeenCalled();
    store.close();
  });

  it('binds an exact deadline to the reviewed start and rejects a changed or expired one', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T15:00:00.000Z'));
    const { store, project, template, engine, setState } = fixture();
    const endAt = '2026-11-26T20:00:00.000Z';
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id,
      durationHours: 0 as const, endAt };
    const preview = queueStartPreview(store, input);
    expect(preview.endAt).toBe(endAt);
    expect(() => startReviewedProjectQueue(store, engine, { ...input, endAt: '2026-11-26T21:00:00.000Z', reviewToken: preview.token })).toThrow('changed');
    startReviewedProjectQueue(store, engine, { ...input, reviewToken: preview.token });
    expect(setState.mock.calls[0]?.[0]).toMatchObject({ runUntil: endAt });
    vi.setSystemTime(new Date('2026-11-26T20:00:00.000Z'));
    expect(() => queueStartPreview(store, input)).toThrow('deadline');
    store.close();
  });
});
