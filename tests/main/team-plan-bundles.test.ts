import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { cardRunGate } from '../../src/main/parallel-runs';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace,
  revokeTeamMember } from '../../src/main/team-workspace';
import type { TeamPlanBundleInput, TeamPlanBundlePreview, TeamPlanBundleResult } from
  '../../src/shared/team-whiteboard';

it('accepts one member bundle as two cards and only the explicitly selected dependency', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-bundle-'));
  let store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic bundle', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team',
    projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const admin = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  let server = new TeamCoordinatorHttp(store);
  try {
    let base = await server.start();
    const path = (suffix: string) => `${base}/v1/projects/${project.id}/${suffix}`;
    const post = (credential: string, suffix: string, payload: object) => fetch(path(suffix), {
      method: 'POST', headers: { Authorization: `Bearer ${credential}`,
        'Content-Type': 'application/json' }, body: JSON.stringify(payload),
    });
    const createNode = async (title: string) => {
      const result = await post(editor.credential, 'whiteboard/mutations', {
        mutationId: randomUUID(), operation: { kind: 'create-node', title,
          description: `${title} description`, x: 20, y: 30, shape: 'card' },
      });
      expect(result.status).toBe(200);
      return (await result.json() as { node: { id: string } }).node.id;
    };
    const sourceNodeId = await createNode('First task');
    const targetNodeId = await createNode('Second task');
    const edgeResult = await post(editor.credential, 'whiteboard/mutations', {
      mutationId: randomUUID(), operation: { kind: 'create-edge', sourceId: sourceNodeId,
        targetId: targetNodeId, label: 'Discuss connection' },
    });
    expect(edgeResult.status).toBe(200);
    const edgeId = (await edgeResult.json() as { edge: { id: string } }).edge.id;
    const selected: TeamPlanBundleInput = { sourceNodeId, targetNodeId, edgeId,
      sourceColumnId: columnId, targetColumnId: columnId, dependency: 'source-before-target' };
    const connection = (credential: string, memberId: string) => {
      const source = { get: async () => ({ coordinatorUrl: base, credential, memberId }) } as unknown as TeamConnectionStore;
      return new TeamRemoteClient(source, {} as TeamJoinAttemptStore);
    };
    const editorClient = connection(editor.credential, editor.member.id);
    const adminClient = connection(admin.credential, admin.member.id);
    const preview = await editorClient.previewTeamPlanBundle({
      workspaceId: owner.workspaceId, projectId: project.id, ...selected });
    expect(preview).toMatchObject({ source: { title: 'First task', revision: 0 },
      target: { title: 'Second task', revision: 0 }, edge: { id: edgeId, revision: 0 } });
    const mutationId = randomUUID();
    const requestInput = { workspaceId: owner.workspaceId, projectId: project.id,
      ...selected, previewToken: preview.previewToken, mutationId };
    expect((await post(viewer.credential, 'plan-bundles', requestInput)).status).toBe(403);
    expect((await post(editor.credential, 'plan-bundles/accept', requestInput)).status).toBe(403);
    const submitted = await editorClient.submitTeamPlanBundle(requestInput);
    expect(submitted).toMatchObject({ repeated: false, request: { status: 'pending',
      sourceCardId: null, targetCardId: null, requesterId: editor.member.id } });
    expect((await editorClient.submitTeamPlanBundle(requestInput))).toMatchObject({
      repeated: true, request: { id: submitted.request.id } });
    expect((await post(editor.credential, 'plan-bundles',
      { ...requestInput, dependency: 'none' })).status).toBe(400);
    expect((await adminClient.listTeamPlanBundles({ workspaceId: owner.workspaceId,
      projectId: project.id })).map((item) => item.id)).toContain(submitted.request.id);
    const singlePreview = await adminClient.previewPlanRequest({ workspaceId: owner.workspaceId,
      projectId: project.id, nodeId: sourceNodeId, targetColumnId: columnId });
    expect((await post(admin.credential, 'plan-requests', { nodeId: sourceNodeId,
      targetColumnId: columnId, sourceRevision: singlePreview.sourceRevision,
      previewToken: singlePreview.previewToken, mutationId: randomUUID() })).status).toBe(400);
    const decision = { workspaceId: owner.workspaceId, projectId: project.id,
      requestId: submitted.request.id, decision: 'approve' as const, reason: '', mutationId: randomUUID() };
    expect((await post(editor.credential, `plan-bundles/${submitted.request.id}/decision`, decision))
      .status).toBe(403);
    const approved = await adminClient.decideTeamPlanBundle(decision);
    expect(approved).toMatchObject({ repeated: false, request: { status: 'approved' } });
    const sourceCardId = approved.request.sourceCardId!;
    const targetCardId = approved.request.targetCardId!;
    expect(sourceCardId).not.toBe(targetCardId);
    expect(store.card(sourceCardId).title).toBe('First task');
    expect(store.card(targetCardId).title).toBe('Second task');
    expect((store.db.prepare('SELECT card_id AS cardId, plan_state AS planState FROM whiteboard_nodes WHERE id = ?')
      .get(sourceNodeId) as object)).toMatchObject({ cardId: sourceCardId, planState: 'accepted' });
    expect((store.db.prepare('SELECT plan_state AS planState FROM whiteboard_edges WHERE id = ?')
      .get(edgeId) as object)).toMatchObject({ planState: 'accepted' });
    for (const operation of [
      { kind: 'update-edge', id: edgeId, expectedRevision: 1, label: 'Changed after approval' },
      { kind: 'delete-edge', id: edgeId, expectedRevision: 1 },
      { kind: 'delete-node', id: sourceNodeId, expectedRevision: 1 },
    ]) {
      expect((await post(editor.credential, 'whiteboard/mutations',
        { mutationId: randomUUID(), operation })).status).toBe(403);
    }
    expect(store.db.prepare('SELECT edge_id AS edgeId, child_card_id AS child, prerequisite_card_id AS prerequisite FROM whiteboard_edge_dependencies')
      .all()).toEqual([{ edgeId, child: targetCardId, prerequisite: sourceCardId }]);
    expect(cardRunGate(store, targetCardId).dependencies).toMatchObject([
      { prerequisiteCardId: sourceCardId, source: 'whiteboard', status: 'blocked' },
    ]);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count).toBe(0);
    expect(await adminClient.decideTeamPlanBundle(decision)).toMatchObject({
      repeated: true, request: { sourceCardId, targetCardId } });
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    await server.close();
    store.close();
    store = new StudioStore(join(root, 'studio.sqlite'));
    server = new TeamCoordinatorHttp(store);
    base = await server.start();
    expect((await adminClient.listTeamPlanBundles({ workspaceId: owner.workspaceId,
      projectId: project.id })).find((item) => item.id === submitted.request.id))
      .toMatchObject({ status: 'approved', sourceCardId, targetCardId });
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects stale bundles atomically and lets admins accept a current bundle without a dependency', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-bundle-stale-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic bundle', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team',
    projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const server = new TeamCoordinatorHttp(store);
  try {
    const base = await server.start();
    const post = (credential: string, suffix: string, payload: object) =>
      fetch(`${base}/v1/projects/${project.id}/${suffix}`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) });
    const node = async (title: string) => {
      const result = await post(editor.credential, 'whiteboard/mutations', {
        mutationId: randomUUID(), operation: { kind: 'create-node', title, x: 0, y: 0, shape: 'step' },
      });
      expect(result.status).toBe(200);
      return (await result.json() as { node: { id: string } }).node.id;
    };
    const sourceNodeId = await node('Source');
    const targetNodeId = await node('Target');
    const edge = await post(editor.credential, 'whiteboard/mutations', {
      mutationId: randomUUID(), operation: { kind: 'create-edge', sourceId: sourceNodeId, targetId: targetNodeId },
    });
    expect(edge.status).toBe(200);
    const edgeId = (await edge.json() as { edge: { id: string } }).edge.id;
    const selected: TeamPlanBundleInput = { sourceNodeId, targetNodeId, edgeId,
      sourceColumnId: columnId, targetColumnId: columnId, dependency: 'none' };
    const previewResponse = await post(editor.credential, 'plan-bundles/preview', selected);
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as TeamPlanBundlePreview;
    const mutationId = randomUUID();
    const acceptInput = { ...selected, previewToken: preview.previewToken, mutationId };
    expect((await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'update-node', id: sourceNodeId, expectedRevision: 0, title: 'Changed' } })).status).toBe(200);
    expect((await post(owner.credential, 'plan-bundles/accept', acceptInput)).status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(0);
    const fresh = await (await post(owner.credential, 'plan-bundles/preview', selected)).json() as TeamPlanBundlePreview;
    const directInput = { ...selected, previewToken: fresh.previewToken, mutationId: randomUUID() };
    const acceptedResponse = await post(owner.credential, 'plan-bundles/accept', directInput);
    expect(acceptedResponse.status).toBe(200);
    const accepted = await acceptedResponse.json() as TeamPlanBundleResult;
    expect(accepted.request).toMatchObject({ status: 'approved', sourceCardId: expect.any(String),
      targetCardId: expect.any(String) });
    expect(store.db.prepare('SELECT * FROM card_run_dependencies').all()).toHaveLength(0);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    const repeated = await (await post(owner.credential, 'plan-bundles/accept', directInput)).json() as TeamPlanBundleResult;
    expect(repeated).toMatchObject({ repeated: true,
      request: { id: accepted.request.id } });

    const freshSource = await node('Pending source');
    const freshTarget = await node('Pending target');
    const freshEdge = await post(editor.credential, 'whiteboard/mutations', {
      mutationId: randomUUID(), operation: { kind: 'create-edge', sourceId: freshSource, targetId: freshTarget },
    });
    expect(freshEdge.status).toBe(200);
    const freshEdgeId = (await freshEdge.json() as { edge: { id: string } }).edge.id;
    const temporaryColumn = store.createColumn({ projectId: project.id, name: 'Temporary destination' });
    const pendingInput: TeamPlanBundleInput = { sourceNodeId: freshSource, targetNodeId: freshTarget,
      edgeId: freshEdgeId, sourceColumnId: temporaryColumn.id, targetColumnId: columnId,
      dependency: 'target-before-source' };
    const pendingPreview = await (await post(editor.credential, 'plan-bundles/preview', pendingInput))
      .json() as TeamPlanBundlePreview;
    const pending = await (await post(editor.credential, 'plan-bundles', { ...pendingInput,
      previewToken: pendingPreview.previewToken, mutationId: randomUUID() }))
      .json() as TeamPlanBundleResult;
    const decisionPath = `plan-bundles/${pending.request.id}/decision`;
    const approve = () => post(owner.credential, decisionPath,
      { decision: 'approve', reason: '', mutationId: randomUUID() });
    store.deleteColumn(temporaryColumn.id);
    expect((await approve()).status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    expect((await post(owner.credential, decisionPath, { decision: 'reject', reason: 'Column removed',
      mutationId: randomUUID() })).status).toBe(200);

    const proposeFreshPair = async () => {
      const sourceNodeId = await node('Another source');
      const targetNodeId = await node('Another target');
      const createdEdge = await post(editor.credential, 'whiteboard/mutations', {
        mutationId: randomUUID(), operation: { kind: 'create-edge', sourceId: sourceNodeId, targetId: targetNodeId },
      });
      expect(createdEdge.status).toBe(200);
      const edgeId = (await createdEdge.json() as { edge: { id: string } }).edge.id;
      const input: TeamPlanBundleInput = { sourceNodeId, targetNodeId, edgeId,
        sourceColumnId: columnId, targetColumnId: columnId, dependency: 'none' };
      const preview = await (await post(editor.credential, 'plan-bundles/preview', input))
        .json() as TeamPlanBundlePreview;
      const response = await post(editor.credential, 'plan-bundles', { ...input,
        previewToken: preview.previewToken, mutationId: randomUUID() });
      expect(response.status).toBe(200);
      const request = await response.json() as TeamPlanBundleResult;
      return { edgeId, requestId: request.request.id };
    };
    const staleEdge = await proposeFreshPair();
    expect((await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'update-edge', id: staleEdge.edgeId, expectedRevision: 0, label: 'New direction' } }))
      .status).toBe(200);
    expect((await post(owner.credential, `plan-bundles/${staleEdge.requestId}/decision`,
      { decision: 'approve', reason: '', mutationId: randomUUID() })).status).toBe(409);
    expect((await post(owner.credential, `plan-bundles/${staleEdge.requestId}/decision`,
      { decision: 'reject', reason: 'Edge changed', mutationId: randomUUID() })).status).toBe(200);

    const revoked = await proposeFreshPair();
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect((await post(owner.credential, `plan-bundles/${revoked.requestId}/decision`,
      { decision: 'approve', reason: '', mutationId: randomUUID() })).status).toBe(409);
    expect((await post(owner.credential, `plan-bundles/${revoked.requestId}/decision`,
      { decision: 'reject', reason: 'Requester left', mutationId: randomUUID() })).status).toBe(200);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    expect(() => store.db.prepare('DELETE FROM projects WHERE id = ?').run(project.id)).not.toThrow();
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
