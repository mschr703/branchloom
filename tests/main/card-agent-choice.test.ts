import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { agentForEntry, agentForStep, cardAgentChoice, launchSettings, setCardAgentChoice } from '../../src/main/card-agent-choice';
import { ProjectQueueEngine } from '../../src/main/queue';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { StudioStore } from '../../src/main/store';
import { DONE_MARKER, SessionRunner, runLaunchSettings } from '../../src/main/cli';
import { WorkflowEngine } from '../../src/main/workflows';
import type { WorkflowStep } from '../../src/shared/types';

const roots: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-card-agent-'));
  roots.push(root);
  const path = join(root, 'studio.sqlite');
  const store = new StudioStore(path);
  const project = store.createProject({ name: 'Beispielprojekt', path: root });
  const columns = store.snapshot(project.id).columns;
  const agent = (name: string, kind: 'codex' | 'claude' | 'gemini' | 'custom' = 'codex', enabled = true) =>
    store.saveAgent({ name, kind, command: process.execPath, args: [], model: null, enabled });
  const builder = agent('Builder'), fixed = agent('Fixed'), reviewer = agent('Reviewer');
  store.updateColumn({ id: columns[2]!.id, agentId: builder.id, model: 'column-model', effort: 'high' });
  const card = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Set up the drinks machine' });
  const choose = (choice: Parameters<typeof setCardAgentChoice>[1]['choice']) => setCardAgentChoice(store, { projectId: project.id, cardId: card.id, choice });
  return { path, store, project, columns, card, agent, builder, fixed, reviewer, choose };
}

/** Records starts instead of starting programs. */
function recorder(store: StudioStore) {
  const starts: Array<{ agentId?: string; overrides?: unknown; sessionId: string }> = [];
  const stopped: string[] = [];
  const runner = { start: (input: Parameters<SessionRunner['start']>[0]) => {
    const session = store.createSession({ cardId: input.cardId, agentId: input.agentId! });
    starts.push({ agentId: input.agentId, overrides: input.overrides, sessionId: session.id });
    return session;
  }, hasLiveProcess: (id: string) => store.session(id).state === 'running', stop: (id: string) => { stopped.push(id); store.finishSession(id, 'stopped', null); } } as unknown as SessionRunner;
  const engine = new WorkflowEngine(store, runner);
  return { starts, stopped, engine, queue: new ProjectQueueEngine(store, engine, undefined, undefined, undefined, runner) };
}

