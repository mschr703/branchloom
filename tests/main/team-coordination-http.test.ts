import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { StudioStore } from '../../src/main/store';
import { TeamAgentBridge, teamAgentLaunch } from '../../src/main/team-agent-bridge';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace, revokeTeamMember,
  setTeamCapabilityGrant } from '../../src/main/team-workspace';

const privatePathFixture = 'Path ' + ['', 'home', 'synthetic', 'private'].join('/');

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-coordination-http-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  const project = store.createProject({ name: 'Synthetic', path: root });
  const columnId = store.snapshot(project.id).columns[0]!.id;
  const card = (title: string) => store.createCard({ title, projectId: project.id, columnId, description: 'PRIVATE_BRIEF' });
  const a = card('Client'), b = card('Service');
  store.saveNote({ projectId: project.id, title: 'Private context', body: 'PRIVATE_NOTE', tags: [], links: [a.id] });
  mkdirSync(join(root, 'other'));
  const other = store.createProject({ name: 'Other', path: join(root, 'other') });
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Group', projectId: project.id, ownerName: 'Owner' });
  const member = acceptTeamMemberInvite(store.db,
    createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'developer').secret, 'Member');
  setTeamCapabilityGrant(store.db, owner.credential, project.id, member.member.id, 'start_agent', true);
  const coordinatorUrl = await server.start();
  const client = (memberId: string, credential: string, request: typeof fetch = fetch) => new TeamRemoteClient({
    get: async (id: string) => id === owner.workspaceId ? { coordinatorUrl, credential, memberId } : null,
  } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, request);
  const host = client(owner.owner.id, owner.credential);
  const guest = client(member.member.id, member.credential);
  const target = { workspaceId: owner.workspaceId, projectId: project.id, cardId: a.id };
  const create = { ...target, cardIds: [a.id, b.id], groupId: null, expectedRevision: 0, agreement: 'Use JSON for the exchange.' };
  const url = coordinatorUrl + '/v1/projects/' + project.id + '/cards/' + a.id + '/coordination';
  const raw = (suffix: string, value: unknown, credential = member.credential) => fetch(url + suffix, {
    method: 'POST', headers: { Authorization: 'Bearer ' + credential, 'Content-Type': 'application/json' },
    body: JSON.stringify(value),
  });
  const start = (cardId: string, actorId: string, state: 'running' | 'dispatching') => {
    const runId = randomUUID(), deviceId = randomUUID(), stamp = new Date().toISOString();
    store.db.prepare('INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, ' +
      'card_revision, base_commit, card_title, card_brief, state, created_at, expires_at, updated_at) ' +
      'VALUES (?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?)').run(runId, owner.workspaceId, project.id, cardId, actorId,
      deviceId, randomUUID(), 'a'.repeat(40), store.card(cardId).title, 'PRIVATE_RUN', state, stamp, stamp, stamp);
    return { ...target, cardId, runId, deviceId };
  };
  return { store, client, owner, member, other, a, b, host, guest, target, create, url, raw, start,
    close: async () => { await server.close(); store.close(); rmSync(root, { force: true, recursive: true }); } };
}

