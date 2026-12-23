import { randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { cardWaits, changeCardWait, freeCards, releaseCardWaits } from '../../src/main/card-waits';
import { cardRunGate, reserveCardSession } from '../../src/main/parallel-runs';
import { removeFolder } from '../../src/main/remove-folder';
import { StudioStore } from '../../src/main/store';
import { TeamConnectionStore } from '../../src/main/team-connection-store';
import { TeamJoinAttemptStore } from '../../src/main/team-join-attempt';
import { TeamLocalService } from '../../src/main/team-local-service';
import { TeamRemoteClient } from '../../src/main/team-remote-client';
import { TEAM_RELEASE_CHANGED, TEAM_RELEASE_OPEN } from '../../src/shared/team-card-releases';
import { TEAM_RUN_WAITING } from '../../src/shared/team-run-gate';

const secure = {
  isAsyncEncryptionAvailable: async () => true,
  encryptStringAsync: async (value: string) => Buffer.from(`sealed:${value}`),
  decryptStringAsync: async (value: Buffer) => ({ result: value.toString().slice(7), shouldReEncrypt: false }),
};

/** The device with the project and the app of one member. The owner decides here without opening the team board. */
async function fixture() {
  const root = mkdtempSync(join(tmpdir(), 'branchloom-release-host-'));
  const guestRoot = join(root, 'guest');
  mkdirSync(guestRoot);
  const store = new StudioStore(join(root, 'studio.sqlite'));
  const host = new TeamLocalService(store, new TeamConnectionStore(root, secure));
  onTestFinished(async () => { await host.close(); store.close(); await removeFolder(root); });
  const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secure), new TeamJoinAttemptStore(guestRoot, secure));
  const agent = store.saveAgent({ id: randomUUID(), name: 'Agent', kind: 'codex', command: 'codex', args: [], enabled: true });
  const project = store.createProject({ name: 'Beispielprojekt', path: root });
  const column = (name: string) => store.snapshot(project.id).columns.find(item => item.name === name)!.id;
  const create = (title: string, projectId = project.id) => store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title });
  const first = create('Theke bauen'), next = create('Schild malen');
  changeCardWait(store, { cardId: next.id, prerequisiteCardId: first.id, waits: true });
  const workspace = await host.create({ projectId: project.id, workspaceName: 'Team', ownerName: 'Owner' });
  const invite = await host.invite(project.id, 'editor');
  const member = await guest.beginJoin({ coordinatorUrl: invite.coordinatorUrl, inviteSecret: invite.inviteSecret, displayName: 'Mitglied' });
  const revision = (id = first.id) => store.db.prepare('SELECT content_revision FROM cards WHERE id = ?').pluck().get(id) as number;
  const release = (released = true, cardIds = [next.id], seen = revision()) => host.releaseCardWaits({ prerequisiteCardId: first.id, revision: seen, cardIds, released });
  const gate = async (id = next.id) => (await guest.board({ projectId: project.id, workspaceId: workspace.workspaceId })).cards.find(card => card.id === id)!.runGate;
  /** A run of the member, straight in the data. Its device plays no part here. */
  const reserve = (cardId: string, expiresAt: string) => {
    const id = randomUUID(), at = new Date().toISOString();
    store.db.prepare(`INSERT INTO team_member_runs (id, workspace_id, project_id, card_id, actor_id, device_id, mutation_id, card_revision, base_commit, base_revision,
        card_title, card_brief, card_plan_context, state, created_at, expires_at, updated_at) SELECT ?, workspace_id, project_id, ?, ?, ?, ?, 0, ?, 0, 'x', '', '', 'reserved', ?, ?, ?
      FROM team_projects WHERE project_id=?`).run(id, cardId, member.memberId, randomUUID(), randomUUID(), 'a'.repeat(40), at, expiresAt, at, project.id);
    return id;
  };
  const state = (id: string, value: string) => store.db.prepare('UPDATE team_member_runs SET state=? WHERE id=?').run(value, id);
  return { reserve, state, store, host, member, agent, project, column, create, first, next, revision, release, gate, waits: () => cardWaits(store, project.id)[next.id] };
}

it('asks and releases on the device with the project, and the whole team sees who did it', async () => {
  const f = await fixture();
  expect(f.waits()).toMatchObject([{ state: 'open' }]);
  await expect(f.release()).rejects.toThrow(TEAM_RELEASE_OPEN);
  f.store.moveCard({ id: f.first.id, columnId: f.column('Done') });
  expect(f.waits()).toMatchObject([{ cardId: f.first.id, state: 'confirm', revision: f.revision() }]);
  expect(freeCards(f.store).size).toBe(0);
  expect(cardRunGate(f.store, f.next.id)).toMatchObject({ canStart: false, blockers: ['Vorgänger „Theke bauen“ ist erledigt. Gib die Karte unter „Wartet auf“ frei.'] });
  expect(await f.release()).toEqual({ projectId: f.project.id, free: [f.next.id] });
  expect(f.waits()).toEqual([{ cardId: f.first.id, title: 'Theke bauen', source: 'manual', state: 'done', revision: f.revision(), releasedAt: expect.any(String), by: 'Owner' }]);
  expect([...freeCards(f.store)]).toEqual([[f.next.id, f.waits()![0]!.releasedAt]]);
  expect(await f.gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'released', hand: { by: expect.not.stringMatching(f.member.memberId) } }] });
  reserveCardSession(f.store, { cardId: f.next.id, agentId: f.agent.id });
  expect(freeCards(f.store).size).toBe(0);
});