describe('agent of one card', () => {
  it('follows the column until somebody fixes an agent, and again after taking it back', () => {
    const { store, project, columns, card, builder, fixed, choose } = fixture();
    expect(cardAgentChoice(store.db, card.id)).toBeNull();
    expect(store.snapshot(project.id).cardAgents).toBeUndefined();
    store.moveCard({ id: card.id, columnId: columns[2]!.id });
    expect(launchSettings(store, card.id, builder)).toEqual({ model: 'column-model', effort: 'high' });

    expect(choose({ agentId: fixed.id, model: 'card-model', effort: 'low' })).toEqual({ agentId: fixed.id, model: 'card-model', effort: 'low' });
    expect(store.snapshot(project.id).cardAgents).toEqual({ [card.id]: { agentId: fixed.id, model: 'card-model', effort: 'low' } });
    expect(launchSettings(store, card.id, fixed)).toEqual({ model: 'card-model', effort: 'low' });
    // Another agent for one run does not take over the settings of the fixed one.
    expect(launchSettings(store, card.id, builder)).toEqual({ model: 'column-model', effort: 'high' });

    expect(choose(null)).toBeNull();
    expect(cardAgentChoice(store.db, card.id)).toBeNull();
    store.close();
  });

  it('puts model and level of one start before the saved ones and checks them', () => {
    const { store, builder, agent } = fixture();
    const saved = { model: 'card-model', effort: 'low' as const };
    expect(runLaunchSettings(builder, saved, {})).toEqual(saved);
    expect(runLaunchSettings(builder, saved, { effort: 'high' })).toEqual({ model: 'card-model', effort: 'high' });
    expect(runLaunchSettings(builder, saved, { model: ' other ' })).toEqual({ model: 'other', effort: 'low' });
    expect(() => runLaunchSettings(builder, saved, { model: '--danger' })).toThrow();
    expect(() => runLaunchSettings(agent('Claude', 'claude'), saved, { effort: 'ultra' })).toThrow();
    expect(() => runLaunchSettings(agent('Own', 'custom'), saved, { model: 'x' })).toThrow();
    store.close();
  });

  it('does not take the model of the column when the fixed agent is also the one of the column', () => {
    const { store, columns, card, builder, choose } = fixture();
    store.moveCard({ id: card.id, columnId: columns[2]!.id });
    choose({ agentId: builder.id, model: null, effort: null });
    expect(launchSettings(store, card.id, builder)).toEqual({ model: null, effort: null });
    store.close();
  });

  it('survives a restart, renaming, sorting and moving, and starts nothing by itself', () => {
    const { path, store, project, columns, card, fixed, choose } = fixture();
    choose({ agentId: fixed.id, model: 'card-model', effort: 'medium' });
    store.updateColumn({ id: columns[2]!.id, name: 'Build' });
    store.reorderColumn({ id: columns[2]!.id, direction: 'left' });
    store.bulkUpdateCards({ projectId: project.id, cardIds: [card.id], action: 'move', columnId: columns[2]!.id });
    store.close();
    const later = new StudioStore(path);
    expect(cardAgentChoice(later.db, card.id)).toEqual({ agentId: fixed.id, model: 'card-model', effort: 'medium' });
    expect(later.snapshot(project.id).sessions).toEqual([]);
    later.close();
  });

  it('refuses a choice that could not start', () => {
    const { store, project, card, agent, fixed, choose } = fixture();
    const off = agent('Off', 'codex', false), claude = agent('Claude', 'claude'), own = agent('Own', 'custom'), gemini = agent('Gemini', 'gemini');
    const other = store.createProject({ name: 'Other', path: tmpdir() });
    expect(() => choose({ agentId: off.id, model: null, effort: null })).toThrow('abgeschaltet');
    expect(() => choose({ agentId: 'gone', model: null, effort: null })).toThrow();
    expect(() => choose({ agentId: claude.id, model: null, effort: 'ultra' })).toThrow('Denkstufe');
    expect(() => choose({ agentId: fixed.id, model: null, effort: 'huge' as 'high' })).toThrow('Denkstufe');
    expect(() => choose({ agentId: gemini.id, model: null, effort: 'low' })).toThrow('Denkstufe');
    expect(() => choose({ agentId: own.id, model: null, effort: 'low' })).toThrow('Denkstufe');
    expect(() => choose({ agentId: own.id, model: 'x', effort: null })).toThrow('Modell');
    expect(() => choose({ agentId: fixed.id, model: '--yolo', effort: null })).toThrow('Modell');
    expect(() => setCardAgentChoice(store, { projectId: other.id, cardId: card.id, choice: { agentId: fixed.id, model: null, effort: null } })).toThrow('Projekt');
    store.bulkUpdateCards({ projectId: project.id, cardIds: [card.id], action: 'archive' });
    expect(() => choose({ agentId: fixed.id, model: null, effort: null })).toThrow('Archivierte');
    expect(cardAgentChoice(store.db, card.id)).toBeNull();
    store.close();
  });
});

describe('a real start', () => {
  it.each([
    ['codex', '["-m","card-model","-c","model_reasoning_effort=\\"high\\""]'],
    ['claude', '["--model","card-model","--effort","high"]'],
  ] as const)('hands model and effort of the card to its agent: %s', async (kind, args) => {
    const { path, store, columns, card, fixed, choose } = fixture();
    const script = join(path, '..', 'arguments.cjs');
    writeFileSync(script, "console.log('ARGS ' + JSON.stringify(process.argv.slice(2, 6)))");
    store.saveAgent({ ...fixed, kind, args: [script], model: 'profile-model' });
    store.updateColumn({ id: columns[2]!.id, agentId: fixed.id, model: 'column-model', effort: 'low' });
    choose({ agentId: fixed.id, model: 'card-model', effort: 'high' });
    store.moveCard({ id: card.id, columnId: columns[2]!.id });
    const runner = new SessionRunner(store, () => undefined, () => undefined);
    const session = runner.start({ cardId: card.id, agentId: fixed.id });
    await expect.poll(() => store.session(session.id).output.replace(/\s+/g, ' '), { timeout: 8_000 })
      .toContain(`ARGS ${args}`);
    await expect.poll(() => store.session(session.id).state, { timeout: 5_000 }).toBe('exited');
    runner.dispose();
    await new Promise(resolve => setTimeout(resolve, 300));
    store.close();
  }, 15_000);
});

