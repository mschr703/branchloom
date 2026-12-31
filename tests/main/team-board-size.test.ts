import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { StudioStore } from '../../src/main/store';
import type { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamCoordinatorHttp } from '../../src/main/team-coordinator-http';
import type { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { createWhiteboardNode } from '../../src/main/whiteboard';
import { readTeamWhiteboard } from '../../src/main/team-whiteboard';
import { acceptTeamMemberInvite, createTeamMemberInvite, createTeamWorkspace } from '../../src/main/team-workspace';

async function hosted(count: number, answer: (value: Record<string, unknown>) => Record<string, unknown> = value => value) {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-board-size-'));
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const server = new TeamCoordinatorHttp(store);
  onTestFinished(async () => { await server.close(); store.close(); rmSync(root, { recursive: true, force: true, maxRetries: 3 }); });
  const project = store.createProject({ name: 'Large synthetic project', path: root });
  const columns = store.snapshot(project.id).columns;
  const cards = store.db.transaction(() => Array.from({ length: count }, (_, index) => store.createCard({ projectId: project.id,
    columnId: columns[index % 3]!.id, title: 'Task ' + (index + 1) })))();
  const owner = createTeamWorkspace(store.db, { workspaceName: 'Synthetic team', projectId: project.id, ownerName: 'Owner' });
  const reader = acceptTeamMemberInvite(store.db, createTeamMemberInvite(store.db, owner.credential, owner.workspaceId, 'viewer').secret, 'Reader');
  const base = await server.start();
  const url = `${base}/v1/projects/${project.id}/board`;
  const get = async (query = '') => {
    const response = await fetch(url + query, { headers: { Authorization: `Bearer ${reader.credential}` } });
    return { status: response.status, body: await response.json() as { cards: { id: string }[]; totalCards: number; truncated: boolean } };
  };
  const remote = new TeamRemoteClient({ get: async () => ({ coordinatorUrl: 'https://team.example.test', credential: reader.credential,
    memberId: reader.member.id }) } as unknown as TeamConnectionStore, {} as TeamJoinAttemptStore,
  (async (input: string | URL | Request, init?: RequestInit) => Response.json(answer(await (await fetch(
    String(input).replace('https://team.example.test', base), init)).json() as Record<string, unknown>))) as typeof fetch);
  const scope = { workspaceId: owner.workspaceId, projectId: project.id };
  return { store, cards, project, owner, get, board: (focusCardId?: string) => remote.board({ ...scope, focusCardId, cards: 'all' }), short: () => remote.board(scope) };
}

it.each([199, 200, 201, 300])('gives a current app all %i cards and an older one the bounded list', async count => {
  const { cards, get, board, short } = await hosted(count);
  const older = await get();
  expect(older.body.cards).toHaveLength(Math.min(count, 200));
  expect(older.body).toMatchObject({ totalCards: count, truncated: count > 200 });
  const all = await board();
  expect(new Set(all.cards.map(card => card.id))).toEqual(new Set(cards.map(card => card.id)));
  expect(all).toMatchObject({ totalCards: count, truncated: false });
  expect((await short()).cards).toHaveLength(Math.min(count, 200));
});

it('counts only open cards of this project and rejects an unknown request', async () => {
  const { store, cards, get, board } = await hosted(203);
  store.setCardArchived({ id: cards[0]!.id, archived: true });
  store.db.prepare("UPDATE cards SET archived_at = '2026-01-01T00:00:00.000Z' WHERE id = ?").run(cards[1]!.id);
  store.db.prepare("INSERT INTO local_card_trash (card_id, deleted_at, stamp, indexed) VALUES (?, '2026-01-01T00:00:00.000Z', 'x', 0)").run(cards[1]!.id);
  const all = await board(cards[0]!.id);
  expect(all.totalCards).toBe(201);
  expect(all.cards.map(card => card.id)).not.toEqual(expect.arrayContaining([cards[0]!.id]));
  expect(all.cards).toHaveLength(201);
  for (const query of ['?cards=some', '?cards=', '?cards=all&cards=all', '?results=some', '?results=', '?results=all&results=all']) expect((await get(query)).status).toBe(400);
});

it('stays bounded above 1,000 cards, says how many there are and still includes a linked card', async () => {
  const { cards, board, get } = await hosted(1_002);
  const loaded = new Set((await get('?cards=all')).body.cards.map(card => card.id));
  const outside = cards.find(card => !loaded.has(card.id))!;
  const all = await board(outside.id);
  expect(all).toMatchObject({ totalCards: 1_002, truncated: true });
  expect(all.cards).toHaveLength(1_000);
  expect(all.cards.some(card => card.id === outside.id)).toBe(true);
});

it('believes no malformed answer about adopted results', async () => {
  let answer = {};
  const { board } = await hosted(1, value => ({ ...value, ...answer })), adopted = () => ({ cardId: randomUUID(), transferId: randomUUID(), runId: randomUUID() });
  const [first, second] = [adopted(), adopted()];
  answer = { adoptedResults: [first, { ...second, more: 'private' }] };
  expect((await board()).adoptedResults).toEqual([first, second]);
  for (const adoptedResults of [null, {}, [null], [{ ...first, runId: undefined }], [{ ...first, cardId: 'card' }], [first, { ...second, cardId: first.cardId }], Array.from({ length: 5_001 }, adopted)]) {
    answer = { adoptedResults };
    await expect(board()).rejects.toThrow('invalid team board');
  }
  const { cards: [card] } = (answer = {}, await board());
  answer = { cards: [{ ...card, settled: true }] };
  expect((await board()).cards).toMatchObject([{ settled: true }]);
  answer = { cards: [{ ...card, settled: 'yes' }] };
  await expect(board()).rejects.toThrow('invalid team board');
});

it('accepts the bounded list of an older team server without inventing a total', async () => {
  const { board } = await hosted(201, ({ totalCards: _total, cards, ...value }) => ({ ...value, cards: (cards as unknown[]).slice(0, 200), truncated: true }));
  const older = await board();
  expect(older).toMatchObject({ truncated: true });
  expect(older).not.toHaveProperty('totalCards');
  for (const totalCards of [199, -1, 1.5, '201']) {
    const broken = await hosted(1, value => ({ ...value, cards: Array(200).fill((value.cards as unknown[])[0]), totalCards }));
    await expect(broken.board()).rejects.toThrow('invalid team board');
  }
});

it('names a Whiteboard box after its card, wherever the card stands on a large board', async () => {
  const { store, cards, project, owner, get } = await hosted(300);
  const first = new Set((await get()).body.cards.map(card => card.id));
  const outside = cards.find(card => !first.has(card.id))!;
  createWhiteboardNode(store, { projectId: project.id, title: 'Box', x: 0, y: 0, planState: 'accepted', shape: 'card',
    reference: { kind: 'card', cardId: outside.id } });
  const board = readTeamWhiteboard(store, { credential: owner.credential, projectId: project.id });
  expect(board.nodes[0]).toMatchObject({ title: outside.title, linkedTask: { cardId: outside.id, columnId: outside.columnId } });
});