it('names only the cards that wait for nothing else as free', async () => {
  const f = await fixture();
  const other = f.create('Preise prüfen');
  changeCardWait(f.store, { cardId: f.next.id, prerequisiteCardId: other.id, waits: true });
  f.store.moveCard({ id: f.first.id, columnId: f.column('Done') });
  expect(await f.release()).toEqual({ projectId: f.project.id, free: [] });
  expect(f.waits()!.map(wait => wait.state).sort()).toEqual(['done', 'open']);
});

it('asks again after a change and takes a release back for everybody', async () => {
  const f = await fixture();
  f.store.setCardCompleted({ id: f.first.id, completed: true });
  const seen = f.revision();
  f.store.updateCard({ id: f.first.id, title: 'Theke und Regal bauen' });
  await expect(f.release(true, [f.next.id], seen)).rejects.toThrow(TEAM_RELEASE_CHANGED);
  await f.release();
  f.store.updateCard({ id: f.first.id, title: 'Theke bauen' });
  expect(f.waits()).toMatchObject([{ state: 'confirm', again: true }]);
  await f.release();
  expect((await f.gate())!.canStart).toBe(true);
  expect(await f.release(false)).toEqual({ projectId: f.project.id, free: [] });
  expect(f.waits()).toMatchObject([{ state: 'confirm' }]);
  expect(f.waits()![0]!.again).toBeUndefined();
  expect((await f.gate())!.canStart).toBe(false);
});

it('also releases behind a run of this device that proved nothing', async () => {
  const f = await fixture();
  f.store.finishSession(reserveCardSession(f.store, { cardId: f.first.id, agentId: f.agent.id }).id, 'exited', 0);
  f.store.moveCard({ id: f.first.id, columnId: f.column('Done') });
  expect(await f.gate()).toMatchObject({ dependencies: [{ status: 'blocked', detail: TEAM_RUN_WAITING.local, hand: { releasedAt: null } }] });
  await f.release();
  expect(await f.gate()).toMatchObject({ canStart: true, dependencies: [{ status: 'released', waits: TEAM_RUN_WAITING.local, hand: { releasedAt: expect.any(String) } }] });
});

it('leaves a card out of the news once a member started it', async () => {
  const f = await fixture();
  f.store.moveCard({ id: f.first.id, columnId: f.column('Done') });
  await f.release();
  const run = f.reserve(f.next.id, new Date().toISOString());
  // Only reserved and given back. The card is still waiting for its first run.
  expect(freeCards(f.store).size).toBe(1);
  f.state(run, 'dispatching');
  f.state(run, 'failed');
  expect(freeCards(f.store).size).toBe(0);
});

it('asks nobody about a finished card while a member still works on it', async () => {
  const f = await fixture();
  f.store.moveCard({ id: f.first.id, columnId: f.column('Done') });
  await f.release();
  const run = f.reserve(f.first.id, '2099-01-01T00:00:00.000Z');
  expect(f.waits()).toMatchObject([{ state: 'open' }]);
  expect(cardRunGate(f.store, f.next.id).canStart).toBe(false);
  // Given back before it started. Nothing changed on the card.
  f.store.db.prepare("UPDATE team_member_runs SET expires_at='2020-01-01T00:00:00.000Z' WHERE id=?").run(run);
  expect(f.waits()).toMatchObject([{ state: 'done' }]);
  f.state(run, 'dispatching');
  expect(f.waits()).toMatchObject([{ state: 'open' }]);
  f.state(run, 'failed');
  expect(f.waits()).toMatchObject([{ state: 'confirm', again: true }]);
});

it('keeps projects without a team on this device and never answers for a team without its owner', async () => {
  const f = await fixture();
  mkdirSync(join(f.project.path, 'allein'));
  const alone = f.store.createProject({ name: 'Allein', path: join(f.project.path, 'allein') });
  const first = f.create('Farbe kaufen', alone.id), next = f.create('Wand streichen', alone.id);
  changeCardWait(f.store, { cardId: next.id, prerequisiteCardId: first.id, waits: true });
  f.store.setCardCompleted({ id: first.id, completed: true });
  expect(await f.host.releaseCardWaits({ prerequisiteCardId: first.id, revision: 0, cardIds: [next.id], released: true })).toEqual({ projectId: alone.id, free: [next.id] });
  expect(cardWaits(f.store, alone.id)[next.id]![0]!.by).toBeUndefined();
  f.store.setCardCompleted({ id: f.first.id, completed: true });
  expect(() => releaseCardWaits(f.store, { prerequisiteCardId: f.first.id, revision: f.revision(), cardIds: [f.next.id], released: true })).toThrow('Teamprojekt');
  expect(f.waits()).toMatchObject([{ state: 'confirm' }]);
});
