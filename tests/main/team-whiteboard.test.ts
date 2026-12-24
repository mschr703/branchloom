import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { savedWhiteboardProjectContext } from '../../src/main/whiteboard-card-context';
import { StudioStore } from '../../src/main/store';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';
import { createCardFromWhiteboardEdge, createWhiteboardEdge, createWhiteboardNode } from '../../src/main/whiteboard';
import type { TeamWhiteboardSnapshot } from '../../src/shared/team-whiteboard';

const roots: string[] = [];
afterEach(() => { for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true }); });

it('shares draft geometry across two authenticated clients, survives restart, and excludes drafts from agent context', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-whiteboard-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let server: TeamCoordinatorHttp | null = null;
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const viewer = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Viewer');
    server = new TeamCoordinatorHttp(store);
    let base = await server.start();
    const snapshot = (key: string) => fetch(`${base}/v1/projects/${project.id}/whiteboard`,
      { headers: { Authorization: `Bearer ${key}` } });
    const mutate = (key: string, operation: object, mutationId = randomUUID()) =>
      fetch(`${base}/v1/projects/${project.id}/whiteboard/mutations`, { method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mutationId, operation }) });
    const accepted = createWhiteboardNode(store, { projectId: project.id, title: 'Accepted plan', x: 0, y: 0 });
    const initial = await snapshot(editor.credential);
    expect(initial.status).toBe(200);
    expect((await initial.json() as TeamWhiteboardSnapshot).nodes).toMatchObject([{ id: accepted.id, planState: 'accepted', revision: 0 }]);
    const createId = randomUUID();
    const create = { kind: 'create-node', title: 'Unapproved sketch', description: 'Do not feed to agents', x: 100, y: 50 };
    const createdResponse = await mutate(editor.credential, create, createId);
    expect(createdResponse.status).toBe(200);
    const created = await createdResponse.json() as { node: { id: string; revision: number; planState: string }; repeated: boolean };
    expect(created.node).toMatchObject({ revision: 0, planState: 'draft' });
    expect((await (await mutate(editor.credential, create, createId)).json() as { repeated: boolean; node: { id: string } }))
      .toMatchObject({ repeated: true, node: { id: created.node.id } });
    expect((await mutate(editor.credential, { ...create, title: 'Reused ID' }, createId)).status).toBe(400);
    const other = await snapshot(owner.credential);
    expect((await other.json() as TeamWhiteboardSnapshot).nodes).toMatchObject([
      { id: accepted.id, planState: 'accepted' }, { id: created.node.id, planState: 'draft' },
    ]);
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('Accepted plan');
    expect(savedWhiteboardProjectContext(store, project.id)).not.toContain('Unapproved sketch');
    expect((await mutate(viewer.credential, { kind: 'update-node', id: created.node.id, expectedRevision: 0, x: 120 })).status).toBe(403);
    expect((await mutate(editor.credential, { kind: 'update-node', id: accepted.id, expectedRevision: 0, x: 120 })).status).toBe(403);
    expect((await mutate(editor.credential, { kind: 'update-node', id: created.node.id, expectedRevision: 0, x: 120 })).status).toBe(200);
    expect((await mutate(editor.credential, { kind: 'update-node', id: created.node.id, expectedRevision: 0, x: 130 })).status).toBe(409);
    const clientId = randomUUID();
    const select = () => fetch(`${base}/v1/projects/${project.id}/whiteboard/selection`, { method: 'POST',
      headers: { Authorization: `Bearer ${editor.credential}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId, nodeIds: [created.node.id] }) });
    expect((await select()).status).toBe(409);
    const streamAbort = new AbortController();
    const stream = await fetch(`${base}/v1/projects/${project.id}/whiteboard/events?clientId=${clientId}`, {
      headers: { Authorization: `Bearer ${editor.credential}` }, signal: streamAbort.signal });
    expect(stream.status).toBe(200);
    expect((await select()).status).toBe(200);
    const reader = stream.body!.getReader();
    let text = '';
    const deadline = setTimeout(() => streamAbort.abort(), 8_000);
    try {
      while (!text.includes('event: selection') || !text.includes(created.node.id)) {
        const item = await reader.read();
        if (item.done) break;
        text += new TextDecoder().decode(item.value);
      }
      expect(text).toContain('event: selection');
      expect(text).toContain(created.node.id);
      const before = (store.db.prepare('SELECT revision FROM team_whiteboard_state WHERE project_id = ?')
        .get(project.id) as { revision: number }).revision;
      createWhiteboardNode(store, { projectId: project.id, title: 'Owner-local accepted change', x: 350, y: 0 });
      while (!text.includes(`event: revision\ndata: {"revision":${before + 1}}`)) {
        const item = await reader.read();
        if (item.done) break;
        text += new TextDecoder().decode(item.value);
      }
      expect(text).toContain(`event: revision\ndata: {"revision":${before + 1}}`);
    } finally { clearTimeout(deadline); streamAbort.abort(); await reader.cancel().catch(() => undefined); }
    const draftEdgeResponse = await mutate(editor.credential, { kind: 'create-edge', sourceId: accepted.id, targetId: created.node.id });
    expect(draftEdgeResponse.status).toBe(200);
    const draftEdge = (await draftEdgeResponse.json() as { edge: { id: string; planState: string } }).edge;
    expect(draftEdge.planState).toBe('draft');
    expect(() => createWhiteboardEdge(store, { projectId: project.id, sourceId: accepted.id, targetId: created.node.id })).toThrow('accepted');
    expect(() => createCardFromWhiteboardEdge(store, { projectId: project.id, edgeId: draftEdge.id,
      columnId: store.snapshot(project.id).columns[0]!.id, title: 'Task', description: '' })).toThrow('acceptance');
    expect(savedWhiteboardProjectContext(store, project.id)).not.toContain(draftEdge.id);
    await server.close();
    server = new TeamCoordinatorHttp(store);
    base = await server.start();
    expect((await (await snapshot(viewer.credential)).json() as TeamWhiteboardSnapshot).nodes.find((node) => node.id === created.node.id))
      .toMatchObject({ x: 120, revision: 1, planState: 'draft' });
    revokeTeamMember(store.db, owner.credential, editor.member.id);
    expect((await snapshot(editor.credential)).status).toBe(401);
    expect((await mutate(editor.credential, { kind: 'create-node', title: 'No', x: 0, y: 0 })).status).toBe(401);
  } finally { await server?.close(); store.close(); }
});

it('merges separate fields of one shared draft without overwriting a concurrent field', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-whiteboard-fields-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  try {
    const project = store.createProject({ name: 'Synthetic', path: root });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    const base = await server.start();
    const mutate = (credential: string, operation: object, mutationId = randomUUID()) =>
      fetch(`${base}/v1/projects/${project.id}/whiteboard/mutations`, { method: 'POST',
        headers: { Authorization: `Bearer ${credential}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ mutationId, operation }) });
    const created = await mutate(editor.credential, { kind: 'create-node', title: 'Draft', description: 'Original', x: 100, y: 50 });
    expect(created.status).toBe(200);
    const id = (await created.json() as { node: { id: string } }).node.id;
    const moved = await mutate(editor.credential, { kind: 'update-node', id, expectedRevision: 0,
      x: 220, base: { x: 100 } });
    expect(moved.status).toBe(200);
    const textId = randomUUID();
    const descriptionEdit = { kind: 'update-node', id, expectedRevision: 0,
      description: 'Reviewed together', base: { description: 'Original' } };
    const renamed = await mutate(owner.credential, descriptionEdit, textId);
    expect(renamed.status).toBe(200);
    expect((await renamed.json() as { node: { x: number; description: string; revision: number } }).node)
      .toMatchObject({ x: 220, description: 'Reviewed together', revision: 2 });
    expect((await (await mutate(owner.credential, descriptionEdit, textId)).json() as { repeated: boolean }).repeated).toBe(true);
    expect((await mutate(owner.credential, { kind: 'update-node', id, expectedRevision: 0,
      x: 300, base: { x: 100 } })).status).toBe(409);
    expect((await mutate(owner.credential, { kind: 'update-node', id, expectedRevision: 0, x: 300 })).status).toBe(409);
    expect((await mutate(owner.credential, { kind: 'update-node', id, expectedRevision: 2,
      x: 300, base: { title: 'Draft' } })).status).toBe(400);
    const snapshot = await fetch(`${base}/v1/projects/${project.id}/whiteboard`,
      { headers: { Authorization: `Bearer ${owner.credential}` } });
    expect((await snapshot.json() as TeamWhiteboardSnapshot).nodes.find((node) => node.id === id))
      .toMatchObject({ title: 'Draft', description: 'Reviewed together', x: 220, revision: 2 });
    expect(store.snapshot(project.id).cards).toHaveLength(0);
  } finally { await server.close(); store.close(); }
});

