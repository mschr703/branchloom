import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { SessionRunner } from '../../src/main/cli';
import { globalInboxItems } from '../../src/main/global-inbox';
import { phaseRules, phaseWaits, setPhaseRules } from '../../src/main/phase-rules';
import { phasePreview } from '../../src/main/phase-preview';
import { recordSessionLaunch } from '../../src/main/session-evidence';
import { markDirectSessionForReview, recordGitCaptureSettled, recordProcessExited } from '../../src/main/session-finalization';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import type { PhaseRules } from '../../src/shared/phase-rules';
import { queueStartReview } from '../../src/shared/queue-start-review';
import type { Column } from '../../src/shared/types';

const roots: string[] = [];
afterEach(() => { vi.useRealTimers(); for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); });

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-leave-'));
  roots.push(root);
  const path = join(root, 'studio.sqlite'), store = new StudioStore(path);
  const project = store.createProject({ name: 'Beispielprojekt', path: root });
  const [first, plan, work, check] = store.snapshot(project.id).columns as [Column, Column, Column, Column];
  const agent = store.saveAgent({ name: 'Nadia', kind: 'codex', command: process.execPath, args: [], model: null, enabled: true });
  for (const column of [plan, work]) store.updateColumn({ id: column.id, agentId: agent.id });
  const card = store.createCard({ projectId: project.id, columnId: first.id, title: 'Plan the search' });
  const rule = (rules: Partial<PhaseRules>, columnId = plan.id) => {
    const expected = phaseRules(store, columnId);
    return setPhaseRules(store, { projectId: project.id, columnId, rules: { ...expected, ...rules }, expected });
  };
  const run = (state: 'exited' | 'failed' = 'exited', cardId = card.id) => {
    const session = store.createSession({ cardId, agentId: agent.id });
    store.finishSession(session.id, state, state === 'exited' ? 0 : 1);
    return session;
  };
  const seen = () => ({ cardUpdatedAt: store.card(card.id).updatedAt, sessionId: store.latestSession(card.id)?.id ?? null });
  const at = () => store.card(card.id).columnId;
  return { path, store, project, first, plan, work, check, agent, card, rule, run, seen, at };
}
type Column = ReturnType<StudioStore['column']>;

