import { randomUUID } from 'node:crypto';
import { chmodSync, copyFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { createCoordinatorDatabaseBackup, restoreCoordinatorDatabaseBackup } from '../../src/main/team-coordinator-backup';
import { teamCardFixture } from './team-card-fixture';

type Fixture = Awaited<ReturnType<typeof teamCardFixture>>;

const columns = (f: Fixture) => f.store.snapshot(f.projectId).columns.map(column => column.id);
const place = (f: Fixture) => columns(f).indexOf(f.store.card(f.card.id).columnId);
const move = (f: Fixture, to: number, expectedRevision: number) => ({ workspaceId: f.scope.workspaceId, projectId: f.projectId,
  cardId: f.card.id, columnId: columns(f)[to]!, expectedRevision, mutationId: randomUUID() });
const revision = async (f: Fixture, client: ReturnType<Fixture['client']>) =>
  (await client.board({ workspaceId: f.scope.workspaceId, projectId: f.projectId })).cards.find(card => card.id === f.card.id)!.revision;

/** The other device has seen a move that the restored team never had. Then the owner moves the same card elsewhere. */
async function restored(f: Fixture, restore: () => Promise<string>) {
  const owner = f.client(), other = f.client(f.admin), start = await revision(f, owner);
  const file = await restore();
  await owner.moveCard({ ...move(f, 1, start), expectedMemberId: f.scope.expectedMemberId });
  const known = await revision(f, other);
  await f.restart(file);
  await owner.moveCard({ ...move(f, 2, await revision(f, owner)), expectedMemberId: f.scope.expectedMemberId });
  expect((await revision(f, owner))).toBe(known);
  return { owner, other, known };
}

const officialRestore = (f: Fixture) => async () => {
  if (process.platform !== 'win32') { chmodSync(f.root, 0o700); chmodSync(join(f.root, 'team.sqlite'), 0o600); }
  const backup = await createCoordinatorDatabaseBackup({ dataDirectory: f.root, backupDirectory: join(f.root, 'backups') });
  return (await restoreCoordinatorDatabaseBackup({ backupFile: backup.file, targetDirectory: join(f.root, 'restored') })).file;
};

it('refuses a move that was prepared before the team was restored, even when the card number fits again', async () => {
  const f = await teamCardFixture(), { other, known } = await restored(f, officialRestore(f));
  await expect(other.moveCard({ ...move(f, 3, known), expectedMemberId: f.admin.member.id })).rejects.toThrow('Team data changed. Reload before retrying.');
  expect(place(f)).toBe(2);
  // After reading the board again the same person can move the card.
  await other.moveCard({ ...move(f, 3, await revision(f, other)), expectedMemberId: f.admin.member.id });
  expect(place(f)).toBe(3);
});

it('notices a team file that was put back by hand', async () => {
  const f = await teamCardFixture(), copy = join(f.root, 'copy.sqlite');
  const { other, known } = await restored(f, async () => {
    f.store.db.pragma('wal_checkpoint(TRUNCATE)');
    copyFileSync(join(f.root, 'team.sqlite'), copy);
    return copy;
  });
  await expect(other.moveCard({ ...move(f, 3, known), expectedMemberId: f.admin.member.id })).rejects.toThrow('Team data changed. Reload before retrying.');
  expect(place(f)).toBe(2);
});

it('covers the other changes that name the number they were made for', async () => {
  const f = await teamCardFixture(), { other, known } = await restored(f, officialRestore(f));
  const { cardId, mutationId, expectedRevision } = move(f, 3, known), scope = { workspaceId: f.scope.workspaceId, projectId: f.projectId };
  await expect(other.setCardPriority({ ...scope, cardId, mutationId, expectedRevision, priority: 'high' })).rejects.toThrow('Team data changed.');
  expect(f.store.card(cardId).priority).not.toBe('high');
});

it('keeps what was prepared before an ordinary restart', async () => {
  const f = await teamCardFixture(), other = f.client(f.admin), known = await revision(f, other);
  await f.restart();
  await other.moveCard({ ...move(f, 3, known), expectedMemberId: f.admin.member.id });
  expect(place(f)).toBe(3);
});

it('lets the next attempt through once the refusal was seen, also where no board is read', async () => {
  const f = await teamCardFixture(), { other, known } = await restored(f, officialRestore(f));
  await expect(other.moveCard({ ...move(f, 3, known), expectedMemberId: f.admin.member.id })).rejects.toThrow('Team data changed.');
  await other.moveCard({ ...move(f, 3, f.store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(f.card.id) as number), expectedMemberId: f.admin.member.id });
  expect(place(f)).toBe(3);
});

it('names the state only for changes with a number, and only to a team server that has one', async () => {
  const f = await teamCardFixture(), sent: string[] = [];
  let hidden = true;
  const send = vi.fn(async (...[url, init]: Parameters<typeof fetch>) => {
    if (init?.body) sent.push(String(init.body));
    const response = await fetch(url, init);
    if (!hidden || !String(url).includes('/board')) return response;
    const { dataState: _, ...older } = await response.json() as Record<string, unknown>;
    return Response.json(older);
  });
  const client = f.client(undefined, send as typeof fetch), scope = { workspaceId: f.scope.workspaceId, projectId: f.projectId };
  await client.moveCard({ ...move(f, 1, await revision(f, client)), expectedMemberId: f.scope.expectedMemberId });
  expect(sent.splice(0).join()).not.toContain('dataState');
  hidden = false;
  await client.moveCard({ ...move(f, 2, await revision(f, client)), expectedMemberId: f.scope.expectedMemberId });
  expect(JSON.parse(sent.splice(0)[0]!)).toMatchObject({ dataState: (await (await f.raw('/board')).json() as { dataState: string }).dataState });
  await client.createCard({ ...scope, columnId: columns(f)[0]!, title: 'Next stop', mutationId: randomUUID() });
  expect(sent.splice(0).join()).not.toContain('dataState');
});

it('still accepts an older app, which names no state', async () => {
  const f = await teamCardFixture(), { cardId, workspaceId: _, projectId: __, ...command } = move(f, 1, 0);
  expect((await f.raw(`/cards/${cardId}/column`, command)).status).toBe(200);
  const refused = await f.raw(`/cards/${cardId}/column`, { ...move(f, 2, 1), dataState: randomUUID() });
  expect(refused.status).toBe(409);
  expect(await refused.json()).toEqual({ error: 'Team data changed. Reload before retrying.', dataState: expect.any(String) });
});
