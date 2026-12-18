import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { StudioStore } from '../../src/main/store';
import { checkedBoardChange, checkedBoardReceipt, type TeamBoardChange } from '../../src/shared/team-board-change';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from('sealed:' + value),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};
const cleanups: (() => Promise<void>)[] = [];
afterEach(async () => { for (const close of cleanups.splice(0)) await close(); });

async function fixture(grant = true) {
  const root = mkdtempSync(join(tmpdir(), 'shared-positions-'));
  const guestRoot = join(root, 'guest');
  mkdirSync(guestRoot);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  cleanups.push(async () => { await host.close(); store.close(); rmSync(root, { recursive: true, force: true }); });
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
  const project = store.createProject({ name: 'Board', path: root });
  const columns = store.snapshot(project.id).columns;
  const from = columns[0]!.id, to = columns[1]!.id;
  const cards = ['A', 'B', 'C'].map(title => ({
    cardId: store.createCard({ projectId: project.id, columnId: from, title }).id, from, revision: 0,
  }));
  const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
  const invite = await host.invite(project.id, 'editor');
  const member = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl,
    inviteSecret: invite.inviteSecret, displayName: 'Member' });
  const authorize = (value: boolean) => host.setCapabilityGrant(project.id, member.memberId, 'manage_task', value);
  if (grant) await authorize(true);
  const scope = { projectId: project.id, workspaceId: workspace.workspaceId, expectedMemberId: member.memberId };
  const change: TeamBoardChange = { ...scope, cards: cards.slice(0, 2), action: 'move', mutationId: randomUUID(), columnId: to };
  return { store, host, guest, scope, from, to, cards, authorize, change, board: () => guest.board(scope) };
}

it('persists a batch in supplied order once across reconnection, with no launch or implicit agent permission', async () => {
  const f = await fixture();
  const { guest, change, store } = f;
  expect((await f.board()).supportsBoardChanges).toBe(true);
  const result = await guest.changeBoard(change);
  expect(result).toEqual({ mutationId: change.mutationId, columnId: f.to, repeated: false,
    cards: change.cards.map(c => ({ cardId: c.cardId, revision: 1 })) });
  await f.host.close();
  await expect(guest.changeBoard(change)).rejects.toThrow('unavailable');
  await f.host.resumeSavedHost();
  expect(await guest.changeBoard(change)).toEqual({ ...result, repeated: true });
  const live = (await f.board()).cards;
  expect(live.filter(c => c.columnId === f.to).map(c => [c.title, c.revision])).toEqual([['A', 1], ['B', 1]]);
  expect(live.find(c => c.title === 'C')).toMatchObject({ columnId: f.from, revision: 0 });
  expect(store.db.prepare('SELECT * FROM card_column_events').all()).toHaveLength(2);
  expect(store.db.prepare('SELECT * FROM team_agent_launches').all()).toHaveLength(0);
  await expect(guest.changeBoard({ ...change, cards: [...change.cards].reverse() })).rejects.toThrow('changed');
  await f.authorize(false);
  await expect(guest.changeBoard(change)).rejects.toThrow();
});

it('rejects stale batches entirely, including the first card and its history, and rolls back a late failure', async () => {
  const { change, guest, store, board } = await fixture();
  const second = change.cards[1]!.cardId;
  store.db.prepare('UPDATE cards SET content_revision = 1 WHERE id = ?').run(second);
  await expect(guest.changeBoard(change)).rejects.toThrow('changed');
  expect((await board()).cards.map(c => c.revision)).toEqual([0, 1, 0]);
  change.cards[1]!.revision = 1;
  store.db.exec(`CREATE TEMP TRIGGER fail_command BEFORE INSERT ON team_card_commands
    BEGIN SELECT RAISE(ABORT, 'no receipt'); END`);
  await expect(guest.changeBoard(change)).rejects.toThrow();
  expect(store.db.prepare('SELECT * FROM card_column_events').all()).toHaveLength(0);
  expect((await board()).cards.map(c => [c.title, c.revision])).toEqual([['A', 0], ['B', 1], ['C', 0]]);
  store.db.exec('DROP TRIGGER fail_command');
  expect((await guest.changeBoard(change)).repeated).toBe(false);
});

it('only swaps a still-adjacent pair and never starts the automatic column on a reorder', async () => {
  const f = await fixture();
  const { guest, cards, store } = f;
  store.db.prepare('UPDATE columns SET auto_start = 1 WHERE id = ?').run(f.from);
  const down: TeamBoardChange = { ...f.change, columnId: f.from, action: 'down' };
  await expect(guest.changeBoard({ ...down, cards: [cards[0]!, cards[2]!] })).rejects.toThrow('changed');
  await expect(guest.changeBoard({ ...down, action: 'up' })).rejects.toThrow('changed');
  expect((await guest.changeBoard(down)).repeated).toBe(false);
  expect((await guest.changeBoard(down)).repeated).toBe(true);
  expect((await f.board()).cards.map(c => [c.title, c.revision])).toEqual([['B', 0], ['A', 0], ['C', 0]]);
  expect(store.db.prepare('SELECT * FROM card_column_events').all()).toHaveLength(0);
  expect(store.db.prepare('SELECT * FROM team_agent_launches').all()).toHaveLength(0);
  await expect(guest.changeBoard({ ...down, mutationId: randomUUID() })).rejects.toThrow('changed');
  const up = { ...down, action: 'up' as const, mutationId: randomUUID() };
  expect((await guest.changeBoard(up)).repeated).toBe(false);
  expect((await f.board()).cards.map(c => [c.title, c.revision])).toEqual([['A', 0], ['B', 0], ['C', 0]]);
});

