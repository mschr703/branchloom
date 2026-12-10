import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import type { TeamPlanBundlePreview, TeamPlanBundleResult } from '../../src/shared/team-whiteboard';

it('links a member bundle to one existing card through admin approval without changing the card', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-bundle-link-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const project = store.createProject({ name: 'Bundle link', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const existing = store.createCard({ projectId: project.id, columnId, title: 'Canonical title',
    description: 'Private canonical description' });
  mkdirSync(join(root, 'other'));
  const other = store.createProject({ name: 'Other', path: join(root, 'other') });
  const foreign = store.createCard({ projectId: other.id, columnId: store.snapshot(other.id).columns[0]!.id,
    title: 'Foreign task' });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
  const editor = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
  const viewer = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
  const server = new TeamCoordinatorHttp(store);
  try {
    const base = await server.start();
    const post = (credential: string, suffix: string, payload: object) =>
      fetch(`${base}/v1/projects/${project.id}/${suffix}`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(payload) });
    const node = async (title: string) => {
      const response = await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
        operation: { kind: 'create-node', title, description: `${title} plan`, x: 12, y: 30, shape: 'card' } });
      expect(response.status).toBe(200);
      return (await response.json() as { node: { id: string } }).node.id;
    };
    const sourceNodeId = await node('Source draft');
    const targetNodeId = await node('New task');
    const edgeResponse = await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'create-edge', sourceId: sourceNodeId, targetId: targetNodeId } });
    expect(edgeResponse.status).toBe(200);
    const edgeId = (await edgeResponse.json() as { edge: { id: string } }).edge.id;
    const selected = { sourceNodeId, targetNodeId, edgeId, sourceColumnId: columnId,
      targetColumnId: columnId, sourceExistingCardId: existing.id, dependency: 'none' };

    expect((await post(editor.credential, 'plan-bundles/preview', {
      ...selected, sourceExistingCardId: foreign.id })).status).toBeGreaterThanOrEqual(400);
    expect((await post(editor.credential, 'plan-bundles/preview', {
      ...selected, dependency: 'source-before-target' })).status).toBe(400);
    const previewResponse = await post(editor.credential, 'plan-bundles/preview', selected);
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as TeamPlanBundlePreview;
    expect(preview.source).toMatchObject({ cardId: existing.id, cardTitle: 'Canonical title',
      title: 'Source draft', description: 'Source draft plan' });
    expect(preview.target.cardId).toBeUndefined();
    expect(JSON.stringify(preview)).not.toContain('Private canonical description');
    const request = { ...selected, previewToken: preview.previewToken, mutationId: randomUUID() };
    expect((await post(viewer.credential, 'plan-bundles', request)).status).toBe(403);
    expect((await post(editor.credential, 'plan-bundles/accept', request)).status).toBe(403);
    const submittedResponse = await post(editor.credential, 'plan-bundles', request);
    expect(submittedResponse.status).toBe(200);
    const submitted = await submittedResponse.json() as TeamPlanBundleResult;
    expect(submitted.request.status).toBe('pending');
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);

    // The host binds the accepted preview to the private card revision too.
    store.updateCard({ id: existing.id, description: 'Updated private description' });
    const stale = await post(owner.credential, `plan-bundles/${submitted.request.id}/decision`, {
      decision: 'approve', reason: '', mutationId: randomUUID() });
    expect(stale.status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);
    expect((store.db.prepare('SELECT plan_state AS state FROM whiteboard_nodes WHERE id = ?')
      .get(sourceNodeId) as { state: string }).state).toBe('draft');
    expect((await post(owner.credential, `plan-bundles/${submitted.request.id}/decision`, {
      decision: 'reject', reason: 'Card changed', mutationId: randomUUID() })).status).toBe(200);

    const freshPreview = await (await post(editor.credential, 'plan-bundles/preview', selected))
      .json() as TeamPlanBundlePreview;
    const freshSubmission = await (await post(editor.credential, 'plan-bundles', {
      ...selected, previewToken: freshPreview.previewToken, mutationId: randomUUID() }))
      .json() as TeamPlanBundleResult;
    const decision = { decision: 'approve', reason: '', mutationId: randomUUID() };
    const decisionPath = `plan-bundles/${freshSubmission.request.id}/decision`;
    const approvedResponse = await post(owner.credential, decisionPath, decision);
    expect(approvedResponse.status).toBe(200);
    const approved = await approvedResponse.json() as TeamPlanBundleResult;
    expect(approved.request.sourceCardId).toBe(existing.id);
    expect(approved.request.targetCardId).not.toBe(existing.id);
    expect(store.card(existing.id)).toMatchObject({ title: 'Canonical title',
      description: 'Updated private description', columnId });
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    expect((store.db.prepare('SELECT card_id AS cardId, plan_state AS state FROM whiteboard_nodes WHERE id = ?')
      .get(sourceNodeId) as object)).toMatchObject({ cardId: existing.id, state: 'accepted' });
    expect(store.db.prepare('SELECT * FROM card_run_dependencies').all()).toHaveLength(0);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count).toBe(0);
    const repeated = await (await post(owner.credential, decisionPath, decision)).json() as TeamPlanBundleResult;
    expect(repeated).toMatchObject({ repeated: true, request: { sourceCardId: existing.id,
      targetCardId: approved.request.targetCardId } });

    const secondSource = await node('Another source');
    const secondTarget = await node('Another target');
    const secondEdge = await post(editor.credential, 'whiteboard/mutations', { mutationId: randomUUID(),
      operation: { kind: 'create-edge', sourceId: secondSource, targetId: secondTarget } });
    expect(secondEdge.status).toBe(200);
    const secondEdgeId = (await secondEdge.json() as { edge: { id: string } }).edge.id;
    const both = { sourceNodeId: secondSource, targetNodeId: secondTarget, edgeId: secondEdgeId,
      sourceColumnId: columnId, targetColumnId: columnId, sourceExistingCardId: existing.id,
      targetExistingCardId: approved.request.targetCardId!, dependency: 'none' };
    expect((await post(owner.credential, 'plan-bundles/preview', {
      ...both, targetExistingCardId: existing.id })).status).toBe(400);
    const bothPreview = await (await post(owner.credential, 'plan-bundles/preview', both))
      .json() as TeamPlanBundlePreview;
    const bothResponse = await post(owner.credential, 'plan-bundles/accept', {
      ...both, previewToken: bothPreview.previewToken, mutationId: randomUUID() });
    expect(bothResponse.status).toBe(200);
    const bothResult = await bothResponse.json() as TeamPlanBundleResult;
    expect(bothResult.request).toMatchObject({ sourceCardId: existing.id,
      targetCardId: approved.request.targetCardId });
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(2);
    expect(store.card(existing.id).description).toBe('Updated private description');
    expect(store.db.prepare('SELECT * FROM card_run_dependencies').all()).toHaveLength(0);
  } finally { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); }
});
