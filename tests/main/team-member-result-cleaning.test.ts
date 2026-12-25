import { randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { checkedRetention, cleanMemberResults } from '../../src/main/team-member-result-cleaning';
import { confirmedMemberTransfers, TeamMemberTransferStore, type MemberTransferManifest } from '../../src/main/team-member-transfer-store';
import { hostedProject } from './agent-context-fixture';
import { handOver, of, type Project } from './member-result-fixture';

const DAY = 86_400_000, keep = { adoptedDays: 14, declinedDays: 30 };
const start = (pickup: Parameters<typeof hostedProject>[2] = keep) => hostedProject(undefined, undefined, pickup);
const fileOf = (f: Project, { transferId }: MemberTransferManifest) => join(f.store.appDataDirectory, 'member-result-transfers', `${transferId}.bundle`);
/** Days during which the service runs, one pass a day. The clock on the wall says whatever it likes. */
function pass(f: Project, days: number, wall = () => new Date()) {
  const transfers = new TeamMemberTransferStore(f.store.db, f.store.appDataDirectory);
  cleanMemberResults(f.store.db, transfers, keep, 0, wall().toISOString());
  for (let day = 0; day < days; day += 1) cleanMemberResults(f.store.db, transfers, keep, DAY, wall().toISOString());
}
const listed = async (f: Project, member = f.owner) => new Map((await f.client(member).memberResults(f.scope(member))).map(result => [result.manifest.transferId, result]));

it('deletes an adopted package after 14 days, a declined one after 30 and an open one never', async () => {
  const f = await start(), adopted = (await handOver(f, f.developer)).manifest, declined = (await handOver(f, f.developer, f.create('Fahrplan'))).manifest, open = (await handOver(f, f.developer, f.create('Halte'))).manifest;
  await f.client().decideMemberResult(of(f, adopted), 'adopted');
  await f.client().decideMemberResult(of(f, declined), 'declined');
  const there = () => [adopted, declined, open].map(manifest => existsSync(fileOf(f, manifest)));
  pass(f, 13);
  expect(there()).toEqual([true, true, true]);
  pass(f, 1);
  expect(there()).toEqual([false, true, true]);
  pass(f, 15);
  expect(there()).toEqual([false, true, true]);
  pass(f, 1);
  expect(there()).toEqual([false, false, true]);
  pass(f, 400);
  expect(there()).toEqual([false, false, true]);

  // What was handed over and what became of it stays for good, for both sides.
  for (const member of [f.owner, f.developer]) {
    const results = await listed(f, member);
    expect([adopted, declined, open].map(({ transferId }) => results.get(transferId)?.decision)).toEqual(['adopted', 'declined', null]);
    expect(results.get(declined.transferId)).toMatchObject({ manifest: declined, missing: true, removed: true });
    expect(results.get(open.transferId)).not.toHaveProperty('missing');
  }
  expect((await f.client().board(f.scope())).cards.find(card => card.id === f.card)?.lastResult?.decision).toBe('adopted');
  await expect(f.client().memberResultPackage(f.scope(), (await listed(f)).get(declined.transferId)!)).rejects.toThrow('no longer');
});

it('says how long a declined package can still be picked up', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer), left = async () => (await listed(f)).get(manifest.transferId)?.daysLeft;
  expect(await left()).toBeUndefined();
  await f.client().decideMemberResult(of(f, manifest), 'declined');
  expect(await left()).toBe(30);
  pass(f, 28);
  expect(await left()).toBe(2);
  pass(f, 2);
  expect(await left()).toBeUndefined();
});

it.each(['2090-01-01T00:00:00.000Z', '1970-01-01T00:00:00.000Z'])('does not believe a clock that suddenly says %s', async wrong => {
  const f = await start(), { manifest } = await handOver(f, f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  pass(f, 13, () => new Date(wrong));
  expect(existsSync(fileOf(f, manifest))).toBe(true);
  // A decision made while the clock was wrong counts the same.
  const later = (await handOver(f, f.developer, f.create('Fahrplan'))).manifest;
  await f.client().decideMemberResult(of(f, later), 'adopted');
  f.store.db.prepare('UPDATE team_member_result_decisions SET decided_at = ? WHERE transfer_id = ?').run(wrong, later.transferId);
  pass(f, 1);
  expect([manifest, later].map(item => existsSync(fileOf(f, item)))).toEqual([false, true]);
  pass(f, 13);
  expect(existsSync(fileOf(f, later))).toBe(false);
});

it('never counts more than a day at once and nothing at all for a senseless time', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer), transfers = new TeamMemberTransferStore(f.store.db, f.store.appDataDirectory);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  for (const passed of [0, 400 * DAY, NaN, Infinity, -DAY, 400 * DAY]) cleanMemberResults(f.store.db, transfers, keep, passed, new Date().toISOString());
  expect((await listed(f)).get(manifest.transferId)).not.toHaveProperty('missing');
  pass(f, 11);
  expect(existsSync(fileOf(f, manifest))).toBe(true);
  pass(f, 1);
  expect(existsSync(fileOf(f, manifest))).toBe(false);
});

it('starts to count again when the owner decides differently', async () => {
  const f = await start(), { manifest, bundle, receipt } = await handOver(f, f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'declined');
  pass(f, 29);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  pass(f, 13);
  expect(await f.client().memberResultPackage(f.scope(), receipt)).toEqual(bundle);
  pass(f, 1);
  expect(existsSync(fileOf(f, manifest))).toBe(false);
});

