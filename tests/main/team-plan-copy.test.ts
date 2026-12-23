import { randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, onTestFinished } from 'vitest';
import { saveIdea } from '../../src/main/ideas';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { saveTeamCoordination } from '../../src/main/team-coordination';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { parseTeamPlanSnapshot, readTeamPlanSnapshot, SNAPSHOT_TOO_LARGE } from '../../src/main/team-plan-copy';
import { TeamRemoteAccessDeniedError, TeamRemoteClient } from '../../src/main/team-remote-client';
import { applyTeamWhiteboardMutation } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, addTeamProject, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';
import { createWhiteboardEdge, createWhiteboardNode, createWhiteboardSection } from '../../src/main/whiteboard';
import { createWhiteboardFreeLine } from '../../src/main/whiteboard-lines';
import { TEAM_PLAN_SNAPSHOT_LIMIT, type TeamPlanSnapshot } from '../../src/shared/team-plan-snapshot';
import type { TeamWhiteboardOperation } from '../../src/shared/team-whiteboard';

async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-copy-'));
  const store = new StudioStore(join(root, 'test.sqlite'));
  const { db } = store;
  const server = new TeamCoordinatorHttp(store, undefined, Date.now, undefined, null, false,
    () => false, (_project, ids) => new Map(ids.map(id => [id, ['Published']])));
  onTestFinished(async () => {
    await server.close();
    store.close();
    rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });
  const create = (name: string) => {
    const path = join(root, name);
    mkdirSync(path);
    const { id } = store.createProject({ name, path });
    const columnId = store.snapshot(id).columns[0]!.id;
    const card = store.createCard({ projectId: id, columnId, title: name + ' board', description: 'private-brief',
      labels: ['private-label'], priority: 'high' });
    return { id, columnId, card };
  };
  const first = create('Maps');
  const { id: projectId, card, columnId } = first;
  const { owner, workspaceId, credential } = createTeamWorkspace(db, { projectId, ownerName: 'Owner', workspaceName: 'Shared' });
  const target = { workspaceId, projectId, expectedMemberId: owner.id };
  const coordinatorUrl = await server.start();
  const connection = { workspaceId, memberId: owner.id, credential, coordinatorUrl };
  const client = (send: typeof fetch = fetch, get = async (): Promise<typeof connection | null> => connection) =>
    new TeamRemoteClient({ get } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore, send);
  const url = coordinatorUrl + '/v1/projects/' + projectId + '/plan-snapshot';
  const request = (token = credential, suffix = '', method = 'GET') =>
    fetch(url + suffix, { method, headers: { Authorization: 'Bearer ' + token } });
  const read = () => readTeamPlanSnapshot(store, credential, projectId, Date.now());
  return { store, db, projectId, columnId, card, create, credential, connection, target, request, client, read };
}

