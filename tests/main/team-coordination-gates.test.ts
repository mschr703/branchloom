import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { cardFingerprint, queueUnreviewedIntegrationAuthorized, setIntegrationPolicy } from '../../src/main/integration-queue';
import { approveCardDependency, cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { queueOutlook } from '../../src/main/queue-outlook';
import { StudioStore } from '../../src/main/store';
import { coordinationForCard, postLocalCoordination, readLocalCoordination, recordTeamCoordinationLaunch, saveTeamCoordination } from '../../src/main/team-coordination';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { WorkflowEngine } from '../../src/main/workflows';
import { WAITING_FOR_CARDS } from '../../src/shared/queue-cards';
import type { Session } from '../../src/shared/types';

function fixture(postCheck?: () => Promise<void>) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-coordination-gates-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const projectId = store.createProject({ name: 'Synthetic', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic', projectId, ownerName: 'Owner' });
  const columns = store.snapshot(projectId).columns;
  const card = (title: string, index = 1) => store.createCard({ title, projectId, columnId: columns[index]!.id });
  const target = card('Client', 0), peer = card('Service'), other = card('Other', 0), dependent = card('Dependent');
  const agentId = store.agents().find((agent) => agent.kind === 'codex')!.id;
  const scope = { projectId, workspaceId: owner.workspaceId };
  const save = { ...scope, credential: owner.credential, cardId: target.id, cardIds: [target.id, peer.id],
    agreement: 'Use JSON.', groupId: null, expectedRevision: 0 };
  const group = saveTeamCoordination(store, save).group!;
  const update = { ...save, groupId: group.id, expectedRevision: group.revision };
  const start = (cardId: string) => {
    const tree = store.cardWorktree(cardId) ?? store.saveCardWorktree({ projectId, cardId, sourceRoot: root,
      path: join(root, cardId), branch: 'test-' + cardId });
    const session = reserveCardSession(store, { cardId, agentId, worktreePath: tree.path });
    recordTeamCoordinationLaunch(store, cardId, session.id, coordinationForCard(store, cardId));
    return session;
  };
  const started: Session[] = [];
  const engine = new WorkflowEngine(store, { start: (input: { cardId: string }) => {
    const session = start(input.cardId);
    started.push(session);
    return session;
  } } as unknown as SessionRunner);
  const queue = new ProjectQueueEngine(store, engine, () => true, postCheck);
  if (postCheck) {
    writeFileSync(join(root, 'package.json'), JSON.stringify({ scripts: { verify: 'node -e "process.exit(0)"' } }));
    setIntegrationTestScript(store, { projectId, scriptName: 'verify' });
    store.setQueueAutoTest({ projectId, enabled: true, confirm: true });
  }
  const workflow = (cardIds: string[], manualLast = false) => store.createWorkflow({ projectId, name: 'Build', cardIds, steps: [{
    id: 'build', columnId: columns[2]!.id, agentId, parallel: cardIds.length > 1, useWorktree: true, requireApproval: false,
  }, ...(manualLast ? [{ id: 'manual', columnId: columns[3]!.id, agentId: null, requireApproval: false }] : [])] });
  const startQueue = () => queue.setState({ projectId, state: 'running', templateWorkflowId: workflow([card('Template').id]).id });
  const finish = (session: Session) => {
    const finished = store.finishSession(session.id, 'exited', 0);
    engine.onSessionFinished(finished, DONE_MARKER);
    return finished;
  };
  const message = (session: Session, replyTo?: string) => postLocalCoordination(store, {
    ...scope, groupId: group.id, revision: group.revision, runId: session.id, cardId: session.cardId,
    mutationId: randomUUID(), kind: replyTo ? 'answer' : 'question', replyTo, text: replyTo ? 'Use id.' : 'Which field?',
  }).messages.at(-1)!;
  const read = (session: Session) => readLocalCoordination(store, {
    ...scope, groupId: group.id, revision: group.revision, runId: session.id, cardId: session.cardId,
  });
  return { store, engine, queue, projectId, target, peer, other, dependent, workflow, startQueue, started, start, finish, message, read, update,
    close: () => { queue.dispose(); store.close(); rmSync(root, { force: true, recursive: true }); } };
}

it.each(['own', 'peer'])('pauses the workflow and queue for an open %s question despite exit 0 and a final marker', (source) => {
  const f = fixture();
  try {
    const flowId = f.startQueue().activeWorkflowId!;
    const writer = f.started[0]!;
    const author = source === 'own' ? writer : f.start(f.peer.id);
    f.message(author);
    if (author !== writer) f.store.finishSession(author.id, 'exited', 0);
    f.queue.onSessionFinished(f.finish(writer));
    expect(f.store.workflow(flowId)).toMatchObject({ state: 'paused', pauseReason: 'review', currentStep: 0 });
    expect(f.store.workflowProgress(flowId, 0)[0]).toMatchObject({ state: 'needs_review', sessionId: writer.id });
    expect(f.store.projectQueue(f.projectId)).toMatchObject({ state: 'paused', completedCount: 0,
      pauseReason: expect.stringContaining('Fragen') });
    expect(f.started).toHaveLength(1);
  } finally { f.close(); }
});

it('allows an answered question but invalidates automatic dependency evidence after a new peer question', () => {
  const f = fixture();
  try {
    setCardRunDependencies(f.store, { cardId: f.dependent.id, prerequisiteCardIds: [f.target.id] });
    const flow = f.workflow([f.target.id]);
    f.engine.setState({ id: flow.id, state: 'running' });
    const writer = f.started[0]!, peer = f.start(f.peer.id);
    f.message(peer, f.message(writer).id);
    f.read(writer);
    f.finish(writer);
    expect(f.store.workflow(flow.id).state).toBe('done');
    expect(cardRunGate(f.store, f.dependent.id).dependency?.status).toBe('workflow');
    f.message(peer);
    expect(cardRunGate(f.store, f.dependent.id).dependency?.status).toBe('blocked');
  } finally { f.close(); }
});

it('rechecks the first completed card before the last parallel card advances the entire step', () => {
  const f = fixture();
  try {
    const flow = f.workflow([f.target.id, f.other.id]);
    f.engine.setState({ id: flow.id, state: 'running' });
    f.finish(f.started[0]!);
    expect(f.store.workflowProgress(flow.id, 0)[0]?.state).toBe('complete');
    f.message(f.start(f.peer.id));
    f.finish(f.started[1]!);
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', pauseReason: 'review', currentStep: 0 });
    expect(f.store.workflowProgress(flow.id, 0).map((row) => row.state)).toEqual(['needs_review', 'complete']);
  } finally { f.close(); }
});

it('rechecks the claimed session after an asynchronous test even if a newer direct run has the current binding', async () => {
  let release!: () => void;
  const postCheck = vi.fn(() => new Promise<void>((resolve) => { release = resolve; }));
  const f = fixture(postCheck);
  try {
    f.startQueue();
    const completed = f.finish(f.started[0]!);
    f.queue.onSessionFinished(completed);
    expect(postCheck).toHaveBeenCalledOnce();
    saveTeamCoordination(f.store, { ...f.update, agreement: 'Use XML.' });
    f.store.finishSession(f.start(f.target.id).id, 'exited', 0);
    release();
    await vi.waitFor(() => expect(f.store.projectQueue(f.projectId)).toMatchObject({ state: 'paused', activeWorkflowId: null,
      pauseReason: expect.stringContaining('geändert') }));
    expect(f.started).toHaveLength(1);
    f.queue.setState({ projectId: f.projectId, state: 'running' });
    expect(f.started.map((session) => session.cardId)).toEqual([f.target.id, f.other.id]);
  } finally { f.close(); }
});

it('does not silently approve a result if the group was detached during exit capture', () => {
  const f = fixture();
  try {
    const flow = f.workflow([f.target.id]);
    f.engine.setState({ id: flow.id, state: 'running' });
    const finished = f.store.finishSession(f.started[0]!.id, 'exited', 0);
    saveTeamCoordination(f.store, { ...f.update, remove: true, agreement: '', cardIds: [] });
    f.engine.onSessionFinished(finished, DONE_MARKER);
    expect(f.store.workflow(flow.id)).toMatchObject({ state: 'paused', pauseReason: 'review',
      startError: { message: expect.stringContaining('getrennt') } });
  } finally { f.close(); }
});

it('keeps a final manual step waiting when a peer asks a question after the agent finished', () => {
  const f = fixture();
  try {
    const flow = f.workflow([f.target.id], true);
    const resume = () => f.engine.setState({ id: flow.id, state: 'running' });
    resume();
    f.finish(f.started[0]!);
    expect(f.store.workflow(flow.id).pauseReason).toBe('manual');
    const peer = f.start(f.peer.id);
    const question = f.message(peer);
    f.store.finishSession(peer.id, 'exited', 0);
    expect(resume()).toMatchObject({ state: 'paused', pauseReason: 'manual',
      startError: { message: expect.stringContaining('Fragen') } });
    expect(f.store.workflowProgress(flow.id, 1)[0]?.state).toBe('manual_wait');
    const answer = f.start(f.target.id);
    f.message(answer, question.id);
    f.store.finishSession(answer.id, 'exited', 0);
    expect(resume().state).toBe('done');
    expect(f.store.workflow(flow.id).startError).toBeUndefined();
  } finally { f.close(); }
});

it('does not launch the next automatic step through a blocked manual confirmation', () => {
  const f = fixture();
  try {
    const [manual, automatic] = f.store.snapshot(f.projectId).columns;
    const flow = f.store.createWorkflow({ projectId: f.projectId, name: 'Manual then automatic',
      cardIds: [f.target.id], steps: [
        { id: 'check', columnId: manual!.id, agentId: null, requireApproval: false },
        { id: 'code', columnId: automatic!.id, agentId: f.store.agents()[0]!.id, requireApproval: false },
      ] });
    const resume = () => f.engine.setState({ id: flow.id, state: 'running' });
    expect(resume().pauseReason).toBe('manual');
    const peer = f.start(f.peer.id);
    f.message(peer);
    f.store.finishSession(peer.id, 'exited', 0);
    expect(resume()).toMatchObject({ state: 'paused', currentStep: 0, pauseReason: 'manual' });
    expect(f.started).toHaveLength(0);
    expect(f.store.card(f.target.id).columnId).toBe(manual!.id);
  } finally { f.close(); }
});

it('allows explicit manual confirmation on the new agreement but never reuses the old run for a dependent queue card', () => {
  const f = fixture();
  try {
    setCardRunDependencies(f.store, { cardId: f.other.id, prerequisiteCardIds: [f.target.id] });
    const flow = f.workflow([f.target.id], true);
    const resume = () => f.engine.setState({ id: flow.id, state: 'running' });
    resume();
    f.finish(f.started[0]!);
    saveTeamCoordination(f.store, { ...f.update, agreement: 'Use XML.' });
    expect(resume().state).toBe('done');
    expect(cardRunGate(f.store, f.other.id).dependency?.status).toBe('blocked');
    expect(f.startQueue()).toMatchObject({ state: 'running', activeWorkflowId: null, pauseReason: WAITING_FOR_CARDS });
    expect(queueOutlook(f.store, f.projectId)).toMatchObject({ next: [],
      waiting: { cards: [{ id: f.other.id, waitsFor: [{ title: f.target.title, state: 'open' }] }] } });
    expect(f.store.card(f.other.id).columnId).toBe(f.other.columnId);
    expect(f.started).toHaveLength(1);
  } finally { f.close(); }
});

it('does not revive a former QA approval after a peer question or agreement revision', () => {
  const f = fixture();
  try {
    setCardRunDependencies(f.store, { cardId: f.dependent.id, prerequisiteCardIds: [f.target.id] });
    const finished = f.store.finishSession(f.start(f.target.id).id, 'exited', 0);
    const qaReportId = randomUUID(), stamp = new Date(Date.parse(finished.endedAt!) + 1_000).toISOString();
    f.store.db.prepare(`INSERT INTO card_qa_reports
      (id, card_id, project_id, requested_url, started_at, ended_at, status, diagnostics_json, content_revision)
      SELECT ?, id, project_id, 'http://127.0.0.1:5181/', ?, ?, 'passed', '[]', content_revision FROM cards WHERE id = ?`)
      .run(qaReportId, stamp, stamp, f.target.id);
    const approve = () => approveCardDependency(f.store, { cardId: f.dependent.id, qaReportId, note: 'Checked the service.' });
    expect(approve().dependency?.status).toBe('approved');
    const peer = f.start(f.peer.id);
    f.message(peer);
    f.store.finishSession(peer.id, 'exited', 0);
    const blocked = cardRunGate(f.store, f.dependent.id);
    expect(blocked.dependency).toMatchObject({ status: 'blocked', reports: [] });
    expect(blocked.blockers.join(' ')).toContain('Fragen');
    expect(approve).toThrow('Fragen');
    saveTeamCoordination(f.store, { ...f.update, agreement: 'Use XML.' });
    expect(cardRunGate(f.store, f.dependent.id).dependency?.status).toBe('blocked');
    expect(approve).toThrow('geändert');
  } finally { f.close(); }
});

it('marks all affected parallel cards together without replaying independent work on resume', () => {
  const f = fixture();
  try {
    const flow = f.workflow([f.target.id, f.peer.id, f.other.id]);
    const resume = () => f.engine.setState({ id: flow.id, state: 'running' });
    resume();
    const first = f.finish(f.started[0]!);
    f.finish(f.started[1]!);
    const late = f.start(f.peer.id);
    const question = f.message(late);
    f.store.finishSession(late.id, 'exited', 0);
    f.engine.onSessionFinished(first, DONE_MARKER);
    expect(f.store.workflow(flow.id).state).toBe('running');
    f.finish(f.started[2]!);
    expect(f.store.workflowProgress(flow.id, 0).map((row) => row.state))
      .toEqual(['needs_review', 'needs_review', 'complete']);
    resume();
    expect(f.started.slice(3).map((run) => run.cardId)).toEqual([f.target.id, f.peer.id]);
    f.message(f.started[3]!, question.id);
    f.finish(f.started[3]!);
    f.finish(f.started[4]!);
    expect(f.store.workflow(flow.id).state).toBe('done');
  } finally { f.close(); }
});

it('never lends a queue review to a different successful session on the same card and worktree', () => {
  const f = fixture(async () => {});
  const { store, projectId, target } = f;
  try {
    const reviewer = store.saveAgent({ name: 'Synthetic reviewer', command: 'codex', kind: 'codex', args: [], enabled: true, model: null });
    const writer = store.agents().find((agent) => agent.kind === 'codex' && agent.id !== reviewer.id)!;
    const template = store.createWorkflow({ projectId, name: 'Review', cardIds: [f.other.id], steps: [
      { id: 'build', columnId: target.columnId, agentId: writer.id, useWorktree: true, requireApproval: false },
      { id: 'review', columnId: target.columnId, agentId: reviewer.id, useWorktree: true, requireApproval: false, qualityReview: true },
    ] });
    setIntegrationPolicy(store, { projectId, mode: 'automatic', confirm: true });
    store.setQueueAutoIntegrateUnreviewed({ projectId, enabled: true, confirm: true });
    const flowId = f.queue.setState({ projectId, state: 'running', templateWorkflowId: template.id,
      runUntil: new Date(Date.now() + 120_000).toISOString() }).activeWorkflowId!;
    const built = f.started[0]!;
    store.finishSession(built.id, 'exited', 0);
    store.finishWorkflowCard(built.id, true);
    store.advanceWorkflow(flowId);
    const checked = store.createSession({ cardId: target.id, agentId: reviewer.id, worktreePath: built.worktreePath });
    recordTeamCoordinationLaunch(store, target.id, checked.id, coordinationForCard(store, target.id));
    store.ensureWorkflowProgress(flowId, 1, [target.id]);
    store.beginWorkflowCard(flowId, 1, target.id, checked.id);
    store.finishSession(checked.id, 'exited', 0);
    store.finishWorkflowCard(checked.id, true);
    store.advanceWorkflow(flowId);
    // Seed only the bound review and test receipts. No Git operation or process is needed for the authorization query.
    const stamp = new Date().toISOString();
    const fingerprint = cardFingerprint(store, target.id);
    const activation = store.db.prepare('SELECT activation_id AS id FROM queue_runs WHERE workflow_id = ?')
      .get(flowId) as { id: string };
    store.db.prepare(`INSERT INTO queue_agent_reviews (session_id, project_id, card_id, workflow_id, activation_id,
      reviewer_agent_id, source_head, target_head, reviewed_at) VALUES (?, ?, ?, ?, ?, ?, 'src', 'dst', ?)`)
      .run(checked.id, projectId, target.id, flowId, activation.id, reviewer.id, stamp);
    const item = store.db.prepare(`INSERT INTO integration_items (project_id, card_id, repository_key, target_branch,
      source_head, target_head, card_fingerprint, state, created_at, updated_at)
      VALUES (?, ?, 'repo', 'main', 'src', 'dst', ?, 'ready', ?, ?)`).run(projectId, target.id, fingerprint, stamp, stamp);
    store.db.prepare(`INSERT INTO integration_test_runs (item_id, card_id, source_head, target_head, card_fingerprint,
      script_name, script_hash, state, exit_code, output_tail, started_at, ended_at, queue_activation_id)
      SELECT ?, ?, 'src', 'dst', ?, 'verify', auto_test_script_hash, 'passed', 0, '', ?, ?, ? FROM project_queues WHERE project_id = ?`)
      .run(item.lastInsertRowid, target.id, fingerprint, stamp, stamp, activation.id, projectId);
    expect(queueUnreviewedIntegrationAuthorized(store, target.id)).toBe(true);
    store.finishSession(f.start(target.id).id, 'exited', 0);
    expect(queueUnreviewedIntegrationAuthorized(store, target.id)).toBe(false);
  } finally { f.close(); }
});