it('shares only the approved scope, enforces live admin rights, and supports revision checks and removal', async () => {
  const f = await fixture();
  try {
    expect((await fetch(f.url)).status).toBe(401);
    expect((await fetch(f.url, { headers: { Origin: 'https://example.invalid' } })).status).toBe(403);
    expect(await f.guest.teamCoordination(f.target)).toEqual({ ...f.target, canManage: false, locked: false, group: null });
    await expect(f.guest.saveTeamCoordination(f.create)).rejects.toMatchObject({ status: 403 });
    const first = (await f.host.saveTeamCoordination(f.create)).group!;
    expect(first).toMatchObject({ revision: 1, stale: false, messages: [], cards: [{ id: f.a.id }, { id: f.b.id }] });
    expect((await f.guest.teamCoordination({ ...f.target, cardId: f.b.id })).group).toEqual(first);
    const read = await fetch(f.url, { headers: { Authorization: 'Bearer ' + f.member.credential } });
    expect(read.status).toBe(200);
    expect(read.headers.get('cache-control')).toBe('no-store');
    expect(await read.text()).not.toMatch(/PRIVATE_|credential|deviceId|actorId|plan_hash/);
    await expect(f.guest.teamCoordination({ ...f.target, projectId: f.other.id })).rejects.toMatchObject({ status: 403 });
    const update = { ...f.create, groupId: first.id, expectedRevision: 1, agreement: 'Version 2\r\nOne object per line.' };
    const revised = await f.host.saveTeamCoordination(update);
    expect(revised.group).toMatchObject({ id: first.id, revision: 2, agreement: 'Version 2\nOne object per line.' });
    await expect(f.host.saveTeamCoordination(update)).rejects.toThrow('geändert');
    const detach = { ...update, expectedRevision: 2, remove: true, agreement: '', cardIds: [] };
    await expect(f.guest.saveTeamCoordination(detach)).rejects.toMatchObject({ status: 403 });
    expect((await f.host.saveTeamCoordination(detach)).group).toBeNull();
    expect((await f.guest.teamCoordination({ ...f.target, cardId: f.b.id })).group).toBeNull();
  } finally { await f.close(); }
});

it('binds worker reads, questions and replies to the live member, device, card, project and approved revision', async () => {
  const f = await fixture();
  try {
    const { id: groupId, revision } = (await f.host.saveTeamCoordination(f.create)).group!;
    const worker = { ...f.start(f.a.id, f.member.member.id, 'dispatching'), groupId, revision };
    const peer = { ...f.start(f.b.id, f.owner.owner.id, 'running'), groupId, revision };
    expect((await f.host.teamCoordination(f.target)).locked).toBe(true);
    expect((await f.guest.readTeamRunCoordination(worker)).group?.id).toBe(groupId);
    f.store.db.prepare("UPDATE team_member_runs SET state = 'running' WHERE id = ?").run(worker.runId);
    const question = { ...worker, mutationId: randomUUID(), kind: 'question' as const, text: 'Which field?' };
    for (const change of [{ runId: randomUUID() }, { deviceId: randomUUID() }, { cardId: f.b.id }, { projectId: f.other.id }]) {
      await expect(f.guest.readTeamRunCoordination({ ...worker, ...change })).rejects.toMatchObject({ status: 403 });
      await expect(f.guest.postTeamCoordination({ ...question, ...change })).rejects.toMatchObject({ status: 403 });
    }
    await expect(f.host.readTeamRunCoordination(worker)).rejects.toMatchObject({ status: 403 });
    await expect(f.host.postTeamCoordination(question)).rejects.toMatchObject({ status: 403 });
    const request = vi.fn<typeof fetch>(fetch);
    const switched = f.client(f.owner.owner.id, f.owner.credential, request);
    await expect(switched.postTeamCoordination({ ...question, expectedMemberId: f.member.member.id })).rejects.toMatchObject({ status: 403 });
    expect(request).not.toHaveBeenCalled();
    await expect(f.guest.readTeamRunCoordination({ ...worker, revision: revision + 1 })).rejects.toThrow('geändert');
    await expect(f.host.saveTeamCoordination({ ...f.create, groupId, expectedRevision: revision })).rejects.toThrow('Laufende');
    const asked = (await f.guest.postTeamCoordination(question)).group!;
    const board = await f.guest.board(f.target);
    expect(board.cards.find((card) => card.id === f.a.id)?.coordination).toEqual({ id: groupId, openQuestions: 1, askedHere: 1 });
    expect(board.cards.find((card) => card.id === f.b.id)?.coordination).toEqual({ id: groupId, openQuestions: 1, askedHere: 0 });
    expect(JSON.stringify(board)).not.toContain('Which field?');
    expect(asked.messages).toMatchObject([{ kind: 'question', cardId: f.a.id, runId: worker.runId }]);
    expect((await f.guest.postTeamCoordination(question)).group).toEqual(asked);
    const answer = { ...peer, mutationId: randomUUID(), kind: 'answer' as const, replyTo: asked.messages[0]!.id, text: 'Use id.' };
    await f.host.postTeamCoordination(answer);
    expect((await f.guest.board(f.target)).cards.every((card) => card.coordination?.openQuestions === 0)).toBe(true);
    expect((await f.host.readTeamRunCoordination(peer)).group!.messages[1]?.fetchedAt).toBeNull();
    await f.guest.postTeamCoordination({ ...worker, mutationId: randomUUID(), kind: 'note', text: 'Client ready.' });
    expect((await f.guest.teamCoordination(f.target)).group!.messages[1]?.fetchedAt).toBeNull();
    const shared = (await f.guest.readTeamRunCoordination(worker)).group!;
    expect(shared.messages[1]?.fetchedAt).toEqual(expect.any(String));
    expect((await f.host.teamCoordination(f.target)).group!.messages[1]?.fetchedAt).toEqual(shared.messages[1]?.fetchedAt);
    expect(shared.messages.map((message) => message.kind)).toEqual(['question', 'answer', 'note']);
    expect(shared.messages[1]).toMatchObject({ cardId: f.b.id, runId: peer.runId, replyTo: asked.messages[0]!.id });
    expect(JSON.stringify(shared)).not.toMatch(/PRIVATE_|deviceId|actorId|mutationId/);
    f.store.db.prepare("UPDATE team_member_runs SET state = 'succeeded' WHERE id = ?").run(peer.runId);
    await expect(f.host.readTeamRunCoordination(peer)).rejects.toMatchObject({ status: 403 });
    await expect(f.host.postTeamCoordination(answer)).rejects.toMatchObject({ status: 403 });
    revokeTeamMember(f.store.db, f.owner.credential, f.member.member.id);
    await expect(f.guest.teamCoordination(f.target)).rejects.toMatchObject({ status: 401 });
    await expect(f.guest.readTeamRunCoordination(worker)).rejects.toMatchObject({ status: 401 });
    await expect(f.guest.postTeamCoordination(question)).rejects.toMatchObject({ status: 401 });
  } finally { await f.close(); }
});

