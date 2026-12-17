import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { createWhiteboardNode, createWhiteboardSection, whiteboardSnapshot } from '../../src/main/whiteboard';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { createWhiteboardImage } from '../../src/main/whiteboard-images';
import { acceptTeamMemberInvite, createTeamWorkspace, createTeamMemberInvite, revokeTeamMember } from '../../src/main/team-workspace';
import { applyTeamWhiteboardMutation, readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { checkedTeamWhiteboardProjection } from '../../src/main/team-whiteboard-projection';

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-projection-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const projectId = store.createProject({ name: 'Board', path: root }).id;
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Team', projectId, ownerName: 'Owner' });
  const reader = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer', projectId).secret, 'Viewer');
  const section = createWhiteboardSection(store, { projectId, title: 'Market', x: -110, y: 210, width: 720, height: 330 });
  const list = createWhiteboardNode(store, { projectId, title: 'Checklist', x: -35, y: 298, width: 280, height: 168,
    shape: 'note', sectionId: section.id, contentKind: 'checklist', planState: 'draft',
    checklistItems: [{ id: 'target', text: 'Enter the market', done: false }, { id: 'origin', text: 'Use the gate', done: true }] });
  const plain = createWhiteboardNode(store, { projectId, x: 254.25, y: 294, title: 'Entry', description: 'First line\nSecond line', shape: 'data' });
  const line = createWhiteboardFreeLine(store, { projectId, x1: 300, y1: 500, x2: 100, y2: -128, lineStyle: 'dashed', endMarker: 'arrow', label: 'Path' });
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const snapshot = () => readTeamWhiteboard(store, { credential: reader.credential, projectId });
  return { store, root, owner, reader, projectId, section, list, plain, line, server, snapshot };
}

it('serves the same absolute geometry over authenticated v1 and keeps annotations separate from plan objects', async () => {
  const { store, root, owner, reader, projectId, section, list, plain, line, server } = fixture();
  const other = join(root, 'other');
  mkdirSync(other);
  const otherId = store.createProject({ name: 'Other', path: other }).id;
  createWhiteboardSection(store, { projectId: otherId, title: 'Private', x: 0, y: 0 });
  createWhiteboardFreeLine(store, { projectId: otherId, x1: 0, y1: 0, x2: 100, y2: 100, label: 'Private' });
  const base = await server.start();
  const scope = { projectId, workspaceId: owner.workspaceId };
  const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: base,
    credential: reader.credential, memberId: reader.member.id }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore);
  const value = await remote.whiteboard(scope);
  expect(value.sections).toEqual([section]);
  expect(value.lines).toEqual([line]);
  expect(value.edges).toEqual([]);
  expect(value.nodes.find(node => node.id === list.id)).toMatchObject({
    x: list.x, y: list.y, width: 280, height: 168, planState: 'draft', sectionId: section.id,
    contentKind: 'checklist', checklistItems: list.checklistItems,
  });
  expect(value.nodes.find(node => node.id === plain.id)).toMatchObject({ shape: 'data', contentKind: 'plain',
    x: 254.25, description: plain.description, planState: 'accepted' });
  expect(JSON.stringify(value)).not.toContain('Private');
  const update = (credential: string, operation: object) => fetch(base + '/v1/projects/' + projectId + '/whiteboard/mutations', {
    method: 'POST', headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
    body: JSON.stringify({ mutationId: randomUUID(), operation }),
  });
  expect((await update(reader.credential, { kind: 'update-node', id: list.id, x: 10, expectedRevision: 0 })).status).toBe(403);
  expect((await update(owner.credential, { kind: 'update-node', id: list.id, checklistItems: [], expectedRevision: 0 })).status).toBe(400);
  expect((await update(owner.credential, { kind: 'update-section', id: section.id, x: 1 })).status).toBe(400);
  expect((await update(owner.credential, { kind: 'delete-line', id: line.id })).status).toBe(400);
  expect((await update(owner.credential, { kind: 'update-node', id: list.id, x: 10, expectedRevision: 0 })).status).toBe(200);
  expect((await remote.whiteboard(scope)).nodes.find(node => node.id === list.id))
    .toMatchObject({ x: 10, sectionId: section.id, checklistItems: list.checklistItems, planState: 'draft' });
  expect(store.snapshot(projectId).cards).toHaveLength(0);
  revokeTeamMember(store.db, owner.credential, reader.member.id);
  await expect(remote.whiteboard(scope)).rejects.toThrow();
});