it('saves only the authenticated board, static canvas and current agreement, even on a write-locked project', async () => {
  const f = await fixture();
  const { store, db, projectId, columnId, card, credential } = f;
  const second = store.createCard({ projectId, columnId, title: 'Key' });
  store.updateCard({ id: card.id, nextStep: 'Check signs', planningArea: 'Routes', plannedDueDate: '2028-02-29' });
  store.setCardCompleted({ id: second.id, completed: true });
  store.saveNote({ projectId, title: 'private-note', body: 'private-body', tags: [], links: [] });
  const idea = saveIdea(store, { projectId, title: 'private-idea', body: 'private-thought', category: 'idea', turns: [] });
  const agreement = saveTeamCoordination(store, { ...f.target, credential, cardId: card.id,
    cardIds: [card.id, second.id], groupId: null, expectedRevision: 0, agreement: 'Use the same scale' }).group!;
  const section = createWhiteboardSection(store, { projectId, title: 'Walks', x: -40, y: 80 });
  const linked = createWhiteboardNode(store, { projectId, title: 'Initial', x: 0, y: 0, sectionId: section.id,
    reference: { kind: 'card', cardId: card.id } });
  const hint = createWhiteboardNode(store, { projectId, title: 'Published hint', x: 20, y: 30,
    reference: { kind: 'idea', ideaId: idea.id }, planState: 'draft' });
  createWhiteboardEdge(store, { projectId, sourceId: linked.id, targetId: hint.id, planState: 'draft', label: 'Compare' });
  createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 100, y2: -32, endMarker: 'arrow', label: 'North' });
  createWhiteboardNode(store, { projectId, title: 'Draft', x: 50, y: 80, planState: 'draft', shape: 'note',
    contentKind: 'checklist', checklistItems: [{ id: 'private-id', text: 'Printed', done: true }] });
  createWhiteboardNode(store, { projectId, x: -50, y: 70, title: 'private-file', description: 'private-caption',
    materialUrl: 'https://example.invalid/private-url' });
  const agent = store.saveAgent({ name: 'private-agent', command: 'demo', model: null, enabled: true, kind: 'custom', args: [] });
  const session = store.createSession({ cardId: card.id, agentId: agent.id });
  const changes = () => db.prepare('SELECT total_changes()').pluck().get();
  const before = changes();
  const copy = await f.client().teamPlanSnapshot(f.target);
  expect(changes()).toBe(before);
  expect(copy.cards.find(row => row.id === card.id)).toMatchObject({ title: 'Maps board', labels: ['Published'],
    plannedDueDate: '2028-02-29', priority: 'high', planningArea: 'Routes', nextStep: 'Check signs' });
  expect(copy.cards.find(row => row.id === second.id)?.completedAt).toBeTruthy();
  expect(copy.agreements).toEqual([{ cardIds: [card.id, second.id], agreement: agreement.agreement,
    stale: false, updatedAt: agreement.updatedAt }]);
  expect(copy.omissions.sort()).toEqual(['local-attachments', 'unavailable-links']);
  expect(copy.whiteboard.nodes.find(n => n.id === linked.id)).toMatchObject({ title: 'Maps board', cardId: card.id });
  expect(copy.whiteboard.nodes.find(n => n.contentKind === 'checklist')?.checklistItems).toEqual([{ text: 'Printed', done: true }]);
  expect(copy.whiteboard.edges[0]).toMatchObject({ sourceId: linked.id, targetId: hint.id, label: 'Compare', planState: 'draft' });
  expect(copy.whiteboard.lines[0]).toMatchObject({ label: 'North' });
  const file = JSON.stringify(copy);
  for (const hidden of ['private-', 'runningSince', 'startsAgent', 'credential', 'messages', 'sourceIdeaId', 'memberId',
    f.target.expectedMemberId, idea.id, session.id, agent.id, agreement.id, credential]) expect(file).not.toContain(hidden);
  expect(parseTeamPlanSnapshot(file)).toEqual(copy);
  expect(f.read().snapshot.cards[0]?.labels).toEqual([]);
});

it('requires an active owner and an exact project, rejects queries and never writes through the read route', async () => {
  const f = await fixture();
  const { db, credential, target, request } = f;
  for (const role of ['admin', 'developer', 'editor', 'viewer'] as const) {
    const invite = createTeamMemberInvite(db, credential, target.workspaceId, role);
    const { credential: token } = acceptTeamMemberInvite(db, invite.secret, role);
    expect((await request(token)).status).toBe(403);
  }
  const other = f.create('Parks');
  const outside = f.create('History');
  const foreign = createTeamWorkspace(db, { projectId: outside.id, workspaceName: 'Other', ownerName: 'Elsewhere' });
  expect((await request(foreign.credential)).status).toBe(403);
  await expect(f.client().teamPlanSnapshot({ ...target, projectId: other.id })).rejects.toThrow(TeamRemoteAccessDeniedError);
  addTeamProject(db, credential, other.id, true);
  const copy = await f.client().teamPlanSnapshot({ ...target, projectId: other.id });
  expect(copy.projectName).toBe('Parks');
  expect(copy.cards.map(c => c.id)).toEqual([other.card.id]);
  expect(JSON.stringify(copy)).not.toContain(f.card.id);
  expect((await request(credential, '?projectId=' + outside.id)).status).toBe(400);
  expect((await request(credential, '', 'POST')).ok).toBe(false);
  expect((await request()).headers.get('cache-control')).toBe('no-store');
  db.prepare('UPDATE team_members SET revoked_at = ? WHERE id = ?').run(new Date().toISOString(), target.expectedMemberId);
  expect((await request()).status).toBe(401);
  await expect(f.client().teamPlanSnapshot(target)).rejects.toThrow(TeamRemoteAccessDeniedError);
});

