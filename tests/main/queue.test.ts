import { afterEach, describe, expect, it, vi } from 'vitest';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Session } from '../../src/shared/types';
import { AgentSpawnError, DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueStartPreview, startReviewedProjectQueue } from '../../src/main/queue-start-review';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { queueResults } from '../../src/main/queue-results';
import { queueResultsMarkdown } from '../../src/shared/queue-results-markdown';
import { setCardRunDependencies } from '../../src/main/parallel-runs';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { StudioStore } from '../../src/main/store';
import { WorkflowEngine } from '../../src/main/workflows';
import { setProjectRunPause } from '../../src/main/project-pause';

const roots: string[] = [];
afterEach(() => {
  vi.useRealTimers();
  for (const root of roots.splice(0)) {
    try { rmSync(root, { recursive: true, force: true, maxRetries: 3, retryDelay: 200 }); }
    catch (error) {
      const code = (error as NodeJS.ErrnoException).code;
      if (process.platform !== 'win32' || !['EPERM', 'EBUSY', 'ENOTEMPTY'].includes(code ?? '')) throw error;
    }
  }
});

function fixture(spawnFailures = 0, failureKind: 'spawn' | 'other' = 'spawn') {
  const root = mkdtempSync(join(tmpdir(), 'jarvis-studio-queue-'));
  roots.push(root);
  const dbPath = join(root, 'studio.sqlite');
  const store = new StudioStore(dbPath);
  const project = store.createProject({ name: 'Synthetic', path: root });
  const columns = store.snapshot(project.id).columns;
  const agent = store.agents().find((item) => item.kind === 'codex')!;
  const templateCard = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Template only' });
  const first = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'First queued' });
  const second = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Second queued' });
  const template = store.createWorkflow({ projectId: project.id, name: 'Implement route', cardIds: [templateCard.id], steps: [{ id: 'execute', columnId: columns[2]!.id, agentId: agent.id, requireApproval: false }] });
  const started: Session[] = [];
  const attempts: Session[] = [];
  const stopped: string[] = [];
  const runner = {
    start: ({ cardId, agentId }: { cardId: string; agentId: string }) => {
      const session = store.createSession({ cardId, agentId });
      attempts.push(session);
      if (attempts.length <= spawnFailures) {
        store.finishSession(session.id, 'failed', null);
        if (failureKind === 'spawn') throw new AgentSpawnError('Synthetische PTY-Startausnahme');
        throw new Error('Synthetischer Konfigurationsfehler vor dem PTY-Start');
      }
      started.push(session);
      return session;
    },
    hasLiveProcess: (id: string) => started.some(item => item.id === id) && store.session(id).state === 'running',
    stop: (id: string) => { stopped.push(id); store.finishSession(id, 'stopped', null); },
  } as unknown as SessionRunner;
  const workflows = new WorkflowEngine(store, runner);
  const queue = new ProjectQueueEngine(store, workflows, undefined, undefined, undefined, runner);
  return { store, dbPath, project, columns, template, first, second, started, attempts, stopped, workflows, queue, runner };
}

function reviewedStopFixture() {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-11-26T01:00:00.000Z'));
  const f = fixture();
  const input = { projectId: f.project.id, state: 'running' as const, templateWorkflowId: f.template.id,
    durationHours: 0 as const, endAt: '2026-11-26T01:01:00.000Z', requestStopAtDeadline: true as const };
  const review = queueStartPreview(f.store, input);
  const current = startReviewedProjectQueue(f.store, f.queue, { ...input, reviewToken: review.token });
  expect(current.requestStopAtDeadline).toBe(true);
  return { ...f, workflowId: current.activeWorkflowId!, sessionId: f.started[0]!.id, input };
}