it('keeps files, folders, images, material URLs and their captions local, including old mutation replays', async () => {
  const { store, root, owner, reader, projectId, list, server } = fixture();
  mkdirSync(join(root, 'hidden-folder'));
  writeFileSync(join(root, 'hidden-file.txt'), 'hidden bytes');
  const details = { projectId, x: 20, y: 10, title: 'hidden caption', description: 'hidden description', planState: 'draft' as const };
  const file = createWhiteboardNode(store, { ...details, reference: { kind: 'file', path: 'hidden-file.txt' } });
  createWhiteboardNode(store, { ...details, reference: { kind: 'folder', path: 'hidden-folder' } });
  createWhiteboardNode(store, { ...details, materialUrl: 'https://example.invalid/hidden-material' });
  createWhiteboardImage(store, { ...details,
    png: Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M/wHwAF/gL+XwP0mQAAAABJRU5ErkJggg==', 'base64') });
  const base = await server.start();
  const response = await fetch(base + '/v1/projects/' + projectId + '/whiteboard', { headers: { Authorization: 'Bearer ' + reader.credential } });
  expect(response.status).toBe(200);
  const text = await response.text();
  expect(text).not.toMatch(/hidden|materialUrl|folder_path|png_data|iVBOR/);
  expect(JSON.parse(text).nodes.filter((node: { localAttachment?: boolean }) => node.localAttachment)).toHaveLength(4);
  expect(whiteboardSnapshot(store, projectId).nodes.find(node => node.id === file.id)?.reference).toEqual(file.reference);
  const change = { credential: owner.credential, projectId, mutationId: randomUUID(), operation: {
    kind: 'update-node', id: list.id, expectedRevision: 0, y: 330,
  } };
  expect(() => applyTeamWhiteboardMutation(store, { ...change, operation: { ...change.operation, id: file.id } })).toThrow('Local attachment');
  const result = applyTeamWhiteboardMutation(store, change);
  store.db.prepare('UPDATE team_whiteboard_commands SET result_json = ? WHERE mutation_id = ?')
    .run(JSON.stringify({ ...result, node: { ...result.node, ...file } }), change.mutationId);
  const replay = applyTeamWhiteboardMutation(store, change);
  expect(replay.repeated).toBe(true);
  expect(JSON.stringify(replay)).not.toContain('hidden');
});

it('accepts legacy nodes without optional geometry and rejects oversized, invalid or out-of-project data', () => {
  const { snapshot, section, line, list } = fixture();
  const board = snapshot();
  const legacy = { ...board, sections: undefined, lines: undefined };
  expect(checkedTeamWhiteboardProjection(legacy).nodes).toEqual(board.nodes);
  for (const extra of [
    { sections: [section, section] }, { sections: [{ ...section, projectId: randomUUID() }] },
    { sections: [{ ...section, width: 10_000 }] }, { sections: [] },
    { lines: [line, line] }, { lines: [{ ...line, y2: Infinity }] }, { lines: [{ ...line, label: 'x'.repeat(121) }] },
    { lines: [{ ...line, x2: -9000 }] }, { lines: [{ ...line, projectId: randomUUID() }] },
    { lines: new Array(501).fill(line) }, { sections: new Array(101).fill(section) },
    { nodes: [{ ...list, width: 1 }] }, { nodes: [{ ...list, checklistItems: new Array(51).fill(list.checklistItems![0]) }] },
  ]) expect(() => checkedTeamWhiteboardProjection({ ...board, ...extra } as typeof board)).toThrow('invalid team Whiteboard');
});

it('retains the snapshot byte cap and does not send a partial Whiteboard', () => {
  const { store, projectId, snapshot } = fixture();
  const items = Array.from({ length: 50 }, (_, index) => ({ id: 'id' + index, done: false, text: '界'.repeat(160) }));
  store.db.transaction(() => {
    for (let i = 0; i < 90; i++) createWhiteboardNode(store, {
      projectId, x: i, y: i, shape: 'note', title: 'Large list', contentKind: 'checklist', checklistItems: items, planState: 'draft',
    });
  })();
  expect(snapshot).toThrow('too large');
});