it('rejects a replaced or disconnected session even after the response arrived', async () => {
  const f = await fixture();
  for (const replacement of [null, { ...f.connection, memberId: randomUUID() },
    { ...f.connection, credential: randomBytes(32).toString('base64url') }]) {
    let active: typeof f.connection | null = f.connection;
    const client = f.client(async (url, init) => {
      const response = await fetch(url, init);
      active = replacement;
      return response;
    }, async () => active);
    await expect(client.teamPlanSnapshot(f.target)).rejects.toThrow(TeamRemoteAccessDeniedError);
  }
  let sent = false;
  const blocked = f.client(async () => { sent = true; throw Error('unreachable'); });
  const before = await blocked.checkoutSession(f.target.workspaceId);
  f.connection.credential = randomBytes(32).toString('base64url');
  await expect(blocked.teamPlanSnapshot(f.target, before)).rejects.toThrow(TeamRemoteAccessDeniedError);
  await expect(blocked.teamPlanSnapshot({ ...f.target, expectedMemberId: randomUUID() })).rejects.toThrow();
  await expect(blocked.teamPlanSnapshot({ ...f.target, projectId: '../other' })).rejects.toThrow();
  await expect(blocked.teamPlanSnapshot({ ...f.target, ...{ path: 'unexpected' } })).rejects.toThrow();
  expect(sent).toBe(false);
});

it('redacts sensitive text on all shared surfaces and drops inaccessible card links', async () => {
  const f = await fixture();
  const { store, projectId, card, columnId } = f;
  const hidden = store.createCard({ projectId, columnId, title: 'Hidden card' });
  const node = createWhiteboardNode(store, { projectId, title: 'Original', description: 'Hidden attachment', x: 10, y: 20,
    reference: { kind: 'card', cardId: hidden.id } });
  store.setCardArchived({ id: hidden.id, archived: true });
  const sensitive = 'password=synthetic-private';
  store.updateCard({ id: card.id, title: sensitive, nextStep: f.credential });
  const unsafe = createWhiteboardNode(store, { projectId, title: sensitive, description: 'file:///private-example',
    x: 30, y: 30, shape: 'note', contentKind: 'checklist', planState: 'draft',
    checklistItems: [{ id: 'one', text: f.credential, done: false }] });
  createWhiteboardEdge(store, { projectId, sourceId: node.id, targetId: unsafe.id, planState: 'draft', label: sensitive });
  createWhiteboardFreeLine(store, { projectId, x1: 5, y1: 20, x2: 85, y2: 25, label: sensitive });
  const copy = await f.client().teamPlanSnapshot(f.target);
  expect(copy.omissions.sort()).toEqual(['sensitive-text', 'unavailable-links']);
  expect(copy.whiteboard.nodes.find(n => n.id === node.id)).toMatchObject({ cardId: null, description: '' });
  for (const value of ['Hidden card', hidden.id, 'Hidden attachment', sensitive, f.credential, 'private-example'])
    expect(JSON.stringify(copy)).not.toContain(value);
});