describe('explicit durable project queue', () => {
  it('requires a bounded end time before an opted-in idle reconnect queue can start', () => {
    const { store, project, template, first, started, queue } = fixture();
    store.setQueueAutoResumeIdle({ projectId: project.id, enabled: true });
    expect(() => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id }))
      .toThrow('Netzrückkehr ist eine Queue-Endzeit nötig');
    expect(store.projectQueue(project.id).state).toBe('off');
    expect(started).toHaveLength(0);
    const runUntil = new Date(Date.now() + 60_000).toISOString();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, runUntil });
    expect(store.projectQueue(project.id)).toMatchObject({ state: 'running', runUntil });
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    queue.dispose(); store.close();
  });

  it('migrates an existing queue database with restart opt-in disabled', () => {
    const { store, dbPath, project, template, queue } = fixture();
    store.approveStep(template.id, 0);
    store.db.exec('ALTER TABLE project_queues DROP COLUMN auto_resume_after_restart');
    store.db.exec('ALTER TABLE project_queues DROP COLUMN auto_approve_route_steps');
    store.db.exec('ALTER TABLE workflow_step_approvals DROP COLUMN queue_activation_id');
    store.db.exec('ALTER TABLE workflow_step_approvals DROP COLUMN approval_source');
    queue.dispose(); store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).autoResumeAfterRestart).toBe(false);
    expect(reopened.projectQueue(project.id).autoApproveRouteSteps).toBe(false);
    expect(reopened.db.prepare('SELECT approval_source, queue_activation_id FROM workflow_step_approvals WHERE workflow_id = ?')
      .get(template.id)).toEqual({ approval_source: 'manual', queue_activation_id: null });
    reopened.close();
  });

  it('resumes only an opted-in idle queue after restart, within its saved deadline', () => {
    const { store, dbPath, project, template, first, queue } = fixture();
    const runUntil = new Date(Date.now() + 60_000).toISOString();
    expect(store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true }).autoResumeAfterRestart).toBe(true);
    expect(() => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id }))
      .toThrow('Queue-Endzeit');
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil });
    queue.dispose(); store.close();

    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id)).toMatchObject({ state: 'paused', activeWorkflowId: null,
      pauseReason: 'App neu gestartet: ruhende Queue darf innerhalb ihrer Frist fortfahren.', runUntil });
    const interruptedStart = queueResults(reopened, project.id).latestActivation!;
    expect(interruptedStart.endedAt).not.toBeNull();
    const started: Session[] = [];
    const runner = { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => {
      const session = reopened.createSession({ cardId, agentId }); started.push(session); return session;
    }, stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restored.resumeIdleAfterRestart();
    restored.resumeIdleAfterRestart();
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    expect(reopened.projectQueue(project.id).state).toBe('running');
    expect(queueResults(reopened, project.id).latestActivation).toMatchObject({ endedAt: null, total: 1 });
    expect(queueResults(reopened, project.id).latestActivation?.id).not.toBe(interruptedStart.id);
    restored.dispose(); reopened.close();
  });

  it('clears an idle restart candidate when the project is safely paused before recovery', () => {
    const { store, dbPath, project, template, queue } = fixture();
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() + 60_000).toISOString() });
    queue.dispose(); store.close();

    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).pauseReason).toContain('ruhende Queue darf');
    setProjectRunPause(reopened, { projectId: project.id, paused: true });
    expect(reopened.projectQueue(project.id).pauseReason).toContain('Projektweite sichere Pause');
    setProjectRunPause(reopened, { projectId: project.id, paused: false });
    const runner = { start: () => { throw new Error('Must not start after safe pause'); },
      stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    restored.dispose(); reopened.close();
  });

  it.each(['extended', 'invalid'] as const)('does not automatically resume a restart candidate with an %s deadline', (change) => {
    const { store, dbPath, project, template, queue } = fixture();
    const approvedDeadline = new Date(Date.now() + 60_000).toISOString();
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: approvedDeadline });
    queue.dispose(); store.close();

    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).pauseReason).toBe('App neu gestartet: ruhende Queue darf innerhalb ihrer Frist fortfahren.');
    reopened.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
      .run(change === 'extended' ? new Date(Date.now() + 2 * 60_000).toISOString() : 'invalid', project.id);
    const runner = { start: () => { throw new Error('Must not start without the original deadline'); },
      stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id)).toMatchObject({ state: 'paused', activeWorkflowId: null });
    expect(reopened.projectQueue(project.id).pauseReason).toMatch(/Freigegebene Queue-Endzeit.*geändert oder ist ungültig/);
    restored.dispose(); reopened.close();
  });

  it('leaves a restart candidate paused when the app opens offline, even after a later signal', () => {
    const { store, dbPath, project, template, queue } = fixture();
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() + 60_000).toISOString() });
    queue.dispose(); store.close();
    const reopened = new StudioStore(dbPath);
    let online = false;
    const runner = { start: () => { throw new Error('Must not start'); }, stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner), () => online);
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id)).toMatchObject({ state: 'paused', pauseReason: 'App neu gestartet ohne Netz. Queue nach Netzprüfung bewusst fortsetzen.' });
    online = true;
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    restored.dispose(); reopened.close();
  });

  it('does not treat an unrelated running workflow as an idle restart', () => {
    const { store, dbPath, project, template, queue } = fixture();
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    store.db.prepare("UPDATE workflows SET state = 'running' WHERE id = ?").run(template.id);
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() + 60_000).toISOString() });
    queue.dispose(); store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).pauseReason).toContain('aktiven Workflow und Agentenlauf prüfen');
    const runner = { start: () => { throw new Error('Must not start'); }, stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    restored.dispose(); reopened.close();
  });

  it('does not auto-resume while a Git integration has an uncertain outcome', () => {
    const { store, dbPath, project, template, first, queue } = fixture();
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    store.db.prepare(`INSERT INTO integration_items
      (project_id, card_id, repository_key, target_branch, source_head, target_head,
        card_fingerprint, state, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, 'integrating', ?, ?)`).run(
      project.id, first.id, 'synthetic-repository', 'main', 'a'.repeat(40), 'b'.repeat(40),
      'synthetic-fingerprint', new Date().toISOString(), new Date().toISOString());
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() + 60_000).toISOString() });
    queue.dispose(); store.close();

    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    expect(reopened.projectQueue(project.id).pauseReason).toContain('während einer Git-Integration');
    const runner = { start: () => { throw new Error('Must not start'); }, stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    restored.dispose(); reopened.close();
  });

  it.each(['terminal', 'preview', 'integration test'] as const)(
    'does not resume an otherwise idle queue after a %s was in flight', (kind) => {
      const { store, dbPath, project, template, first, queue } = fixture();
      store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
      const startedAt = new Date().toISOString();
      if (kind === 'terminal') {
        store.db.prepare(`INSERT INTO command_terminals (id, project_id, shell, state, started_at)
          VALUES (?, ?, 'powershell', 'running', ?)`).run('synthetic-terminal', project.id, startedAt);
      } else if (kind === 'preview') {
        store.db.prepare(`INSERT INTO dev_environment_runs
          (id, project_id, card_id, worktree_path, branch, port, state, started_at)
          VALUES (?, ?, ?, ?, 'test', 45678, 'ready', ?)`).run(
          'synthetic-preview', project.id, first.id, project.path, startedAt);
      } else {
        const item = store.db.prepare(`INSERT INTO integration_items
          (project_id, card_id, repository_key, target_branch, source_head, target_head,
            card_fingerprint, state, created_at, updated_at)
          VALUES (?, ?, ?, 'main', ?, ?, 'synthetic-fingerprint', 'ready', ?, ?)`).run(
          project.id, first.id, 'synthetic-repository', 'a'.repeat(40), 'b'.repeat(40), startedAt, startedAt);
        store.db.prepare(`INSERT INTO integration_test_runs
          (item_id, card_id, source_head, target_head, card_fingerprint, script_name,
            script_hash, state, output_tail, started_at)
          VALUES (?, ?, ?, ?, 'synthetic-fingerprint', 'test', 'synthetic-hash', 'running', '', ?)`)
          .run(Number(item.lastInsertRowid), first.id, 'a'.repeat(40), 'b'.repeat(40), startedAt);
      }
      store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
        activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() + 60_000).toISOString() });
      queue.dispose(); store.close();

      const reopened = new StudioStore(dbPath);
      expect(reopened.projectQueue(project.id).pauseReason).toContain('während weiterer Projektarbeit');
      const runner = { start: () => { throw new Error('Must not start'); }, stop: () => undefined } as unknown as SessionRunner;
      const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
      restored.resumeIdleAfterRestart();
      expect(reopened.projectQueue(project.id).state).toBe('paused');
      restored.dispose(); reopened.close();
    },
  );

  it('does not restart a queue with a possibly active session or an expired deadline', () => {
    const { store, dbPath, project, template, first, queue } = fixture();
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() + 60_000).toISOString() });
    store.createSession({ cardId: first.id, agentId: store.agents()[0]!.id });
    queue.dispose(); store.close();
    const reopened = new StudioStore(dbPath);
    const runner = { start: () => { throw new Error('Must not replay'); }, stop: () => undefined } as unknown as SessionRunner;
    const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restored.resumeIdleAfterRestart();
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    expect(reopened.projectQueue(project.id).pauseReason).toContain('aktiven Workflow und Agentenlauf prüfen');
    restored.dispose(); reopened.close();

    const expiry = new StudioStore(dbPath);
    expiry.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: null, runUntil: new Date(Date.now() - 1_000).toISOString() });
    expiry.close();
    const expired = new StudioStore(dbPath);
    const expiredQueue = new ProjectQueueEngine(expired, new WorkflowEngine(expired, runner));
    expiredQueue.resumeIdleAfterRestart();
    expect(expired.projectQueue(project.id).state).toBe('paused');
    expiredQueue.dispose(); expired.close();
  });
  it('persists an end time and stops new work without killing an active agent', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T01:00:00.000Z'));
    const { store, dbPath, project, template, first, second, started, stopped, workflows, queue } = fixture();
    const runUntil = '2026-11-26T01:01:00.000Z';
    expect(() => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, runUntil: '2026-11-26T00:59:00.000Z' })).toThrow('Endzeit');
    expect(store.projectQueue(project.id).state).toBe('off');
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, runUntil });
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    const activeWorkflowId = store.projectQueue(project.id).activeWorkflowId!;
    expect(store.projectQueue(project.id).runUntil).toBe(runUntil);
    const activation = queueResults(store, project.id).latestActivation!;
    expect(activation).toMatchObject({ runUntil, endedAt: null, total: 1 });
    vi.advanceTimersByTime(60_000);
    expect(store.projectQueue(project.id)).toMatchObject({ state: 'paused', runUntil });
    expect(store.projectQueue(project.id).pauseReason).toContain('Endzeit');
    expect(stopped).toEqual([]);
    expect(store.session(started[0]!.id).state).toBe('running');
    expect(store.workflow(activeWorkflowId).state).toBe('paused');
    expect(queueResults(store, project.id).latestActivation).toMatchObject({ id: activation.id, endState: 'paused', total: 1 });
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
    queue.onSessionFinished(finished);
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    expect(store.workflow(activeWorkflowId).state).toBe('paused');
    expect(() => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id })).toThrow('Endzeit');
    queue.dispose();
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id)).toMatchObject({ state: 'paused', runUntil });
    reopened.close();
    const resumed = new StudioStore(dbPath);
    const resumeWorkflows = new WorkflowEngine(resumed, {
      start: ({ cardId, agentId }: { cardId: string; agentId: string }) => resumed.createSession({ cardId, agentId }),
    } as SessionRunner);
    const resumeQueue = new ProjectQueueEngine(resumed, resumeWorkflows);
    expect(() => resumeQueue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, runUntil: '2026-11-26T01:02:00.000Z' })).toThrow('ausdrücklich fortsetzen');
    resumeWorkflows.setState({ id: activeWorkflowId, state: 'running' });
    expect(resumed.workflow(activeWorkflowId).state).toBe('done');
    resumeQueue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, runUntil: '2026-11-26T01:02:00.000Z' });
    expect(resumed.projectQueue(project.id).runUntil).toBe('2026-11-26T01:02:00.000Z');
    expect(resumed.activeSessionForProject(project.id)?.cardId).toBe(second.id);
    resumeQueue.dispose();
    resumed.close();
  });

  it('requests a stop once for the exact reviewed local session and never reports a confirmed exit', () => {
    const f = reviewedStopFixture();
    vi.advanceTimersByTime(59_999);
    expect(f.stopped).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(f.stopped).toEqual([f.sessionId]);
    const paused = f.store.projectQueue(f.project.id);
    expect(paused.state).toBe('paused');
    expect(paused.requestStopAtDeadline).toBeUndefined();
    expect(paused.pauseReason).toContain('Prozessende ist noch nicht bestätigt');
    expect(f.store.workflow(f.workflowId).state).toBe('paused');
    f.workflows.onSessionFinished(f.store.session(f.sessionId));
    f.queue.onSessionFinished(f.store.session(f.sessionId));
    expect(f.started).toHaveLength(1);
    expect(f.stopped).toHaveLength(1);
    f.queue.dispose(); f.store.close();
  });

  it.each(['missing handle', 'foreign origin', 'other session', 'stale deadline', 'stale activation',
    'changed project', 'changed workflow', 'shared project', 'unrelated workflow'] as const)(
    'pauses without a stop request on %s', reason => {
      const f = reviewedStopFixture();
      const { store, project, runner, sessionId, workflowId } = f;
      let liveId = sessionId;
      if (reason === 'missing handle') vi.spyOn(runner, 'hasLiveProcess').mockReturnValue(false);
      if (reason === 'foreign origin') store.db.prepare("UPDATE session_usage_origins SET origin='direct',workflow_id=NULL WHERE session_id=?").run(sessionId);
      if (reason === 'other session') {
        store.finishSession(sessionId, 'exited', 0);
        const other = store.createSession({ cardId: f.first.id, agentId: f.started[0]!.agentId });
        liveId = other.id;
        vi.spyOn(runner, 'hasLiveProcess').mockReturnValue(true);
        store.db.prepare('UPDATE workflow_progress SET session_id=? WHERE session_id=?').run(other.id, sessionId);
      }
      if (reason === 'stale deadline') store.db.prepare('UPDATE project_queues SET run_until=? WHERE project_id=?')
        .run('2026-11-26T01:00:30.000Z', project.id);
      if (reason === 'stale activation') store.db.prepare('UPDATE queue_runs SET activation_id=NULL WHERE workflow_id=?').run(workflowId);
      if (reason === 'changed project') store.db.prepare("UPDATE projects SET name='Renamed' WHERE id=?").run(project.id);
      if (reason === 'changed workflow') store.db.prepare("UPDATE workflows SET steps_json=json_set(steps_json,'$[0].id','changed') WHERE id=?").run(workflowId);
      if (reason === 'shared project') createTeamWorkspace(store.db, { workspaceName: 'Test', ownerName: 'Owner', projectId: project.id });
      if (reason === 'unrelated workflow') store.db.prepare('UPDATE project_queues SET active_workflow_id=? WHERE project_id=?').run(f.template.id, project.id);
      vi.advanceTimersByTime(60_000);
      expect(f.stopped).toEqual([]);
      expect(store.session(liveId).state).toBe('running');
      expect(store.projectQueue(project.id).state).toBe('paused');
      expect(store.projectQueue(project.id).requestStopAtDeadline).toBeUndefined();
      if (reason === 'unrelated workflow') expect(store.workflow(f.template.id).state).toBe('draft');
      f.queue.dispose(); store.close();
    });

  it('does not retry a refused stop or advance the workflow', () => {
    const f = reviewedStopFixture();
    const stop = vi.spyOn(f.runner, 'stop').mockImplementation(() => { throw Error('Unavailable'); });
    vi.advanceTimersByTime(60_000);
    f.queue.onBoardChanged(f.project.id);
    expect(stop).toHaveBeenCalledOnce();
    expect(f.store.projectQueue(f.project.id).pauseReason).toContain('konnte nicht bestätigt werden');
    expect(f.store.workflow(f.workflowId).state).toBe('paused');
    f.queue.dispose(); f.store.close();
  });

  it('does not inherit a stop decision after a pause and resume at the same deadline', () => {
    const f = reviewedStopFixture();
    f.queue.pauseForConnectionLoss(f.project.id);
    expect(f.store.projectQueue(f.project.id).requestStopAtDeadline).toBeUndefined();
    const resumed = f.queue.setState({ projectId: f.project.id, state: 'running', runUntil: f.input.endAt });
    expect(resumed.requestStopAtDeadline).toBeUndefined();
    vi.advanceTimersByTime(60_000);
    expect(f.stopped).toEqual([]);
    expect(f.store.projectQueue(f.project.id).state).toBe('paused');
    f.queue.dispose(); f.store.close();
  });

  it('updates the target only when this activation claims another card', () => {
    const f = reviewedStopFixture();
    const finished = f.store.finishSession(f.sessionId, 'exited', 0);
    f.workflows.onSessionFinished(finished, DONE_MARKER);
    f.queue.onSessionFinished(finished);
    expect(f.started.map(row => row.cardId)).toEqual([f.first.id, f.second.id]);
    vi.advanceTimersByTime(60_000);
    expect(f.stopped).toEqual([f.started[1]!.id]);
    f.queue.dispose(); f.store.close();
  });

  it('disarms a deadline stop on project-wide safe pause without interrupting the agent', () => {
    const f = reviewedStopFixture();
    setProjectRunPause(f.store, { projectId: f.project.id, paused: true });
    f.queue.cancelProjectRetry(f.project.id);
    expect(f.store.queueDeadlineStops.size).toBe(0);
    vi.advanceTimersByTime(60_000);
    expect(f.stopped).toEqual([]);
    expect(f.store.session(f.sessionId).state).toBe('running');
    f.queue.dispose(); f.store.close();
  });

  it('waits for the approved wall time after the clock moves backwards', () => {
    const f = reviewedStopFixture();
    vi.setSystemTime(new Date('2026-11-26T00:59:30.000Z'));
    vi.advanceTimersByTime(60_000);
    expect(f.stopped).toEqual([]);
    vi.advanceTimersByTime(30_000);
    expect(f.stopped).toEqual([f.sessionId]);
    f.queue.dispose(); f.store.close();
  });

  it.each(['reconnect', 'restart'] as const)('does not arm a future idle activation after %s', reason => {
    vi.useFakeTimers();
    const { store, queue, dbPath, project, template, first, stopped } = fixture();
    if (reason === 'reconnect') store.setQueueAutoResumeIdle({ projectId: project.id, enabled: true });
    else store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    const candidates = vi.spyOn(store, 'nextQueueCard').mockReturnValue(null);
    const input = { projectId: project.id, templateWorkflowId: template.id, durationHours: 1 as const,
      requestStopAtDeadline: true as const };
    const approved = queueStartPreview(store, input);
    startReviewedProjectQueue(store, queue, { ...input, state: 'running', reviewToken: approved.token });
    expect(store.projectQueue(project.id).requestStopAtDeadline).toBe(true);
    candidates.mockRestore();
    if (reason === 'reconnect') {
      queue.pauseForConnectionLoss(project.id);
      queue.resumeIdleAfterReconnect();
      expect(store.activeSessionForProject(project.id)?.cardId).toBe(first.id);
      expect(store.projectQueue(project.id).requestStopAtDeadline).toBeUndefined();
      vi.advanceTimersByTime(3_600_000);
      expect(stopped).toEqual([]);
      queue.dispose(); store.close();
    } else {
      queue.dispose(); store.close();
      const reopened = new StudioStore(dbPath);
      const runner = { start: (cmd: { cardId: string; agentId: string }) => reopened.createSession(cmd),
        stop: vi.fn(), hasLiveProcess: () => true } as unknown as SessionRunner;
      const restored = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner), undefined, undefined, undefined, runner);
      restored.resumeIdleAfterRestart();
      expect(reopened.activeSessionForProject(project.id)?.cardId).toBe(first.id);
      expect(reopened.projectQueue(project.id).requestStopAtDeadline).toBeUndefined();
      vi.advanceTimersByTime(3_600_000);
      expect(runner.stop).not.toHaveBeenCalled();
      restored.dispose(); reopened.close();
    }
  });

  it('rejects a stop-enabled activation without a local process runner', () => {
    const f = fixture();
    const queue = new ProjectQueueEngine(f.store, f.workflows);
    expect(() => queue.setState({ projectId: f.project.id, state: 'running', templateWorkflowId: f.template.id,
      runUntil: new Date(Date.now() + 60_000).toISOString(), requestStopAtDeadline: true })).toThrow('local queue');
    expect(f.store.projectQueue(f.project.id).state).toBe('off');
    expect(f.started).toHaveLength(0);
    queue.dispose(); f.queue.dispose(); f.store.close();
  });

  it('pauses on a malformed stored deadline without starting another card', () => {
    const { store, project, template, started, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      runUntil: new Date(Date.now() + 60_000).toISOString() });
    expect(started).toHaveLength(1);
    store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
      .run('not-a-date', project.id);
    queue.onBoardChanged(project.id);
    expect(store.projectQueue(project.id).state).toBe('paused');
    expect(store.projectQueue(project.id).pauseReason).toContain('Queue-Endzeit ist ungültig');
    expect(started).toHaveLength(1);
    store.saveProjectQueue({ projectId: project.id, state: 'paused', templateWorkflowId: template.id,
      activeWorkflowId: null, pauseReason: 'Manually stopped after inspection.' });
    queue.onBoardChanged(project.id);
    expect(store.projectQueue(project.id).pauseReason).toBe('Manually stopped after inspection.');
    queue.dispose(); store.close();
  });

  it('pauses an unattended start when its current deadline no longer matches the reviewed activation', () => {
    for (const changedDeadline of [null, new Date(Date.now() + 2 * 3_600_000).toISOString()]) {
      const { store, project, template, started, queue } = fixture();
      try {
        store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: true, confirm: true });
        const approvedDeadline = new Date(Date.now() + 3_600_000).toISOString();
        queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
          runUntil: approvedDeadline });
        expect(started).toHaveLength(1);
        store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
          .run(changedDeadline, project.id);
        queue.onBoardChanged(project.id);
        expect(store.projectQueue(project.id).state).toBe('paused');
        expect(store.projectQueue(project.id).pauseReason).toMatch(/freigegeben/i);
        expect(started).toHaveLength(1);
      } finally { queue.dispose(); store.close(); }
    }
  });

  it.each([
    { label: 'removed', changedDeadline: null },
    { label: 'extended', changedDeadline: new Date(Date.now() + 2 * 3_600_000).toISOString() },
    { label: 'expired', changedDeadline: new Date(Date.now() - 1_000).toISOString() },
  ])('does not start another card when a bounded queue deadline is $label without extra auto flags', ({ changedDeadline }) => {
    const { store, project, template, started, workflows, queue } = fixture();
    try {
      const approvedDeadline = new Date(Date.now() + 3_600_000).toISOString();
      queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
        runUntil: approvedDeadline });
      expect(started).toHaveLength(1);
      store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
        .run(changedDeadline, project.id);
      queue.onBoardChanged(project.id);
      expect(store.projectQueue(project.id).state).toBe('paused');
      expect(store.projectQueue(project.id).pauseReason).toMatch(/Endzeit/);
      const finished = store.finishSession(started[0]!.id, 'exited', 0);
      workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
      queue.onSessionFinished(finished);
      expect(started).toHaveLength(1);
    } finally { queue.dispose(); store.close(); }
  });

  it('still permits a deliberately manual queue route without a deadline', () => {
    const { store, project, template, started, queue } = fixture();
    try {
      const manual = store.createWorkflow({ projectId: project.id, name: 'Manual-only route', cardIds: template.cardIds,
        steps: [{ ...template.steps[0]!, id: 'manual', agentId: null, requireApproval: true }] });
      queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: manual.id });
      expect(store.projectQueue(project.id).pauseReason ?? '').not.toMatch(/Endzeit/);
      expect(started).toHaveLength(0);
    } finally { queue.dispose(); store.close(); }
  });

  it('pauses an opted-in idle reconnect start if its deadline changes while running', () => {
    const { store, project, template, started, queue } = fixture();
    try {
      store.setQueueAutoResumeIdle({ projectId: project.id, enabled: true });
      queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
        runUntil: new Date(Date.now() + 60_000).toISOString() });
      expect(started).toHaveLength(1);
      store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
        .run(new Date(Date.now() + 2 * 60_000).toISOString(), project.id);
      queue.onBoardChanged(project.id);
      expect(store.projectQueue(project.id).state).toBe('paused');
      expect(store.projectQueue(project.id).pauseReason).toContain('freigegebenen Start');
      expect(started).toHaveLength(1);
    } finally { queue.dispose(); store.close(); }
  });

  it('pauses a legacy running idle reconnect queue without a deadline', () => {
    const { store, project, template, started, queue } = fixture();
    try {
      store.setQueueAutoResumeIdle({ projectId: project.id, enabled: true });
      store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
        activeWorkflowId: null, pauseReason: null, runUntil: null });
      queue.onBoardChanged(project.id);
      expect(store.projectQueue(project.id).state).toBe('paused');
      expect(store.projectQueue(project.id).pauseReason).toContain('Endzeit fehlt');
      expect(started).toHaveLength(0);
    } finally { queue.dispose(); store.close(); }
  });

  it('does not start a later step of the same workflow after the deadline', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-26T02:00:00.000Z'));
    const { store, project, columns, template, started, workflows, queue } = fixture();
    const secondAgent = store.agents().find((item) => item.kind === 'codex')!;
    store.updateDraftWorkflow({ id: template.id, name: template.name, cardIds: template.cardIds,
      steps: [...template.steps, { id: 'review', columnId: columns[3]!.id, agentId: secondAgent.id, requireApproval: false }] });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id, runUntil: '2026-11-26T02:01:00.000Z' });
    const activeWorkflowId = store.projectQueue(project.id).activeWorkflowId!;
    vi.advanceTimersByTime(60_000);
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
    queue.onSessionFinished(finished);
    expect(started).toHaveLength(1);
    expect(store.workflow(activeWorkflowId)).toMatchObject({ state: 'paused', currentStep: 0 });
    queue.dispose();
    store.close();
  });

  it('retries only a proven synchronous PTY spawn error twice, with persisted delay and no duplicate claim', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T02:00:00.000Z'));
    const { store, project, template, first, started, attempts, queue } = fixture(2);
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId;
    expect(attempts).toHaveLength(1);
    expect(started).toHaveLength(0);
    expect(store.queueLaunchRetry(project.id)).toMatchObject({ workflowId: activeId, attemptCount: 1, retryAt: '2026-11-24T02:00:05.000Z' });
    expect(store.projectQueue(project.id).pauseReason).toContain('vor Prozessbeginn');
    queue.onBoardChanged(project.id);
    queue.onBoardChanged(project.id);
    expect(attempts).toHaveLength(1);
    vi.advanceTimersByTime(5_000);
    expect(attempts).toHaveLength(2);
    expect(store.queueLaunchRetry(project.id)).toMatchObject({ workflowId: activeId, attemptCount: 2, retryAt: '2026-11-24T02:00:25.000Z' });
    vi.advanceTimersByTime(20_000);
    expect(attempts).toHaveLength(3);
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    expect(new Set(attempts.map((session) => session.cardId))).toEqual(new Set([first.id]));
    expect(store.projectQueue(project.id).activeWorkflowId).toBe(activeId);
    expect(store.queueLaunchRetry(project.id)).toBeNull();
    expect(store.projectQueue(project.id).pauseReason).toBeNull();
    expect(store.snapshot(project.id).sessions.filter((session) => session.state === 'running')).toHaveLength(1);
    queue.dispose();
    store.close();
  });

  it('cancels a pending launch retry on pause and never replays it after restart', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T02:00:00.000Z'));
    const { store, dbPath, project, template, attempts, queue } = fixture(2);
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(store.queueLaunchRetry(project.id)?.attemptCount).toBe(1);
    queue.setState({ projectId: project.id, state: 'paused' });
    vi.advanceTimersByTime(60_000);
    expect(attempts).toHaveLength(1);
    expect(store.queueLaunchRetry(project.id)).toBeNull();
    queue.dispose();
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    reopened.close();
  });

  it('stops after two automatic retries and keeps the claimed card for review', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T02:00:00.000Z'));
    const { store, project, template, first, attempts, queue } = fixture(3);
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    vi.advanceTimersByTime(25_000);
    expect(attempts).toHaveLength(3);
    expect(store.projectQueue(project.id).state).toBe('paused');
    expect(store.projectQueue(project.id).pauseReason).toContain('dreimal fehlgeschlagen');
    expect(store.queueLaunchRetry(project.id)).toBeNull();
    expect(store.workflow(store.projectQueue(project.id).activeWorkflowId!).state).toBe('paused');
    expect(store.nextQueueCard(project.id)?.id).not.toBe(first.id);
    vi.advanceTimersByTime(60_000);
    expect(attempts).toHaveLength(3);
    queue.dispose();
    store.close();
  });

  it('does not retry a configuration error outside the typed PTY spawn boundary', () => {
    vi.useFakeTimers();
    const { store, project, template, attempts, queue } = fixture(2, 'other');
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(store.projectQueue(project.id).state).toBe('paused');
    expect(store.projectQueue(project.id).pauseReason).toContain('Konfigurationsfehler');
    expect(store.queueLaunchRetry(project.id)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(attempts).toHaveLength(1);
    queue.dispose();
    store.close();
  });

  it('marks an interrupted pending retry for review without starting it on app reopen', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-11-24T02:00:00.000Z'));
    const { store, dbPath, project, template, attempts, queue } = fixture(2);
    store.setQueueAutoResumeAfterRestart({ projectId: project.id, enabled: true });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id,
      runUntil: '2026-11-24T03:00:00.000Z' });
    queue.dispose();
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    expect(reopened.projectQueue(project.id).pauseReason).toContain('CLI-Startfehlers');
    expect(reopened.queueLaunchRetry(project.id)).toBeNull();
    vi.advanceTimersByTime(60_000);
    expect(attempts).toHaveLength(1);
    reopened.close();
  });
  it('rejects activation without a To-Do column and leaves the queue off', () => {
    const { store, project, columns, template, queue } = fixture();
    store.updateColumn({ id: columns[0]!.id, name: 'Inbox' });
    expect(() => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id })).toThrow('To-Do-Spalte');
    expect(store.projectQueue(project.id).state).toBe('off');
    store.close();
  });

  it('previews exactly the eligible cards in the same order used for the next claim', () => {
    const { store, project, template, first, second, queue } = fixture();
    expect(store.queueCandidates(project.id).map((card) => card.id)).toEqual([first.id, second.id]);
    expect(store.queueCandidates(project.id, 1).map((card) => card.id)).toEqual([first.id]);
    expect(() => store.queueCandidates(project.id, 21)).toThrow('Vorschaugröße');
    store.reorderCard({ id: second.id, direction: 'up' });
    expect(store.queueCandidates(project.id).map((card) => card.id)).toEqual([second.id, first.id]);
    expect(store.nextQueueCard(project.id)?.id).toBe(second.id);
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(store.queueCandidates(project.id).map((card) => card.id)).toEqual([first.id]);
    store.close();
  });

  it('claims the user-reordered To-Do card first without starting on the reorder itself', () => {
    const { store, project, template, first, second, started, queue } = fixture();
    store.reorderCard({ id: second.id, direction: 'up' });
    expect(store.nextQueueCard(project.id)?.id).toBe(second.id);
    expect(started).toHaveLength(0);
    expect(store.projectQueue(project.id).state).toBe('off');
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(started.map((session) => session.cardId)).toEqual([second.id]);
    expect(store.card(first.id).columnId).toBe(store.snapshot(project.id).columns[0]?.id);
    store.close();
  });

  it('is off by default, requires a route and processes one free To-Do card at a time', () => {
    const { store, project, template, first, second, started, workflows, queue } = fixture();
    expect(store.projectQueue(project.id).state).toBe('off');
    expect(() => queue.setState({ projectId: project.id, state: 'running' })).toThrow('Vorlage');
    const active = queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(active.state).toBe('running');
    expect(started).toHaveLength(1);
    expect(started[0]?.cardId).toBe(first.id);
    expect(store.projectQueue(project.id).activeWorkflowId).not.toBe(template.id);
    expect(store.card(first.id).columnId).toBe(store.snapshot(project.id).columns[2]?.id);
    store.appendOutput(started[0]!.id, `Done\n${DONE_MARKER}`);
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
    queue.onSessionFinished(finished);
    expect(started).toHaveLength(2);
    expect(started[1]?.cardId).toBe(second.id);
    expect(store.projectQueue(project.id).completedCount).toBe(1);
    expect(store.snapshot(project.id).sessions.filter((item) => item.state === 'running')).toHaveLength(1);
    store.close();
  });

  it('does not let a late npm-test failure from an earlier queue start pause a new start', async () => {
    const { store, project, template, first, second, started, workflows, queue } = fixture();
    queue.dispose();
    writeFileSync(join(project.path, 'package.json'), JSON.stringify({
      name: 'synthetic-queue', version: '1.0.0', scripts: { verify: 'node -e "process.exit(0)"' },
    }));
    setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
    store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
    let rejectOldTest!: (reason: Error) => void;
    const postCheck = vi.fn(() => new Promise<void>((_resolve, reject) => { rejectOldTest = reject; }));
    const engine = new ProjectQueueEngine(store, workflows, () => true, postCheck);
    engine.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    const firstActivation = queueResults(store, project.id).latestActivation!.id;
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
    engine.onSessionFinished(finished);
    expect(postCheck).toHaveBeenCalledTimes(1);

    engine.setState({ projectId: project.id, state: 'paused' });
    store.setQueueAutoTest({ projectId: project.id, enabled: false, confirm: false });
    engine.setState({ projectId: project.id, state: 'running' });
    expect(queueResults(store, project.id).latestActivation!.id).not.toBe(firstActivation);
    expect(started).toHaveLength(1);

    rejectOldTest(new Error('synthetic late failure from previous start'));
    await vi.waitFor(() => expect(started.map((session) => session.cardId)).toEqual([first.id, second.id]));
    expect(store.projectQueue(project.id).state).toBe('running');
    expect(store.projectQueue(project.id).pauseReason).toBeNull();
    engine.dispose(); store.close();
  });

  it('rechecks the new start instead of accepting a late npm-test success from the old one', async () => {
    const { store, project, template, first, started, workflows, queue } = fixture();
    queue.dispose();
    writeFileSync(join(project.path, 'package.json'), JSON.stringify({
      name: 'synthetic-queue', version: '1.0.0', scripts: { verify: 'node -e "process.exit(0)"' },
    }));
    setIntegrationTestScript(store, { projectId: project.id, scriptName: 'verify' });
    store.setQueueAutoTest({ projectId: project.id, enabled: true, confirm: true });
    let resolveOldTest!: () => void;
    const postCheck = vi.fn(() => new Promise<void>((resolve) => { resolveOldTest = resolve; }));
    const engine = new ProjectQueueEngine(store, workflows, () => true, postCheck);
    engine.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const firstActivation = queueResults(store, project.id).latestActivation!.id;
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
    engine.onSessionFinished(finished);
    expect(postCheck).toHaveBeenCalledTimes(1);

    engine.setState({ projectId: project.id, state: 'paused' });
    engine.setState({ projectId: project.id, state: 'running' });
    expect(queueResults(store, project.id).latestActivation!.id).not.toBe(firstActivation);
    resolveOldTest();
    await vi.waitFor(() => expect(store.projectQueue(project.id).state).toBe('paused'));
    expect(store.projectQueue(project.id).pauseReason).toContain('Automatischer npm-Test für die abgeschlossene Karte fehlt');
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    engine.dispose(); store.close();
  });

  it('pauses on a missing completion gate and never starts the next card automatically', () => {
    const { store, project, template, started, workflows, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, 'No verified completion');
    queue.onSessionFinished(finished);
    expect(store.projectQueue(project.id).state).toBe('paused');
    expect(store.projectQueue(project.id).pauseReason).toContain('prüfen');
    expect(store.queueLaunchRetry(project.id)).toBeNull();
    expect(started).toHaveLength(1);
    expect(() => queue.setState({ projectId: project.id, state: 'running' })).toThrow('nicht selbst erneut');
    store.close();
  });

  it('keeps the continuation policy off by default and persists an explicit choice', () => {
    const { store, dbPath, project, template, queue } = fixture();
    expect(store.projectQueue(project.id).continueBlocked).toBe(false);
    expect(store.setQueueContinueBlocked({ projectId: project.id, enabled: true }).continueBlocked).toBe(true);
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    expect(() => store.setQueueContinueBlocked({ projectId: project.id, enabled: false })).toThrow('Pause the queue');
    queue.setState({ projectId: project.id, state: 'paused' });
    expect(store.projectQueue(project.id).continueBlocked).toBe(true);
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id)).toMatchObject({ state: 'paused', continueBlocked: true });
    reopened.setQueueContinueBlocked({ projectId: project.id, enabled: false });
    expect(reopened.projectQueue(project.id).continueBlocked).toBe(false);
    reopened.close();
  });

  it('records a blocked run and starts an independent next card without replaying the failed one', () => {
    const { store, dbPath, project, template, first, second, started, workflows, queue } = fixture();
    store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const firstFlowId = store.projectQueue(project.id).activeWorkflowId!;
    const failed = store.finishSession(started[0]!.id, 'failed', 1);
    workflows.onSessionFinished(failed, 'Agent could not finish');
    queue.onSessionFinished(failed);
    expect(started.map((session) => session.cardId)).toEqual([first.id, second.id]);
    expect(store.workflow(firstFlowId)).toMatchObject({ state: 'paused', queueSkip: { reason: expect.stringContaining('Automatisch') } });
    expect(store.projectQueue(project.id)).toMatchObject({ state: 'running', completedCount: 0, continueBlocked: true });
    expect(() => workflows.setState({ id: firstFlowId, state: 'running' })).toThrow('übersprungen');
    queue.setState({ projectId: project.id, state: 'paused' });
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.workflow(firstFlowId).queueSkip?.reason).toContain('Automatisch');
    expect(reopened.projectQueue(project.id).continueBlocked).toBe(true);
    expect(reopened.snapshot(project.id).sessions.filter((session) => session.cardId === first.id)).toHaveLength(1);
    reopened.close();
  });

  it('can opt in after a blocked run and continue without restarting that run', () => {
    const { store, project, template, first, second, started, workflows, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const blockedFlowId = store.projectQueue(project.id).activeWorkflowId!;
    const failed = store.finishSession(started[0]!.id, 'failed', 1);
    workflows.onSessionFinished(failed, 'Agent could not finish');
    queue.onSessionFinished(failed);
    expect(store.projectQueue(project.id).state).toBe('paused');
    store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
    queue.setState({ projectId: project.id, state: 'running' });
    expect(started.map((session) => session.cardId)).toEqual([first.id, second.id]);
    expect(store.workflow(blockedFlowId).queueSkip?.reason).toContain('review');
    store.close();
  });

  it('passes blocked dependent cards to start later independent work beyond the preview limit', () => {
    const { store, project, columns, template, first, second, started, workflows, queue } = fixture();
    store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
    setCardRunDependencies(store, { cardId: second.id, prerequisiteCardIds: [first.id] });
    for (let index = 0; index < 20; index += 1) {
      const dependent = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: `Dependent ${index}` });
      setCardRunDependencies(store, { cardId: dependent.id, prerequisiteCardIds: [first.id] });
    }
    const independent = store.createCard({ projectId: project.id, columnId: columns[0]!.id, title: 'Independent next' });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const failed = store.finishSession(started[0]!.id, 'failed', 1);
    workflows.onSessionFinished(failed, 'Agent could not finish');
    queue.onSessionFinished(failed);
    expect(started.map((session) => session.cardId)).toEqual([first.id, independent.id]);
    expect(store.card(second.id).columnId).toBe(columns[0]!.id);
    expect(store.queueCandidates(project.id, 20).length).toBe(20);
    expect(store.nextQueueCard(project.id)).toBeNull();
    store.close();
  });

  it('waits when every remaining card depends on failed work and resumes after the blocker changes', () => {
    const { store, project, template, first, second, started, workflows, queue } = fixture();
    store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
    setCardRunDependencies(store, { cardId: second.id, prerequisiteCardIds: [first.id] });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const failed = store.finishSession(started[0]!.id, 'failed', 1);
    workflows.onSessionFinished(failed, 'Agent could not finish');
    queue.onSessionFinished(failed);
    expect(store.projectQueue(project.id)).toMatchObject({ state: 'running', activeWorkflowId: null });
    expect(store.runnableQueueCandidates(project.id)).toEqual([]);
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    setCardRunDependencies(store, { cardId: second.id, prerequisiteCardIds: [] });
    queue.onBoardChanged(project.id);
    expect(started.map((session) => session.cardId)).toEqual([first.id, second.id]);
    store.close();
  });

  it('defers an approval blocked card without starting its agent and keeps its record', () => {
    const { store, project, template, first, second, started, queue } = fixture();
    const approvalTemplate = store.createWorkflow({ projectId: project.id, name: 'Approval route', cardIds: template.cardIds,
      steps: template.steps.map((step) => ({ ...step, id: 'approval-step', requireApproval: true })) });
    store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: approvalTemplate.id });
    expect(started).toHaveLength(0);
    expect(store.projectQueue(project.id)).toMatchObject({ state: 'running', completedCount: 0, activeWorkflowId: null });
    const runs = store.snapshot(project.id).workflows.filter((workflow) => workflow.id !== template.id && workflow.id !== approvalTemplate.id);
    expect(new Set(runs.map((workflow) => workflow.cardIds[0]))).toEqual(new Set([first.id, second.id]));
    expect(runs.every((workflow) => workflow.queueSkip?.reason.includes('approval'))).toBe(true);
    store.close();
  });

  it('preapproves only agent route gates of its own bounded queue run', () => {
    const { store, dbPath, project, template, first, started, workflows, queue } = fixture();
    const route = store.createWorkflow({ projectId: project.id, name: 'Bounded agent route', cardIds: template.cardIds,
      steps: [
        { ...template.steps[0]!, id: 'plan', requireApproval: true },
        { ...template.steps[0]!, id: 'execute', requireApproval: true },
      ] });
    expect(store.projectQueue(project.id).autoApproveRouteSteps).toBe(false);
    expect(() => store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: true, confirm: false }))
      .toThrow('Explicit unattended route approval consent');
    store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: true, confirm: true });
    expect(() => queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: route.id }))
      .toThrow('Queue-Endzeit');
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: route.id,
      runUntil: new Date(Date.now() + 3_600_000).toISOString() });
    const claimedId = store.projectQueue(project.id).activeWorkflowId!;
    expect(started.map((session) => session.cardId)).toEqual([first.id]);
    expect(store.isStepApproved(claimedId, 0)).toBe(true);
    const activationId = queueResults(store, project.id).latestActivation!.id;
    expect(queueResults(store, project.id).latestItems[0]?.routeApprovals).toMatchObject([
      { stepIndex: 0, activationId },
    ]);
    expect(() => store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: false, confirm: false }))
      .toThrow('Pause the queue');
    const completed = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(completed, `Done\n${DONE_MARKER}`);
    expect(store.isStepApproved(claimedId, 1)).toBe(true);
    expect(queueResultsMarkdown(queueResults(store, project.id))).toContain('Vorab freigegebene Agentenschritte: 1');
    expect(started).toHaveLength(2);
    queue.dispose(); store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).autoApproveRouteSteps).toBe(true);
    reopened.close();
  });

  it('keeps manual steps and independent workflows behind their own approvals', () => {
    const { store, project, template, started, workflows, queue } = fixture();
    const manualRoute = store.createWorkflow({ projectId: project.id, name: 'Manual route', cardIds: template.cardIds,
      steps: [{ ...template.steps[0]!, id: 'manual', agentId: null, requireApproval: true }] });
    const independent = store.createWorkflow({ projectId: project.id, name: 'Independent', cardIds: template.cardIds,
      steps: [{ ...template.steps[0]!, id: 'independent', requireApproval: true }] });
    store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: true, confirm: true });
    workflows.setState({ id: independent.id, state: 'running' });
    expect(store.workflow(independent.id).pauseReason).toBe('approval');
    expect(store.isStepApproved(independent.id, 0)).toBe(false);
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: manualRoute.id,
      runUntil: new Date(Date.now() + 3_600_000).toISOString() });
    const claimedId = store.projectQueue(project.id).activeWorkflowId!;
    expect(store.workflow(claimedId).pauseReason).toBe('approval');
    expect(store.isStepApproved(claimedId, 0)).toBe(false);
    expect(started).toHaveLength(0);
    queue.dispose(); store.close();
  });

  it.each([{ label: 'expired', offsetMs: -1_000 }, { label: 'extended without a new start', offsetMs: 2 * 3_600_000 }])(
    'does not preapprove the next route gate when the deadline is $label', ({ offsetMs }) => {
    const { store, project, template, started, workflows, queue } = fixture();
    const route = store.createWorkflow({ projectId: project.id, name: 'Two approvals', cardIds: template.cardIds,
      steps: [
        { ...template.steps[0]!, id: 'first', requireApproval: true },
        { ...template.steps[0]!, id: 'second', requireApproval: true },
      ] });
    store.setQueueAutoApproveRouteSteps({ projectId: project.id, enabled: true, confirm: true });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: route.id,
      runUntil: new Date(Date.now() + 3_600_000).toISOString() });
    const claimedId = store.projectQueue(project.id).activeWorkflowId!;
    expect(started).toHaveLength(1);
    store.db.prepare('UPDATE project_queues SET run_until = ? WHERE project_id = ?')
      .run(new Date(Date.now() + offsetMs).toISOString(), project.id);
    const completed = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(completed, `Done\n${DONE_MARKER}`);
    expect(store.workflow(claimedId).pauseReason).toBe('approval');
    expect(store.isStepApproved(claimedId, 1)).toBe(false);
    expect(started).toHaveLength(1);
    queue.dispose(); store.close();
  });

  it('respects a deliberate queue pause even when continuation is enabled', () => {
    const { store, project, template, started, queue } = fixture();
    store.setQueueContinueBlocked({ projectId: project.id, enabled: true });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const firstFlowId = store.projectQueue(project.id).activeWorkflowId!;
    queue.setState({ projectId: project.id, state: 'paused' });
    queue.onSessionFinished(store.session(started[0]!.id));
    expect(store.projectQueue(project.id)).toMatchObject({ state: 'paused', activeWorkflowId: firstFlowId });
    expect(store.workflow(firstFlowId).queueSkip).toBeUndefined();
    expect(started).toHaveLength(1);
    store.close();
  });

  it('resumes a completed active workflow and claims exactly the next card', () => {
    const { store, project, template, second, started, workflows, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const completed = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(completed, `Done\n${DONE_MARKER}`);
    // Simulate a pause between workflow completion and queue reconciliation.
    expect(store.workflow(store.projectQueue(project.id).activeWorkflowId!).state).toBe('done');
    queue.setState({ projectId: project.id, state: 'paused' });
    expect(started).toHaveLength(1);
    const resumed = queue.setState({ projectId: project.id, state: 'running' });
    expect(resumed.state).toBe('running');
    expect(started).toHaveLength(2);
    expect(started[1]?.cardId).toBe(second.id);
    expect(store.projectQueue(project.id).completedCount).toBe(1);
    store.close();
  });

  it('stops the active agent on pause and preserves a reviewable workflow after restart', () => {
    const { store, dbPath, project, template, started, stopped, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    queue.setState({ projectId: project.id, state: 'paused' });
    expect(stopped).toEqual([started[0]!.id]);
    expect(store.workflow(activeId).state).toBe('paused');
    expect(store.workflowProgress(activeId, 0)[0]?.state).toBe('needs_review');
    store.close();
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    expect(reopened.projectQueue(project.id).activeWorkflowId).toBe(activeId);
    expect(reopened.snapshot(project.id).sessions).toHaveLength(1);
    reopened.close();
  });

  it('pauses on app restart without replay even if a session was running at shutdown', () => {
    const { store, dbPath, project, template, started, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    store.close(); // Simulated app loss: no agent callback.
    const reopened = new StudioStore(dbPath);
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    expect(reopened.projectQueue(project.id).pauseReason).toContain('neu gestartet');
    expect(reopened.session(started[0]!.id).state).toBe('failed');
    expect(reopened.workflow(activeId).state).toBe('paused');
    const runner = { start: () => { throw new Error('Must not replay'); }, stop: () => undefined } as unknown as SessionRunner;
    const restoredQueue = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restoredQueue.onBoardChanged(project.id);
    expect(reopened.snapshot(project.id).sessions).toHaveLength(1);
    expect(() => restoredQueue.setState({ projectId: project.id, state: 'running' })).toThrow('nicht selbst erneut');
    reopened.close();
  });

  it('keeps a failed run and its reason, then continues only after an explicit second action', () => {
    const { store, dbPath, project, template, first, second, started, workflows, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const firstSession = started[0]!;
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    const failed = store.finishSession(firstSession.id, 'failed', 1);
    workflows.onSessionFinished(failed, 'Agent could not finish');
    queue.onSessionFinished(failed);
    expect(store.projectQueue(project.id).state).toBe('paused');
    expect(() => queue.setState({ projectId: project.id, state: 'running' })).toThrow('nicht selbst erneut');
    expect(() => store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: '  ' })).toThrow('Grund');
    const skipped = store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'Externer Dienst ist nicht erreichbar' });
    expect(skipped.state).toBe('paused');
    expect(skipped.activeWorkflowId).toBeNull();
    expect(skipped.completedCount).toBe(0);
    expect(started).toHaveLength(1);
    expect(store.workflow(activeId).queueSkip?.reason).toBe('Externer Dienst ist nicht erreichbar');
    expect(store.session(firstSession.id).state).toBe('failed');
    expect(() => workflows.setState({ id: activeId, state: 'running' })).toThrow('übersprungen');
    expect(() => store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'nochmal' })).toThrow('aktive angehaltene');
    store.close();

    const reopened = new StudioStore(dbPath);
    expect(reopened.workflow(activeId).queueSkip?.reason).toBe('Externer Dienst ist nicht erreichbar');
    expect(reopened.projectQueue(project.id).state).toBe('paused');
    expect(reopened.nextQueueCard(project.id)?.id).toBe(second.id);
    expect(reopened.nextQueueCard(project.id)?.id).not.toBe(first.id);
    const resumed: Session[] = [];
    const runner = { start: ({ cardId, agentId }: { cardId: string; agentId: string }) => { const session = reopened.createSession({ cardId, agentId }); resumed.push(session); return session; }, stop: () => undefined } as unknown as SessionRunner;
    const restoredQueue = new ProjectQueueEngine(reopened, new WorkflowEngine(reopened, runner));
    restoredQueue.setState({ projectId: project.id, state: 'running' });
    expect(resumed.map((item) => item.cardId)).toEqual([second.id]);
    expect(reopened.workflow(activeId).queueSkip?.reason).toBe('Externer Dienst ist nicht erreichbar');
    reopened.close();
  });

  it('refuses to skip a running workflow or while any project session is live', () => {
    const { store, project, template, first, started, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    expect(() => store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'Blockiert' })).toThrow('aktive angehaltene');
    queue.setState({ projectId: project.id, state: 'paused' });
    const agentId = started[0]!.agentId;
    const unrelated = store.createSession({ cardId: first.id, agentId });
    expect(() => store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'Blockiert' })).toThrow('Agent läuft');
    expect(store.projectQueue(project.id).activeWorkflowId).toBe(activeId);
    expect(store.workflow(activeId).queueSkip).toBeUndefined();
    store.finishSession(unrelated.id, 'stopped', null);
    store.close();
  });

  it('requires an explicit skip for an approval pause and never counts it as completed', () => {
    const { store, project, template, started, queue } = fixture();
    const approvalTemplate = store.createWorkflow({ projectId: project.id, name: 'Approval route', cardIds: template.cardIds, steps: template.steps.map((step) => ({ ...step, id: 'approval-step', requireApproval: true })) });
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: approvalTemplate.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    expect(store.workflow(activeId).pauseReason).toBe('approval');
    expect(started).toHaveLength(0);
    expect(store.projectQueue(project.id).state).toBe('paused');
    store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'Freigabe aktuell nicht möglich' });
    expect(store.projectQueue(project.id).completedCount).toBe(0);
    expect(store.workflow(activeId).pauseReason).toBe('approval');
    store.close();
  });

  it('does not skip an already completed workflow', () => {
    const { store, project, template, started, workflows, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    const finished = store.finishSession(started[0]!.id, 'exited', 0);
    workflows.onSessionFinished(finished, `Done\n${DONE_MARKER}`);
    queue.setState({ projectId: project.id, state: 'paused' });
    expect(store.workflow(activeId).state).toBe('done');
    expect(() => store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'Nicht nötig' })).toThrow('nicht pausiert');
    store.close();
  });

  it('also resolves a stopped queue without silently reactivating it', () => {
    const { store, project, template, second, started, queue } = fixture();
    queue.setState({ projectId: project.id, state: 'running', templateWorkflowId: template.id });
    const activeId = store.projectQueue(project.id).activeWorkflowId!;
    queue.setState({ projectId: project.id, state: 'off' });
    expect(store.workflow(activeId).state).toBe('paused');
    const result = store.skipQueuedCard({ projectId: project.id, workflowId: activeId, reason: 'User chose another task' });
    expect(result.state).toBe('off');
    expect(result.activeWorkflowId).toBeNull();
    expect(started).toHaveLength(1);
    expect(store.nextQueueCard(project.id)?.id).toBe(second.id);
    store.close();
  });
});
