import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { DONE_MARKER, type SessionRunner } from '../../src/main/cli';
import { setIntegrationTestScript } from '../../src/main/integration-evidence';
import { cardRunGate, reserveCardSession, setCardRunDependencies } from '../../src/main/parallel-runs';
import { ProjectQueueEngine } from '../../src/main/queue';
import { StudioStore } from '../../src/main/store';
import { coordinationForCard, postLocalCoordination, recordTeamCoordinationLaunch, saveTeamCoordination } from '../../src/main/team-coordination';
import { createTeamWorkspace } from '../../src/main/team-workspace';
import { WorkflowEngine } from '../../src/main/workflows';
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
  const workflow = (cardIds: string[]) => store.createWorkflow({ projectId, name: 'Build', cardIds, steps: [{
    id: 'build', columnId: columns[2]!.id, agentId, parallel: cardIds.length > 1, useWorktree: true, requireApproval: false,
  }] });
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
  return { store, engine, queue, projectId, target, peer, other, dependent, workflow, startQueue, started, start, finish, message, update,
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
