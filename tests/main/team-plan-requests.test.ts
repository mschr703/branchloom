import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, changeTeamMemberRole, createTeamMemberInvite,
  createTeamWorkspace, revokeTeamMember, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { TeamPlanRequestResult, TeamWhiteboardPromotionPreview } from '../../src/shared/team-whiteboard';

it('binds a whiteboard decision read to the original member and rejects a replaced session', async () => {
  const scope = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID() };
  const saved = { workspaceId: scope.workspaceId, memberId: scope.expectedMemberId,
    coordinatorUrl: 'https://test.invalid', credential: randomUUID() };
  const request = vi.fn<typeof fetch>(async () => Response.json({ requests: [] }));
  const client = new TeamRemoteClient({ get: async () => ({ ...saved }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request);
  await expect(client.listPlanRequests({ ...scope, expectedMemberId: randomUUID() })).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
  expect(request).not.toHaveBeenCalled();
  await expect(client.listPlanRequests(scope)).resolves.toEqual([]);
  expect(request).toHaveBeenCalledWith(saved.coordinatorUrl + '/v1/projects/' + scope.projectId + '/plan-requests',
    expect.objectContaining({ method: 'GET', body: undefined }));
  request.mockImplementationOnce(async () => {
    saved.credential = randomUUID();
    return Response.json({ requests: [] });
  });
  await expect(client.listPlanRequests(scope)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});

it('keeps one member plan request pending until a current admin explicitly approves it', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-approval-'));
  const databasePath = join(root, 'studio.sqlite');
  let store = new StudioStore(databasePath);
  const project = store.createProject({ name: 'Synthetic plan', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const admin = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
  const developer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Developer');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  let server = new TeamCoordinatorHttp(store);
  try {
    let base = await server.start();
    const route = (suffix: string) => `${base}/v1/projects/${project.id}/${suffix}`;
    const post = (key: string, suffix: string, payload: object) => fetch(route(suffix), { method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload) });
    const get = (key: string) => fetch(route('plan-requests'),
      { headers: { Authorization: `Bearer ${key}` } });
    const nodeResponse = await post(editor.credential, 'whiteboard/mutations', {
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Ship a useful feature',
        description: 'Grounded in the shared sketch', x: 20, y: 30, shape: 'card' } });
    expect(nodeResponse.status).toBe(200);
    const nodeId = (await nodeResponse.json() as { node: { id: string } }).node.id;
    expect((await post(viewer.credential, 'plan-requests/preview',
      { nodeId, targetColumnId: columnId })).status).toBe(403);
    const previewResponse = await post(editor.credential, 'plan-requests/preview',
      { nodeId, targetColumnId: columnId });
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as TeamWhiteboardPromotionPreview;
    expect(preview).toMatchObject({ nodeId, sourceRevision: 0,
      title: 'Ship a useful feature', description: 'Grounded in the shared sketch' });
    const requestInput = { nodeId, targetColumnId: columnId, sourceRevision: preview.sourceRevision,
      previewToken: preview.previewToken, mutationId: randomUUID() };
    expect((await post(viewer.credential, 'plan-requests', requestInput)).status).toBe(403);
    const submitted = await post(editor.credential, 'plan-requests', requestInput);
    expect(submitted.status).toBe(200);
    const first = await submitted.json() as TeamPlanRequestResult;
    expect(first.request).toMatchObject({ requestMutationId: requestInput.mutationId,
      nodeId, requesterId: editor.member.id,
      status: 'pending', sourceRevision: 0, title: 'Ship a useful feature' });
    expect(first.repeated).toBe(false);
    const editorRemote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: editor.credential, memberId: editor.member.id }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore);
    expect((await editorRemote.workspace(owner.workspaceId)).projects[0]?.canProposePlan).toBe(true);
    expect(await editorRemote.previewPlanRequest({ workspaceId: owner.workspaceId,
      projectId: project.id, nodeId, targetColumnId: columnId })).toEqual(preview);
    expect(await editorRemote.listPlanRequests({ workspaceId: owner.workspaceId, projectId: project.id }))
      .toMatchObject([{ id: first.request.id, requestMutationId: requestInput.mutationId, status: 'pending' }]);
    const malformedRemote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: editor.credential, memberId: editor.member.id }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore, async () => new Response(JSON.stringify({ requests: [
        { ...first.request, requestMutationId: undefined },
      ] }), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    await expect(malformedRemote.listPlanRequests({ workspaceId: owner.workspaceId, projectId: project.id }))
      .rejects.toThrow('invalid team plan request');
    expect((await (await post(editor.credential, 'plan-requests', requestInput)).json() as TeamPlanRequestResult))
      .toMatchObject({ repeated: true, request: { id: first.request.id } });
    expect((await post(editor.credential, 'plan-requests', { ...requestInput, mutationId: randomUUID() })).status).toBe(409);
    expect((await (await get(editor.credential)).json() as { requests: unknown[] }).requests).toHaveLength(1);
    expect((await (await get(admin.credential)).json() as { requests: unknown[] }).requests).toHaveLength(1);
    expect((await (await get(developer.credential)).json() as { requests: unknown[] }).requests).toHaveLength(0);
    const decision = { decision: 'approve', reason: '', mutationId: randomUUID() };
    const decisionPath = `plan-requests/${first.request.id}/decision`;
    expect((await post(editor.credential, decisionPath, decision)).status).toBe(403);
    setTeamCapabilityGrant(store.db, owner.credential, project.id, editor.member.id, 'accept_plan', true);
    expect((await post(editor.credential, decisionPath, decision)).status).toBe(403);
    const accepted = await post(admin.credential, decisionPath, decision);
    expect(accepted.status).toBe(200);
    const result = await accepted.json() as TeamPlanRequestResult;
    expect(result.request.status).toBe('approved');
    expect(result.request.reason).toBeNull();
    expect(result.request.cardId).toBeTruthy();
    expect(store.card(result.request.cardId!)).toMatchObject({ title: 'Ship a useful feature',
      description: 'Grounded in the shared sketch' });
    expect((await (await post(admin.credential, decisionPath, decision)).json() as TeamPlanRequestResult))
      .toMatchObject({ repeated: true, request: { id: first.request.id, cardId: result.request.cardId } });
    expect((await post(admin.credential, decisionPath,
      { ...decision, mutationId: randomUUID() })).status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count).toBe(0);

    const developerNode = await (await post(developer.credential, 'whiteboard/mutations', {
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Developer proposal',
        x: 100, y: 120, shape: 'step' } })).json() as { node: { id: string } };
    const developerPreview = await (await post(developer.credential, 'plan-requests/preview',
      { nodeId: developerNode.node.id, targetColumnId: columnId })).json() as TeamWhiteboardPromotionPreview;
    expect((await post(developer.credential, 'plan-requests', { nodeId: developerNode.node.id,
      targetColumnId: columnId, sourceRevision: developerPreview.sourceRevision,
      previewToken: developerPreview.previewToken, mutationId: randomUUID() })).status).toBe(200);
    expect((await (await get(developer.credential)).json() as { requests: unknown[] }).requests).toHaveLength(1);

    await server.close();
    store.close();
    store = new StudioStore(databasePath);
    server = new TeamCoordinatorHttp(store);
    base = await server.start();
    expect((await (await get(admin.credential)).json() as { requests: Array<{ id: string; status: string }> }).requests)
      .toEqual(expect.arrayContaining([expect.objectContaining({ id: first.request.id, status: 'approved' })]));
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('rejects stale or revoked approval without a card, while allowing an admin to close the blocked request', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-stale-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic plan', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const admin = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'admin').secret, 'Admin');
  const server = new TeamCoordinatorHttp(store);
  try {
    const base = await server.start();
    const post = (key: string, suffix: string, payload: object) => fetch(`${base}/v1/projects/${project.id}/${suffix}`, {
      method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(payload) });
    const node = await (await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'create-node', title: 'First version', x: 0, y: 0, shape: 'step' } })).json() as
      { node: { id: string } };
    const preview = await (await post(editor.credential, 'plan-requests/preview',
      { nodeId: node.node.id, targetColumnId: columnId })).json() as TeamWhiteboardPromotionPreview;
    const submitted = await (await post(editor.credential, 'plan-requests', {
      nodeId: node.node.id, targetColumnId: columnId, sourceRevision: preview.sourceRevision,
      previewToken: preview.previewToken, mutationId: randomUUID() })).json() as TeamPlanRequestResult;
    expect((await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'update-node', id: node.node.id, expectedRevision: 0, title: 'Changed by colleague' } })).status).toBe(200);
    const path = `plan-requests/${submitted.request.id}/decision`;
    expect((await post(owner.credential, path,
      { decision: 'approve', reason: 'Old snapshot', mutationId: randomUUID() })).status).toBe(409);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect((await post(owner.credential, path,
      { decision: 'approve', reason: 'Requester revoked', mutationId: randomUUID() })).status).toBe(409);
    expect((await post(admin.credential, path,
      { decision: 'reject', reason: '', mutationId: randomUUID() })).status).toBe(400);
    expect((await post(admin.credential, path,
      { decision: 'reject', reason: 'Draft changed and requester left', mutationId: randomUUID() })).status).toBe(200);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(0);
    expect((await post(admin.credential, path,
      { decision: 'approve', reason: 'Too late', mutationId: randomUUID() })).status).toBe(409);
    const demoted = changeTeamMemberRole(store.db, { credential: owner.credential, memberId: admin.member.id,
      role: 'editor', expectedRevision: 0, mutationId: randomUUID() });
    expect(demoted.role).toBe('editor');
    expect((await post(admin.credential, path,
      { decision: 'reject', reason: 'No admin right', mutationId: randomUUID() })).status).toBe(403);
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});