it('preserves exact fetch evidence across two authenticated agent grants and a later run on the same card', async () => {
  const f = await fixture();
  const bridge = new TeamAgentBridge();
  try {
    await bridge.start();
    const { id: groupId, revision } = (await f.host.saveTeamCoordination(f.create)).group!;
    const connect = async (remote: TeamRemoteClient, cardId: string, actor: string) => {
      const scope = { ...f.start(cardId, actor, 'running'), groupId, revision };
      const read = async () => (await remote.readTeamRunCoordination(scope)).group;
      const group = (await read())!;
      const launch = teamAgentLaunch(group, cardId, false, true);
      const access = bridge.authorize({ runId: scope.runId, cardId, group, read, initialRead: launch.initialRead,
        post: async message => (await remote.postTeamCoordination({ ...scope, ...message, expectedMemberId: actor })).group });
      const call = async (name: 'team_read' | 'team_post', args: object) => {
        const response = await fetch(access.BRANCHLOOM_TEAM_URL + '/mcp', {
          method: 'POST', headers: { Authorization: 'Bearer ' + access.BRANCHLOOM_TEAM_TOKEN, 'Content-Type': 'application/json' },
          body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }),
        });
        const { result } = await response.json();
        expect(result.isError).toBe(false);
        expect(result.content[0].text).not.toMatch(/PRIVATE_|credential|runId|fetchedAt/);
        return JSON.parse(result.content[0].text);
      };
      return { call, launch, runId: scope.runId };
    };
    const peer = await connect(f.host, f.b.id, f.owner.owner.id);
    await peer.call('team_post', { kind: 'note', text: 'JSON properties use snake case.' });
    const worker = await connect(f.guest, f.a.id, f.member.member.id);
    expect(worker.launch.initialRead?.after).toBe(1);
    const question = await worker.call('team_post', { kind: 'question', text: 'Which stock field?' });
    const peerRead = await peer.call('team_read', { after: 0 });
    expect(peerRead.messages).toMatchObject([{ id: question.message.id }]);
    await peer.call('team_post', { kind: 'answer', replyTo: question.message.id, text: 'stock_count' });
    const history = async () => (await f.host.teamCoordination(f.target)).group!.messages;
    expect((await history()).at(-1)?.fetchedAt).toBeNull();
    const received = await worker.call('team_read', { after: worker.launch.initialRead!.after });
    expect(received.messages).toEqual([{ cardId: f.b.id, kind: 'answer', replyTo: question.message.id, text: 'stock_count' }]);
    expect((await history()).at(-1)?.fetchedAt).toEqual(expect.any(String));

    const next = await worker.call('team_post', { kind: 'question', text: 'Which price field?' });
    const open = await peer.call('team_read', { after: peerRead.next });
    expect(open.messages[0].askingRunEnded).toBeUndefined();
    f.store.db.prepare("UPDATE team_member_runs SET state = 'succeeded' WHERE id = ?").run(worker.runId);
    const final = await peer.call('team_read', { after: open.next });
    expect(final.messages).toEqual([{ id: next.message.id, kind: 'question', cardId: f.a.id,
      text: 'Which price field?', askingRunEnded: true }]);
    await peer.call('team_post', { kind: 'answer', replyTo: next.message.id, text: 'price_cents' });
    const later = await connect(f.guest, f.a.id, f.member.member.id);
    expect(later.launch.text).toContain('price_cents');
    expect(later.launch.initialRead).toBeUndefined();
    expect((await later.call('team_read', {})).messages.at(-1).text).toBe('price_cents');
    expect((await history()).at(-1)?.fetchedAt).toBeNull();
  } finally { bridge.close(); await f.close(); }
});