describe('entering a column', () => {
  it('takes the fixed agent only where the column starts one', () => {
    const { store, columns, card, builder, fixed, choose } = fixture();
    choose({ agentId: fixed.id, model: null, effort: null });
    expect(agentForEntry(store, card.id, store.column(columns[2]!.id))).toBeNull();
    store.updateColumn({ id: columns[2]!.id, autoStart: true });
    expect(agentForEntry(store, card.id, store.column(columns[2]!.id))).toBe(fixed.id);
    choose(null);
    expect(agentForEntry(store, card.id, store.column(columns[2]!.id))).toBe(builder.id);
    store.moveCard({ id: card.id, columnId: columns[2]!.id });
    expect(agentForEntry(store, card.id, store.column(columns[2]!.id))).toBeNull();
    store.close();
  });

  it('names a fixed agent that is switched off instead of starting the one of the column', () => {
    const { store, columns, card, fixed, choose } = fixture();
    choose({ agentId: fixed.id, model: null, effort: null });
    store.updateColumn({ id: columns[2]!.id, autoStart: true });
    store.saveAgent({ ...fixed, enabled: false });
    expect(() => agentForEntry(store, card.id, store.column(columns[2]!.id))).toThrow('„Fixed“ ist abgeschaltet');
    store.close();
  });
});