it('does not save a member request when its shown preview changed before the click', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-plan-preview-race-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Synthetic plan', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id,
    ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const colleague = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Colleague');
  const server = new TeamCoordinatorHttp(store);
  try {
    const base = await server.start();
    const post = (credential: string, suffix: string, payload: object) =>
      fetch(`${base}/v1/projects/${project.id}/${suffix}`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) });
    const created = await (await post(editor.credential, 'whiteboard/mutations', {
      mutationId: randomUUID(), operation: { kind: 'create-node', title: 'Reviewed text',
        description: 'First description', x: 0, y: 0, shape: 'card' },
    })).json() as { node: { id: string } };
    const nodeId = created.node.id;
    const preview = await (await post(editor.credential, 'plan-requests/preview',
      { nodeId, targetColumnId: columnId })).json() as TeamWhiteboardPromotionPreview;
    expect(preview).toMatchObject({ title: 'Reviewed text', description: 'First description',
      sourceRevision: 0 });
    expect((await post(colleague.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'update-node', id: nodeId, expectedRevision: 0,
        title: 'Changed before submit', description: 'Second description' } })).status).toBe(200);
    const attempted = { nodeId, targetColumnId: columnId, sourceRevision: preview.sourceRevision,
      previewToken: preview.previewToken, mutationId: randomUUID() };
    expect((await post(editor.credential, 'plan-requests', attempted)).status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_plan_requests WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(0);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(0);
    const fresh = await (await post(editor.credential, 'plan-requests/preview',
      { nodeId, targetColumnId: columnId })).json() as TeamWhiteboardPromotionPreview;
    expect(fresh).toMatchObject({ title: 'Changed before submit', description: 'Second description',
      sourceRevision: 1 });
    expect((await post(editor.credential, 'plan-requests', {
      ...attempted, sourceRevision: fresh.sourceRevision, previewToken: fresh.previewToken,
    })).status).toBe(200);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_plan_requests WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect((await post(editor.credential, 'plan-requests/preview',
      { nodeId, targetColumnId: columnId })).status).toBe(401);
    expect((await post(editor.credential, 'plan-requests', {
      ...attempted, sourceRevision: fresh.sourceRevision, previewToken: fresh.previewToken,
    })).status).toBe(401);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM team_plan_requests WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