it('preserves the reviewed participant versions across HTTP and prevents removal after a new question', async () => {
  const f = await fixture();
  try {
    const expectedCards = { [f.a.id]: 0, [f.b.id]: 0 };
    const create = { ...f.create, expectedCards };
    f.store.updateCard({ id: f.b.id, nextStep: 'Check the title' });
    await expect(f.host.saveTeamCoordination(create)).rejects.toThrow('geändert');
    const group = (await f.host.saveTeamCoordination({ ...create, expectedCards: { ...expectedCards, [f.b.id]: 1 } })).group!;
    expect(group.cards.map((c) => c.revision)).toEqual([0, 1]);
    const worker = { ...f.start(f.a.id, f.member.member.id, 'running'), groupId: group.id, revision: group.revision };
    await f.guest.postTeamCoordination({ ...worker, mutationId: randomUUID(), kind: 'question', text: 'Another choice?' });
    f.store.db.prepare("UPDATE team_member_runs SET state = 'succeeded' WHERE id = ?").run(worker.runId);
    const remove = { ...f.target, groupId: group.id, expectedRevision: group.revision, remove: true, cardIds: [], agreement: '' };
    await expect(f.host.saveTeamCoordination({ ...remove, expectedMessages: 0 })).rejects.toThrow('geändert');
    expect((await f.host.teamCoordination(f.target)).group?.messages).toHaveLength(1);
    expect((await f.host.saveTeamCoordination({ ...remove, expectedMessages: 1 })).group).toBeNull();
  } finally { await f.close(); }
});

