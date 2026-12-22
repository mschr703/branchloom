import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { expect, it, onTestFinished, vi } from 'vitest';
import * as Y from 'yjs';
import { StudioStore } from '../../src/main/store';
import { teamBoardSnapshot } from '../../src/main/team-board';
import { checkedBriefRequest, readTeamCardBrief } from '../../src/main/team-card-brief';
import { applyTeamCardDraftUpdate } from '../../src/main/team-card-draft';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant, setTeamProjectAccess } from '../../src/main/team-workspace';

const description = 'Bestätigte Fassung\nZweite Zeile';
const sensitive = 'Daten aus ' + encodeURIComponent('C:\\Users\\Synthetic\\private.txt');

function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-team-brief-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  onTestFinished(() => { store.close(); rmSync(root, { recursive: true, force: true }); });
  const { id: projectId } = store.createProject({ name: 'Synthetic', path: root });
  const columnId = store.snapshot(projectId).columns[0]!.id;
  const { id: cardId } = store.createCard({ projectId, columnId, title: 'Title', description });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Sample', projectId, ownerName: 'Owner' });
  const revision = () => store.db.prepare('SELECT content_revision FROM cards WHERE id=?').pluck().get(cardId) as number;
  const scope = { projectId, workspaceId: owner.workspaceId, expectedMemberId: owner.owner.id, cardId, expectedRevision: revision() };
  const result = { projectId, workspaceId: owner.workspaceId, memberId: owner.owner.id, cardId, revision: revision(), description };
  return { store, owner, scope, revision, result };
}

it('reads only the saved description at the exact card revision and keeps the board and guest view clean', () => {
  const { store, owner, scope, revision, result } = fixture();
  const read = () => readTeamCardBrief(store, owner.credential, scope);
  const draft = new Y.Doc();
  draft.getText('body').insert(0, 'Unconfirmed draft');
  applyTeamCardDraftUpdate(store.db, { credential: owner.credential, projectId: scope.projectId,
    cardId: scope.cardId, mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(draft)).toString('base64') });
  draft.destroy();
  expect(read()).toStrictEqual(result);
  expect(JSON.stringify(teamBoardSnapshot(store, scope.projectId, scope.cardId))).not.toContain('Bestätigte Fassung');
  for (const key of ['projectId', 'workspaceId', 'expectedMemberId', 'cardId']) {
    expect(() => readTeamCardBrief(store, owner.credential, { ...scope, [key]: randomUUID() })).toThrow();
  }
  store.updateCard({ id: scope.cardId, description: '' });
  expect(read).toThrow('Card changed');
  scope.expectedRevision = revision();
  expect(read().description).toBe('');
  store.db.prepare('UPDATE cards SET archived_at = ? WHERE id = ?').run(new Date().toISOString(), scope.cardId);
  scope.expectedRevision = revision();
  expect(read).toThrow('Card changed');
});

it('requires current start_agent permission and checks member and project access on each read', () => {
  const { store, owner, scope } = fixture();
  const { db } = store;
  const joinTeam = (role: 'viewer' | 'editor') => acceptTeamMemberInvite(db,
    createTeamMemberInvite(db, owner.credential, owner.workspaceId, role).secret, role);
  const viewer = joinTeam('viewer');
  expect(() => readTeamCardBrief(store, viewer.credential, { ...scope, expectedMemberId: viewer.member.id })).toThrow();
  const editor = joinTeam('editor');
  const read = () => readTeamCardBrief(store, editor.credential, { ...scope, expectedMemberId: editor.member.id });
  const grant = (active: boolean) => setTeamCapabilityGrant(db, owner.credential, scope.projectId, editor.member.id, 'start_agent', active);
  expect(read).toThrow();
  grant(true);
  expect(read().description).toBe(description);
  grant(false);
  expect(read).toThrow();
  grant(true);
  setTeamProjectAccess(db, owner.credential, scope.projectId, editor.member.id, 'read');
  expect(read).toThrow();
  setTeamProjectAccess(db, owner.credential, scope.projectId, editor.member.id, 'edit');
  expect(read().description).toBe(description);
  revokeTeamMember(db, owner.credential, editor.member.id);
  expect(read).toThrow();
});