it('rejects swapped responses, malformed documents, unsafe fields and oversized inputs without a partial result', async () => {
  const f = await fixture();
  const { snapshot, memberId } = f.read();
  const send = (value: unknown) => f.client(async () => Response.json(value)).teamPlanSnapshot(f.target);
  await expect(send({ snapshot, memberId: randomUUID() })).rejects.toThrow();
  await expect(send({ snapshot: { ...snapshot, workspaceId: randomUUID() }, memberId })).rejects.toThrow();
  await expect(send({ snapshot: { ...snapshot, projectId: randomUUID() }, memberId })).rejects.toThrow();
  const card = snapshot.cards[0]!;
  for (const invalid of [{ version: 2 }, { credential: 'untrusted' }, { cards: [card, card] },
    { projectName: 'token=untrusted' }, { columns: [] }, { cards: [{ ...card, columnId: randomUUID() }] },
    { cards: [{ ...card, title: 'A'.repeat(161) }] }, { cards: [{ ...card, plannedDueDate: '2029-02-29' }] },
    { cards: [{ ...card, labels: ['password=synthetic'] }] }, { agreements: [null] },
    { whiteboard: { ...snapshot.whiteboard, paths: [] } }, { whiteboard: { ...snapshot.whiteboard, lines:
      [{ id: randomUUID(), x1: 0, y1: 0, x2: 1e6, y2: 0, label: '', lineStyle: 'solid', endMarker: 'none' }] } }]) {
    const value = { ...snapshot, ...invalid };
    expect(() => parseTeamPlanSnapshot(JSON.stringify(value))).toThrow();
    await expect(send({ snapshot: value, memberId })).rejects.toThrow();
  }
  expect(() => parseTeamPlanSnapshot('{"invalid":')).toThrow('Invalid team plan snapshot');
  const huge = 'é'.repeat(TEAM_PLAN_SNAPSHOT_LIMIT / 2 + 1);
  expect(() => parseTeamPlanSnapshot(huge)).toThrow(/limit/);
  await expect(send({ snapshot: { ...snapshot, projectName: huge }, memberId })).rejects.toThrow(/too large/);
});

it.each([[300, 200], [1_001, 413]])('with %i open cards answers %i and never loses later cards', async (count, status) => {
  const f = await fixture();
  const insert = f.db.prepare('INSERT INTO cards (id, project_id, column_id, title, description, position, created_at, updated_at) ' +
    'SELECT ?, project_id, column_id, title, description, ?, created_at, updated_at FROM cards WHERE id = ?');
  f.db.transaction(() => {
    for (let i = 1; i < count; i++) insert.run(randomUUID(), i, f.card.id);
  })();
  expect((await f.request()).status).toBe(status);
  if (status === 200) expect((await f.client().teamPlanSnapshot(f.target)).cards).toHaveLength(count);
  else await expect(f.client().teamPlanSnapshot(f.target)).rejects.toThrow(SNAPSHOT_TOO_LARGE);
});

it('drops an agreement with a missing peer and a damaged checklist without retaining source identifiers', async () => {
  const f = await fixture();
  const { store, projectId, columnId, card, credential } = f;
  const other = store.createCard({ projectId, columnId, title: 'Archived task' });
  saveTeamCoordination(store, { ...f.target, credential, cardId: card.id, cardIds: [card.id, other.id],
    groupId: null, expectedRevision: 0, agreement: 'No longer current' });
  const list = createWhiteboardNode(store, { projectId, title: 'Draft', x: 8, y: 8, planState: 'draft', shape: 'note',
    contentKind: 'checklist', checklistItems: [{ id: 'list-item', text: 'Unsafe to use', done: false }] });
  f.db.prepare('UPDATE whiteboard_nodes SET checklist_json = ? WHERE id = ?').run('{"invalid":"source-text"}', list.id);
  store.setCardArchived({ id: other.id, archived: true });
  const result = await f.client().teamPlanSnapshot(f.target);
  expect(result.agreements).toEqual([]);
  expect(result.whiteboard.nodes[0]?.checklistItems).toEqual([]);
  expect(result.omissions.sort()).toEqual(['invalid-checklists', 'unavailable-links']);
  for (const hidden of [other.id, 'No longer current', 'source-text']) expect(JSON.stringify(result)).not.toContain(hidden);
});

it('never accepts a different card title, extra attachments or links outside the file', async () => {
  const f = await fixture();
  const { store, projectId, card } = f;
  const first = createWhiteboardNode(store, { projectId, title: 'Before', x: 0, y: 0,
    reference: { kind: 'card', cardId: card.id } });
  const second = createWhiteboardNode(store, { projectId, title: 'After', x: 150, y: 10 });
  createWhiteboardEdge(store, { projectId, sourceId: first.id, targetId: second.id });
  const { snapshot } = f.read();
  const { whiteboard } = snapshot;
  const linked = whiteboard.nodes.find(n => n.id === first.id)!;
  for (const change of [{ title: 'Disagrees' }, { cardId: randomUUID() }, { sectionId: randomUUID() },
    { localAttachment: true }, { materialUrl: 'https://example.invalid' }, { shape: 'image' },
    { description: 'file:///local' }, { x: 100_001 }, { width: -1 }]) {
    const nodes = whiteboard.nodes.map(node => node === linked ? { ...linked, ...change } : node);
    expect(() => parseTeamPlanSnapshot(JSON.stringify({ ...snapshot, whiteboard: { ...whiteboard, nodes } }))).toThrow();
  }
  whiteboard.edges[0]!.targetId = randomUUID();
  expect(() => parseTeamPlanSnapshot(JSON.stringify(snapshot))).toThrow();
});