describe('workflow and queue', () => {
  const step = (columnId: string, agentId: string | null, more: Partial<WorkflowStep> = {}): WorkflowStep => ({ id: `step-${columnId}`, columnId, agentId, requireApproval: false, ...more });

  it('uses the fixed agent where a step repeats its column, and the own agent of any other step', () => {
    const { store, project, columns, card, builder, fixed, reviewer, choose } = fixture();
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id], steps: [step(columns[2]!.id, builder.id), step(columns[3]!.id, reviewer.id)] });
    choose({ agentId: fixed.id, model: 'card-model', effort: 'low' });
    const { starts, engine } = recorder(store);
    engine.setState({ id: flow.id, state: 'running' });
    expect(starts).toMatchObject([{ agentId: fixed.id }]);
    expect(starts[0]!.overrides).toBeUndefined();
    expect(launchSettings(store, card.id, fixed)).toEqual({ model: 'card-model', effort: 'low' });
    engine.onSessionFinished(store.finishSession(starts[0]!.sessionId, 'exited', 0), `Done\n${DONE_MARKER}`);
    expect(starts[1]).toMatchObject({ agentId: reviewer.id, overrides: { model: null, effort: null } });
    store.close();
  });

  it.each([
    ['its own model', { model: 'step-model' }], ['its own effort', { effort: 'low' as const }],
  ])('keeps a step with %s', (_, more) => {
    const { store, project, columns, card, builder, fixed, choose } = fixture();
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id], steps: [step(columns[2]!.id, builder.id, more)] });
    choose({ agentId: fixed.id, model: null, effort: null });
    expect(agentForStep(store, flow, 0, card.id)).toEqual({ agentId: builder.id, replaces: null });
    store.close();
  });

  it('keeps linked writers in draft before a shared final review but allows independent cards', () => {
    const { store, project, columns, card, builder, reviewer } = fixture();
    const next = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Collect the payment' });
    const other = store.createCard({ projectId: project.id, columnId: card.columnId, title: 'Paint the bench' });
    setCardRunDependencies(store, { cardId: next.id, prerequisiteCardIds: [card.id] });
    const flow = store.createWorkflow({
      projectId: project.id, name: 'Write and review', cardIds: [card.id, next.id], steps: [
        step(columns[2]!.id, builder.id, { useWorktree: true }),
        step(columns[3]!.id, reviewer.id, { useWorktree: true, qualityReview: true }),
      ],
    });
    const { starts, engine } = recorder(store);
    const start = () => engine.setStateFromView({ id: flow.id, state: 'running' });
    expect(start).toThrow(/zwei getrennte Abläufe/);
    expect(store.workflow(flow.id).state).toBe('draft');
    expect(store.workflowProgress(flow.id, 0)).toEqual([]);
    expect(store.card(card.id).columnId).toBe(card.columnId);
    expect(starts).toEqual([]);

    // A link to a card outside the edited draft must not replace the ordinary approval gate.
    store.updateDraftWorkflow({ id: flow.id, name: flow.name, cardIds: [other.id, next.id],
      steps: [{ ...flow.steps[0]!, requireApproval: true }, flow.steps[1]!] });
    expect(start()).toMatchObject({ state: 'paused', pauseReason: 'approval' });
    expect(starts).toEqual([]);
    store.close();
  });

  it('never lets the fixed agent review its own work', () => {
    const { store, project, columns, card, builder, fixed, reviewer, choose } = fixture();
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id],
      steps: [step(columns[2]!.id, builder.id), step(columns[3]!.id, reviewer.id, { useWorktree: true, qualityReview: true })] });
    choose({ agentId: fixed.id, model: null, effort: null });
    expect(agentForStep(store, flow, 0, card.id)).toEqual({ agentId: fixed.id, replaces: builder.id });
    expect(agentForStep(store, flow, 1, card.id)).toEqual({ agentId: reviewer.id, replaces: null });
    choose({ agentId: reviewer.id, model: null, effort: null });
    const { starts, engine } = recorder(store);
    expect(() => engine.setState({ id: flow.id, state: 'running' })).not.toThrow();
    expect(starts).toEqual([]);
    expect(store.workflow(flow.id)).toMatchObject({ state: 'paused', startError: { message: expect.stringContaining('unabhängig') } });
    expect(store.card(card.id).columnId).toBe(columns[0]!.id);
    store.close();
  });

  it('pauses with the reason and leaves the card in place when the fixed agent is switched off', () => {
    const { store, project, columns, card, builder, fixed, choose } = fixture();
    const flow = store.createWorkflow({ projectId: project.id, name: 'Route', cardIds: [card.id], steps: [step(columns[2]!.id, builder.id)] });
    choose({ agentId: fixed.id, model: null, effort: null });
    store.saveAgent({ ...fixed, enabled: false });
    const { starts, engine } = recorder(store);
    engine.setState({ id: flow.id, state: 'running' });
    expect(starts).toEqual([]);
    expect(store.workflow(flow.id)).toMatchObject({ state: 'paused', startError: { message: expect.stringContaining('„Fixed“ ist abgeschaltet') } });
    expect(store.card(card.id).columnId).toBe(columns[0]!.id);
    store.close();
  });

  it('shows the fixed agent before the queue starts, runs it once and stops it at the deadline', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T01:00:00.000Z'));
    const { store, project, columns, card, builder, fixed, choose } = fixture();
    const template = store.createWorkflow({ projectId: project.id, name: 'Route', steps: [step(columns[2]!.id, builder.id)],
      cardIds: [store.createCard({ projectId: project.id, columnId: columns[3]!.id, title: 'Template' }).id] });
    const { starts, stopped, queue } = recorder(store);
    const input = { projectId: project.id, state: 'running' as const, templateWorkflowId: template.id, durationHours: 0 as const,
      endAt: '2026-12-22T01:01:00.000Z', requestStopAtDeadline: true as const };
    const before = queueStartPreview(store, input);
    expect(before.candidates).toEqual([{ id: card.id, title: card.title }]);
    choose({ agentId: fixed.id, model: 'card-model', effort: 'low' });
    expect(() => startReviewedProjectQueue(store, queue, { ...input, reviewToken: before.token })).toThrow('changed');
    const review = queueStartPreview(store, input);
    expect(review.candidates).toEqual([{ id: card.id, title: card.title, fixedAgent: 'Fixed · card-model · low' }]);
    startReviewedProjectQueue(store, queue, { ...input, reviewToken: review.token });
    expect(starts).toMatchObject([{ agentId: fixed.id }]);
    vi.advanceTimersByTime(61_000);
    expect(stopped).toEqual([starts[0]!.sessionId]);
    queue.dispose();
    store.close();
  });
});