it('checks hosted project revision, URL and body before releasing any text and withholds sensitive descriptions', async () => {
  const { store, scope, owner, revision, result } = fixture();
  const server = new TeamCoordinatorHttp(store, undefined, undefined, undefined, null, false,
    (id, version) => id === scope.projectId && version === 'current');
  const host = '127.0.0.1:12345';
  server['address'] = 'http://' + host;
  const request = async (change: object = {}, version = 'current') => {
    const req = Object.assign(Readable.from([JSON.stringify({ ...scope, ...change })]), {
      method: 'POST', url: '/v1/projects/' + scope.projectId + '/cards/' + scope.cardId + '/brief',
      headers: { host, authorization: 'Bearer ' + owner.credential, 'content-type': 'application/json',
        'x-branchloom-project-revision': version },
    });
    const writeHead = vi.fn(), end = vi.fn();
    await server['handle'](req as unknown as IncomingMessage, { writeHead, end } as unknown as ServerResponse);
    expect(writeHead).toHaveBeenCalledWith(expect.any(Number), expect.objectContaining({ 'Cache-Control': 'no-store' }));
    return { status: writeHead.mock.calls[0]![0], body: JSON.parse(end.mock.calls[0]![0]) };
  };
  expect(await request()).toStrictEqual({ status: 200, body: result });
  expect((await request({}, 'previous')).status).toBe(403);
  expect((await request({ cardId: randomUUID() })).status).toBe(400);
  expect((await request({ expectedMemberId: randomUUID() })).status).toBe(403);
  expect((await request({ expectedRevision: scope.expectedRevision + 1 })).status).toBe(409);
  store.updateCard({ id: scope.cardId, description: sensitive });
  scope.expectedRevision = revision();
  expect(await request()).toStrictEqual({ status: 200, body: { ...result, revision: revision(), description: null } });
});

function remote() {
  const { scope, owner, result } = fixture();
  const connection = { memberId: scope.expectedMemberId, credential: owner.credential, coordinatorUrl: 'http://127.0.0.1:12345' };
  const get = async () => connection;
  const request = vi.fn<typeof fetch>();
  const client = new TeamRemoteClient({ get } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  return { client, request, connection, scope, result };
}

it('sends only validated identifiers, ignores unknown reply fields and never requests drafts from old hosts', async () => {
  const { client, request, scope, result } = remote();
  for (const bad of [undefined, -1, 0.1, '1']) {
    expect(() => checkedBriefRequest({ ...scope, expectedRevision: bad })).toThrow();
  }
  await expect(client.cardBrief({ ...scope, expectedMemberId: '' })).rejects.toThrow();
  expect(request).not.toHaveBeenCalled();
  request.mockResolvedValueOnce(Response.json({ ...result, draft: 'private' }));
  const extra = { ...scope, description: 'private' };
  await expect(client.cardBrief(extra)).resolves.toStrictEqual(result);
  expect(JSON.parse(String(request.mock.calls[0]![1]!.body))).toStrictEqual(scope);
  request.mockResolvedValueOnce(Response.json({}, { status: 404 }));
  await expect(client.cardBrief(scope)).resolves.toBeNull();
  expect(request).toHaveBeenCalledTimes(2);
  request.mockResolvedValueOnce(Response.json(null));
  await expect(client.cardBrief(scope)).rejects.toThrow('Invalid team card brief');
  request.mockResolvedValueOnce(Response.json({}, { status: 403 }));
  await expect(client.cardBrief(scope)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});

it('rejects mismatched replies and a member switch in flight, checking the content again on the desktop', async () => {
  const { client, request, connection, scope, result } = remote();
  for (const change of [{ cardId: randomUUID() }, { projectId: randomUUID() }, { workspaceId: randomUUID() },
    { memberId: randomUUID() }, { revision: result.revision + 1 }, { description: 1 }]) {
    request.mockResolvedValueOnce(Response.json({ ...result, ...change }));
    await expect(client.cardBrief(scope)).rejects.toThrow('Invalid team card brief');
  }
  request.mockResolvedValueOnce(Response.json({ ...result, description: sensitive }));
  await expect(client.cardBrief(scope)).resolves.toStrictEqual({ ...result, description: null });
  request.mockImplementationOnce(async () => { connection.memberId = randomUUID(); return Response.json(result); });
  await expect(client.cardBrief(scope)).rejects.toBeInstanceOf(TeamRemoteAccessDeniedError);
});