it('hears late about an adoption that the app could not report, also without the package', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'declined');
  pass(f, 30);
  expect(await f.client().decideMemberResult(of(f, manifest), 'adopted')).toMatchObject({ decision: 'adopted' });
  pass(f, 20);
  expect((await listed(f, f.developer)).get(manifest.transferId)).toMatchObject({ decision: 'adopted', removed: true });
});

it('keeps an adoption that never reached the server like every open result', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer);
  pass(f, 100);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  pass(f, 13);
  expect(existsSync(fileOf(f, manifest))).toBe(true);
});

it('finishes what a crash between the note and the file left behind', async () => {
  const f = await start(), { manifest, bundle } = await handOver(f, f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  pass(f, 14);
  writeFileSync(fileOf(f, manifest), bundle, { mode: 0o600 });
  // Nobody gets it any more, whatever still lies there.
  expect((await listed(f)).get(manifest.transferId)).toMatchObject({ removed: true });
  expect((await f.raw(`/member-results/${manifest.transferId}/package`)).status).toBe(404);
  await f.restart();
  pass(f, 0);
  expect(readdirSync(join(f.store.appDataDirectory, 'member-result-transfers'))).toEqual([]);
});

it('settles a deletion whose note was lost with the power', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  pass(f, 14);
  f.store.db.prepare('UPDATE team_member_result_cleaning SET removed_at = NULL, kept_ms = ?').run(13 * DAY);
  pass(f, 1);
  expect((await listed(f)).get(manifest.transferId)).toMatchObject({ removed: true });
  expect(confirmedMemberTransfers(f.store.db)).toEqual([]);
});

it('does not call a lost package a deleted one', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer);
  rmSync(fileOf(f, manifest));
  pass(f, 100);
  const found = (await listed(f)).get(manifest.transferId);
  expect(found).toMatchObject({ missing: true });
  expect(found).not.toHaveProperty('removed');
  expect(confirmedMemberTransfers(f.store.db)).toHaveLength(1);
});

it('hands a package over completely although it is deleted meanwhile', async () => {
  const f = await start(), bytes = randomBytes(12 * 1024 * 1024), { manifest } = await handOver(f, f.developer, f.card, bytes);
  await f.client().decideMemberResult(of(f, manifest), 'declined');
  const reader = (await f.raw(`/member-results/${manifest.transferId}/package`)).body!.getReader(), parts = [(await reader.read()).value!];
  pass(f, 30);
  expect(existsSync(fileOf(f, manifest))).toBe(false);
  for (let part = await reader.read(); !part.done; part = await reader.read()) parts.push(part.value);
  expect(Buffer.concat(parts).equals(bytes)).toBe(true);
});

it('answers a repeated upload with the receipt and does not store the package again', async () => {
  const f = await start(), { manifest, bundle, receipt } = await handOver(f, f.developer), member = f.client(f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  pass(f, 14);
  expect(await member.uploadMemberResult({ workspaceId: f.workspaceId, manifest, bundle })).toEqual(receipt);
  expect(await member.memberResultReceipt({ ...f.scope(f.developer), transferId: manifest.transferId })).toEqual(receipt);
  expect(existsSync(fileOf(f, manifest))).toBe(false);
  await expect(member.uploadMemberResult({ workspaceId: f.workspaceId, manifest: { ...manifest, headCommit: 'd'.repeat(40) }, bundle })).rejects.toThrow();
});

it('makes room for new results, and a backup asks only for packages that should be there', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer), small = new TeamMemberTransferStore(f.store.db, f.store.appDataDirectory, { maxStoredBytes: 10 });
  const next = { ...manifest, transferId: randomUUID() }, bundle = Buffer.from('package');
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  expect(() => small.receive(next, bundle)).toThrow('full');
  pass(f, 14);
  small.receive(next, bundle);
  expect(confirmedMemberTransfers(f.store.db).map(item => item.file)).toEqual([`${next.transferId}.bundle`]);
});

it('keeps counting after a restart', async () => {
  const f = await start(), { manifest } = await handOver(f, f.developer);
  await f.client().decideMemberResult(of(f, manifest), 'adopted');
  for (const days of [7, 6]) { pass(f, days); await f.restart(); }
  expect(existsSync(fileOf(f, manifest))).toBe(true);
  pass(f, 1);
  expect(existsSync(fileOf(f, manifest))).toBe(false);
});

it('does this by itself while the service runs, but only where the service asks for it', async () => {
  const [cleaning, plain] = [await start(), await start(true)];
  const due = await Promise.all([cleaning, plain].map(async f => {
    const { manifest } = await handOver(f, f.developer);
    await f.client().decideMemberResult(of(f, manifest), 'adopted');
    pass(f, 13);
    f.store.db.prepare('UPDATE team_member_result_cleaning SET kept_ms = ?').run(14 * DAY);
    return () => existsSync(fileOf(f, manifest));
  }));
  await vi.waitFor(() => expect(due[0]!()).toBe(false), { timeout: 30_000, interval: 200 });
  expect(due[1]!()).toBe(true);
}, 120_000);

it.each([{ adoptedDays: 0, declinedDays: 30 }, { adoptedDays: 14, declinedDays: 1.5 }, { adoptedDays: 14 }, { adoptedDays: 14, declinedDays: 5000 }])('refuses to run with %j', days => {
  expect(() => checkedRetention(days as never)).toThrow('days');
});