it('binds changes to the caller, permission, project, card state and manual target at commit', async () => {
  const { change, guest, store, authorize, to, from, cards, board } = await fixture(false);
  await expect(guest.changeBoard(change)).rejects.toThrow();
  await authorize(true);
  await expect(guest.changeBoard({ ...change, expectedMemberId: randomUUID() })).rejects.toThrow();
  await expect(guest.changeBoard({ ...change, projectId: randomUUID() })).rejects.toThrow();
  await expect(guest.changeBoard({ ...change, columnId: randomUUID() })).rejects.toThrow('changed');
  store.db.prepare('UPDATE columns SET auto_start = 1 WHERE id = ?').run(to);
  await expect(guest.changeBoard(change)).rejects.toThrow('changed');
  store.db.prepare('UPDATE columns SET auto_start = 0 WHERE id = ?').run(to);
  store.setCardArchived({ id: cards[1]!.cardId, archived: true });
  await expect(guest.changeBoard(change)).rejects.toThrow('changed');
  expect((await board()).cards.every(c => c.columnId === from && c.revision === 0)).toBe(true);
  expect(store.db.prepare('SELECT * FROM team_card_commands').all()).toHaveLength(0);
});

it('validates exact command and receipt, including bounds, unique ids, direction and every revision', () => {
  const from = randomUUID();
  const command: TeamBoardChange = { workspaceId: randomUUID(), projectId: randomUUID(), expectedMemberId: randomUUID(),
    mutationId: randomUUID(), action: 'move', columnId: randomUUID(),
    cards: Array.from({ length: 50 }, () => ({ cardId: randomUUID(), from, revision: 2 })) };
  expect(checkedBoardChange(command)).toEqual(command);
  const first = command.cards[0]!;
  for (const bad of [{ action: 'down' }, { action: 'other' }, { columnId: from }, { start: true },
    { cards: [] }, { cards: [first, first] }, { cards: [...command.cards, { ...first, cardId: randomUUID() }] },
    { cards: [{ ...first, revision: -1 }] }, { cards: [{ ...first, revision: Number.MAX_SAFE_INTEGER }] }])
    expect(() => checkedBoardChange({ ...command, ...bad })).toThrow();
  const receipt = { mutationId: command.mutationId, columnId: command.columnId, repeated: false,
    cards: command.cards.map(c => ({ cardId: c.cardId, revision: c.revision + 1 })) };
  expect(checkedBoardReceipt(receipt, command)).toEqual(receipt);
  for (const bad of [{ cards: receipt.cards.slice(1) }, { cards: [...receipt.cards].reverse() },
    { agentLaunch: {} }, { mutationId: randomUUID() }, { columnId: randomUUID() },
    { cards: receipt.cards.map(c => ({ ...c, revision: 2 })) }])
    expect(() => checkedBoardReceipt({ ...receipt, ...bad }, command)).toThrow();
});

it('refuses active queues and a newly automatic destination without generating launch or movement history', async () => {
  const { guest, store, change, from, to, cards, scope, board } = await fixture();
  store.db.prepare("INSERT INTO project_queues (project_id,state,updated_at) VALUES (?,'running',?) ON CONFLICT(project_id) DO UPDATE SET state='running'")
    .run(scope.projectId, new Date().toISOString());
  await expect(guest.changeBoard(change)).rejects.toThrow();
  await expect(guest.changeBoard({ ...change, action: 'down', columnId: from })).rejects.toThrow();
  store.db.prepare("UPDATE project_queues SET state='off' WHERE project_id=?").run(scope.projectId);
  const single = { ...scope, cardId: cards[0]!.cardId, columnId: to, mutationId: randomUUID(), expectedRevision: 0 };
  store.db.prepare('UPDATE columns SET auto_start = 1 WHERE id = ?').run(to);
  await expect(guest.moveCard({ ...single, expectedAutoStart: false })).rejects.toThrow('changed');
  store.db.prepare('UPDATE columns SET auto_start = 0 WHERE id = ?').run(to);
  await expect(guest.moveCard({ ...single, expectedAutoStart: true })).rejects.toThrow('changed');
  expect((await board()).cards.every(c => c.columnId === from && c.revision === 0)).toBe(true);
  expect(store.db.prepare('SELECT * FROM team_agent_launches').all()).toHaveLength(0);
  expect(store.db.prepare('SELECT * FROM card_column_events').all()).toHaveLength(0);
  expect((await guest.moveCard({ ...single, expectedAutoStart: false })).revision).toBe(1);
});

it('serializes competing batches without committing the losing selection or double-counting events', async () => {
  const { change, guest, cards, store, board, to } = await fixture();
  const result = await Promise.allSettled([guest.changeBoard(change),
    guest.changeBoard({ ...change, cards: [cards[2]!, cards[1]!], mutationId: randomUUID() })]);
  expect(result.filter(item => item.status === 'fulfilled')).toHaveLength(1);
  const positions = (await board()).cards;
  expect(positions.filter(c => c.columnId === to && c.revision === 1)).toHaveLength(2);
  expect(positions.filter(c => c.revision === 0)).toHaveLength(1);
  expect(positions.find(c => c.title === 'B')!.columnId).toBe(to);
  expect(store.db.prepare('SELECT * FROM team_card_commands').all()).toHaveLength(1);
  expect(store.db.prepare('SELECT * FROM card_column_events').all()).toHaveLength(2);
});
