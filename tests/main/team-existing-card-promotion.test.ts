import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { TeamPlanRequestResult, TeamWhiteboardPromotionPreview } from '../../src/shared/team-whiteboard';

it('links a reviewed team draft to the same existing card only after admin approval', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-existing-card-'));
  const databasePath = join(root, 'studio.sqlite');
  let store = new StudioStore(databasePath);
  const project = store.createProject({ name: 'Synthetic shared plan', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = store.createCard({ projectId: project.id, columnId, title: 'Canonical task',
    description: 'Card work order remains authoritative' });
  const otherPath = join(root, 'other'); mkdirSync(otherPath);
  const otherProject = store.createProject({ name: 'Other project', path: otherPath });
  const foreignCard = store.createCard({ projectId: otherProject.id,
    columnId: store.snapshot(otherProject.id).columns[0]!.id, title: 'Private other task' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Member');
  let server = new TeamCoordinatorHttp(store);
  try {
    let base = await server.start();
    const post = (credential: string, suffix: string, payload: object) =>
      fetch(`${base}/v1/projects/${project.id}/${suffix}`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) });
    const createNode = async (title: string) => {
      const response = await post(member.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
        operation: { kind: 'create-node', title, description: 'Separate Whiteboard plan text',
          x: 30, y: 40, shape: 'card' } });
      expect(response.status).toBe(200);
      return (await response.json() as { node: { id: string } }).node.id;
    };
    const nodeId = await createNode('Draft task title');
    const choice = { nodeId, targetColumnId: columnId, existingCardId: card.id };
    expect((await post(member.credential, 'plan-requests/preview',
      { ...choice, existingCardId: foreignCard.id })).status).toBe(400);
    const previewResponse = await post(member.credential, 'plan-requests/preview', choice);
    expect(previewResponse.status).toBe(200);
    const previewBody = await previewResponse.text();
    expect(previewBody).not.toContain('Card work order remains authoritative');
    const preview = JSON.parse(previewBody) as TeamWhiteboardPromotionPreview;
    expect(preview).toMatchObject({ nodeId, targetColumnId: columnId, mode: 'link', cardId: card.id,
      cardTitle: card.title,
      columnName: store.column(columnId).name, title: 'Draft task title',
      description: 'Separate Whiteboard plan text', archived: false });
    const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: member.credential, memberId: member.member.id }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore);
    expect(await remote.previewPlanRequest({ workspaceId: owner.workspaceId, projectId: project.id,
      ...choice })).toEqual(preview);
    const request = { ...choice, sourceRevision: preview.sourceRevision,
      previewToken: preview.previewToken, mutationId: randomUUID() };
    expect((await post(member.credential, 'whiteboard/promotions',
      { ...choice, previewToken: preview.previewToken, mutationId: randomUUID() })).status).toBe(403);
    const submitted = await post(member.credential, 'plan-requests', request);
    expect(submitted.status).toBe(200);
    const first = await submitted.json() as TeamPlanRequestResult;
    expect(first.request).toMatchObject({ existingCardId: card.id, cardId: null,
      title: 'Draft task title', description: 'Separate Whiteboard plan text', status: 'pending' });
    expect((await (await post(member.credential, 'plan-requests', request)).json() as TeamPlanRequestResult))
      .toMatchObject({ repeated: true, request: { id: first.request.id } });
    expect((await post(member.credential, 'plan-requests', { ...request, existingCardId: null })).status).toBe(400);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);

    // A changed card invalidates the member's exact preview before any plan change.
    store.updateCard({ id: card.id, title: 'Canonical task changed' });
    const decisionPath = `plan-requests/${first.request.id}/decision`;
    expect((await post(owner.credential, decisionPath,
      { decision: 'approve', reason: '', mutationId: randomUUID() })).status).toBe(409);
    expect((store.db.prepare('SELECT card_id, plan_state FROM whiteboard_nodes WHERE id = ?')
      .get(nodeId) as { card_id: string | null; plan_state: string }))
      .toEqual({ card_id: null, plan_state: 'draft' });
    expect((await post(owner.credential, decisionPath,
      { decision: 'reject', reason: 'Source changed', mutationId: randomUUID() })).status).toBe(200);

    const currentNodeId = await createNode('Second draft');
    const currentChoice = { nodeId: currentNodeId, targetColumnId: columnId, existingCardId: card.id };
    const currentPreview = await (await post(member.credential, 'plan-requests/preview', currentChoice))
      .json() as TeamWhiteboardPromotionPreview;
    const currentRequest = await (await post(member.credential, 'plan-requests', {
      ...currentChoice, sourceRevision: currentPreview.sourceRevision,
      previewToken: currentPreview.previewToken, mutationId: randomUUID() })).json() as TeamPlanRequestResult;
    await server.close(); store.close();
    store = new StudioStore(databasePath); server = new TeamCoordinatorHttp(store); base = await server.start();
    const approved = await post(owner.credential, `plan-requests/${currentRequest.request.id}/decision`,
      { decision: 'approve', reason: '', mutationId: randomUUID() });
    expect(approved.status).toBe(200);
    const result = await approved.json() as TeamPlanRequestResult;
    expect(result.request).toMatchObject({ cardId: card.id, existingCardId: card.id, status: 'approved' });
    expect(store.card(card.id)).toMatchObject({ title: 'Canonical task changed',
      description: 'Card work order remains authoritative' });
    const linked = (store.db.prepare('SELECT card_id, description, plan_state FROM whiteboard_nodes WHERE id = ?')
      .get(currentNodeId) as { card_id: string; description: string; plan_state: string });
    expect(linked).toEqual({ card_id: card.id, description: 'Separate Whiteboard plan text', plan_state: 'accepted' });
    const memberBoard = await remote.whiteboard({ workspaceId: owner.workspaceId, projectId: project.id });
    expect(memberBoard.nodes.find((node) => node.id === currentNodeId)).toMatchObject({
      title: 'Canonical task changed', reference: { kind: 'card', cardId: card.id },
      linkedTask: { cardId: card.id, columnId } });
    expect(JSON.stringify(memberBoard)).not.toContain('Card work order remains authoritative');
    const directNodeId = await createNode('Admin direct link');
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    const directChoice = { nodeId: directNodeId, targetColumnId: columnId, existingCardId: card.id };
    const directPreview = await (await post(owner.credential,
      'whiteboard/promotions/preview', directChoice)).json() as TeamWhiteboardPromotionPreview;
    expect(directPreview).toMatchObject({ mode: 'link', cardId: card.id,
      cardTitle: 'Canonical task changed' });
    const directInput = { ...directChoice, previewToken: directPreview.previewToken, mutationId: randomUUID() };
    const direct = await post(owner.credential, 'whiteboard/promotions', directInput);
    expect(direct.status).toBe(200);
    expect(await direct.json()).toMatchObject({ cardId: card.id, repeated: false });
    expect(await (await post(owner.credential, 'whiteboard/promotions', directInput)).json())
      .toMatchObject({ cardId: card.id, repeated: true });
    expect((await post(owner.credential, 'whiteboard/promotions',
      { ...directInput, existingCardId: null })).status).toBe(400);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count).toBe(0);

    // A pending create request saved by the previous preview format survives an upgrade.
    store.saveProjectQueue({ projectId: project.id, state: 'off', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    const legacyNodeId = await createNode('Pending before upgrade');
    const legacyPreview = await (await post(member.credential, 'plan-requests/preview',
      { nodeId: legacyNodeId, targetColumnId: columnId })).json() as TeamWhiteboardPromotionPreview;
    const legacyFields = { workspaceId: owner.workspaceId, projectId: project.id,
      nodeId: legacyNodeId, sourceRevision: legacyPreview.sourceRevision,
      targetColumnId: columnId, title: legacyPreview.title,
      description: legacyPreview.description, planState: 'draft' };
    const legacyToken = createHash('sha256').update(JSON.stringify(Object.fromEntries(
      Object.entries(legacyFields).sort(([a], [b]) => a.localeCompare(b))))).digest('hex');
    const legacyRequestId = randomUUID();
    store.db.prepare(`INSERT INTO team_plan_requests (id, workspace_id, project_id, node_id,
      source_revision, target_column_id, title, description, preview_token, requester_id,
      request_mutation_id, status, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?)`).run(legacyRequestId,
        owner.workspaceId, project.id, legacyNodeId, legacyPreview.sourceRevision, columnId,
        legacyPreview.title, legacyPreview.description, legacyToken, member.member.id,
        randomUUID(), new Date().toISOString());
    const legacyApproved = await post(owner.credential, `plan-requests/${legacyRequestId}/decision`,
      { decision: 'approve', reason: '', mutationId: randomUUID() });
    expect(legacyApproved.status).toBe(200);
    const legacyResult = await legacyApproved.json() as TeamPlanRequestResult;
    expect(legacyResult.request).toMatchObject({ status: 'approved', existingCardId: null });
    expect(store.card(legacyResult.request.cardId!)).toMatchObject({ title: legacyPreview.title,
      description: legacyPreview.description });

    // The client must not report a forged link receipt as the selected task.
    const ownerRemote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
      credential: owner.credential, memberId: owner.owner.id }) } as unknown as TeamConnectionStore,
      {} as TeamJoinAttemptStore);
    (ownerRemote as unknown as { authenticated: () => Promise<unknown> }).authenticated = async () => ({
      projectId: project.id, nodeId: directNodeId, cardId: foreignCard.id, revision: 1, repeated: false });
    await expect(ownerRemote.acceptWhiteboardPromotion({ workspaceId: owner.workspaceId,
      projectId: project.id, nodeId: directNodeId, targetColumnId: columnId,
      existingCardId: card.id, previewToken: directPreview.previewToken,
      mutationId: randomUUID() })).rejects.toThrow('invalid Whiteboard promotion result');
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