describe('going on from a column only with approval', () => {
  it('takes marking a checked run for review as the approval of exactly this run', () => {
    const { store, plan, work, card, rule, run } = fixture();
    rule({ next: 'approval', nextColumnId: work.id });
    store.moveCard({ id: card.id, columnId: plan.id });
    const session = run();
    recordSessionLaunch(store, { sessionId: session.id, agentName: 'Agent', agentKind: 'codex', mode: 'one-shot', configuredModel: null, configuredEffort: null,
      profileArgumentCount: 0, sources: ['manual-prompt'], promptDelivery: 'argv', git: { scope: 'project', head: null, dirty: null, checkedAt: '2026-01-01T00:00:00.000Z' } });
    recordProcessExited(store, session.id, 0);
    recordGitCaptureSettled(store, session.id, false);
    markDirectSessionForReview(store, { projectId: card.projectId, cardId: card.id, sessionId: session.id, targetColumnId: work.id,
      expectedColumnId: plan.id, expectedCardUpdatedAt: store.card(card.id).updatedAt });
    expect(store.card(card.id).columnId).toBe(work.id);
    store.close();
  });

  it('keeps the card until the person approves what they saw', () => {
    const { store, plan, work, first, card, rule, run, seen, at } = fixture();
    rule({ next: 'approval', nextColumnId: work.id });
    store.moveCard({ id: card.id, columnId: plan.id });
    expect(() => store.moveCard({ id: card.id, columnId: work.id })).toThrow('nur mit deiner Freigabe');
    expect(() => store.bulkUpdateCards({ projectId: card.projectId, cardIds: [card.id], action: 'move', columnId: work.id })).toThrow('nur mit deiner Freigabe');
    const before = seen();
    run();
    expect(() => store.moveCard({ id: card.id, columnId: work.id, approval: before })).toThrow('geändert');
    const open = store.createSession({ cardId: card.id, agentId: store.agents()[0]!.id });
    expect(() => store.moveCard({ id: card.id, columnId: work.id, approval: seen() })).toThrow('arbeitet');
    store.finishSession(open.id, 'exited', 0);
    expect(at()).toBe(plan.id);
    store.moveCard({ id: card.id, columnId: work.id, approval: seen() });
    expect(at()).toBe(work.id);
    // Going back is always free, and the next time asks again.
    store.moveCard({ id: card.id, columnId: plan.id });
    store.moveCard({ id: card.id, columnId: first.id });
    store.moveCard({ id: card.id, columnId: plan.id });
    expect(() => store.moveCard({ id: card.id, columnId: work.id })).toThrow('nur mit deiner Freigabe');
    store.close();
  });

  it('accepts an approval without a run once the last one is older than the runs on screen', () => {
    const { store, first, plan, work, card, agent, rule, run } = fixture();
    rule({ next: 'approval', nextColumnId: work.id });
    store.moveCard({ id: card.id, columnId: plan.id });
    const old = run('failed'), other = store.createCard({ projectId: card.projectId, columnId: first.id, title: 'Other' });
    store.db.prepare("UPDATE sessions SET started_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(old.id);
    const go = () => store.moveCard({ id: card.id, columnId: work.id, approval: { cardUpdatedAt: store.card(card.id).updatedAt, sessionId: null } });
    expect(go).toThrow('geändert');
    const add = store.db.prepare("INSERT INTO sessions (id, project_id, card_id, agent_id, state, started_at) VALUES (?, ?, ?, ?, 'exited', '2026-01-02T00:00:00.000Z')");
    store.db.transaction(() => { for (let index = 0; index < 200; index++) add.run(`run-${index}`, card.projectId, other.id, agent.id); })();
    expect(store.snapshot(card.projectId).sessions.some(session => session.cardId === card.id)).toBe(false);
    expect(go().columnId).toBe(work.id);
    store.close();
  });

  it('shows the card as waiting once the agent finished its turn, also after a restart', () => {
    const { path, store, project, plan, work, card, rule, run } = fixture();
    rule({ next: 'approval', nextColumnId: work.id });
    store.moveCard({ id: card.id, columnId: plan.id });
    expect(phaseWaits(store, project.id)).toEqual({});
    run('failed');
    expect(phaseWaits(store, project.id)).toEqual({});
    const session = run();
    expect(phaseWaits(store, project.id)[card.id]).toMatchObject({ kind: 'leave', columnId: plan.id, sessionId: session.id });
    store.close();
    const again = new StudioStore(path);
    expect(again.snapshot(project.id).phaseWaits?.[card.id]).toMatchObject({ kind: 'leave' });
    again.moveCard({ id: card.id, columnId: work.id, approval: { cardUpdatedAt: again.card(card.id).updatedAt, sessionId: session.id } });
    expect(phaseWaits(again, project.id)).toEqual({});
    again.close();
  });

  it('refuses a next column that cannot follow', () => {
    const { store, first, work, rule } = fixture();
    expect(() => rule({ next: 'approval' })).toThrow('nächste Spalte');
    expect(() => rule({ next: 'approval', nextColumnId: first.id })).toThrow('nächste Spalte');
    expect(() => rule({ next: 'approval', nextColumnId: 'missing' })).toThrow();
    expect(() => rule({ next: 'stay', nextColumnId: work.id })).toThrow('ungültig');
    expect(phaseRules(store, store.snapshot(store.projects()[0]!.id).columns[1]!.id).next).toBe('project');
    store.close();
  });

  it('keeps rules that were saved before a column could say how a card goes on', () => {
    const { path, store, plan, work, rule } = fixture();
    rule({ start: 'ask', access: 'read-only' });
    store.db.exec(`CREATE TABLE old_rules (column_id TEXT PRIMARY KEY REFERENCES columns(id) ON DELETE CASCADE, ask_since TEXT, access TEXT NOT NULL DEFAULT 'profile');
      INSERT INTO old_rules SELECT column_id, ask_since, access FROM phase_rules; DROP TABLE phase_rules; ALTER TABLE old_rules RENAME TO phase_rules;`);
    store.close();
    const next = new StudioStore(path), before = phaseRules(next, plan.id);
    expect(before).toEqual({ start: 'ask', access: 'read-only', next: 'project', nextColumnId: null });
    expect(setPhaseRules(next, { projectId: next.projects()[0]!.id, columnId: plan.id, rules: { ...before, next: 'approval', nextColumnId: work.id }, expected: before }).next).toBe('approval');
    next.close();
  });

  it('stays in force without its next column, and other rules can still be changed', () => {
    const { store, plan, work, card, rule } = fixture();
    rule({ next: 'approval', nextColumnId: work.id });
    store.moveCard({ id: card.id, columnId: plan.id });
    const last = store.snapshot(card.projectId).columns.at(-1)!;
    store.deleteColumn(work.id);
    expect(phaseRules(store, plan.id)).toMatchObject({ next: 'approval', nextColumnId: null });
    expect(() => store.moveCard({ id: card.id, columnId: last.id })).toThrow('nur mit deiner Freigabe');
    store.updateColumn({ id: plan.id, agentId: store.agents()[0]!.id });
    expect(rule({ start: 'ask' }).start).toBe('ask');
    store.close();
  });

  it('stays in force when the project is shared with a team', () => {
    const { store, project, plan, work, rule } = fixture();
    rule({ next: 'approval', nextColumnId: work.id });
    store.db.prepare("INSERT INTO team_workspaces (id, name, created_at) VALUES ('w', 'Team', '2026-01-01')").run();
    store.db.prepare("INSERT INTO team_projects (project_id, workspace_id, added_at) VALUES (?, 'w', '2026-01-01')").run(project.id);
    expect(phaseRules(store, plan.id)).toMatchObject({ next: 'approval', nextColumnId: work.id });
    expect(rule({ next: 'stay', nextColumnId: null }).next).toBe('stay');
    store.close();
  });
});

describe('a workflow through a column that wants an approval', () => {
  const flow = (f: ReturnType<typeof fixture>) => {
    const starts: string[] = [];
    const runner = { start: (input: Parameters<SessionRunner['start']>[0]) => {
      const session = f.store.createSession({ cardId: input.cardId, agentId: input.agentId! });
      starts.push(f.store.card(input.cardId).columnId);
      return session;
    }, stop() {} } as unknown as SessionRunner;
    const engine = new WorkflowEngine(f.store, runner);
    const workflow = f.store.createWorkflow({ projectId: f.project.id, name: 'Route', cardIds: [f.card.id], steps: [
      { id: 'a', columnId: f.plan.id, agentId: f.agent.id, requireApproval: false }, { id: 'b', columnId: f.work.id, agentId: f.agent.id, requireApproval: false }] });
    const finish = () => {
      const session = f.store.latestSession(f.card.id)!;
      f.store.finishSession(session.id, 'exited', 0);
      engine.onSessionFinished(f.store.session(session.id), 'Fertig\n[JARVIS_STEP_DONE]');
    };
    return { engine, workflow, starts, finish };
  };

  it('pauses there and goes on once with the usual approval of the workflow', () => {
    const f = fixture();
    f.rule({ next: 'approval', nextColumnId: f.work.id });
    const { engine, workflow, starts, finish } = flow(f);
    engine.setState({ id: workflow.id, state: 'running' });
    expect(starts).toEqual([f.plan.id]);
    finish();
    expect(f.store.workflow(workflow.id)).toMatchObject({ state: 'paused', currentStep: 1, pauseReason: 'approval' });
    expect(f.at()).toBe(f.plan.id);
    expect(starts).toHaveLength(1);
    expect(globalInboxItems(f.store, { category: 'approval' }).items).toMatchObject([{ kind: 'workflow', sourceId: workflow.id }]);
    // The workflow already asks, so the card does not ask a second time.
    expect(phaseWaits(f.store, f.project.id)).toEqual({});
    engine.setState({ id: workflow.id, state: 'running' });
    expect(starts).toEqual([f.plan.id, f.work.id]);
    finish();
    expect(f.store.workflow(workflow.id).state).toBe('done');
    f.store.close();
  });

  it('runs through as before without the rule', () => {
    const f = fixture();
    const { engine, workflow, starts, finish } = flow(f);
    engine.setState({ id: workflow.id, state: 'running' });
    finish();
    expect(starts).toEqual([f.plan.id, f.work.id]);
    f.store.close();
  });

  it('counts the approval in the preview of a queue', () => {
    const f = fixture();
    const { workflow } = flow(f);
    const look = () => queueStartReview(f.store.snapshot(f.project.id), workflow.id, [], { mode: 'workspace' } as never, { mode: 'off' } as never, 1).route;
    expect(look()).toMatchObject({ agentStepsWithApproval: 0, agentStepsWithoutApproval: 2 });
    f.rule({ next: 'approval', nextColumnId: f.work.id });
    expect(look()).toMatchObject({ agentStepsWithApproval: 1, agentStepsWithoutApproval: 1 });
    expect(look().steps[1]).toContain('Freigabe');
    f.store.close();
  });
});

describe('the preview and the inbox', () => {
  it('names the approval and the next column', () => {
    const { store, project, plan, work, card, rule } = fixture();
    const look = () => phasePreview(store, { projectId: project.id, columnId: plan.id, cardId: card.id });
    rule({ next: 'approval', nextColumnId: work.id });
    expect(look()).toMatchObject({ turnEnd: { outcome: 'waits' }, leave: { outcome: 'approval', column: { id: work.id, name: work.name } } });
    rule({ next: 'stay', nextColumnId: null });
    expect(look()).toMatchObject({ turnEnd: { outcome: 'stays' }, leave: { outcome: 'free' } });
    store.close();
  });

  it('lists waiting cards with the other decisions', () => {
    const { store, project, plan, work, card, rule, run } = fixture();
    const other = store.createCard({ projectId: project.id, columnId: plan.id, title: 'Build the header' });
    rule({ next: 'approval', nextColumnId: work.id });
    rule({ start: 'ask' }, work.id);
    store.moveCard({ id: card.id, columnId: work.id });
    run('exited', other.id);
    const items = globalInboxItems(store, { category: 'approval' }).items;
    expect(items.map(item => [item.kind, item.sourceId, item.title])).toEqual(expect.arrayContaining([['card', card.id, card.title], ['card', other.id, other.title]]));
    expect(items).toHaveLength(2);
    expect(items.find(item => item.sourceId === card.id)!.detail).toContain(work.name);
    store.setCardArchived({ id: card.id, archived: true });
    expect(globalInboxItems(store, { category: 'approval' }).items).toHaveLength(1);
    store.close();
  });
});