describe('sub-boards', () => {
  async function levels() {
    const f = await fixture();
    const { store, projectId, credential, card } = f;
    const send = (operation: TeamWhiteboardOperation) => applyTeamWhiteboardMutation(store, { credential, projectId, operation, mutationId: randomUUID() });
    const add = (title: string, extra: object = {}) => send({ kind: 'create-node', title, x: 0, y: 0, ...extra }).node!;
    const city = add('City'), machine = add('Machine', { subBoard: true, x: 600 });
    const slot = add('Slot', { boardId: machine.id }), purse = add('Purse', { boardId: machine.id, subBoard: true, x: 300 });
    const coin = add('Coin', { boardId: purse.id });
    send({ kind: 'create-edge', sourceId: city.id, targetId: machine.id, label: 'has' });
    send({ kind: 'create-edge', sourceId: slot.id, targetId: purse.id, label: 'into' });
    const parts = send({ kind: 'create-column', title: 'Parts', x: 0, y: 400, boardId: machine.id }).section!;
    const spring = add('Spring', { boardId: machine.id, sectionId: parts.id });
    createWhiteboardFreeLine(store, { projectId, x1: 0, y1: 0, x2: 90, y2: 0, label: 'Edge of the coin', boardId: purse.id });
    createWhiteboardNode(store, { projectId, title: 'Linked', x: 40, y: 300, boardId: purse.id, reference: { kind: 'card', cardId: card.id } });
    return { ...f, send, add, city, machine, slot, purse, coin, parts, spring };
  }

  it('copies every level of the Whiteboard with its connections, columns and lines', async () => {
    const { client, target, city, machine, slot, purse, coin, parts, spring, card, projectId } = await levels();
    const copy = await client().teamPlanSnapshot(target);
    expect(copy.version).toBe(2);
    const at = (id: string) => copy.whiteboard.nodes.find(node => node.id === id);
    expect(at(city.id)).toMatchObject({ boardId: null, subBoard: false });
    expect(at(machine.id)).toMatchObject({ title: 'Machine', boardId: null, subBoard: true, description: '' });
    expect(at(slot.id)).toMatchObject({ boardId: machine.id, subBoard: false });
    expect(at(purse.id)).toMatchObject({ boardId: machine.id, subBoard: true });
    expect(at(coin.id)).toMatchObject({ boardId: purse.id });
    expect(at(spring.id)).toMatchObject({ boardId: machine.id, sectionId: parts.id });
    expect(copy.whiteboard.nodes.find(node => node.cardId === card.id)).toMatchObject({ boardId: purse.id });
    expect(copy.whiteboard.sections).toMatchObject([{ title: 'Parts', boardId: machine.id }]);
    expect(copy.whiteboard.lines).toMatchObject([{ label: 'Edge of the coin', boardId: purse.id }]);
    expect(copy.whiteboard.edges.map(edge => edge.label).sort()).toEqual(['has', 'into']);
    expect(parseTeamPlanSnapshot(JSON.stringify(copy))).toEqual(copy);
    expect(copy.projectId).toBe(projectId);
  });

  it('gives an older app the copy it can read, where a box names what lies in it', async () => {
    const { request, target, client, machine, slot } = await levels();
    const { snapshot } = await (await request()).json() as { snapshot: TeamPlanSnapshot };
    expect(snapshot.version).toBe(1);
    expect(snapshot.whiteboard.nodes.map(node => node.title).sort()).toEqual(['City', 'Machine']);
    expect(snapshot.whiteboard.nodes.find(node => node.id === machine.id)!.description).toContain('Slot');
    expect(snapshot.whiteboard).toMatchObject({ sections: [], lines: [], edges: [{ label: 'has' }] });
    for (const node of snapshot.whiteboard.nodes) expect(Object.keys(node)).not.toEqual(expect.arrayContaining(['boardId']));
    expect(JSON.stringify(snapshot)).not.toContain(slot.id);
    expect(parseTeamPlanSnapshot(JSON.stringify(snapshot))).toEqual(snapshot);
    for (const query of ['?levels=0', '?levels=1&x=1', '?levels=1&levels=1', '?Levels=1']) expect((await request(undefined, query)).status).toBe(400);
    expect((await client().teamPlanSnapshot(target)).version).toBe(2);
  });

  it('keeps the same file for a Whiteboard without sub-boards', async () => {
    const f = await fixture();
    createWhiteboardNode(f.store, { projectId: f.projectId, title: 'City', x: 0, y: 0 });
    const [plain, asked] = await Promise.all(['', '?levels=1'].map(async query => (await (await f.request(undefined, query)).json() as { snapshot: TeamPlanSnapshot }).snapshot));
    expect({ ...asked, exportedAt: '' }).toEqual({ ...plain, exportedAt: '' });
    expect(asked!.version).toBe(1);
  });

  it('still reads from a host that refuses the question for levels', async () => {
    const f = await fixture(), asked: string[] = [];
    const client = f.client(async (url, init) => {
      asked.push(String(url).split('/plan-snapshot')[1]!);
      return String(url).endsWith('?levels=1') ? Response.json({ error: 'Invalid request body' }, { status: 400 }) : fetch(url, init);
    });
    expect((await client.teamPlanSnapshot(f.target)).version).toBe(1);
    expect(asked).toEqual(['?levels=1', '']);
    const refused = f.client(async () => Response.json({}, { status: 403 }));
    await expect(refused.teamPlanSnapshot(f.target)).rejects.toThrow(TeamRemoteAccessDeniedError);
    const without = f.client(async () => Response.json({}, { status: 404 }));
    await expect(without.teamPlanSnapshot(f.target)).rejects.toThrow('noch keine Lesekopie');
  });

  it('rejects a file whose levels do not hold together', async () => {
    const { client, target, city, machine, slot, purse, coin, parts } = await levels();
    const copy = await client().teamPlanSnapshot(target);
    const wrong = (change: (board: TeamPlanSnapshot['whiteboard'], doc: TeamPlanSnapshot) => void) => {
      const doc = structuredClone(copy);
      change(doc.whiteboard, doc);
      expect(() => parseTeamPlanSnapshot(JSON.stringify(doc)), change.toString()).toThrow('Invalid team plan snapshot');
    };
    const node = (board: TeamPlanSnapshot['whiteboard'], id: string) => board.nodes.find(item => item.id === id)!;
    wrong(board => { node(board, coin.id).boardId = randomUUID(); });
    wrong(board => { node(board, coin.id).boardId = slot.id; });
    wrong(board => { node(board, machine.id).boardId = purse.id; });
    wrong(board => { node(board, machine.id).boardId = machine.id; });
    wrong(board => { node(board, slot.id).boardId = null; });
    wrong(board => { node(board, city.id).sectionId = parts.id; });
    wrong(board => { board.sections[0]!.boardId = coin.id; });
    wrong(board => { board.lines[0]!.boardId = parts.id; });
    wrong(board => { delete board.lines[0]!.boardId; });
    wrong(board => { delete node(board, city.id).subBoard; });
    wrong(board => { Object.assign(node(board, city.id), { subBoard: 'yes' }); });
    wrong(board => { Object.assign(node(board, purse.id), { planState: 'draft' }); });
    wrong(board => { Object.assign(node(board, purse.id), { shape: 'note', contentKind: 'checklist' }); });
    wrong((board, doc) => { doc.omissions = ['local-attachments'];
      Object.assign(node(board, purse.id), { title: '[Local attachment]', description: '', localAttachment: true }); });
    wrong((_, doc) => { doc.version = 1; });
    wrong((_, doc) => { Object.assign(doc, { version: 3 }); });
    // Deeper than the app itself allows.
    wrong(board => {
      let above = purse.id;
      for (let depth = 0; depth < 7; depth++) { const id = randomUUID(); board.nodes.push({ ...node(board, purse.id), id, boardId: above }); above = id; }
    });
  });
});