it('removes a linked project and its Whiteboard state without trigger FK failures', () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-whiteboard-delete-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  try {
    const project = store.createProject({ name: 'Disposable', path: root });
    createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const first = createWhiteboardNode(store, { projectId: project.id, title: 'First', x: 0, y: 0 });
    const second = createWhiteboardNode(store, { projectId: project.id, title: 'Second', x: 200, y: 0 });
    createWhiteboardEdge(store, { projectId: project.id, sourceId: first.id, targetId: second.id });
    expect(() => store.db.prepare('DELETE FROM projects WHERE id = ?').run(project.id)).not.toThrow();
    expect(store.db.prepare('SELECT 1 FROM team_whiteboard_state WHERE project_id = ?').get(project.id)).toBeUndefined();
  } finally { store.close(); }
});

it('parses a bounded busy-team selection event above the former 32 KiB limit', async () => {
  const projectId = randomUUID();
  const clientId = randomUUID();
  const nodes = Array.from({ length: 20 }, () => randomUUID());
  const members = Array.from({ length: 100 }, (_, index) => ({ memberId: randomUUID(),
    clientId: randomUUID(), displayName: `Member ${index}`, nodeIds: nodes }));
  const frame = `event: selection\ndata: ${JSON.stringify({ members })}\n\n`;
  expect(frame.length).toBeGreaterThan(32_000);
  expect(frame.length).toBeLessThan(128 * 1024);
  const credential = 'a'.repeat(43);
  const connection = { coordinatorUrl: 'http://127.0.0.1:12345', credential };
  const controller = new AbortController();
  const received: unknown[] = [];
  const request = async () => new Response(new ReadableStream<Uint8Array>({
    start(stream) { stream.enqueue(new TextEncoder().encode(frame)); },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  const client = new TeamRemoteClient({ get: async () => connection } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request as typeof fetch);
  await client.streamWhiteboard({ workspaceId: randomUUID(), projectId, clientId }, (event) => {
    received.push(event);
    controller.abort();
  }, controller.signal);
  expect(received).toEqual([{ type: 'selection', members }]);
});

it('reads who moved a box, and leaves out what it cannot check', async () => {
  const projectId = randomUUID(), clientId = randomUUID();
  const moved = { nodeId: randomUUID(), memberId: randomUUID(), displayName: 'Ben', x: 40, y: -500 };
  const frames = [moved, undefined, null, 'Ben', { ...moved, nodeId: 'box' }, { ...moved, memberId: 7 }, { ...moved, displayName: '' }, { ...moved, displayName: 'B'.repeat(500) },
    { ...moved, x: '40' }, { ...moved, y: null }, { ...moved, extra: 'ignored' }]
    .map((move, revision) => `event: revision\ndata: ${JSON.stringify({ revision, moved: move })}\n\n`);
  const controller = new AbortController();
  const received: unknown[] = [];
  const request = async () => new Response(new ReadableStream<Uint8Array>({
    start(stream) { stream.enqueue(new TextEncoder().encode(frames.join(''))); },
  }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
  const client = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: 'http://127.0.0.1:12345', credential: 'a'.repeat(43) }) } as unknown as TeamConnectionStore,
    {} as TeamJoinAttemptStore, request as typeof fetch);
  await client.streamWhiteboard({ workspaceId: randomUUID(), projectId, clientId }, (event) => {
    received.push(event);
    if (received.length === frames.length) controller.abort();
  }, controller.signal);
  expect(received).toEqual(frames.map((_, revision) => ({ type: 'revision', revision, ...([0, 10].includes(revision) && { moved }) })));
});

it('promotes only an admin-confirmed exact draft preview to one task without launching an agent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-promotion-'));
  roots.push(root);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  let server: TeamCoordinatorHttp | null = null;
  try {
    const project = store.createProject({ name: 'Plan', path: root });
    const destination = store.snapshot(project.id).columns[0]!;
    const column = store.createColumn({ projectId: project.id, name: 'Draft approvals' });
    const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId: project.id, ownerName: 'Owner' });
    const editor = acceptTeamMemberInvite(store.db,
      createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'editor').secret, 'Editor');
    server = new TeamCoordinatorHttp(store);
    const base = await server.start();
    const endpoint = (suffix: string) => `${base}/v1/projects/${project.id}/whiteboard/${suffix}`;
    const post = (key: string, suffix: string, payload: object) => fetch(endpoint(suffix), { method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
    const draft = await post(editor.credential, 'mutations', { mutationId: randomUUID(),
      operation: { kind: 'create-node', title: 'Publish this task', description: 'Explicit task', x: 0, y: 0, shape: 'card' } });
    expect(draft.status).toBe(200);
    const nodeId = (await draft.json() as { node: { id: string } }).node.id;
    const previewInput = { nodeId, targetColumnId: column.id };
    expect((await post(editor.credential, 'promotions/preview', previewInput)).status).toBe(403);
    setTeamCapabilityGrant(store.db, owner.credential, project.id, editor.member.id, 'accept_plan', true);
    expect((await post(editor.credential, 'promotions/preview', previewInput)).status).toBe(403);
    const previewResponse = await post(owner.credential, 'promotions/preview', previewInput);
    expect(previewResponse.status).toBe(200);
    const preview = await previewResponse.json() as { previewToken: string; sourceRevision: number;
      title: string; description: string };
    expect(preview).toMatchObject({ title: 'Publish this task', description: 'Explicit task', sourceRevision: 0 });
    const mutationId = randomUUID();
    const commit = (token = preview.previewToken, id = mutationId) => post(owner.credential, 'promotions',
      { ...previewInput, previewToken: token, mutationId: id });
    expect((await commit('0'.repeat(64))).status).toBe(409);
    store.saveProjectQueue({ projectId: project.id, state: 'running', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    expect((await commit()).status).toBe(423);
    store.saveProjectQueue({ projectId: project.id, state: 'off', templateWorkflowId: null,
      activeWorkflowId: null, pauseReason: null });
    const accepted = await commit();
    expect(accepted.status).toBe(200);
    const result = await accepted.json() as { cardId: string; repeated: boolean };
    expect(result.repeated).toBe(false);
    expect(store.card(result.cardId)).toMatchObject({ title: 'Publish this task', description: 'Explicit task' });
    expect((await (await commit()).json() as { cardId: string; repeated: boolean }))
      .toMatchObject({ cardId: result.cardId, repeated: true });
    // A second confirmation with a different ID is a stale preview, never a second card.
    expect((await commit(preview.previewToken, randomUUID())).status).toBe(409);
    expect((store.db.prepare('SELECT plan_state, card_id FROM whiteboard_nodes WHERE id = ?')
      .get(nodeId) as { plan_state: string; card_id: string })).toEqual({ plan_state: 'accepted', card_id: result.cardId });
    expect(savedWhiteboardProjectContext(store, project.id)).toContain('Publish this task');
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM sessions').get() as { count: number }).count).toBe(0);
    const staleDraft = await post(editor.credential, 'mutations', { mutationId: randomUUID(),
      operation: { kind: 'create-node', title: 'Needs another look', x: 200, y: 0, shape: 'step' } });
    const staleNodeId = (await staleDraft.json() as { node: { id: string } }).node.id;
    const staleInput = { nodeId: staleNodeId, targetColumnId: destination.id };
    const stalePreview = await (await post(owner.credential, 'promotions/preview', staleInput)).json() as { previewToken: string };
    expect((await post(editor.credential, 'mutations', { mutationId: randomUUID(), operation:
      { kind: 'update-node', id: staleNodeId, expectedRevision: 0, title: 'Changed after preview' } })).status).toBe(200);
    expect((await post(owner.credential, 'promotions', { ...staleInput, previewToken: stalePreview.previewToken,
      mutationId: randomUUID() })).status).toBe(409);
    expect((store.db.prepare('SELECT COUNT(*) AS count FROM cards WHERE project_id = ?')
      .get(project.id) as { count: number }).count).toBe(1);
    const removedTarget = store.createColumn({ projectId: project.id, name: 'Temporary target' });
    const removedInput = { nodeId: staleNodeId, targetColumnId: removedTarget.id };
    const removedPreview = await (await post(owner.credential, 'promotions/preview', removedInput))
      .json() as { previewToken: string };
    store.deleteColumn(removedTarget.id);
    expect((await post(owner.credential, 'promotions', { ...removedInput,
      previewToken: removedPreview.previewToken, mutationId: randomUUID() })).status).toBe(409);
    store.moveCard({ id: result.cardId, columnId: destination.id });
    expect(() => store.deleteColumn(column.id)).not.toThrow();
  } finally { await server?.close(); store.close(); }
});