it('rejects spoofed identity, unbounded commands and private text even when the desktop checks are bypassed', async () => {
  const f = await fixture();
  try {
    const body = { groupId: null, expectedRevision: 0, agreement: 'New agreement', cardIds: [f.a.id, f.b.id] };
    for (const invalid of [{ memberId: f.member.member.id }, { agreement: privatePathFixture },
      { expectedCards: [] }, { expectedCards: { [f.a.id]: 0 } }, { expectedCards: { [f.a.id]: 0, [f.b.id]: -1 } },
      { expectedMessages: '1' }, { expectedMessages: 21 },
      { agreement: 'x'.repeat(1_201) }, { agreement: 'x'.repeat(8_193) }, { cardIds: [f.a.id] },
      { cardIds: [f.a.id, f.a.id] }, { cardIds: Array.from({ length: 9 }, () => randomUUID()) }]) {
      expect((await f.raw('', { ...body, ...invalid }, f.owner.credential)).status).toBe(400);
    }
    const { id: groupId, revision } = (await f.host.saveTeamCoordination(f.create)).group!;
    const { deviceId, runId } = f.start(f.a.id, f.member.member.id, 'running');
    const run = { groupId, revision, runId, deviceId };
    expect((await f.raw('/read', { ...run, memberId: f.owner.owner.id })).status).toBe(400);
    const write = { ...run, mutationId: randomUUID(), kind: 'note', text: 'Ready.' };
    for (const invalid of [{ actorId: f.owner.owner.id }, { text: 'x'.repeat(481) }, { text: privatePathFixture },
      { kind: 'command' }, { replyTo: randomUUID() }, { runId: [runId] }]) {
      expect((await f.raw('/messages', { ...write, ...invalid })).status).toBe(400);
    }
    expect((await f.guest.teamCoordination(f.target)).group?.messages).toEqual([]);
    f.store.db.prepare('UPDATE team_member_runs SET stop_requested_at = ? WHERE id = ?').run(new Date().toISOString(), runId);
    expect((await f.raw('/read', run)).status).toBe(403);
    expect((await f.raw('/messages', write)).status).toBe(403);
  } finally { await f.close(); }
});

it('fails closed on old servers and invalid replies, and projects only allowed fields into the snapshot', async () => {
  const f = await fixture();
  try {
    const request = vi.fn<typeof fetch>();
    const remote = f.client(f.owner.owner.id, f.owner.credential, request);
    await expect(remote.saveTeamCoordination({ ...f.create, agreement: privatePathFixture })).rejects.toThrow('vertrauliche');
    await expect(remote.teamCoordination({ ...f.target, cardId: '../board' })).rejects.toThrow();
    expect(request).not.toHaveBeenCalled();
    request.mockResolvedValueOnce(Response.json({ error: 'Route is unavailable' }, { status: 404 }));
    await expect(remote.teamCoordination(f.target)).rejects.toThrow('Teamserver aktualisieren');
    const valid = await f.host.saveTeamCoordination(f.create);
    const group = valid.group!;
    const note = { id: randomUUID(), runId: randomUUID(), cardId: f.a.id, kind: 'note', text: 'Ready.',
      createdAt: group.updatedAt, replyTo: null };
    request.mockResolvedValueOnce(Response.json({ ...valid, credential: 'PRIVATE_TOKEN',
      group: { ...group, cards: group.cards.map((card) => ({ ...card, description: 'PRIVATE_BRIEF' })),
        messages: [{ ...note, raw: 'PRIVATE_LOG' }] } }));
    expect(await remote.teamCoordination(f.target)).toEqual({ ...valid, group: { ...group, messages: [note] } });
    const { locked: _locked, ...older } = valid;
    request.mockResolvedValueOnce(Response.json(older));
    expect(await remote.teamCoordination(f.target)).toEqual(older);
    for (const invalid of [{ locked: 'false' }, { workspaceId: randomUUID() }, { projectId: randomUUID() }, { cardId: randomUUID() },
      { group: { ...group, cards: [group.cards[0], group.cards[0]] } }, { group: { ...group, revision: 1.5 } },
      { group: { ...group, messages: [{ ...note, cardId: randomUUID() }] } },
      { group: { ...group, messages: [{ ...note, fetchedAt: group.updatedAt }] } },
      { group: { ...group, cards: group.cards.map((card) => ({ ...card, revision: -1 })) } },
      { group: { ...group, messages: [{ ...note, kind: 'answer', replyTo: randomUUID() }] } },
      { group: { ...group, messages: [{ ...note, text: privatePathFixture }] } },
      { group: { ...group, messages: Array.from({ length: 21 }, () => ({ ...note, id: randomUUID() })) } }]) {
      request.mockResolvedValueOnce(Response.json({ ...valid, ...invalid }));
      await expect(remote.teamCoordination(f.target)).rejects.toThrow();
    }
  } finally { await f.close(); }
});
